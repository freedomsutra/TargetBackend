const express = require('express');
const { query } = require('../config/database');
const { authenticateToken, requireRole } = require('../middleware/auth');

const router = express.Router();

// Apply authentication to all teacher routes
router.use(authenticateToken);
router.use(requireRole('teacher'));

// Get teacher dashboard data
router.get('/dashboard', async (req, res) => {
  try {
    const teacherId = req.user.id;

    // Get teacher record
    const [teacherResult] = await query(
      'SELECT id FROM teachers WHERE profile_id = ?',
      [teacherId]
    );

    if (teacherResult.rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'Teacher profile not found'
      });
    }

    const teacher = teacherResult.rows[0];

    // Get assigned batches
    const { rows: batches } = await query(`
      SELECT
        b.*,
        COUNT(s.id) as student_count
      FROM teacher_batches tb
      JOIN batches b ON tb.batch_id = b.id
      LEFT JOIN students s ON b.id = s.batch_id
      WHERE tb.teacher_id = ?
      GROUP BY b.id
    `, [teacher.id]);

    // Get today's attendance to mark
    const today = new Date().toISOString().split('T')[0];
    const { rows: todaysAttendance } = await query(`
      SELECT
        s.id as student_id,
        p.full_name as student_name,
        a.status,
        a.id as attendance_id
      FROM students s
      JOIN profiles p ON s.profile_id = p.id
      JOIN teacher_batches tb ON s.batch_id = tb.batch_id
      LEFT JOIN attendance a ON s.id = a.student_id AND a.date = ?
      WHERE tb.teacher_id = ?
      ORDER BY p.full_name ASC
    `, [today, teacher.id]);

    // Get upcoming quizzes/exams
    const { rows: upcomingQuizzes } = await query(`
      SELECT q.* FROM online_quizzes q
      JOIN teacher_batches tb ON q.batch_id = tb.batch_id
      WHERE tb.teacher_id = ? AND q.is_active = TRUE
        AND (q.start_time IS NULL OR q.start_time >= NOW())
      ORDER BY q.start_time ASC
      LIMIT 5
    `, [teacher.id]);

    res.json({
      success: true,
      data: {
        batches,
        todaysAttendance,
        upcomingQuizzes
      }
    });
  } catch (error) {
    console.error('Teacher dashboard error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to fetch dashboard data'
    });
  }
});

// Mark attendance
router.post('/attendance', async (req, res) => {
  try {
    const { studentId, batchId, date, status } = req.body;
    const teacherId = req.user.id;

    // Verify teacher has access to this batch
    const [accessCheck] = await query(`
      SELECT 1 FROM teacher_batches
      WHERE teacher_id = (SELECT id FROM teachers WHERE profile_id = ?)
        AND batch_id = ?
    `, [teacherId, batchId]);

    if (accessCheck.rows.length === 0) {
      return res.status(403).json({
        success: false,
        message: 'Access denied to this batch'
      });
    }

    // Insert or update attendance
    await query(`
      INSERT INTO attendance (student_id, batch_id, date, status, marked_by)
      VALUES (?, ?, ?, ?, (SELECT id FROM profiles WHERE id = ?))
      ON DUPLICATE KEY UPDATE
        status = VALUES(status),
        marked_by = VALUES(marked_by)
    `, [studentId, batchId, date, status, teacherId]);

    res.json({
      success: true,
      message: 'Attendance marked successfully'
    });
  } catch (error) {
    console.error('Attendance marking error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to mark attendance'
    });
  }
});

// Get students in teacher's batches
router.get('/students', async (req, res) => {
  try {
    const teacherId = req.user.id;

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
      JOIN batches b ON s.batch_id = b.id
      JOIN teacher_batches tb ON b.id = tb.batch_id
      WHERE tb.teacher_id = (SELECT id FROM teachers WHERE profile_id = ?)
      ORDER BY b.name, p.full_name
    `, [teacherId]);

    res.json({
      success: true,
      data: rows
    });
  } catch (error) {
    console.error('Teacher students fetch error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to fetch students'
    });
  }
});

// Get teacher's quizzes
router.get('/quizzes', async (req, res) => {
  try {
    const teacherId = req.user.id;

    const { rows } = await query(`
      SELECT
        q.*,
        b.name as batch_name,
        COUNT(qa.id) as attempt_count
      FROM online_quizzes q
      JOIN batches b ON q.batch_id = b.id
      LEFT JOIN online_quiz_attempts qa ON q.id = qa.quiz_id
      WHERE q.teacher_id = (SELECT id FROM teachers WHERE profile_id = ?)
      GROUP BY q.id
      ORDER BY q.created_at DESC
    `, [teacherId]);

    res.json({
      success: true,
      data: rows
    });
  } catch (error) {
    console.error('Teacher quizzes fetch error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to fetch quizzes'
    });
  }
});

// Create quiz
router.post('/quizzes', async (req, res) => {
  try {
    const { title, description, batchId, subject, durationMinutes, questions } = req.body;
    const teacherId = req.user.id;

    // Verify teacher has access to batch
    const [accessCheck] = await query(`
      SELECT 1 FROM teacher_batches
      WHERE teacher_id = (SELECT id FROM teachers WHERE profile_id = ?)
        AND batch_id = ?
    `, [teacherId, batchId]);

    if (accessCheck.rows.length === 0) {
      return res.status(403).json({
        success: false,
        message: 'Access denied to this batch'
      });
    }

    // Create quiz
    const { rows: quizResult } = await query(
      'INSERT INTO online_quizzes (title, description, batch_id, subject, teacher_id, duration_minutes) VALUES (?, ?, ?, ?, (SELECT id FROM teachers WHERE profile_id = ?), ?)',
      [title, description, batchId, subject, teacherId, durationMinutes]
    );

    const quizId = quizResult.insertId;

    // Add questions
    for (const question of questions) {
      await query(
        'INSERT INTO online_quiz_questions (quiz_id, question, option_a, option_b, option_c, option_d, correct_option, marks) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        [quizId, question.question, question.optionA, question.optionB, question.optionC, question.optionD, question.correctOption, question.marks || 1]
      );
    }

    res.status(201).json({
      success: true,
      message: 'Quiz created successfully',
      data: { quizId }
    });
  } catch (error) {
    console.error('Quiz creation error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to create quiz'
    });
  }
});

// Get exam results for teacher's students
router.get('/exam-results', async (req, res) => {
  try {
    const teacherId = req.user.id;

    const { rows } = await query(`
      SELECT
        em.*,
        e.name as exam_name,
        e.exam_date,
        e.max_marks,
        p.full_name as student_name,
        b.name as batch_name
      FROM exam_marks em
      JOIN exams e ON em.exam_id = e.id
      JOIN students s ON em.student_id = s.id
      JOIN profiles p ON s.profile_id = p.id
      JOIN batches b ON s.batch_id = b.id
      JOIN teacher_batches tb ON b.id = tb.batch_id
      WHERE tb.teacher_id = (SELECT id FROM teachers WHERE profile_id = ?)
      ORDER BY e.exam_date DESC, p.full_name ASC
    `, [teacherId]);

    res.json({
      success: true,
      data: rows
    });
  } catch (error) {
    console.error('Teacher exam results fetch error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to fetch exam results'
    });
  }
});

// Get notifications for teacher
router.get('/notifications', async (req, res) => {
  try {
    const { rows } = await query(`
      SELECT * FROM notifications
      WHERE user_id = ?
      ORDER BY created_at DESC
      LIMIT 50
    `, [req.user.id]);

    res.json({
      success: true,
      data: rows
    });
  } catch (error) {
    console.error('Teacher notifications fetch error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to fetch notifications'
    });
  }
});

module.exports = router;