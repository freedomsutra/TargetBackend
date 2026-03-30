const express = require('express');
const { query } = require('../config/database');
const { authenticateToken, requireRole } = require('../middleware/auth');
const { sendSms, sendWhatsapp } = require('../services/twilioProvider');

const router = express.Router();

// All messaging routes require auth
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

async function isParentOfStudent(profileId, studentId) {
  const { rows } = await query(
    `SELECT 1 FROM student_parent_relationships spr
     JOIN parents p ON spr.parent_id = p.id
     WHERE p.profile_id = ?
       AND spr.student_id = ?`,
    [profileId, studentId]
  );
  return rows.length > 0;
}

async function isConversationParticipant(profileId, conversationId) {
  const { rows } = await query(
    `SELECT 1 FROM conversations c
     LEFT JOIN teachers t ON c.teacher_id = t.id
     LEFT JOIN parents p ON c.parent_id = p.id
     WHERE c.id = ?
       AND (t.profile_id = ? OR p.profile_id = ?)`,
    [conversationId, profileId, profileId]
  );
  return rows.length > 0;
}

// Get conversations for teacher/parent
router.get('/conversations', requireRole(['teacher', 'parent']), async (req, res) => {
  try {
    const profileId = req.user.id;
    const role = req.user.role;

    let sql;
    let params = [profileId];

    if (role === 'teacher') {
      sql = `
        SELECT c.*, s.profile_id AS student_profile_id, sp.full_name AS student_name,
               p.profile_id AS parent_profile_id, pp.full_name AS parent_name
        FROM conversations c
        JOIN students s ON c.student_id = s.id
        JOIN profiles sp ON s.profile_id = sp.id
        JOIN parents p ON c.parent_id = p.id
        JOIN profiles pp ON p.profile_id = pp.id
        WHERE c.teacher_id = (SELECT id FROM teachers WHERE profile_id = ?)
        ORDER BY c.last_message_at DESC
      `;
    } else {
      sql = `
        SELECT c.*, s.profile_id AS student_profile_id, sp.full_name AS student_name,
               t.profile_id AS teacher_profile_id, tp.full_name AS teacher_name
        FROM conversations c
        JOIN students s ON c.student_id = s.id
        JOIN profiles sp ON s.profile_id = sp.id
        JOIN teachers t ON c.teacher_id = t.id
        JOIN profiles tp ON t.profile_id = tp.id
        WHERE c.parent_id = (SELECT id FROM parents WHERE profile_id = ?)
        ORDER BY c.last_message_at DESC
      `;
    }

    const { rows } = await query(sql, params);
    return res.json({ success: true, data: rows });
  } catch (error) {
    console.error('Conversations fetch error:', error);
    return res.status(500).json({ success: false, message: 'Failed to fetch conversations' });
  }
});

// Get messages in a conversation
router.get('/conversations/:id/messages', requireRole(['teacher', 'parent']), async (req, res) => {
  try {
    const conversationId = req.params.id;
    const profileId = req.user.id;

    const participant = await isConversationParticipant(profileId, conversationId);
    if (!participant) {
      return res.status(403).json({ success: false, message: 'Access denied to this conversation' });
    }

    const { rows } = await query(`
      SELECT m.*, p.full_name AS sender_name
      FROM messages m
      LEFT JOIN profiles p ON m.sender_profile_id = p.id
      WHERE m.conversation_id = ?
      ORDER BY m.created_at ASC
    `, [conversationId]);

    res.json({ success: true, data: rows });
  } catch (error) {
    console.error('Conversation messages fetch error:', error);
    res.status(500).json({ success: false, message: 'Failed to fetch messages' });
  }
});

// Create or retrieve conversation (teacher only)
router.post('/conversations', requireRole(['teacher']), async (req, res) => {
  try {
    const teacherProfileId = req.user.id;
    const { studentId, parentId } = req.body;

    if (!studentId || !parentId) {
      return res.status(400).json({ success: false, message: 'studentId and parentId are required' });
    }

    const teacherAuthorized = await isTeacherOfStudent(teacherProfileId, studentId);
    if (!teacherAuthorized) {
      return res.status(403).json({ success: false, message: 'Teacher not assigned to this student' });
    }

    const parentAuthorized = await isParentOfStudent(parentId, studentId);
    if (!parentAuthorized) {
      return res.status(403).json({ success: false, message: 'Parent not linked to this student' });
    }

    const { rows: existing } = await query(`
      SELECT * FROM conversations
      WHERE student_id = ?
        AND teacher_id = (SELECT id FROM teachers WHERE profile_id = ?)
        AND parent_id = ?
      LIMIT 1
    `, [studentId, teacherProfileId, parentId]);

    if (existing.length > 0) {
      return res.status(200).json({ success: true, data: existing[0] });
    }

    const result = await query(`
      INSERT INTO conversations (student_id, teacher_id, parent_id, created_at, last_message_at)
      VALUES (?, (SELECT id FROM teachers WHERE profile_id = ?), ?, NOW(), NOW())
    `, [studentId, teacherProfileId, parentId]);

    const conversationId = result.rows.insertId;
    const { rows: newConversation } = await query('SELECT * FROM conversations WHERE id = ?', [conversationId]);

    res.status(201).json({ success: true, data: newConversation[0] });
  } catch (error) {
    console.error('Create conversation error:', error);
    res.status(500).json({ success: false, message: 'Failed to create conversation' });
  }
});

// Post a message into conversation (teacher + parent)
router.post('/conversations/:id/messages', requireRole(['teacher', 'parent']), async (req, res) => {
  try {
    const conversationId = req.params.id;
    const profileId = req.user.id;
    const role = req.user.role;
    const { text, platform = 'sms' } = req.body;

    if (!text || !text.trim()) {
      return res.status(400).json({ success: false, message: 'Message text is required' });
    }

    const participant = await isConversationParticipant(profileId, conversationId);
    if (!participant) {
      return res.status(403).json({ success: false, message: 'Access denied to this conversation' });
    }

    const { rows: convRows } = await query('SELECT * FROM conversations WHERE id = ?', [conversationId]);
    if (convRows.length === 0) {
      return res.status(404).json({ success: false, message: 'Conversation not found' });
    }

    const conversation = convRows[0];
    let recipientProfile;
    let recipientUserId;
    let recipientPhone;

    if (role === 'teacher') {
      const { rows: parentRows } = await query(`
        SELECT pp.id, pp.full_name, pp.phone
        FROM parents p
        JOIN profiles pp ON p.profile_id = pp.id
        WHERE p.id = ?
      `, [conversation.parent_id]);

      recipientProfile = parentRows[0];
      recipientUserId = recipientProfile?.id;
      recipientPhone = recipientProfile?.phone;
    } else {
      const { rows: teacherRows } = await query(`
        SELECT tp.id, tp.full_name, tp.phone
        FROM teachers t
        JOIN profiles tp ON t.profile_id = tp.id
        WHERE t.id = ?
      `, [conversation.teacher_id]);

      recipientProfile = teacherRows[0];
      recipientUserId = recipientProfile?.id;
      recipientPhone = recipientProfile?.phone;
    }

    let twilioResult = null;
    try {
      if (recipientPhone) {
        if (platform === 'whatsapp') {
          twilioResult = await sendWhatsapp(recipientPhone, text);
        } else {
          twilioResult = await sendSms(recipientPhone, text);
        }
      }
    } catch (twilioError) {
      console.warn('Twilio send failed:', twilioError.message || twilioError);
    }

    const { rows: insertResult } = await query(`
      INSERT INTO messages (conversation_id, sender_type, sender_profile_id, message_text, platform, is_read, twilio_message_sid, created_at)
      VALUES (?, ?, ?, ?, ?, FALSE, ?, NOW())
    `, [conversationId, role, profileId, text, platform, twilioResult?.sid || null]);

    await query('UPDATE conversations SET last_message_at = NOW() WHERE id = ?', [conversationId]);

    if (recipientUserId) {
      await query(
        'INSERT INTO notifications (user_id, title, message, type, reference_id, reference_type) VALUES (?, ?, ?, ?, ?, ?)',
        [
          recipientUserId,
          `New message from ${role === 'teacher' ? 'Teacher' : 'Parent'}`,
          text,
          'message',
          conversationId,
          'conversation'
        ]
      );
    }

    res.status(201).json({
      success: true,
      data: {
        messageId: insertResult.insertId,
        twilioSid: twilioResult?.sid || null,
        sent: true
      }
    });
  } catch (error) {
    console.error('Send message error:', error);
    res.status(500).json({ success: false, message: 'Failed to send message' });
  }
});

// Twilio webhook for incoming messages
router.post('/twilio/webhook', express.urlencoded({ extended: false }), async (req, res) => {
  try {
    const { From, To, Body, MessageSid } = req.body;

    await query(`
      INSERT INTO twilio_webhooks (twilio_message_sid, from_number, to_number, message_text, received_at)
      VALUES (?, ?, ?, ?, NOW())
    `, [MessageSid, From, To, Body]);

    const fromPhoneRaw = From.replace(/^whatsapp:/, '');

    const { rows: parentRows } = await query(`
      SELECT p.id AS parent_id, pp.profile_id
      FROM parents p
      JOIN profiles pp ON p.profile_id = pp.id
      WHERE pp.phone = ?
      LIMIT 1
    `, [fromPhoneRaw]);

    if (parentRows.length > 0) {
      const parent = parentRows[0];

      const { rows: convRows } = await query(
        'SELECT * FROM conversations WHERE parent_id = ? ORDER BY last_message_at DESC LIMIT 1',
        [parent.parent_id]
      );

      if (convRows.length > 0) {
        const conversation = convRows[0];

        await query(`
          INSERT INTO messages (conversation_id, sender_type, sender_profile_id, message_text, platform, is_read, twilio_message_sid, created_at)
          VALUES (?, 'parent', ?, ?, 'whatsapp', FALSE, ?, NOW())
        `, [conversation.id, parent.profile_id, Body, MessageSid]);

        await query('UPDATE conversations SET last_message_at = NOW() WHERE id = ?', [conversation.id]);

        const { rows: teacherProfiles } = await query(
          `SELECT tp.id FROM teachers t JOIN profiles tp ON t.profile_id = tp.id WHERE t.id = ?`,
          [conversation.teacher_id]
        );

        if (teacherProfiles.length > 0) {
          await query(
            'INSERT INTO notifications (user_id, title, message, type, reference_id, reference_type) VALUES (?, ?, ?, ?, ?, ?)',
            [teacherProfiles[0].id, 'New message from parent', Body, 'message', conversation.id, 'conversation']
          );
        }
      }
    }

    res.status(200).send('<Response></Response>');
  } catch (error) {
    console.error('Twilio webhook error:', error);
    res.status(500).send('Internal server error');
  }
});

module.exports = router;
