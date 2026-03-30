const msg91Provider = require('./msg91Provider');
const emailProvider = require('./emailProvider');

class NotificationService {
    constructor() {
        this.providers = {
            sms: {
                sendSMS: msg91Provider.sendSms
            },
            email: {
                sendEmail: emailProvider.sendEmail
            },
        };
    }

    /**
     * Send SMS notification
     * @param {string} to - Phone number
     * @param {string} message - Message content
     * @param {Object} options - Additional options
     */
    async sendSMS(to, message, options = {}) {
        try {
            if (!to || !message) {
                throw new Error('Phone number and message are required for SMS');
            }

            // Clean phone number format (MSG91 expects numbers without +91 prefix)
            const cleanNumber = this.cleanPhoneNumber(to);

            const result = await this.providers.sms.sendSMS(cleanNumber, message, options);

            return {
                success: result.success,
                provider: 'msg91',
                messageId: result.messageId,
                cost: result.success ? 1 : 0, // MSG91 charges per SMS
                error: result.error
            };
        } catch (error) {
            console.error('SMS sending failed:', error);
            return {
                success: false,
                error: error.message,
                provider: 'msg91'
            };
        }
    }

    /**
     * Send email notification
     * @param {string} to - Email address
     * @param {string} subject - Email subject
     * @param {string} html - HTML content
     * @param {Object} options - Additional options
     */
    async sendEmail(to, subject, html, options = {}) {
        try {
            if (!to || !subject || !html) {
                throw new Error('Email address, subject, and HTML content are required for email');
            }

            const result = await this.providers.email.sendEmail(to, subject, html, options);

            return {
                success: true,
                provider: 'nodemailer',
                messageId: result?.messageId,
                accepted: result?.accepted,
                rejected: result?.rejected
            };
        } catch (error) {
            console.error('Email sending failed:', error);
            return {
                success: false,
                error: error.message,
                provider: 'nodemailer'
            };
        }
    }

    /**
     * Send notification based on user preferences
     * @param {Object} user - User object with preferences
     * @param {string} type - Notification type
     * @param {Object} content - Notification content
     */
    async sendNotification(user, type, content) {
        const preferences = user.notification_preferences || {};
        const pref = preferences[type] || { sms_enabled: true, email_enabled: false };

        const results = [];

        // Send SMS if enabled
        if (pref.sms_enabled && user.phone) {
            const smsResult = await this.sendSMS(
                user.phone,
                content.message,
                { type, userId: user.id }
            );
            results.push({ method: 'sms', ...smsResult });
        }

        // Send email if enabled
        if (pref.email_enabled && user.email) {
            const emailResult = await this.sendEmail(
                user.email,
                content.subject || content.title,
                content.html || content.message,
                { type, userId: user.id }
            );
            results.push({ method: 'email', ...emailResult });
        }

        return results;
    }

    /**
     * Clean and format phone number for MSG91
     * @param {string} phone - Raw phone number
     */
    cleanPhoneNumber(phone) {
        // Remove all non-digit characters
        let cleaned = phone.replace(/\D/g, '');

        // Handle Indian numbers
        if (cleaned.startsWith('91') && cleaned.length === 12) {
            // Remove country code for MSG91
            cleaned = cleaned.substring(2);
        } else if (cleaned.startsWith('+91') && cleaned.length === 13) {
            // Remove +91 prefix
            cleaned = cleaned.substring(3);
        } else if (cleaned.length === 10) {
            // Already clean 10-digit number
            cleaned = cleaned;
        }

        // Validate it's a 10-digit Indian mobile number
        if (cleaned.length !== 10) {
            console.warn('Invalid phone number format:', phone, '->', cleaned);
        }

        return cleaned;
    }

    /**
     * Get delivery statistics
     */
    async getStats() {
        // TODO: Implement stats from database
        return {
            sms: {
                sent: 0,
                failed: 0,
                pending: 0
            },
            email: {
                sent: 0,
                failed: 0,
                pending: 0
            }
        };
    }
}

module.exports = new NotificationService();