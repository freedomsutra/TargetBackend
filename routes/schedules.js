const express = require('express');
const { body, validationResult } = require('express-validator');
const { query } = require('../config/database');
const { authenticateToken, requireRole } = require('../middleware/auth');

const router = express.Router();

// Input validation rules
const scheduleValidation = [
    body('batch_id').isInt().withMessage('Valid batch ID required'),
    body('subject_id').isInt().withMessage('Valid subject ID required'),
    body('teacher_id').isInt().withMessage('Valid teacher ID required'),
    body('schedule_date').isISO8601().withMessage('Valid date required'),
    body('start_time').matches(/^([01]?[0-9]|2[0-3]):[0-5][0-9]$/).withMessage('Valid start time required (HH:MM)'),
    body('end_time').matches(/^([01]?[0-9]|2[0-3]):[0-5][0-9]$/).withMessage('Valid end time required (HH:MM)'),
];

// Check for scheduling conflicts
function getDayOfWeek(scheduleDate) {
    // Use UTC-built date to avoid local timezone and DST variations
    const [year, month, day] = scheduleDate.split('-').map(Number);
    const date = new Date(Date.UTC(year, month - 1, day));
    return date.toLocaleString('en-US', { timeZone: 'UTC', weekday: 'long' }).toLowerCase();
}

async function checkScheduleConflicts(batchId, teacherId, scheduleDate, startTime, endTime, excludeScheduleId = null) {
    const conflicts = {
        teacher_conflicts: [],
        batch_conflicts: [],
        availability_conflicts: []
    };

    // Check teacher conflicts (same teacher, overlapping time)
    let teacherQuery = `
        SELECT cs.*, b.name as batch_name, s.name as subject_name
        FROM class_schedule cs
        JOIN batches b ON cs.batch_id = b.id
        JOIN subjects s ON cs.subject_id = s.id
        WHERE cs.teacher_id = ?
        AND cs.schedule_date = ?
        AND cs.status != 'cancelled'
        AND (
            (cs.start_time <= ? AND cs.end_time > ?) OR
            (cs.start_time < ? AND cs.end_time >= ?) OR
            (cs.start_time >= ? AND cs.end_time <= ?)
        )
    `;
    const teacherParams = [teacherId, scheduleDate, startTime, startTime, endTime, endTime, startTime, endTime];

    if (excludeScheduleId) {
        teacherQuery += ' AND cs.id != ?';
        teacherParams.push(excludeScheduleId);
    }

    const teacherConflicts = await query(teacherQuery, teacherParams);
    conflicts.teacher_conflicts = teacherConflicts.rows || teacherConflicts;

    // Check batch conflicts (same batch, overlapping time)
    let batchQuery = `
        SELECT cs.*, t.profile_id, p.full_name as teacher_name, s.name as subject_name
        FROM class_schedule cs
        JOIN teachers t ON cs.teacher_id = t.id
        JOIN profiles p ON t.profile_id = p.id
        JOIN subjects s ON cs.subject_id = s.id
        WHERE cs.batch_id = ?
        AND cs.schedule_date = ?
        AND cs.status != 'cancelled'
        AND (
            (cs.start_time <= ? AND cs.end_time > ?) OR
            (cs.start_time < ? AND cs.end_time >= ?) OR
            (cs.start_time >= ? AND cs.end_time <= ?)
        )
    `;
    const batchParams = [batchId, scheduleDate, startTime, startTime, endTime, endTime, startTime, endTime];

    if (excludeScheduleId) {
        batchQuery += ' AND cs.id != ?';
        batchParams.push(excludeScheduleId);
    }

    const batchConflicts = await query(batchQuery, batchParams);
    conflicts.batch_conflicts = batchConflicts.rows || batchConflicts;

    // Check teacher availability using UTC-safe day extraction
    const dayOfWeek = getDayOfWeek(scheduleDate);
    const availabilityQuery = `
        SELECT * FROM teacher_availability
        WHERE teacher_id = ?
        AND day_of_week = ?
        AND is_available = true
        AND (
            (start_time <= ? AND end_time > ?) OR
            (start_time < ? AND end_time >= ?) OR
            (start_time >= ? AND end_time <= ?)
        )
    `;
    const availabilityParams = [teacherId, dayOfWeek, startTime, startTime, endTime, endTime, startTime, endTime];
    const availability = await query(availabilityQuery, availabilityParams);

    if ((availability.rows || availability).length === 0) {
        conflicts.availability_conflicts.push({
            message: `Teacher is not available on ${dayOfWeek} during ${startTime} - ${endTime}`
        });
    }

    return conflicts;
}

// GET /api/schedules - List schedules with filters
router.get('/', authenticateToken, async (req, res) => {
    try {
        const {
            batch_id,
            teacher_id,
            date_from,
            date_to,
            status = 'scheduled',
            limit = 50,
            offset = 0
        } = req.query;

        let whereConditions = ['cs.status = ?'];
        let params = [status];

        if (batch_id) {
            whereConditions.push('cs.batch_id = ?');
            params.push(batch_id);
        }

        if (teacher_id) {
            whereConditions.push('cs.teacher_id = ?');
            params.push(teacher_id);
        }

        if (date_from) {
            whereConditions.push('cs.schedule_date >= ?');
            params.push(date_from);
        }

        if (date_to) {
            whereConditions.push('cs.schedule_date <= ?');
            params.push(date_to);
        }

        // Role-based access control
        if (req.user.role === 'student') {
            // Students can only see their batch schedules
            const studentQuery = await query('SELECT batch_id FROM students WHERE profile_id = ?', [req.user.id]);
            if (studentQuery.rows && studentQuery.rows.length > 0) {
                whereConditions.push('cs.batch_id = ?');
                params.push(studentQuery.rows[0].batch_id);
            }
        } else if (req.user.role === 'teacher') {
            // Teachers can see their own schedules
            const teacherQuery = await query('SELECT id FROM teachers WHERE profile_id = ?', [req.user.id]);
            if (teacherQuery.rows && teacherQuery.rows.length > 0) {
                whereConditions.push('cs.teacher_id = ?');
                params.push(teacherQuery.rows[0].id);
            }
        } else if (req.user.role === 'parent') {
            // Parents can see their children's batch schedules
            const parentQuery = await query(`
                SELECT DISTINCT s.batch_id
                FROM parents p
                JOIN student_parent_relationships spr ON p.id = spr.parent_id
                JOIN students s ON spr.student_id = s.id
                WHERE p.profile_id = ?
            `, [req.user.id]);

            if (parentQuery.rows && parentQuery.rows.length > 0) {
                const batchIds = parentQuery.rows.map(row => row.batch_id);
                whereConditions.push(`cs.batch_id IN (${batchIds.map(() => '?').join(',')})`);
                params.push(...batchIds);
            }
        }

        const schedulesQuery = `
            SELECT
                cs.*,
                b.name as batch_name,
                s.name as subject_name,
                t.profile_id as teacher_profile_id,
                p.full_name as teacher_name,
                creator.full_name as created_by_name
            FROM class_schedule cs
            JOIN batches b ON cs.batch_id = b.id
            JOIN subjects s ON cs.subject_id = s.id
            JOIN teachers t ON cs.teacher_id = t.id
            JOIN profiles p ON t.profile_id = p.id
            LEFT JOIN profiles creator ON cs.created_by = creator.id
            WHERE ${whereConditions.join(' AND ')}
            ORDER BY cs.schedule_date, cs.start_time
            LIMIT ? OFFSET ?
        `;

        params.push(parseInt(limit), parseInt(offset));

        const schedules = await query(schedulesQuery, params);

        // Get total count
        const countQuery = `
            SELECT COUNT(*) as total
            FROM class_schedule cs
            WHERE ${whereConditions.join(' AND ')}
        `;
        const countParams = params.slice(0, -2); // Remove limit and offset
        const countResult = await query(countQuery, countParams);

        res.json({
            success: true,
            data: schedules.rows || schedules,
            pagination: {
                total: (countResult.rows || countResult)[0].total,
                limit: parseInt(limit),
                offset: parseInt(offset)
            }
        });
    } catch (error) {
        console.error('Get schedules error:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to fetch schedules'
        });
    }
});

// POST /api/schedules - Create new schedule
router.post('/', authenticateToken, requireRole(['admin', 'teacher']), scheduleValidation, async (req, res) => {
    try {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return res.status(400).json({
                success: false,
                message: 'Validation failed',
                errors: errors.array()
            });
        }

        const {
            batch_id,
            subject_id,
            teacher_id,
            schedule_date,
            start_time,
            end_time,
            room_number
        } = req.body;

        // Check for conflicts
        const conflicts = await checkScheduleConflicts(batch_id, teacher_id, schedule_date, start_time, end_time);

        if (conflicts.teacher_conflicts.length > 0 || conflicts.batch_conflicts.length > 0 || conflicts.availability_conflicts.length > 0) {
            return res.status(409).json({
                success: false,
                message: 'Schedule conflicts detected',
                conflicts
            });
        }

        // Create schedule
        const insertQuery = `
            INSERT INTO class_schedule
            (batch_id, subject_id, teacher_id, schedule_date, start_time, end_time, room_number, created_by)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `;

        const result = await query(insertQuery, [
            batch_id, subject_id, teacher_id, schedule_date, start_time, end_time, room_number, req.user.id
        ]);

        res.status(201).json({
            success: true,
            message: 'Schedule created successfully',
            data: {
                id: result.insertId,
                batch_id, subject_id, teacher_id, schedule_date, start_time, end_time, room_number
            }
        });
    } catch (error) {
        console.error('Create schedule error:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to create schedule'
        });
    }
});

// PUT /api/schedules/:id - Update schedule
router.put('/:id', authenticateToken, requireRole(['admin', 'teacher']), scheduleValidation, async (req, res) => {
    try {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return res.status(400).json({
                success: false,
                message: 'Validation failed',
                errors: errors.array()
            });
        }

        const scheduleId = req.params.id;
        const {
            batch_id,
            subject_id,
            teacher_id,
            schedule_date,
            start_time,
            end_time,
            room_number
        } = req.body;

        // Check if schedule exists
        const existingSchedule = await query('SELECT * FROM class_schedule WHERE id = ?', [scheduleId]);
        if ((existingSchedule.rows || existingSchedule).length === 0) {
            return res.status(404).json({
                success: false,
                message: 'Schedule not found'
            });
        }

        // Check for conflicts (exclude current schedule)
        const conflicts = await checkScheduleConflicts(batch_id, teacher_id, schedule_date, start_time, end_time, scheduleId);

        if (conflicts.teacher_conflicts.length > 0 || conflicts.batch_conflicts.length > 0 || conflicts.availability_conflicts.length > 0) {
            return res.status(409).json({
                success: false,
                message: 'Schedule conflicts detected',
                conflicts
            });
        }

        // Update schedule
        await query(`
            UPDATE class_schedule
            SET batch_id = ?, subject_id = ?, teacher_id = ?, schedule_date = ?,
                start_time = ?, end_time = ?, room_number = ?, updated_at = CURRENT_TIMESTAMP
            WHERE id = ?
        `, [batch_id, subject_id, teacher_id, schedule_date, start_time, end_time, room_number, scheduleId]);

        res.json({
            success: true,
            message: 'Schedule updated successfully'
        });
    } catch (error) {
        console.error('Update schedule error:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to update schedule'
        });
    }
});

// DELETE /api/schedules/:id - Cancel schedule
router.delete('/:id', authenticateToken, requireRole(['admin', 'teacher']), async (req, res) => {
    try {
        const scheduleId = req.params.id;
        const { cancellation_reason } = req.body;

        // Check if schedule exists
        const existingSchedule = await query('SELECT * FROM class_schedule WHERE id = ?', [scheduleId]);
        if ((existingSchedule.rows || existingSchedule).length === 0) {
            return res.status(404).json({
                success: false,
                message: 'Schedule not found'
            });
        }

        // Cancel schedule (soft delete)
        await query(`
            UPDATE class_schedule
            SET status = 'cancelled', cancellation_reason = ?, updated_at = CURRENT_TIMESTAMP
            WHERE id = ?
        `, [cancellation_reason, scheduleId]);

        res.json({
            success: true,
            message: 'Schedule cancelled successfully'
        });
    } catch (error) {
        console.error('Cancel schedule error:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to cancel schedule'
        });
    }
});

// POST /api/schedules/check-conflicts - Check conflicts without creating
router.post('/check-conflicts', authenticateToken, requireRole(['admin', 'teacher']), async (req, res) => {
    try {
        const {
            batch_id,
            teacher_id,
            schedule_date,
            start_time,
            end_time,
            exclude_schedule_id
        } = req.body;

        const conflicts = await checkScheduleConflicts(batch_id, teacher_id, schedule_date, start_time, end_time, exclude_schedule_id);

        res.json({
            success: true,
            conflicts,
            has_conflicts: conflicts.teacher_conflicts.length > 0 || conflicts.batch_conflicts.length > 0 || conflicts.availability_conflicts.length > 0
        });
    } catch (error) {
        console.error('Check conflicts error:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to check conflicts'
        });
    }
});

// GET /api/schedules/reports/teacher-utilization - Admin teacher utilization report
router.get('/reports/teacher-utilization', authenticateToken, requireRole(['admin']), async (req, res) => {
    try {
        const { date_from, date_to } = req.query;

        let whereClauses = ["cs.status = 'scheduled'"];
        const params = [];

        if (date_from) {
            whereClauses.push('cs.schedule_date >= ?');
            params.push(date_from);
        }
        if (date_to) {
            whereClauses.push('cs.schedule_date <= ?');
            params.push(date_to);
        }

        const reportQuery = `
            SELECT
                t.id AS teacher_id,
                p.full_name AS teacher_name,
                COUNT(cs.id) AS session_count,
                SUM(TIMESTAMPDIFF(MINUTE, CONCAT(cs.schedule_date, ' ', cs.start_time), CONCAT(cs.schedule_date, ' ', cs.end_time))) AS total_minutes,
                ROUND(SUM(TIMESTAMPDIFF(MINUTE, CONCAT(cs.schedule_date, ' ', cs.start_time), CONCAT(cs.schedule_date, ' ', cs.end_time))) / 60, 2) AS total_hours
            FROM class_schedule cs
            JOIN teachers t ON cs.teacher_id = t.id
            JOIN profiles p ON t.profile_id = p.id
            WHERE ${whereClauses.join(' AND ')}
            GROUP BY t.id, p.full_name
            ORDER BY total_minutes DESC
        `;

        const result = await query(reportQuery, params);

        res.json({
            success: true,
            data: result.rows || result
        });
    } catch (error) {
        console.error('Teacher utilization report error:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to generate teacher utilization report'
        });
    }
});

// GET /api/schedules/availability/:teacherId - Get teacher availability
router.get('/availability/:teacherId', authenticateToken, async (req, res) => {
    try {
        const teacherId = req.params.teacherId;

        const availability = await query(
            'SELECT * FROM teacher_availability WHERE teacher_id = ? ORDER BY day_of_week, start_time',
            [teacherId]
        );

        res.json({
            success: true,
            data: availability.rows || availability
        });
    } catch (error) {
        console.error('Get availability error:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to fetch availability'
        });
    }
});

// POST /api/schedules/availability - Set teacher availability
router.post('/availability', authenticateToken, requireRole(['admin', 'teacher']), async (req, res) => {
    try {
        const { teacher_id, day_of_week, start_time, end_time, is_available = true } = req.body;

        // Check if teacher exists
        const teacherCheck = await query('SELECT id FROM teachers WHERE id = ?', [teacher_id]);
        if ((teacherCheck.rows || teacherCheck).length === 0) {
            return res.status(404).json({
                success: false,
                message: 'Teacher not found'
            });
        }

        // Insert or update availability
        await query(`
            INSERT INTO teacher_availability (teacher_id, day_of_week, start_time, end_time, is_available)
            VALUES (?, ?, ?, ?, ?)
            ON DUPLICATE KEY UPDATE
            is_available = VALUES(is_available),
            updated_at = CURRENT_TIMESTAMP
        `, [teacher_id, day_of_week, start_time, end_time, is_available]);

        res.json({
            success: true,
            message: 'Availability updated successfully'
        });
    } catch (error) {
        console.error('Set availability error:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to update availability'
        });
    }
});

// DELETE /api/schedules/availability/:availabilityId - Remove availability slot
router.delete('/availability/:availabilityId', authenticateToken, requireRole(['admin', 'teacher']), async (req, res) => {
    try {
        const availabilityId = req.params.availabilityId;

        await query('DELETE FROM teacher_availability WHERE id = ?', [availabilityId]);

        res.json({
            success: true,
            message: 'Availability removed successfully'
        });
    } catch (error) {
        console.error('Remove availability error:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to remove availability'
        });
    }
});

module.exports = router;
module.exports.checkScheduleConflicts = checkScheduleConflicts;
module.exports.getDayOfWeek = getDayOfWeek;