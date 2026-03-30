const express = require('express');
const path = require('path');
const fs = require('fs');
const multer = require('multer');
const { query } = require('../config/database');
const { authenticateToken, requireRole } = require('../middleware/auth');
const settingsService = require('../services/settingsService');

const router = express.Router();

// Ensure upload directory exists
const rootUploadDir = path.resolve(process.cwd(), settingsService.getUploadDirectory());
const assignmentUploadDir = path.join(rootUploadDir, 'assignments');
if (!fs.existsSync(assignmentUploadDir)) {
  fs.mkdirSync(assignmentUploadDir, { recursive: true });
}

// Multer setup with dynamic limits from settings
const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, assignmentUploadDir),
  filename: (req, file, cb) => {
    const timestamp = Date.now();
    const safeName = file.originalname.replace(/[^a-zA-Z0-9.\-_]/g, '_');
    cb(null, `${timestamp}_${safeName}`);
  }
});

const upload = multer({
  storage,
  limits: {
    fileSize: settingsService.getMaxFileSizeBytes(),
  },
  fileFilter: (req, file, cb) => {
    const allowedExtensions = settingsService.getAllowedExtensions();
    const fileExt = path.extname(file.originalname).toLowerCase().slice(1);
    if (allowedExtensions.includes(fileExt)) {
      cb(null, true);
    } else {
      cb(new Error(`File type .${fileExt} not allowed. Allowed types: ${allowedExtensions.join(', ')}`));
    }
  }
});

router.use(authenticateToken);

// Teacher: Create assignment
router.post('/teacher/assignments', requireRole('teacher'), async (req, res) => {
  try {
    const { title, description, batchId, dueDate, maxScore, instructions } = req.body;
    const profileId = req.user.id;

    if (!title || !batchId) {
      return res.status(400).json({ success: false, message: 'title and batchId are required' });
    }

    // check teacher record
    const [teacherResult] = await query('SELECT id FROM teachers WHERE profile_id = ?', [profileId]);
    if (teacherResult.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Teacher not found' });
    }

    const teacher = teacherResult.rows[0];

    // verify batch access
    const [accessCheck] = await query(
      'SELECT 1 FROM teacher_batches WHERE teacher_id = ? AND batch_id = ?',
      [teacher.id, batchId]
    );

    if (accessCheck.rows.length === 0) {
      return res.status(403).json({ success: false, message: 'Access denied for this batch' });
    }

    const { rows } = await query(
      'INSERT INTO assignments (title, description, batch_id, teacher_id, due_date, max_score, instructions) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [title, description || null, batchId, teacher.id, dueDate || null, maxScore || 100, instructions || null]
    );

    const assignmentId = rows.insertId;

    const [newResult] = await query('SELECT * FROM assignments WHERE id = ?', [assignmentId]);

    res.status(201).json({ success: true, data: newResult.rows[0] });
  } catch (error) {
    console.error('Create assignment error:', error);
    res.status(500).json({ success: false, message: 'Failed to create assignment' });
  }
});

// Teacher: List assignments
router.get('/teacher/assignments', requireRole('teacher'), async (req, res) => {
  try {
    const profileId = req.user.id;
    const [teacherResult] = await query('SELECT id FROM teachers WHERE profile_id = ?', [profileId]);
    if (teacherResult.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Teacher not found' });
    }

    const teacher = teacherResult.rows[0];

    const { rows } = await query(
      `SELECT a.*, b.name AS batch_name
       FROM assignments a
       JOIN batches b ON a.batch_id = b.id
       WHERE a.teacher_id = ?
       ORDER BY a.due_date ASC, a.created_at DESC`,
      [teacher.id]
    );

    res.json({ success: true, data: rows });
  } catch (error) {
    console.error('List assignments error:', error);
    res.status(500).json({ success: false, message: 'Failed to fetch assignments' });
  }
});

// Teacher: Get submissions for assignment
router.get('/teacher/assignments/:assignmentId/submissions', requireRole('teacher'), async (req, res) => {
  try {
    const profileId = req.user.id;
    const { assignmentId } = req.params;

    const [teacherResult] = await query('SELECT id FROM teachers WHERE profile_id = ?', [profileId]);
    if (teacherResult.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Teacher not found' });
    }

    const [assignmentResult] = await query(
      'SELECT teacher_id FROM assignments WHERE id = ?', [assignmentId]
    );
    if (assignmentResult.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Assignment not found' });
    }

    if (assignmentResult.rows[0].teacher_id !== teacherResult.rows[0].id) {
      return res.status(403).json({ success: false, message: 'Unauthorized to view submissions' });
    }

    const { rows } = await query(
      `SELECT s.*, p.full_name AS student_name, p.email AS student_email
       FROM assignment_submissions s
       JOIN students st ON s.student_id = st.id
       JOIN profiles p ON st.profile_id = p.id
       WHERE s.assignment_id = ?
       ORDER BY s.submitted_at DESC`,
      [assignmentId]
    );

    res.json({ success: true, data: rows });
  } catch (error) {
    console.error('Get submissions error:', error);
    res.status(500).json({ success: false, message: 'Failed to fetch submissions' });
  }
});

// Teacher: Grade submission
router.put('/teacher/assignments/:assignmentId/submissions/:submissionId/grade', requireRole('teacher'), async (req, res) => {
  try {
    const profileId = req.user.id;
    const { assignmentId, submissionId } = req.params;
    const { score, feedback } = req.body;

    const [teacherResult] = await query('SELECT id FROM teachers WHERE profile_id = ?', [profileId]);
    if (teacherResult.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Teacher not found' });
    }

    const [assignmentResult] = await query('SELECT teacher_id FROM assignments WHERE id = ?', [assignmentId]);
    if (assignmentResult.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Assignment not found' });
    }

    if (assignmentResult.rows[0].teacher_id !== teacherResult.rows[0].id) {
      return res.status(403).json({ success: false, message: 'Unauthorized to grade this assignment' });
    }

    await query(
      `UPDATE assignment_submissions
       SET score = ?, feedback = ?, graded_at = NOW(), graded_by = ?, status = 'graded', updated_at = NOW()
       WHERE id = ? AND assignment_id = ?`,
      [score || 0, feedback || null, teacherResult.rows[0].id, submissionId, assignmentId]
    );

    const [result] = await query('SELECT * FROM assignment_submissions WHERE id = ?', [submissionId]);

    res.json({ success: true, data: result.rows[0] });
  } catch (error) {
    console.error('Grade submission error:', error);
    res.status(500).json({ success: false, message: 'Failed to grade submission' });
  }
});

// Student: List assignments for student batch
router.get('/student/assignments', requireRole('student'), async (req, res) => {
  try {
    const profileId = req.user.id;

    const [studentResult] = await query('SELECT id, batch_id FROM students WHERE profile_id = ?', [profileId]);
    if (studentResult.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Student not found' });
    }

    const student = studentResult.rows[0];

    const { rows } = await query(
      `SELECT a.*, b.name AS batch_name,
        (SELECT COUNT(*) FROM assignment_submissions s WHERE s.assignment_id = a.id AND s.student_id = ?) AS submitted
       FROM assignments a
       JOIN batches b ON a.batch_id = b.id
       WHERE a.batch_id = ? AND (a.due_date IS NULL OR a.due_date >= CURRENT_DATE)
       ORDER BY a.due_date ASC, a.created_at DESC`,
      [student.id, student.batch_id]
    );

    res.json({ success: true, data: rows });
  } catch (error) {
    console.error('Student assignments error:', error);
    res.status(500).json({ success: false, message: 'Failed to fetch assignments' });
  }
});

// Student: Submit assignment
router.post('/student/assignments/:assignmentId/submit', requireRole('student'), upload.single('file'), async (req, res) => {
  try {
    const profileId = req.user.id;
    const { assignmentId } = req.params;
    const { submissionText } = req.body;

    const [studentResult] = await query('SELECT id, batch_id FROM students WHERE profile_id = ?', [profileId]);
    if (studentResult.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Student not found' });
    }

    const student = studentResult.rows[0];
    const [assignmentResult] = await query('SELECT batch_id, due_date FROM assignments WHERE id = ?', [assignmentId]);
    if (assignmentResult.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Assignment not found' });
    }
    const assignment = assignmentResult.rows[0];

    if (assignment.batch_id !== student.batch_id) {
      return res.status(403).json({ success: false, message: 'This assignment is not part of your batch' });
    }

    const filePath = req.file ? path.join('assignments', req.file.filename) : null;
    const fileSizeKb = req.file ? Math.round(req.file.size / 1024) : null;
    const status = assignment.due_date && new Date(assignment.due_date) < new Date() ? 'late' : 'submitted';

    // Upsert submission (student may resubmit)
    await query(
      `INSERT INTO assignment_submissions (assignment_id, student_id, submission_text, file_path, file_size_kb, submitted_at, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, NOW(), ?, NOW(), NOW())
       ON DUPLICATE KEY UPDATE submission_text = VALUES(submission_text), file_path = VALUES(file_path), file_size_kb = VALUES(file_size_kb), submitted_at = NOW(), status = VALUES(status), updated_at = NOW()`,
      [assignmentId, student.id, submissionText || null, filePath, fileSizeKb, status]
    );

    const [savedResult] = await query('SELECT * FROM assignment_submissions WHERE assignment_id = ? AND student_id = ?', [assignmentId, student.id]);

    res.json({ success: true, data: savedResult.rows[0] });
  } catch (error) {
    console.error('Submit assignment error:', error);
    res.status(500).json({ success: false, message: 'Failed to submit assignment' });
  }
});

// Student: Get submission for assignment
router.get('/student/assignments/:assignmentId/submission', requireRole('student'), async (req, res) => {
  try {
    const profileId = req.user.id;
    const { assignmentId } = req.params;

    const [studentResult] = await query('SELECT id FROM students WHERE profile_id = ?', [profileId]);
    if (studentResult.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Student not found' });
    }

    const student = studentResult.rows[0];

    const { rows } = await query(
      'SELECT * FROM assignment_submissions WHERE assignment_id = ? AND student_id = ?',
      [assignmentId, student.id]
    );

    res.json({ success: true, data: rows.length > 0 ? rows[0] : null });
  } catch (error) {
    console.error('Get submission error:', error);
    res.status(500).json({ success: false, message: 'Failed to fetch submission' });
  }
});

module.exports = router;
