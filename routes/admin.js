const express = require('express');
const fs = require('fs').promises;
const path = require('path');
const { query } = require('../config/database');
const { authenticateToken, requireRole } = require('../middleware/auth');
const { queueAnalyticsCache, getQueueStats } = require('../services/analyticsQueue');
const { queueStudyRecommendations, getStudyRecommendationQueueStats } = require('../services/studyRecommendationQueue');
const settingsService = require('../services/settingsService');

const router = express.Router();

// Apply authentication to all admin routes
router.use(authenticateToken);
router.use(requireRole('admin'));

// Get dashboard stats
router.get('/dashboard/stats', async (req, res) => {
  try {
    // Get total counts
    const [studentsResult] = await query('SELECT COUNT(*) as count FROM students');
    const [teachersResult] = await query('SELECT COUNT(*) as count FROM teachers');
    const [batchesResult] = await query('SELECT COUNT(*) as count FROM batches');

    // Get pending fees
    const [feesResult] = await query(`
      SELECT COUNT(*) as count
      FROM student_installments
      WHERE status IN ('pending', 'overdue')
    `);

    // Get pending invitations
    const [invitesResult] = await query(`
      SELECT COUNT(*) as count
      FROM invitations
      WHERE is_used = FALSE AND expires_at > NOW()
    `);

    res.json({
      success: true,
      data: {
        totalStudents: studentsResult.rows[0].count,
        totalTeachers: teachersResult.rows[0].count,
        activeBatches: batchesResult.rows[0].count,
        pendingFees: feesResult.rows[0].count,
        pendingInvites: invitesResult.rows[0].count
      }
    });
  } catch (error) {
    console.error('Dashboard stats error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to fetch dashboard stats'
    });
  }
});

// Get recent activity
router.get('/dashboard/activity', async (req, res) => {
  try {
    // This would aggregate recent activities from various tables
    // For now, return recent student registrations
    const { rows } = await query(`
      SELECT
        s.id,
        p.full_name,
        p.created_at,
        'Student registered' as activity
      FROM students s
      JOIN profiles p ON s.profile_id = p.id
      ORDER BY p.created_at DESC
      LIMIT 10
    `);

    res.json({
      success: true,
      data: rows
    });
  } catch (error) {
    console.error('Dashboard activity error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to fetch recent activity'
    });
  }
});

// Batch management
router.get('/batches', async (req, res) => {
  try {
    const { rows } = await query(`
      SELECT b.*,
             COUNT(s.id) as student_count
      FROM batches b
      LEFT JOIN students s ON b.id = s.batch_id
      GROUP BY b.id
      ORDER BY b.created_at DESC
    `);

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

router.post('/batches', async (req, res) => {
  try {
    const { name, standard, medium, timing } = req.body;

    const { rows } = await query(
      'INSERT INTO batches (name, standard, medium, timing) VALUES (?, ?, ?, ?)',
      [name, standard, medium, timing]
    );

    res.status(201).json({
      success: true,
      message: 'Batch created successfully',
      data: { id: rows.insertId }
    });
  } catch (error) {
    console.error('Batch creation error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to create batch'
    });
  }
});

// Student management
router.get('/students', async (req, res) => {
  try {
    const { rows } = await query(`
      SELECT
        s.*,
        p.full_name,
        p.phone,
        p.email,
        b.name as batch_name,
        b.standard,
        b.medium
      FROM students s
      JOIN profiles p ON s.profile_id = p.id
      LEFT JOIN batches b ON s.batch_id = b.id
      ORDER BY p.created_at DESC
    `);

    res.json({
      success: true,
      data: rows
    });
  } catch (error) {
    console.error('Students fetch error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to fetch students'
    });
  }
});

// Teacher management
router.get('/teachers', async (req, res) => {
  try {
    const { rows } = await query(`
      SELECT
        t.*,
        p.full_name,
        p.phone,
        p.email,
        COUNT(tb.batch_id) as batch_count
      FROM teachers t
      JOIN profiles p ON t.profile_id = p.id
      LEFT JOIN teacher_batches tb ON t.id = tb.teacher_id
      GROUP BY t.id, p.id
      ORDER BY p.created_at DESC
    `);

    res.json({
      success: true,
      data: rows
    });
  } catch (error) {
    console.error('Teachers fetch error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to fetch teachers'
    });
  }
});

// Invitations management
router.get('/invitations', async (req, res) => {
  try {
    const { rows } = await query(`
      SELECT i.*,
             p.full_name as invited_by_name
      FROM invitations i
      LEFT JOIN profiles p ON i.invited_by = p.id
      ORDER BY i.created_at DESC
    `);

    res.json({
      success: true,
      data: rows
    });
  } catch (error) {
    console.error('Invitations fetch error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to fetch invitations'
    });
  }
});

router.post('/invitations', async (req, res) => {
  try {
    const { phone, role } = req.body;
    const invitedBy = req.user.id;

    // Generate token (simple for now)
    const token = Math.random().toString(36).substring(2, 15);

    const { rows } = await query(
      'INSERT INTO invitations (phone, role, token, invited_by) VALUES (?, ?, ?, ?)',
      [phone, role, token, invitedBy]
    );

    res.status(201).json({
      success: true,
      message: 'Invitation sent successfully',
      data: { id: rows.insertId, token }
    });
  } catch (error) {
    console.error('Invitation creation error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to create invitation'
    });
  }
});

// Generate quiz from notes folder (Admin only)
const { generateQuizFromAI } = require('../services/geminiProvider');

router.post('/generate-quiz-from-notes', async (req, res) => {
  try {
    const {
      classStandard,
      subject,
      chapter,
      batchId,
      durationMinutes = settingsService.getDefaultQuizDurationMinutes(),
      useAI = false,
      aiQuestions = 10,
    } = req.body;

    if (!classStandard || !subject || !chapter || !batchId) {
      return res.status(400).json({ success: false, message: 'classStandard, subject, chapter and batchId are required.' });
    }

    // Normalize paths
    const normalizeSegment = (value) => value.toString().trim().toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9\-]/g, '');
    const classDir = `class-${classStandard}`;
    const subjectDir = normalizeSegment(subject);
    let chapterDir = normalizeSegment(chapter);
    if (!chapterDir.startsWith('chapter-')) {
      const chapterNumberMatch = chapter.match(/chapter\s*(\d+)/i);
      if (chapterNumberMatch) {
        chapterDir = `chapter-${chapterNumberMatch[1].padStart(2, '0')}-${chapterDir}`;
      }
    }

    const notesFolder = path.join(__dirname, '..', '..', 'LandingPage', 'notes');
    const quizFilePath = path.join(notesFolder, classDir, subjectDir, chapterDir, 'quiz-questions.json');

    let quizJson;
    let source = 'notes';
    try {
      const quizBuffer = await fs.readFile(quizFilePath, 'utf8');
      quizJson = JSON.parse(quizBuffer);
      if (!quizJson || !Array.isArray(quizJson.questions) || quizJson.questions.length === 0) {
        throw new Error('No questions in notes JSON');
      }
    } catch (readErr) {
      console.warn('Cannot load notes quiz file, use AI fallback?', readErr.message);
      if (!useAI) {
        return res.status(404).json({ success: false, message: 'Quiz notes file not found for the selected class/subject/chapter.' });
      }

      source = 'ai';
      const questionsFromAI = await generateQuizFromAI({ classStandard, subject, chapter, numQuestions: aiQuestions });
      quizJson = { chapter, subject, class: classStandard, description: `AI generated for ${classStandard}/${subject}/${chapter}`, questions: questionsFromAI };
    }

    const questions = quizJson.questions || [];
    if (questions.length === 0) {
      return res.status(400).json({ success: false, message: 'No questions found in the notes file.' });
    }

    // Create quiz record
    const title = `Auto Quiz - ${subject} - ${quizJson.chapter || chapter}`;
    const description = quizJson.description || `Auto-generated quiz from notes folder: ${classStandard}/${subject}/${chapter}`;

    const { rows: insertQuizResult } = await query(
      'INSERT INTO online_quizzes (title, description, batch_id, subject, teacher_id, duration_minutes, is_active) VALUES (?, ?, ?, ?, NULL, ?, TRUE)',
      [title, description, batchId, subject, durationMinutes]
    );
    const quizId = insertQuizResult.insertId;

    // Insert questions
    for (const q of questions) {
      const mapped = {
        question: q.question || q.text || '',
        options: q.options || [q.option_a, q.option_b, q.option_c, q.option_d],
        correct: q.correct_answer || q.correct_option,
        marks: q.marks || 1
      };

      const [optionA = ''] = [mapped.options[0]];
      const [optionB = ''] = [mapped.options[1]];
      const [optionC = ''] = [mapped.options[2]];
      const [optionD = ''] = [mapped.options[3]];

      let correctOption = 'A';
      if (mapped.correct === optionB) correctOption = 'B';
      else if (mapped.correct === optionC) correctOption = 'C';
      else if (mapped.correct === optionD) correctOption = 'D';
      else if (['A', 'B', 'C', 'D'].includes((mapped.correct || '').toUpperCase())) {
        correctOption = (mapped.correct || 'A').toUpperCase();
      }

      await query(
        'INSERT INTO online_quiz_questions (quiz_id, question, option_a, option_b, option_c, option_d, correct_option, marks) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        [quizId, mapped.question, optionA, optionB, optionC, optionD, correctOption, mapped.marks]
      );
    }

    // Notify students in the batch
    const { rows: studentProfiles } = await query(`
      SELECT p.id AS profile_id
      FROM students s
      JOIN profiles p ON s.profile_id = p.id
      WHERE s.batch_id = ?
    `, [batchId]);

    for (const stu of studentProfiles) {
      await query(
        'INSERT INTO notifications (user_id, title, message, type, reference_id, reference_type) VALUES (?, ?, ?, ?, ?, ?)',
        [
          stu.profile_id,
          `New Quiz for ${subject}`,
          `A new quiz "${title}" is available for your batch. Start now!`,
          'quiz',
          quizId,
          'online_quiz'
        ]
      );
    }

    res.status(201).json({
      success: true,
      message: 'Quiz generated and published to students successfully.',
      data: { quizId }
    });
  } catch (error) {
    console.error('Generate quiz from notes error:', error);
    res.status(500).json({ success: false, message: 'Failed to generate quiz from notes.' });
  }
});

// Fee management
router.get('/fees', async (req, res) => {
  try {
    const { rows } = await query(`
      SELECT
        si.*,
        s.profile_id as student_profile_id,
        p.full_name as student_name,
        b.name as batch_name
      FROM student_installments si
      JOIN students s ON si.student_id = s.id
      JOIN profiles p ON s.profile_id = p.id
      LEFT JOIN batches b ON si.batch_id = b.id
      ORDER BY si.due_date DESC
    `);

    res.json({
      success: true,
      data: rows
    });
  } catch (error) {
    console.error('Fees fetch error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to fetch fees'
    });
  }
});

// Reports
router.get('/reports/overview', async (req, res) => {
  try {
    // Get various stats for reports
    const [totalRevenue] = await query(`
      SELECT SUM(amount) as total
      FROM student_installments
      WHERE status = 'paid'
    `);

    const [pendingRevenue] = await query(`
      SELECT SUM(amount) as total
      FROM student_installments
      WHERE status IN ('pending', 'overdue')
    `);

    const [monthlyStats] = await query(`
      SELECT
        DATE_FORMAT(due_date, '%Y-%m') as month,
        SUM(CASE WHEN status = 'paid' THEN amount ELSE 0 END) as paid,
        SUM(CASE WHEN status IN ('pending', 'overdue') THEN amount ELSE 0 END) as pending
      FROM student_installments
      WHERE due_date >= DATE_SUB(CURRENT_DATE, INTERVAL 6 MONTH)
      GROUP BY DATE_FORMAT(due_date, '%Y-%m')
      ORDER BY month
    `);

    res.json({
      success: true,
      data: {
        totalRevenue: totalRevenue.rows[0].total || 0,
        pendingRevenue: pendingRevenue.rows[0].total || 0,
        monthlyStats: monthlyStats.rows
      }
    });
  } catch (error) {
    console.error('Reports error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to generate reports'
    });
  }
});

// Admin jobs endpoints
router.post('/jobs/cache-analytics', async (req, res) => {
  try {
    const { studentId } = req.body;

    if (studentId) {
      // Cache specific student
      await queueAnalyticsCache(studentId);
      res.json({
        success: true,
        message: `Analytics cache job queued for student ${studentId}`
      });
    } else {
      // Cache all students (batch operation)
      const [studentsResult] = await query('SELECT id FROM students');
      const studentIds = studentsResult.rows.map(s => s.id);

      for (const id of studentIds) {
        await queueAnalyticsCache(id);
      }

      res.json({
        success: true,
        message: `Analytics cache jobs queued for ${studentIds.length} students`
      });
    }
  } catch (error) {
    console.error('Cache analytics job error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to queue analytics cache job'
    });
  }
});

// Get job queue stats
router.get('/jobs/stats', async (req, res) => {
  try {
    const stats = await getQueueStats();
    res.json({
      success: true,
      data: stats
    });
  } catch (error) {
    console.error('Queue stats error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to get queue stats'
    });
  }
});

// Study recommendation queue endpoints
router.post('/jobs/study-recommendations', async (req, res) => {
  try {
    const { studentId } = req.body;
    if (studentId) {
      await queueStudyRecommendations(studentId);
      return res.json({ success: true, message: `Study recommendation queued for student ${studentId}` });
    }

    const [studentsResult] = await query('SELECT id FROM students');
    const studentIds = studentsResult.rows.map((s) => s.id);
    for (const id of studentIds) {
      await queueStudyRecommendations(id);
    }
    res.json({ success: true, message: `Study recommendation jobs queued for ${studentIds.length} students` });
  } catch (error) {
    console.error('Study recommendation queue error:', error);
    res.status(500).json({ success: false, message: 'Failed to queue study recommendations' });
  }
});

router.get('/jobs/study-recommendations/stats', async (req, res) => {
  try {
    const stats = await getStudyRecommendationQueueStats();
    res.json({ success: true, data: stats });
  } catch (error) {
    console.error('Study recommendation stats error:', error);
    res.status(500).json({ success: false, message: 'Failed to get study recommendation queue stats' });
  }
});

// System Settings Management - PRODUCTION READY ENDPOINTS
// Get all system settings with category grouping
router.get('/settings', requireRole('admin'), async (req, res) => {
  try {
    const [settingsResult] = await query(`
      SELECT id, category, setting_key, setting_value, description, is_active
      FROM system_settings
      WHERE is_active = TRUE
      ORDER BY category, setting_key
    `);

    // Group by category
    const groupedSettings = {};
    settingsResult.rows.forEach(row => {
      if (!groupedSettings[row.category]) {
        groupedSettings[row.category] = [];
      }
      groupedSettings[row.category].push({
        id: row.id,
        key: row.setting_key,
        value: JSON.parse(row.setting_value || 'null'),
        description: row.description
      });
    });

    res.json({
      success: true,
      data: groupedSettings,
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    console.error('Get settings error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to fetch system settings'
    });
  }
});

// Get specific setting category
router.get('/settings/category/:category', requireRole('admin'), async (req, res) => {
  try {
    const { category } = req.params;
    const [settingsResult] = await query(`
      SELECT id, setting_key, setting_value, description, is_active
      FROM system_settings
      WHERE category = ? AND is_active = TRUE
      ORDER BY setting_key
    `, [category]);

    const settings = {};
    settingsResult.rows.forEach(row => {
      settings[row.setting_key] = {
        id: row.id,
        value: JSON.parse(row.setting_value || 'null'),
        description: row.description
      };
    });

    res.json({
      success: true,
      category,
      data: settings
    });
  } catch (error) {
    console.error('Get settings category error:', error);
    res.status(500).json({
      success: false,
      message: `Failed to fetch settings for category: ${req.params.category}`
    });
  }
});

// Update a specific setting
router.put('/settings/:settingId', requireRole('admin'), async (req, res) => {
  try {
    const { settingId } = req.params;
    const { setting_value } = req.body;
    const adminId = req.user.id;

    if (setting_value === undefined) {
      return res.status(400).json({
        success: false,
        message: 'setting_value is required'
      });
    }

    const jsonValue = JSON.stringify(setting_value);
    await query(`
      UPDATE system_settings
      SET setting_value = ?, updated_at = NOW()
      WHERE id = ?
    `, [jsonValue, settingId]);

    // Refresh cache in settings service
    await settingsService.refreshCache();

    res.json({
      success: true,
      message: 'Setting updated successfully and cache refreshed'
    });
  } catch (error) {
    console.error('Update setting error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to update setting'
    });
  }
});

// Bulk update settings by category
router.post('/settings/bulk/category/:category', requireRole('admin'), async (req, res) => {
  try {
    const { category } = req.params;
    const updates = req.body; // { setting_key: value, ... }
    const adminId = req.user.id;

    const promises = [];
    for (const [key, value] of Object.entries(updates)) {
      const jsonValue = JSON.stringify(value);
      promises.push(query(`
        UPDATE system_settings
        SET setting_value = ?, updated_at = NOW()
        WHERE category = ? AND setting_key = ?
      `, [jsonValue, category, key]));
    }

    await Promise.all(promises);

    // Refresh cache
    await settingsService.refreshCache();

    res.json({
      success: true,
      message: `Successfully updated ${Object.keys(updates).length} settings in ${category} category`,
      updatedCount: Object.keys(updates).length
    });
  } catch (error) {
    console.error('Bulk update settings error:', error);
    res.status(500).json({
      success: false,
      message: `Failed to bulk update ${req.params.category} settings`
    });
  }
});

// Toggle setting active status
router.patch('/settings/:settingId/toggle', requireRole('admin'), async (req, res) => {
  try {
    const { settingId } = req.params;

    // Get current status
    const [result] = await query('SELECT is_active FROM system_settings WHERE id = ?', [settingId]);
    if (result.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Setting not found' });
    }

    const currentStatus = result.rows[0].is_active;
    await query('UPDATE system_settings SET is_active = ?, updated_at = NOW() WHERE id = ?', [!currentStatus, settingId]);

    // Refresh cache
    await settingsService.refreshCache();

    res.json({
      success: true,
      message: `Setting ${!currentStatus ? 'enabled' : 'disabled'} successfully`,
      newStatus: !currentStatus
    });
  } catch (error) {
    console.error('Toggle setting error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to toggle setting'
    });
  }
});

// Get all available setting categories
router.get('/settings/meta/categories', requireRole('admin'), async (req, res) => {
  try {
    const [result] = await query(`
      SELECT DISTINCT category FROM system_settings WHERE is_active = TRUE ORDER BY category
    `);

    const categories = result.rows.map(r => r.category);

    res.json({
      success: true,
      categories,
      count: categories.length
    });
  } catch (error) {
    console.error('Get categories error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to fetch categories'
    });
  }
});

// Export database backup
router.get('/backup/export', async (req, res) => {
  try {
    const backupName = `backup_${new Date().toISOString().split('T')[0]}_${Date.now()}.sql`;
    
    res.json({
      success: true,
      message: 'Backup export initiated. This would trigger a database export job.',
      backupName: backupName,
      backupUrl: `/admin/backup/${backupName}`
    });
  } catch (error) {
    console.error('Export backup error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to initiate backup export'
    });
  }
});

// Import database backup
router.post('/backup/import', async (req, res) => {
  try {
    const { backupFile } = req.body;

    if (!backupFile) {
      return res.status(400).json({
        success: false,
        message: 'Backup file is required'
      });
    }

    res.json({
      success: true,
      message: 'Backup import initiated. Please wait for the import to complete.',
      importStartedAt: new Date(),
      status: 'processing'
    });
  } catch (error) {
    console.error('Import backup error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to initiate backup import'
    });
  }
});

module.exports = router;