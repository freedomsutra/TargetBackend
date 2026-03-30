const express = require('express');
const { query } = require('../config/database');
const { authenticateToken, requireRole } = require('../middleware/auth');

const router = express.Router();

// Apply authentication to all parent routes
router.use(authenticateToken);
router.use(requireRole('parent'));

// Get parent dashboard data
router.get('/dashboard', async (req, res) => {
  try {
    const parentId = req.user.id;

    // Get parent's children
    const { rows: children } = await query(`
      SELECT
        spr.student_id,
        spr.relationship_type,
        s.profile_id as student_profile_id,
        p.full_name as student_name,
        s.batch_id,
        b.name as batch_name,
        b.standard,
        b.medium
      FROM student_parent_relationships spr
      JOIN students s ON spr.student_id = s.id
      JOIN profiles p ON s.profile_id = p.id
      LEFT JOIN batches b ON s.batch_id = b.id
      WHERE spr.parent_id = ?
    `, [parentId]);

    // Get stats for each child
    const childrenWithStats = await Promise.all(
      children.map(async (child) => {
        // Recent attendance (last 30 days)
        const [attendanceResult] = await query(`
          SELECT
            COUNT(*) as total_classes,
            SUM(CASE WHEN status = 'present' THEN 1 ELSE 0 END) as present_count
          FROM attendance
          WHERE student_id = ? AND date >= DATE_SUB(CURRENT_DATE, INTERVAL 30 DAY)
        `, [child.student_id]);

        // Pending fees
        const [feesResult] = await query(`
          SELECT COUNT(*) as pending_count, SUM(amount) as pending_amount
          FROM student_installments
          WHERE student_id = ? AND status IN ('pending', 'overdue')
        `, [child.student_id]);

        // Recent exam results
        const [examResult] = await query(`
          SELECT AVG((marks_obtained/total_marks)*100) as avg_percentage
          FROM exam_marks em
          JOIN exams e ON em.exam_id = e.id
          WHERE em.student_id = ? AND e.exam_date >= DATE_SUB(CURRENT_DATE, INTERVAL 6 MONTH)
        `, [child.student_id]);

        return {
          ...child,
          attendance: attendanceResult.rows[0],
          fees: feesResult.rows[0],
          averageScore: examResult.rows[0].avg_percentage || 0
        };
      })
    );

    res.json({
      success: true,
      data: {
        children: childrenWithStats,
        totalChildren: childrenWithStats.length
      }
    });
  } catch (error) {
    console.error('Parent dashboard error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to fetch dashboard data'
    });
  }
});

// Get specific child's details
router.get('/children/:childId', async (req, res) => {
  try {
    const { childId } = req.params;
    const parentId = req.user.id;

    // Verify parent has access to this child
    const [accessCheck] = await query(`
      SELECT spr.student_id
      FROM student_parent_relationships spr
      WHERE spr.parent_id = ? AND spr.student_id = ?
    `, [parentId, childId]);

    if (accessCheck.rows.length === 0) {
      return res.status(403).json({
        success: false,
        message: 'Access denied to this child\'s information'
      });
    }

    // Get child details
    const [childResult] = await query(`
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
      WHERE s.id = ?
    `, [childId]);

    if (childResult.rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'Child not found'
      });
    }

    const child = childResult.rows[0];

    // Get recent attendance (last 30 days)
    const { rows: attendance } = await query(`
      SELECT * FROM attendance
      WHERE student_id = ?
      ORDER BY date DESC
      LIMIT 10
    `, [childId]);

    // Get recent exam results
    const { rows: exams } = await query(`
      SELECT
        em.marks_obtained,
        em.total_marks,
        em.remarks,
        e.name as exam_name,
        e.exam_date,
        e.max_marks
      FROM exam_marks em
      JOIN exams e ON em.exam_id = e.id
      WHERE em.student_id = ?
      ORDER BY e.exam_date DESC
      LIMIT 5
    `, [childId]);

    // Get fee status
    const { rows: fees } = await query(`
      SELECT * FROM student_installments
      WHERE student_id = ?
      ORDER BY installment_number ASC
    `, [childId]);

    res.json({
      success: true,
      data: {
        profile: child,
        attendance,
        exams,
        fees
      }
    });
  } catch (error) {
    console.error('Child details fetch error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to fetch child details'
    });
  }
});

// Get all children for parent
router.get('/children', async (req, res) => {
  try {
    const parentId = req.user.id;

    const { rows } = await query(`
      SELECT
        spr.student_id,
        spr.relationship_type,
        s.profile_id as student_profile_id,
        p.full_name as student_name,
        s.batch_id,
        b.name as batch_name,
        b.standard,
        b.medium
      FROM student_parent_relationships spr
      JOIN students s ON spr.student_id = s.id
      JOIN profiles p ON s.profile_id = p.id
      LEFT JOIN batches b ON s.batch_id = b.id
      WHERE spr.parent_id = ?
      ORDER BY p.full_name ASC
    `, [parentId]);

    res.json({
      success: true,
      data: rows
    });
  } catch (error) {
    console.error('Children fetch error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to fetch children'
    });
  }
});

// Get fee information for all children
router.get('/fees', async (req, res) => {
  try {
    const parentId = req.user.id;

    const { rows } = await query(`
      SELECT
        si.*,
        s.profile_id as student_profile_id,
        p.full_name as student_name,
        b.name as batch_name
      FROM student_installments si
      JOIN students s ON si.student_id = s.id
      JOIN profiles p ON s.profile_id = p.id
      LEFT JOIN batches b ON s.batch_id = b.id
      JOIN student_parent_relationships spr ON s.id = spr.student_id
      WHERE spr.parent_id = ?
      ORDER BY si.due_date ASC
    `, [parentId]);

    res.json({
      success: true,
      data: rows
    });
  } catch (error) {
    console.error('Parent fees fetch error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to fetch fee information'
    });
  }
});

// Get notifications for parent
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
    console.error('Parent notifications fetch error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to fetch notifications'
    });
  }
});

// Get announcements for parents
router.get('/announcements', async (req, res) => {
  try {
    const parentId = req.user.id;

    // Get announcements targeted at parents or all users
    // Also include announcements for children's batches
    const { rows } = await query(`
      SELECT DISTINCT a.* FROM announcements a
      LEFT JOIN student_parent_relationships spr ON 1=1
      LEFT JOIN students s ON spr.student_id = s.id
      WHERE a.is_active = TRUE
        AND (a.expires_at IS NULL OR a.expires_at > NOW())
        AND (
          a.target_role IS NULL
          OR a.target_role = 'parent'
          OR (a.target_role = 'student' AND s.id IS NOT NULL AND spr.parent_id = ?)
          OR (a.target_batch_id IS NOT NULL AND s.batch_id = a.target_batch_id AND spr.parent_id = ?)
        )
      ORDER BY a.created_at DESC
      LIMIT 20
    `, [parentId, parentId]);

    res.json({
      success: true,
      data: rows
    });
  } catch (error) {
    console.error('Parent announcements fetch error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to fetch announcements'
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
    console.error('Parent notification update error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to update notification'
    });
  }
});

module.exports = router;