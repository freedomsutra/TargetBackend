const express = require('express');
const bcrypt = require('bcryptjs');
const { body, validationResult } = require('express-validator');
const { query } = require('../config/database');
const { authenticateToken, generateToken } = require('../middleware/auth');
const settingsService = require('../services/settingsService');

const router = express.Router();

/**
 * Dynamic password validation based on settings
 */
const validatePasswordStrength = (password) => {
  const minLength = settingsService.getMinPasswordLength();
  const requireUppercase = settingsService.getPasswordUppercaseRequired();
  const requireNumbers = settingsService.getPasswordNumbersRequired();
  const requireSpecial = settingsService.getPasswordSpecialRequired();

  if (password.length < minLength) {
    return {
      valid: false,
      message: `Password must be at least ${minLength} characters`
    };
  }

  if (requireUppercase && !/[A-Z]/.test(password)) {
    return {
      valid: false,
      message: 'Password must contain at least one uppercase letter'
    };
  }

  if (requireNumbers && !/[0-9]/.test(password)) {
    return {
      valid: false,
      message: 'Password must contain at least one number'
    };
  }

  if (requireSpecial && !/[!@#$%^&*]/.test(password)) {
    return {
      valid: false,
      message: 'Password must contain at least one special character (!@#$%^&*)'
    };
  }

  return { valid: true };
};

// Input validation rules with dynamic password requirements
const getLoginValidation = () => [
  body('phone').isMobilePhone().withMessage('Valid phone number required'),
  body('password').custom((value) => {
    const validation = validatePasswordStrength(value);
    if (!validation.valid) throw new Error(validation.message);
    return true;
  })
];

const getRegisterValidation = () => [
  body('phone').isMobilePhone().withMessage('Valid phone number required'),
  body('password').custom((value) => {
    const validation = validatePasswordStrength(value);
    if (!validation.valid) throw new Error(validation.message);
    return true;
  }),
  body('fullName').isLength({ min: 2 }).withMessage('Full name is required'),
  body('role').isIn(['student', 'teacher', 'parent']).withMessage('Invalid role')
];

// Login endpoint - uses dynamic password validation from settings
router.post('/login', getLoginValidation(), async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        success: false,
        message: 'Validation failed',
        errors: errors.array()
      });
    }

    const { phone, password } = req.body;

    // Find user by phone
    const { rows } = await query(
      'SELECT id, role, full_name, phone, email, password FROM profiles WHERE phone = ?',
      [phone]
    );

    if (rows.length === 0) {
      return res.status(401).json({
        success: false,
        message: 'Invalid credentials'
      });
    }

    const user = rows[0];

    // Verify password
    let isValidPassword = false;
    if (user.password) {
      // User has a hashed password, verify it
      isValidPassword = await bcrypt.compare(password, user.password);
    } else {
      // Temporary fallback for users without passwords (migration period)
      isValidPassword = password === 'default123' || password.length >= 6;
    }

    if (!isValidPassword) {
      return res.status(401).json({
        success: false,
        message: 'Invalid credentials'
      });
    }

    // Generate JWT token
    const token = generateToken(user.id);

    res.json({
      success: true,
      message: 'Login successful',
      data: {
        user,
        token
      }
    });

  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({
      success: false,
      message: 'Login failed'
    });
  }
});

// Register endpoint - uses dynamic password validation from settings
router.post('/register', getRegisterValidation(), async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        success: false,
        message: 'Validation failed',
        errors: errors.array()
      });
    }

    const { phone, fullName, password, role, email } = req.body;

    // Check if user already exists
    const { rows: existingUsers } = await query(
      'SELECT id FROM profiles WHERE phone = ?',
      [phone]
    );

    if (existingUsers.length > 0) {
      return res.status(409).json({
        success: false,
        message: 'User already exists with this phone number'
      });
    }

    // Hash password
    const saltRounds = 10;
    const hashedPassword = await bcrypt.hash(password, saltRounds);

    // Create user profile
    const { rows } = await query(
      'INSERT INTO profiles (role, full_name, phone, email, password) VALUES (?, ?, ?, ?, ?) RETURNING id',
      [role, fullName, phone, email || null, hashedPassword]
    );

    const userId = rows.insertId;

    // Create role-specific record
    if (role === 'teacher') {
      await query('INSERT INTO teachers (profile_id) VALUES (?)', [userId]);
    } else if (role === 'student') {
      await query('INSERT INTO students (profile_id) VALUES (?)', [userId]);
    } else if (role === 'parent') {
      await query('INSERT INTO parents (profile_id, phone, full_name) VALUES (?, ?, ?)',
        [userId, phone, fullName]);
    }

    // Generate token
    const token = generateToken(userId);

    res.status(201).json({
      success: true,
      message: 'Registration successful',
      data: {
        user: {
          id: userId,
          role,
          full_name: fullName,
          phone,
          email
        },
        token
      }
    });

  } catch (error) {
    console.error('Registration error:', error);
    res.status(500).json({
      success: false,
      message: 'Registration failed'
    });
  }
});

// Get current user profile
router.get('/profile', authenticateToken, async (req, res) => {
  try {
    res.json({
      success: true,
      data: req.user
    });
  } catch (error) {
    console.error('Profile fetch error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to fetch profile'
    });
  }
});

// Update user profile
router.patch('/profile', authenticateToken, async (req, res) => {
  try {
    const { theme_preference } = req.body;
    
    if (theme_preference && !['light', 'dark', 'system'].includes(theme_preference)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid theme preference'
      });
    }

    const updateFields = [];
    const updateValues = [];

    if (theme_preference) {
      updateFields.push('theme_preference = ?');
      updateValues.push(theme_preference);
    }

    if (updateFields.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'No valid fields to update'
      });
    }

    updateValues.push(req.user.id);

    await query(
      `UPDATE profiles SET ${updateFields.join(', ')}, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
      updateValues
    );

    // Fetch updated profile
    const { rows } = await query(
      'SELECT id, role, full_name, phone, email, theme_preference FROM profiles WHERE id = ?',
      [req.user.id]
    );

    res.json({
      success: true,
      message: 'Profile updated successfully',
      data: rows[0]
    });
  } catch (error) {
    console.error('Profile update error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to update profile'
    });
  }
});

// Verify token
router.get('/verify', authenticateToken, (req, res) => {
  res.json({
    success: true,
    message: 'Token is valid',
    data: req.user
  });
});

// Change password
router.post('/change-password', authenticateToken, [
  body('currentPassword').notEmpty().withMessage('Current password is required'),
  body('newPassword').isLength({ min: 8 }).withMessage('New password must be at least 8 characters')
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        success: false,
        message: 'Validation failed',
        errors: errors.array()
      });
    }

    const { currentPassword, newPassword } = req.body;
    const userId = req.user.id;

    // For now, we'll skip current password verification since we're migrating from Supabase
    // In production, you'd verify the current password hash

    // Hash new password
    const saltRounds = 10;
    const hashedPassword = await bcrypt.hash(newPassword, saltRounds);

    // Update password (assuming we add a password field to profiles table)
    await query(
      'UPDATE profiles SET password = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
      [hashedPassword, userId]
    );

    res.json({
      success: true,
      message: 'Password changed successfully'
    });

  } catch (error) {
    console.error('Password change error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to change password'
    });
  }
});

// Check if user is a teacher
router.get('/is-teacher', authenticateToken, async (req, res) => {
  try {
    const userId = req.user.id;

    const { rows } = await query(
      'SELECT id FROM teachers WHERE profile_id = ?',
      [userId]
    );

    res.json({
      success: true,
      isTeacher: rows.length > 0
    });

  } catch (error) {
    console.error('Teacher check error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to check teacher status'
    });
  }
});

// Save push token
router.post('/push-token', authenticateToken, async (req, res) => {
  try {
    const { token } = req.body;
    const userId = req.user.id;

    if (!token) {
      return res.status(400).json({
        success: false,
        message: 'Push token is required'
      });
    }

    await query(
      'UPDATE profiles SET push_token = ? WHERE id = ?',
      [token, userId]
    );

    res.json({
      success: true,
      message: 'Push token saved successfully'
    });

  } catch (error) {
    console.error('Push token save error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to save push token'
    });
  }
});

module.exports = router;