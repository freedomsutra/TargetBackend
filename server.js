const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const path = require('path');
require('dotenv').config();

const app = express();
const PORT = process.env.PORT || 3001;
const settingsService = require('./services/settingsService');

// CORS Origins - use environment variable or defaults
const CORS_ORIGINS = process.env.CORS_ORIGINS
  ? process.env.CORS_ORIGINS.split(',')
  : ['http://localhost:3000', 'https://targetclasses.in', 'https://www.targetclasses.in', 'exp://localhost:8081'];

// Security middleware
app.use(helmet());
app.use(cors({
  origin: CORS_ORIGINS,
  credentials: true
}));

// Rate limiting - will be initialized with settings
let limiter;
const initializeRateLimiter = () => {
  const windowMs = settingsService.getRateLimitWindowMs();
  const maxRequests = settingsService.getRateLimitMaxRequests();
  limiter = rateLimit({
    windowMs,
    max: maxRequests,
    message: 'Too many requests from this IP, please try again later.'
  });
  console.log(`✅ Rate limiter configured: ${maxRequests} requests per ${windowMs / 1000 / 60} minutes`);
};
app.use('/api/', (req, res, next) => {
  if (!limiter) initializeRateLimiter();
  limiter(req, res, next);
});

// Body parsing middleware
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// Inject settings service into all requests
const { injectSettings } = require('./middleware/settingsMiddleware');
app.use(injectSettings);

// ============================================
// STATIC FILE SERVING (Landing Page + Uploads)
// ============================================

// Serve LandingPage as static files at root
const landingPagePath = path.join(__dirname, '../LandingPage');
app.use(express.static(landingPagePath, {
  maxAge: process.env.NODE_ENV === 'production' ? settingsService.getCacheStaticFilesDuration() : 0,
  etag: false
}));

// Serve uploads directory for file access (images, documents, etc.)
app.use('/uploads', express.static(path.join(__dirname, './uploads'), {
  maxAge: process.env.NODE_ENV === 'production' ? settingsService.getCacheUploadsDuration() : 0
}));

// ============================================
// SINGLE PAGE APPLICATION (SPA) ROUTING
// ============================================

// For SPA routing - serve index.html for any non-API routes that don't match static files
app.get(/^\/(?!api\/)(?!uploads\/)/, (req, res) => {
  // Check if file exists, if not serve index.html for SPA routing
  const filePath = path.join(landingPagePath, req.path);
  const fs = require('fs');
  
  if (!fs.existsSync(filePath) && !req.path.includes('.')) {
    res.sendFile(path.join(landingPagePath, 'index.html'));
  }
});

// Import routes
const authRoutes = require('./routes/auth');
const adminRoutes = require('./routes/admin');
const teacherRoutes = require('./routes/teacher');
const studentRoutes = require('./routes/student');
const parentRoutes = require('./routes/parent');
const publicRoutes = require('./routes/public');
const messagingRoutes = require('./routes/messaging');
const gamificationRoutes = require('./routes/gamification');
const assignmentsRoutes = require('./routes/assignments');
const notificationsRoutes = require('./routes/notifications');
const schedulesRoutes = require('./routes/schedules');

// Routes
app.use('/api/auth', authRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/teacher', teacherRoutes);
app.use('/api/student', studentRoutes);
app.use('/api/parent', parentRoutes);
app.use('/api/messaging', messagingRoutes);
app.use('/api/gamification', gamificationRoutes);
app.use('/api/assignments', assignmentsRoutes);
app.use('/api/notifications', notificationsRoutes);
app.use('/api/schedules', schedulesRoutes);
app.use('/api/public', publicRoutes);

// Initialize background workers
const { analyticsWorker } = require('./services/analyticsQueue');
const { studyRecommendationWorker } = require('./services/studyRecommendationQueue');

// Initialize database with default data
const initializeDatabase = async () => {
  try {
    const db = require('./config/database');

    // Insert default notification templates if they don't exist
    const defaultTemplates = [
      {
        name: 'assignment_due_reminder',
        display_name: 'Assignment Due Reminder',
        sms_template: 'Hi {student_name}, your assignment "{assignment_title}" is due in {hours_remaining} hours. Please submit it on time.',
        email_subject: 'Assignment Due Reminder - {assignment_title}',
        email_template: `
          <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
            <h2 style="color: #333;">Assignment Due Reminder</h2>
            <p>Dear {student_name},</p>
            <p>Your assignment <strong>"{assignment_title}"</strong> is due in <strong>{hours_remaining} hours</strong>.</p>
            <p>Please make sure to submit it before the deadline to avoid any penalties.</p>
            <p>Best regards,<br>Target Classes Team</p>
          </div>
        `,
        trigger_event: 'assignment_due'
      },
      {
        name: 'fee_reminder',
        display_name: 'Fee Payment Reminder',
        sms_template: 'Hi {student_name}, your fee installment of ₹{amount} is due on {due_date}. Please pay on time to avoid late fees.',
        email_subject: 'Fee Payment Reminder - Due on {due_date}',
        email_template: `
          <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
            <h2 style="color: #333;">Fee Payment Reminder</h2>
            <p>Dear {student_name},</p>
            <p>Your fee installment of <strong>₹{amount}</strong> is due on <strong>{due_date}</strong>.</p>
            <p>Please make the payment on time to avoid late fees.</p>
            <p>You can pay using UPI or contact the admin for payment options.</p>
            <p>Best regards,<br>Target Classes Team</p>
          </div>
        `,
        trigger_event: 'fee_due'
      },
      {
        name: 'exam_result',
        display_name: 'Exam Result Notification',
        sms_template: 'Hi {student_name}, your result for {exam_name} is out. You scored {marks_obtained}/{max_marks}. Check the app for details.',
        email_subject: 'Exam Result - {exam_name}',
        email_template: `
          <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
            <h2 style="color: #333;">Exam Result Notification</h2>
            <p>Dear {student_name},</p>
            <p>Your result for <strong>{exam_name}</strong> is now available.</p>
            <p><strong>Marks: {marks_obtained}/{max_marks}</strong></p>
            <p>Please check the app for detailed results and feedback.</p>
            <p>Best regards,<br>Target Classes Team</p>
          </div>
        `,
        trigger_event: 'exam_result'
      }
    ];

    for (const template of defaultTemplates) {
      await db.query(`
        INSERT IGNORE INTO notification_templates
        (name, display_name, sms_template, email_subject, email_template, trigger_event)
        VALUES (?, ?, ?, ?, ?, ?)
      `, [
        template.name,
        template.display_name,
        template.sms_template.trim(),
        template.email_subject,
        template.email_template.trim(),
        template.trigger_event
      ]);
    }

    console.log('✅ Default notification templates initialized');
  } catch (error) {
    console.error('❌ Failed to initialize database:', error);
  }
};

// Health check endpoint
app.get('/api/health', (req, res) => {
  res.json({
    status: 'OK',
    timestamp: new Date().toISOString(),
    service: 'Tuition App Backend',
    environment: process.env.NODE_ENV || 'development',
    staticFilesEnabled: true,
    uptime: process.uptime()
  });
});

// 404 handler
app.use('*', (req, res) => {
  res.status(404).json({
    success: false,
    message: 'API endpoint not found'
  });
});

// Global error handler
app.use((err, req, res, next) => {
  console.error('Error:', err);

  // Mongoose validation error
  if (err.name === 'ValidationError') {
    return res.status(400).json({
      success: false,
      message: 'Validation Error',
      errors: Object.values(err.errors).map(e => e.message)
    });
  }

  // JWT errors
  if (err.name === 'JsonWebTokenError') {
    return res.status(401).json({
      success: false,
      message: 'Invalid token'
    });
  }

  if (err.name === 'TokenExpiredError') {
    return res.status(401).json({
      success: false,
      message: 'Token expired'
    });
  }

  // Default error
  res.status(500).json({
    success: false,
    message: process.env.NODE_ENV === 'production' ? 'Internal server error' : err.message
  });
});

// Start server
app.listen(PORT, async () => {
  console.log(`
╔══════════════════════════════════════════════════════════════╗
║           🚀 TUITION APP SERVER STARTED                      ║
╚══════════════════════════════════════════════════════════════╝

📍 Server Port: ${PORT}
🌍 Environment: ${process.env.NODE_ENV || 'development'}
🔒 CORS Origins: ${CORS_ORIGINS.join(', ')}

📱 API Endpoints:
   • Base URL: http://localhost:${PORT}/api
   • Health: http://localhost:${PORT}/api/health
   • Production: https://targetclasses.in/api

🌐 Static Files:
   • Landing Page: http://localhost:${PORT}/
   • Uploads: http://localhost:${PORT}/uploads

🔧 Services:
   • Database: Connected
   • SMS Provider: MSG91 (India)
   • Email Provider: ${process.env.EMAIL_PROVIDER || 'Not configured'}
   
💾 Initializing database...
  `);

  // Initialize settings service (must be before database initialization)
  try {
    await settingsService.initialize();
  } catch (error) {
    console.error('Failed to initialize settings service:', error);
    process.exit(1);
  }

  // Initialize database
  await initializeDatabase();
});

module.exports = app;