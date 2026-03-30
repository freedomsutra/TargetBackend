const express = require('express');
const { query } = require('../config/database');
const { authenticateToken, requireRole } = require('../middleware/auth');

const router = express.Router();

// All routes require authentication
router.use(authenticateToken);

async function isTeacherOfStudent(profileId, studentId) {
  const { rows } = await query(
    `SELECT 1 FROM teacher_batches tb
     JOIN teachers t ON tb.teacher_id = t.id
     WHERE t.profile_id = ?
       AND tb.batch_id = (SELECT batch_id FROM students WHERE id = ?)`,
    [profileId, studentId]
  );
  return rows.length > 0;
}

// Award points to student (idempotent by transaction_id)
router.post('/points/award', requireRole(['teacher', 'admin']), async (req, res) => {
  try {
    const awarder = req.user;
    const { studentId, points, reason, transactionId } = req.body;

    if (!studentId || !points || !reason) {
      return res.status(400).json({ success: false, message: 'studentId, points, and reason are required' });
    }

    if (awarder.role === 'teacher') {
      const isAuthorized = await isTeacherOfStudent(awarder.id, studentId);
      if (!isAuthorized) {
        return res.status(403).json({ success: false, message: 'Teacher not assigned to this student' });
      }
    }

    if (transactionId) {
      const { rows: existing } = await query(
        'SELECT id FROM student_points WHERE transaction_id = ? LIMIT 1',
        [transactionId]
      );

      if (existing.length > 0) {
        return res.status(200).json({ success: true, message: 'Point award already recorded', data: { id: existing[0].id } });
      }
    }

    const { rows } = await query(
      'INSERT INTO student_points (student_id, points, reason, transaction_id, created_at) VALUES (?, ?, ?, ?, NOW())',
      [studentId, points, reason, transactionId || null]
    );

    await query(
      'INSERT INTO notifications (user_id, title, message, type, reference_id, reference_type) VALUES (?, ?, ?, ?, ?, ?)',
      [
        (await query('SELECT profile_id FROM students WHERE id = ?', [studentId])).rows[0].profile_id,
        'Points Earned',
        `You earned ${points} points: ${reason}`,
        'points',
        studentId,
        'student_points'
      ]
    );

    res.status(201).json({ success: true, message: 'Points awarded', data: { id: rows.insertId } });
  } catch (error) {
    console.error('Award points error:', error);
    res.status(500).json({ success: false, message: 'Failed to award points' });
  }
});

// Get student points total + history
router.get('/students/:studentId/points', requireRole(['student', 'teacher', 'parent', 'admin']), async (req, res) => {
  try {
    const { studentId } = req.params;
    const requester = req.user;

    if (requester.role === 'student' && requester.id !== (await query('SELECT profile_id FROM students WHERE id = ?', [studentId])).rows[0].profile_id) {
      return res.status(403).json({ success: false, message: 'Access denied' });
    }

    if (requester.role === 'teacher') {
      const isAuthorized = await isTeacherOfStudent(requester.id, studentId);
      if (!isAuthorized) {
        return res.status(403).json({ success: false, message: 'Access denied' });
      }
    }

    if (requester.role === 'parent') {
      const { rows: isParent } = await query(
        'SELECT 1 FROM student_parent_relationships spr JOIN parents p ON spr.parent_id = p.id WHERE p.profile_id = ? AND spr.student_id = ?',
        [requester.id, studentId]
      );
      if (isParent.length === 0) {
        return res.status(403).json({ success: false, message: 'Access denied' });
      }
    }

    const { rows: totals } = await query(
      `SELECT COALESCE(SUM(points), 0) AS total_points FROM student_points WHERE student_id = ?`,
      [studentId]
    );

    const { rows: history } = await query(
      `SELECT id, points, reason, transaction_id, created_at FROM student_points WHERE student_id = ? ORDER BY created_at DESC`,
      [studentId]
    );

    res.json({
      success: true,
      data: {
        totalPoints: totals[0].total_points,
        history
      }
    });
  } catch (error) {
    console.error('Fetch student points error:', error);
    res.status(500).json({ success: false, message: 'Failed to fetch student points' });
  }
});

// Leaderboard for batch
router.get('/leaderboard/:batchId', requireRole(['teacher', 'admin']), async (req, res) => {
  try {
    const { batchId } = req.params;

    const leaderboardSql = `
      SELECT s.id AS student_id, p.full_name, COALESCE(SUM(sp.points), 0) AS total_points
      FROM students s
      JOIN profiles p ON s.profile_id = p.id
      LEFT JOIN student_points sp ON s.id = sp.student_id
      WHERE s.batch_id = ?
      GROUP BY s.id
      ORDER BY total_points DESC
      LIMIT 50
    `;

    const { rows } = await query(leaderboardSql, [batchId]);
    res.json({ success: true, data: rows });
  } catch (error) {
    console.error('Leaderboard fetch error:', error);
    res.status(500).json({ success: false, message: 'Failed to fetch leaderboard' });
  }
});

// Badge management
router.post('/badges', requireRole(['admin']), async (req, res) => {
  try {
    const { name, description, criteria, pointsValue = 10 } = req.body;
    if (!name || !description) {
      return res.status(400).json({ success: false, message: 'name and description are required' });
    }

    const { rows } = await query(
      'INSERT INTO badges (name, description, criteria, points_value, created_at) VALUES (?, ?, ?, ?, NOW())',
      [name, description, criteria || '', pointsValue]
    );

    res.status(201).json({ success: true, data: { badgeId: rows.insertId } });
  } catch (error) {
    console.error('Create badge error:', error);
    res.status(500).json({ success: false, message: 'Failed to create badge' });
  }
});

router.post('/badges/assign', requireRole(['teacher', 'admin']), async (req, res) => {
  try {
    const { studentId, badgeId } = req.body;
    if (!studentId || !badgeId) {
      return res.status(400).json({ success: false, message: 'studentId and badgeId are required' });
    }

    if (req.user.role === 'teacher') {
      const isAuthorized = await isTeacherOfStudent(req.user.id, studentId);
      if (!isAuthorized) {
        return res.status(403).json({ success: false, message: 'Teacher not assigned to this student' });
      }
    }

    const { rows: existing } = await query(
      'SELECT id FROM student_badges WHERE student_id = ? AND badge_id = ? LIMIT 1',
      [studentId, badgeId]
    );

    if (existing.length > 0) {
      return res.status(200).json({ success: true, message: 'Badge already assigned', data: existing[0] });
    }

    const { rows } = await query(
      'INSERT INTO student_badges (student_id, badge_id, earned_at) VALUES (?, ?, NOW())',
      [studentId, badgeId]
    );

    res.status(201).json({ success: true, message: 'Badge assigned', data: { id: rows.insertId } });
  } catch (error) {
    console.error('Assign badge error:', error);
    res.status(500).json({ success: false, message: 'Failed to assign badge' });
  }
});

router.get('/students/:studentId/badges', requireRole(['student', 'teacher', 'parent', 'admin']), async (req, res) => {
  try {
    const { studentId } = req.params;

    const { rows: badges } = await query(
      `SELECT sb.id, b.name, b.description, b.points_value, sb.earned_at
       FROM student_badges sb
       JOIN badges b ON sb.badge_id = b.id
       WHERE sb.student_id = ?
       ORDER BY sb.earned_at DESC`,
      [studentId]
    );

    res.json({ success: true, data: badges });
  } catch (error) {
    console.error('Fetch student badges error:', error);
    res.status(500).json({ success: false, message: 'Failed to fetch badges' });
  }
});

module.exports = router;
