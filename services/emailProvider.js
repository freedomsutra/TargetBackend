const nodemailer = require('nodemailer');

const emailHost = process.env.EMAIL_HOST;
const emailPort = process.env.EMAIL_PORT || 587;
const emailUser = process.env.EMAIL_USER;
const emailPass = process.env.EMAIL_PASS;
const fromEmail = process.env.FROM_EMAIL || emailUser;

let transporter;
if (emailHost && emailUser && emailPass) {
  transporter = nodemailer.createTransport({
    host: emailHost,
    port: emailPort,
    secure: emailPort == 465, // true for 465, false for other ports
    auth: {
      user: emailUser,
      pass: emailPass,
    },
  });
} else {
  console.warn('Email credentials not configured. EmailService will run in no-op mode.');
}

async function sendEmail(to, subject, html, options = {}) {
  if (!transporter) {
    console.warn('Email service disabled: missing config', { to, subject, html });
    return null;
  }

  try {
    const mailOptions = {
      from: `"Target Classes" <${fromEmail}>`,
      to: to,
      subject: subject,
      html: html,
      ...options,
    };

    const result = await transporter.sendMail(mailOptions);

    return {
      messageId: result.messageId,
      accepted: result.accepted,
      rejected: result.rejected,
      response: result.response,
    };
  } catch (error) {
    console.error('Email sending failed:', error);
    throw error;
  }
}

async function sendBulkEmail(recipients, subject, html, options = {}) {
  if (!transporter) {
    console.warn('Email service disabled: missing bulk config', { recipients: recipients.length, subject });
    return null;
  }

  try {
    const mailOptions = {
      from: `"Target Classes" <${fromEmail}>`,
      bcc: recipients, // Use BCC to hide recipient emails
      subject: subject,
      html: html,
      ...options,
    };

    const result = await transporter.sendMail(mailOptions);

    return {
      messageId: result.messageId,
      accepted: result.accepted,
      rejected: result.rejected,
      response: result.response,
    };
  } catch (error) {
    console.error('Bulk email sending failed:', error);
    throw error;
  }
}

module.exports = {
  sendEmail,
  sendBulkEmail,
};