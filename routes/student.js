const express = require('express');
const { query } = require('../config/database');
const { authenticateToken, requireRole } = require('../middleware/auth');
const { queueStudyRecommendations } = require('../services/studyRecommendationQueue');

const router = express.Router();

// Apply authentication to all student routes
router.use(authenticateToken);
router.use(requireRole('student'));

// Get student dashboard data
router.get('/dashboard', async (req, res) => {
  try {
    const studentId = req.user.id;

    // Get student details with batch info
    const [studentResult] = await query(`
      SELECT
        s.*,
        p.full_name,
        p.phone,
        p.email,
        b.name as batch_name,
        b.standard,
        b.medium,
        b.timing
      FROM students s
      JOIN profiles p ON s.profile_id = p.id
      LEFT JOIN batches b ON s.batch_id = b.id
      WHERE s.profile_id = ?
    `, [studentId]);

    if (studentResult.rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'Student profile not found'
      });
    }

    const student = studentResult.rows[0];

    // Get recent attendance (last 30 days)
    const [attendanceResult] = await query(`
      SELECT
        COUNT(*) as total_classes,
        SUM(CASE WHEN status = 'present' THEN 1 ELSE 0 END) as present_count
      FROM attendance
      WHERE student_id = ? AND date >= DATE_SUB(CURRENT_DATE, INTERVAL 30 DAY)
    `, [student.id]);

    // Get upcoming fees
    const [feesResult] = await query(`
      SELECT * FROM student_installments
      WHERE student_id = ? AND status IN ('pending', 'overdue')
      ORDER BY due_date ASC
      LIMIT 3
    `, [student.id]);

    // Get recent exam results
    const [examsResult] = await query(`
      SELECT
        em.marks_obtained,
        em.total_marks,
        e.name as exam_name,
        e.exam_date
      FROM exam_marks em
      JOIN exams e ON em.exam_id = e.id
      WHERE em.student_id = ?
      ORDER BY e.exam_date DESC
      LIMIT 5
    `, [student.id]);

    // Get recent announcements
    const [announcementsResult] = await query(`
      SELECT * FROM announcements
      WHERE (target_role IS NULL OR target_role = 'student')
        AND (target_batch_id IS NULL OR target_batch_id = ?)
        AND is_active = TRUE
        AND (expires_at IS NULL OR expires_at > NOW())
      ORDER BY created_at DESC
      LIMIT 5
    `, [student.batch_id]);

    res.json({
      success: true,
      data: {
        profile: student,
        attendance: attendanceResult.rows[0],
        upcomingFees: feesResult.rows,
        recentExams: examsResult.rows,
        announcements: announcementsResult.rows
      }
    });
  } catch (error) {
    console.error('Student dashboard error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to fetch dashboard data'
    });
  }
});

// Get student attendance
router.get('/attendance', async (req, res) => {
  try {
    const studentId = req.user.id;

    // Get student record
    const [studentResult] = await query(
      'SELECT id FROM students WHERE profile_id = ?',
      [studentId]
    );

    if (studentResult.rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'Student profile not found'
      });
    }

    const student = studentResult.rows[0];

    const { rows } = await query(`
      SELECT * FROM attendance
      WHERE student_id = ?
      ORDER BY date DESC
      LIMIT 50
    `, [student.id]);

    res.json({
      success: true,
      data: rows
    });
  } catch (error) {
    console.error('Attendance fetch error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to fetch attendance'
    });
  }
});

// Get student fees
router.get('/fees', async (req, res) => {
  try {
    const studentId = req.user.id;

    // Get student record
    const [studentResult] = await query(
      'SELECT id FROM students WHERE profile_id = ?',
      [studentId]
    );

    if (studentResult.rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'Student profile not found'
      });
    }

    const student = studentResult.rows[0];

    const { rows } = await query(`
      SELECT * FROM student_installments
      WHERE student_id = ?
      ORDER BY installment_number ASC
    `, [student.id]);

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

// Get student exam results
router.get('/exams', async (req, res) => {
  try {
    const studentId = req.user.id;

    // Get student record
    const [studentResult] = await query(
      'SELECT id FROM students WHERE profile_id = ?',
      [studentId]
    );

    if (studentResult.rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'Student profile not found'
      });
    }

    const student = studentResult.rows[0];

    const { rows } = await query(`
      SELECT
        em.*,
        e.name as exam_name,
        e.exam_date,
        e.max_marks,
        e.subject_id,
        s.name as subject_name
      FROM exam_marks em
      JOIN exams e ON em.exam_id = e.id
      LEFT JOIN subjects s ON e.subject_id = s.id
      WHERE em.student_id = ?
      ORDER BY e.exam_date DESC
    `, [student.id]);

    res.json({
      success: true,
      data: rows
    });
  } catch (error) {
    console.error('Exams fetch error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to fetch exam results'
    });
  }
});

// Get student recommendations
router.get('/recommendations', async (req, res) => {
  try {
    const studentResult = await query('SELECT id FROM students WHERE profile_id = ?', [req.user.id]);
    if (studentResult.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Student not found' });
    }

    const studentId = studentResult.rows[0].id;
    const { rows } = await query(`
      SELECT id, subject, chapter, reason, ai_generated_plan AS aiPlan, created_at, expires_at, was_helpful
      FROM study_recommendations
      WHERE student_id = ? AND (expires_at IS NULL OR expires_at > NOW())
      ORDER BY created_at DESC
    `, [studentId]);

    res.json({ success: true, data: rows });
  } catch (error) {
    console.error('Recommendations fetch error:', error);
    res.status(500).json({ success: false, message: 'Failed to fetch recommendations' });
  }
});

// Refresh recommendations for a student
router.post('/recommendations/refresh', async (req, res) => {
  try {
    const studentResult = await query('SELECT id FROM students WHERE profile_id = ?', [req.user.id]);
    if (studentResult.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Student not found' });
    }

    const studentId = studentResult.rows[0].id;
    await queueStudyRecommendations(studentId);

    res.json({ success: true, message: 'Study recommendation refresh queued' });
  } catch (error) {
    console.error('Recommendation refresh error:', error);
    res.status(500).json({ success: false, message: 'Failed to queue recommendation refresh' });
  }
});

// Get student notifications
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
    console.error('Notifications fetch error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to fetch notifications'
    });
  }
});

// Mark notification as read
router.put('/notifications/:id/read', async (req, res) => {
  try {
    const { id } = req.params;

    await query(
      'UPDATE notifications SET is_read = TRUE WHERE id = ? AND user_id = ?',
      [id, req.user.id]
    );

    res.json({
      success: true,
      message: 'Notification marked as read'
    });
  } catch (error) {
    console.error('Notification update error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to update notification'
    });
  }
});

// Get student quizzes
router.get('/quizzes', async (req, res) => {
  try {
    const studentId = req.user.id;

    // Get student record
    const [studentResult] = await query(
      'SELECT id, batch_id FROM students WHERE profile_id = ?',
      [studentId]
    );

    if (studentResult.rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'Student profile not found'
      });
    }

    const student = studentResult.rows[0];

    // Get available quizzes for student's batch
    const { rows } = await query(`
      SELECT
        q.*,
        CASE WHEN qa.id IS NOT NULL THEN TRUE ELSE FALSE END as attempted,
        qa.score,
        qa.completed_at
      FROM online_quizzes q
      LEFT JOIN online_quiz_attempts qa ON q.id = qa.quiz_id AND qa.student_id = ?
      WHERE q.batch_id = ? AND q.is_active = TRUE
        AND (q.start_time IS NULL OR q.start_time <= NOW())
        AND (q.end_time IS NULL OR q.end_time >= NOW())
      ORDER BY q.created_at DESC
    `, [student.id, student.batch_id]);

    res.json({
      success: true,
      data: rows
    });
  } catch (error) {
    console.error('Quizzes fetch error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to fetch quizzes'
    });
  }
});

// Get quiz questions
router.get('/quizzes/:quizId/questions', async (req, res) => {
  try {
    const { quizId } = req.params;
    const studentId = req.user.id;

    // Get student record
    const [studentResult] = await query(
      'SELECT id FROM students WHERE profile_id = ?',
      [studentId]
    );

    if (studentResult.rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'Student profile not found'
      });
    }

    const student = studentResult.rows[0];

    // Check if quiz is available for this student
    const [quizCheck] = await query(`
      SELECT q.* FROM online_quizzes q
      JOIN students s ON q.batch_id = s.batch_id
      WHERE q.id = ? AND s.id = ? AND q.is_active = TRUE
    `, [quizId, student.id]);

    if (quizCheck.rows.length === 0) {
      return res.status(403).json({
        success: false,
        message: 'Quiz not available for this student'
      });
    }

    // Check if already attempted
    const [attemptCheck] = await query(
      'SELECT id FROM online_quiz_attempts WHERE quiz_id = ? AND student_id = ?',
      [quizId, student.id]
    );

    if (attemptCheck.rows.length > 0) {
      return res.status(403).json({
        success: false,
        message: 'Quiz already attempted'
      });
    }

    // Get questions
    const { rows } = await query(`
      SELECT id, question, option_a, option_b, option_c, option_d, marks
      FROM online_quiz_questions
      WHERE quiz_id = ?
      ORDER BY id ASC
    `, [quizId]);

    res.json({
      success: true,
      data: rows
    });
  } catch (error) {
    console.error('Quiz questions fetch error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to fetch quiz questions'
    });
  }
});

// Submit quiz attempt
router.post('/quizzes/:quizId/submit', async (req, res) => {
  try {
    const { quizId } = req.params;
    const { answers } = req.body; // { questionId: 'A', ... }
    const studentId = req.user.id;

    // Get student record
    const [studentResult] = await query(
      'SELECT id FROM students WHERE profile_id = ?',
      [studentId]
    );

    if (studentResult.rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'Student profile not found'
      });
    }

    const student = studentResult.rows[0];

    // Check if already attempted
    const [attemptCheck] = await query(
      'SELECT id FROM online_quiz_attempts WHERE quiz_id = ? AND student_id = ?',
      [quizId, student.id]
    );

    if (attemptCheck.rows.length > 0) {
      return res.status(403).json({
        success: false,
        message: 'Quiz already attempted'
      });
    }

    // Calculate score
    let totalScore = 0;
    let totalMarks = 0;

    for (const [questionId, answer] of Object.entries(answers)) {
      const [questionResult] = await query(
        'SELECT correct_option, marks FROM online_quiz_questions WHERE id = ?',
        [questionId]
      );

      if (questionResult.rows.length > 0) {
        const question = questionResult.rows[0];
        totalMarks += question.marks;

        if (question.correct_option === answer) {
          totalScore += question.marks;
        }
      }
    }

    // Save attempt
    await query(
      'INSERT INTO online_quiz_attempts (quiz_id, student_id, score, total_marks, answers) VALUES (?, ?, ?, ?, ?)',
      [quizId, student.id, totalScore, totalMarks, JSON.stringify(answers)]
    );

    res.json({
      success: true,
      message: 'Quiz submitted successfully',
      data: {
        score: totalScore,
        totalMarks: totalMarks,
        percentage: totalMarks > 0 ? (totalScore / totalMarks) * 100 : 0
      }
    });
  } catch (error) {
    console.error('Quiz submission error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to submit quiz'
    });
  }
});

// Pay installment
router.post('/fees/pay/:installmentId', async (req, res) => {
  try {
    const { installmentId } = req.params;
    const studentId = req.user.id;

    // Get student record
    const [studentResult] = await query(
      'SELECT id FROM students WHERE profile_id = ?',
      [studentId]
    );

    if (studentResult.rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'Student profile not found'
      });
    }

    const student = studentResult.rows[0];

    // Update installment status
    const receiptNum = `TC-${Date.now().toString().slice(-8)}`;

    await query(
      'UPDATE student_installments SET status = ?, paid_date = ?, receipt_number = ? WHERE id = ? AND student_id = ?',
      ['paid', new Date().toISOString(), receiptNum, installmentId, student.id]
    );

    res.json({
      success: true,
      message: 'Payment successful',
      receiptNumber: receiptNum
    });
  } catch (error) {
    console.error('Payment error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to process payment'
    });
  }
});

module.exports = router;