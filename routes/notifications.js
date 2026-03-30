const express = require('express');
const router = express.Router();
const db = require('../config/database');
const notificationService = require('../services/notificationService');
const { authenticateToken, requireRole } = require('../middleware/auth');

// Get user notification preferences
router.get('/preferences', authenticateToken, async (req, res) => {
    try {
        const userId = req.user.id;

        const [preferences] = await db.query(`
            SELECT notification_type, sms_enabled, email_enabled
            FROM notification_preferences
            WHERE user_id = ?
            ORDER BY notification_type
        `, [userId]);

        // Return default preferences if none set
        const defaultPrefs = {
            assignment_due: { sms_enabled: true, email_enabled: false },
            fee_reminder: { sms_enabled: true, email_enabled: false },
            exam_result: { sms_enabled: true, email_enabled: false },
            quiz_published: { sms_enabled: true, email_enabled: false },
            late_fee: { sms_enabled: true, email_enabled: false },
            schedule_change: { sms_enabled: true, email_enabled: false }
        };

        // Merge with user preferences
        const userPrefs = {};
        preferences.forEach(pref => {
            userPrefs[pref.notification_type] = {
                sms_enabled: pref.sms_enabled,
                email_enabled: pref.email_enabled
            };
        });

        const mergedPrefs = { ...defaultPrefs, ...userPrefs };

        res.json({
            success: true,
            data: mergedPrefs
        });
    } catch (error) {
        console.error('Error fetching notification preferences:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to fetch notification preferences'
        });
    }
});

// Update user notification preferences
router.post('/preferences', authenticateToken, async (req, res) => {
    try {
        const userId = req.user.id;
        const { preferences } = req.body;

        if (!preferences || typeof preferences !== 'object') {
            return res.status(400).json({
                success: false,
                message: 'Preferences object is required'
            });
        }

        // Start transaction
        const connection = await db.getConnection();
        await connection.beginTransaction();

        try {
            // Delete existing preferences
            await connection.query(
                'DELETE FROM notification_preferences WHERE user_id = ?',
                [userId]
            );

            // Insert new preferences
            const values = [];
            for (const [type, pref] of Object.entries(preferences)) {
                if (pref && typeof pref === 'object') {
                    values.push([
                        userId,
                        type,
                        pref.sms_enabled ? 1 : 0,
                        pref.email_enabled ? 1 : 0
                    ]);
                }
            }

            if (values.length > 0) {
                await connection.query(`
                    INSERT INTO notification_preferences
                    (user_id, notification_type, sms_enabled, email_enabled)
                    VALUES ?
                `, [values]);
            }

            await connection.commit();

            res.json({
                success: true,
                message: 'Notification preferences updated successfully'
            });
        } catch (error) {
            await connection.rollback();
            throw error;
        } finally {
            connection.release();
        }
    } catch (error) {
        console.error('Error updating notification preferences:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to update notification preferences'
        });
    }
});

// Get user notifications
router.get('/', authenticateToken, async (req, res) => {
    try {
        const userId = req.user.id;
        const { page = 1, limit = 20, offset, unread_only } = req.query;
        let finalOffset = offset ? parseInt(offset) : (page - 1) * limit;

        const [notifications] = await db.query(`
            SELECT id, type, title, message, delivery_method, status, sent_at, created_at
            FROM notifications
            WHERE user_id = ?
            ${unread_only === 'true' ? 'AND is_read = FALSE' : ''}
            ORDER BY created_at DESC
            LIMIT ? OFFSET ?
        `, [userId, parseInt(limit), finalOffset]);

        const [total] = await db.query(`
            SELECT COUNT(*) as count FROM notifications WHERE user_id = ?
            ${unread_only === 'true' ? 'AND is_read = FALSE' : ''}
        `, [userId]);

        const [unread] = await db.query(`
            SELECT COUNT(*) as count FROM notifications WHERE user_id = ? AND is_read = FALSE
        `, [userId]);

        res.json({
            success: true,
            data: notifications,
            unread_count: unread[0].count,
            pagination: {
                page: parseInt(page),
                limit: parseInt(limit),
                total: total[0].count,
                pages: Math.ceil(total[0].count / limit)
            }
        });
    } catch (error) {
        console.error('Error fetching notifications:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to fetch notifications'
        });
    }
});

// Send manual notification (Admin only)
router.post('/send', authenticateToken, requireRole(['admin']), async (req, res) => {
    try {
        const { userIds, type, title, message, deliveryMethod = 'sms' } = req.body;

        if (!userIds || !Array.isArray(userIds) || userIds.length === 0) {
            return res.status(400).json({
                success: false,
                message: 'userIds array is required'
            });
        }

        if (!title || !message) {
            return res.status(400).json({
                success: false,
                message: 'Title and message are required'
            });
        }

        // Get user details
        const [users] = await db.query(`
            SELECT id, phone, email, first_name, last_name
            FROM profiles
            WHERE id IN (?) AND status = 'active'
        `, [userIds]);

        const results = [];

        for (const user of users) {
            try {
                // Send notification based on delivery method
                let sendResult;
                if (deliveryMethod === 'sms' && user.phone) {
                    sendResult = await notificationService.sendSMS(
                        user.phone,
                        message,
                        { type, userId: user.id }
                    );
                } else if (deliveryMethod === 'email' && user.email) {
                    sendResult = await notificationService.sendEmail(
                        user.email,
                        title,
                        `<p>${message}</p>`,
                        { type, userId: user.id }
                    );
                }

                // Log notification in database
                await db.query(`
                    INSERT INTO notifications
                    (user_id, type, title, message, delivery_method, status, sent_at)
                    VALUES (?, ?, ?, ?, ?, ?, NOW())
                `, [
                    user.id,
                    type,
                    title,
                    message,
                    deliveryMethod,
                    sendResult?.success ? 'sent' : 'failed'
                ]);

                results.push({
                    userId: user.id,
                    userName: `${user.first_name} ${user.last_name}`,
                    method: deliveryMethod,
                    success: sendResult?.success || false,
                    error: sendResult?.error
                });
            } catch (error) {
                results.push({
                    userId: user.id,
                    userName: `${user.first_name} ${user.last_name}`,
                    method: deliveryMethod,
                    success: false,
                    error: error.message
                });
            }
        }

        const successCount = results.filter(r => r.success).length;

        res.json({
            success: true,
            message: `Sent ${successCount}/${results.length} notifications successfully`,
            results
        });
    } catch (error) {
        console.error('Error sending notifications:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to send notifications'
        });
    }
});

// Get notification statistics (Admin only)
router.get('/stats', authenticateToken, requireRole(['admin']), async (req, res) => {
    try {
        const [stats] = await db.query(`
            SELECT
                delivery_method,
                status,
                COUNT(*) as count
            FROM notifications
            WHERE created_at >= DATE_SUB(NOW(), INTERVAL 30 DAY)
            GROUP BY delivery_method, status
        `);

        const statsObj = {
            sms: { sent: 0, failed: 0, pending: 0 },
            email: { sent: 0, failed: 0, pending: 0 }
        };

        stats.forEach(stat => {
            if (statsObj[stat.delivery_method]) {
                statsObj[stat.delivery_method][stat.status] = stat.count;
            }
        });

        res.json({
            success: true,
            stats: statsObj,
            period: 'last 30 days'
        });
    } catch (error) {
        console.error('Error fetching notification stats:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to fetch notification statistics'
        });
    }
});

// Get notification templates (Admin only)
router.get('/templates/list', authenticateToken, requireRole(['admin']), async (req, res) => {
    try {
        const [templates] = await db.query(`
            SELECT id, name, display_name, sms_template, email_subject, email_template, trigger_event, is_active
            FROM notification_templates
            WHERE is_active = 1
            ORDER BY display_name
        `);

        res.json({
            success: true,
            data: templates
        });
    } catch (error) {
        console.error('Error fetching notification templates:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to fetch notification templates'
        });
    }
});

// Send test notification (Admin only)
router.post('/send-test', authenticateToken, requireRole(['admin']), async (req, res) => {
    try {
        const { target_user_id, type, template_name, template_data = {} } = req.body;

        if (!target_user_id || !template_name) {
            return res.status(400).json({
                success: false,
                message: 'target_user_id and template_name are required'
            });
        }

        // Get template
        const [templates] = await db.query(`
            SELECT * FROM notification_templates WHERE name = ? AND is_active = 1
        `, [template_name]);

        if (templates.length === 0) {
            return res.status(404).json({
                success: false,
                message: 'Template not found'
            });
        }

        const template = templates[0];

        // Get user details
        const [users] = await db.query(`
            SELECT id, phone, email, first_name, last_name
            FROM profiles
            WHERE id = ?
        `, [target_user_id]);

        if (users.length === 0) {
            return res.status(404).json({
                success: false,
                message: 'User not found'
            });
        }

        const user = users[0];

        // Replace template variables
        const replaceVars = (text) => {
            return text
                .replace(/{student_name}/g, user.first_name || 'Student')
                .replace(/{user_name}/g, user.first_name || 'User');
        };

        const smsMessage = replaceVars(template.sms_template);
        const emailSubject = replaceVars(template.email_subject);
        const emailHtml = replaceVars(template.email_template);

        // Send notification
        const results = [];

        if (type === 'sms' || type === 'both') {
            const smsResult = await notificationService.sendSMS(
                user.phone,
                smsMessage,
                { type: 'test', userId: user.id }
            );
            results.push({ method: 'sms', ...smsResult });
        }

        if (type === 'email' || type === 'both') {
            const emailResult = await notificationService.sendEmail(
                user.email,
                emailSubject,
                emailHtml,
                { type: 'test', userId: user.id }
            );
            results.push({ method: 'email', ...emailResult });
        }

        // Log notifications
        for (const result of results) {
            await db.query(`
                INSERT INTO notifications
                (user_id, type, title, message, delivery_method, status, sent_at)
                VALUES (?, ?, ?, ?, ?, ?, NOW())
            `, [
                user.id,
                'test',
                template.display_name,
                result.method === 'sms' ? smsMessage : emailSubject,
                result.method,
                result.success ? 'sent' : 'failed'
            ]);
        }

        res.json({
            success: true,
            message: 'Test notification sent',
            results
        });
    } catch (error) {
        console.error('Error sending test notification:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to send test notification'
        });
    }
});

module.exports = router;