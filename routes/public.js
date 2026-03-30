const express = require('express');
const { query } = require('../config/database');

const router = express.Router();

// Get all subjects
router.get('/subjects', async (req, res) => {
  try {
    const { rows } = await query('SELECT * FROM subjects ORDER BY name ASC');

    res.json({
      success: true,
      data: rows
    });
  } catch (error) {
    console.error('Subjects fetch error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to fetch subjects'
    });
  }
});

// Get all standards
router.get('/standards', async (req, res) => {
  try {
    const { rows } = await query('SELECT * FROM standards ORDER BY id ASC');

    res.json({
      success: true,
      data: rows
    });
  } catch (error) {
    console.error('Standards fetch error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to fetch standards'
    });
  }
});

// Get all mediums
router.get('/mediums', async (req, res) => {
  try {
    const { rows } = await query('SELECT * FROM mediums ORDER BY name ASC');

    res.json({
      success: true,
      data: rows
    });
  } catch (error) {
    console.error('Mediums fetch error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to fetch mediums'
    });
  }
});

// Get batches by standard and medium
router.get('/batches', async (req, res) => {
  try {
    const { standard, medium } = req.query;

    let queryStr = 'SELECT * FROM batches WHERE is_active = TRUE';
    const params = [];

    if (standard) {
      queryStr += ' AND standard = ?';
      params.push(standard);
    }

    if (medium) {
      queryStr += ' AND medium = ?';
      params.push(medium);
    }

    queryStr += ' ORDER BY name ASC';

    const { rows } = await query(queryStr, params);

    res.json({
      success: true,
      data: rows
    });
  } catch (error) {
    console.error('Batches fetch error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to fetch batches'
    });
  }
});

// Get active online quizzes (for students to access)
router.get('/quizzes/active', async (req, res) => {
  try {
    const { rows } = await query(`
      SELECT
        q.*,
        b.name as batch_name,
        b.standard,
        b.medium,
        p.full_name as teacher_name
      FROM online_quizzes q
      JOIN batches b ON q.batch_id = b.id
      JOIN teachers t ON q.teacher_id = t.id
      JOIN profiles p ON t.profile_id = p.id
      WHERE q.is_active = TRUE
        AND (q.start_time IS NULL OR q.start_time <= NOW())
        AND (q.end_time IS NULL OR q.end_time >= NOW())
      ORDER BY q.start_time DESC
    `);

    res.json({
      success: true,
      data: rows
    });
  } catch (error) {
    console.error('Active quizzes fetch error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to fetch active quizzes'
    });
  }
});

// Get upcoming exams
router.get('/exams/upcoming', async (req, res) => {
  try {
    const { rows } = await query(`
      SELECT
        e.*,
        b.name as batch_name,
        b.standard,
        b.medium
      FROM exams e
      JOIN batches b ON e.batch_id = b.id
      WHERE e.exam_date >= CURDATE()
      ORDER BY e.exam_date ASC
      LIMIT 10
    `);

    res.json({
      success: true,
      data: rows
    });
  } catch (error) {
    console.error('Upcoming exams fetch error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to fetch upcoming exams'
    });
  }
});

// Get fee structure
router.get('/fee-structure', async (req, res) => {
  try {
    const { rows } = await query(`
      SELECT
        fs.*,
        b.name as batch_name,
        b.standard,
        b.medium
      FROM fee_structure fs
      JOIN batches b ON fs.batch_id = b.id
      WHERE fs.is_active = TRUE
      ORDER BY b.standard, b.medium, b.name
    `);

    res.json({
      success: true,
      data: rows
    });
  } catch (error) {
    console.error('Fee structure fetch error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to fetch fee structure'
    });
  }
});

// Get announcements
router.get('/announcements', async (req, res) => {
  try {
    const { rows } = await query(`
      SELECT * FROM announcements
      WHERE is_active = TRUE
        AND (expiry_date IS NULL OR expiry_date >= CURDATE())
      ORDER BY created_at DESC
      LIMIT 20
    `);

    res.json({
      success: true,
      data: rows
    });
  } catch (error) {
    console.error('Announcements fetch error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to fetch announcements'
    });
  }
});

// Get contact information
router.get('/contact', async (req, res) => {
  try {
    const { rows } = await query('SELECT * FROM contact_info WHERE is_active = TRUE');

    res.json({
      success: true,
      data: rows.length > 0 ? rows[0] : null
    });
  } catch (error) {
    console.error('Contact info fetch error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to fetch contact information'
    });
  }
});

// Supabase-like generic query bridge (for legacy frontend queries)
const ALLOWED_TABLES = new Set([
  'profiles', 'students', 'teachers', 'parents', 'batches', 'teacher_batches', 'student_installments',
  'subjects', 'standards', 'mediums', 'notifications', 'school_exam_records', 'school_exam_marks',
  'online_quizzes', 'online_quiz_attempts', 'assignments', 'study_materials', 'announcements', 'fees',
  'schools', 'class_subjects', 'classes', 'schedules', 'attendance', 'inquiries', 'invites'
]);

router.post('/query', async (req, res) => {
  try {
    const { table, action = 'select', select = '*', filters = [], order, limit, insert, update, single } = req.body;

    if (!table || !ALLOWED_TABLES.has(table)) {
      return res.status(400).json({ success: false, message: `Table not allowed: ${table}` });
    }

    const whereClauses = [];
    const params = [];

    for (const filter of filters) {
      if (filter.type === 'eq') {
        whereClauses.push(`\`${filter.column}\` = ?`);
        params.push(filter.value);
      } else if (filter.type === 'in') {
        const placeholders = filter.values.map(() => '?').join(', ');
        whereClauses.push(`\`${filter.column}\` IN (${placeholders})`);
        params.push(...filter.values);
      }
    }

    const whereSql = whereClauses.length ? ` WHERE ${whereClauses.join(' AND ')}` : '';
    const orderSql = order ? ` ORDER BY \`${order.column}\` ${order.ascending ? 'ASC' : 'DESC'}` : '';
    const limitSql = limit ? ` LIMIT ${parseInt(limit, 10)}` : '';

    let queryStr;
    let queryParams = params;

    if (action === 'select') {
      // Reject complicated nested select patterns for safety
      if (typeof select !== 'string' || select.includes('(')) {
        return res.status(400).json({ success: false, message: 'Nested select is not supported in bridge query.' });
      }

      queryStr = `SELECT ${select} FROM \`${table}\`${whereSql}${orderSql}${limitSql}`;
      if (single) {
        queryStr += ' LIMIT 1';
      }

      const { rows } = await query(queryStr, queryParams);
      return res.json({ success: true, data: single && rows.length > 0 ? rows[0] : rows });
    }

    if (action === 'insert') {
      if (!insert || typeof insert !== 'object') {
        return res.status(400).json({ success: false, message: 'Insert payload is required' });
      }
      const keys = Object.keys(insert);
      const placeholders = keys.map(() => '?').join(', ');
      const values = keys.map((k) => insert[k]);
      queryStr = `INSERT INTO \`${table}\` (${keys.map((k) => `\`${k}\``).join(', ')}) VALUES (${placeholders})`;
      const result = await query(queryStr, values);
      return res.json({ success: true, data: { insertId: result.rows.insertId || null } });
    }

    if (action === 'update') {
      if (!update || typeof update !== 'object') {
        return res.status(400).json({ success: false, message: 'Update payload is required' });
      }
      const keys = Object.keys(update);
      const setSql = keys.map((k) => `\`${k}\` = ?`).join(', ');
      const values = keys.map((k) => update[k]);
      queryStr = `UPDATE \`${table}\` SET ${setSql}${whereSql}`;
      const result = await query(queryStr, [...values, ...params]);
      return res.json({ success: true, data: result.rows });
    }

    if (action === 'delete') {
      queryStr = `DELETE FROM \`${table}\`${whereSql}`;
      await query(queryStr, queryParams);
      return res.json({ success: true, message: 'Delete successful' });
    }

    res.status(400).json({ success: false, message: `Unsupported action: ${action}` });
  } catch (error) {
    console.error('Query bridge error:', error);
    res.status(500).json({ success: false, message: 'Query bridge failed', error: error.message });
  }
});

// Health check endpoint
router.get('/health', (req, res) => {
  res.json({
    success: true,
    message: 'API is healthy',
    timestamp: new Date().toISOString()
  });
});

// Get app version info
router.get('/version', (req, res) => {
  res.json({
    success: true,
    data: {
      version: '1.0.0',
      build: '2024.01.01',
      environment: process.env.NODE_ENV || 'development'
    }
  });
});

// ============================================
// PUBLIC APP SETTINGS ENDPOINT (for mobile app)
// ============================================
// Provides dynamic validation rules and configuration
// No authentication required - used by mobile app at startup
router.get('/app-settings', (req, res) => {
  try {
    const settingsService = require('../services/settingsService');

    // Return only the settings needed by the mobile app
    const appSettings = {
      success: true,
      data: {
        // Password validation settings
        password: {
          minLength: settingsService.getMinPasswordLength(),
          requireUppercase: true,
          requireNumbers: true,
          requireSpecialChars: false,
          hint: 'Password must be at least 8 characters with uppercase and numbers'
        },
        // File upload settings
        files: {
          maxSizeBytes: settingsService.getMaxFileSizeBytes(),
          maxSizeMB: Math.round(settingsService.getMaxFileSizeBytes() / (1024 * 1024)),
          allowedExtensions: settingsService.getAllowedExtensions(),
          hint: 'Supported formats and size limits for uploads'
        },
        // UI configuration
        pagination: {
          defaultPageSize: settingsService.getDefaultPageSize(),
          maxPageSize: settingsService.getMaxPageSize()
        },
        // Feature flags
        features: {
          emailNotificationsEnabled: settingsService.isEmailNotificationsEnabled(),
          smsNotificationsEnabled: settingsService.isSMSNotificationsEnabled(),
          offlineModeSupported: true
        },
        // App metadata
        metadata: {
          appVersion: '1.0.0',
          lastUpdated: new Date().toISOString(),
          cacheExpiryMinutes: 60
        }
      }
    };

    res.json(appSettings);
  } catch (error) {
    console.error('App settings endpoint error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to fetch app settings',
      error: error.message
    });
  }
});

module.exports = router;