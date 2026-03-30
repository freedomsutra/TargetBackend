# Tuition App Backend API

A Node.js Express API for the Tuition Classes mobile application, providing REST endpoints for managing tuition classes, students, teachers, parents, and administrative functions.

## Features

- **JWT Authentication** with role-based access control
- **MySQL Database** integration with connection pooling
- **RESTful API** endpoints for all user roles
- **Security middleware** (Helmet, CORS, Rate Limiting)
- **Input validation** and error handling
- **File upload** support for future features
- **Hostinger optimized config** (caching flags, low-worker async, 50GB disk mode)
- **Analytics caching and recommendations** (Student performance caching, AI-backed study plan generation)
- **Background jobs** using BullMQ (analytics caching + recommendation refresh)
- **Notification System** with MSG91 SMS integration for Indian users
- **Email notifications** via Nodemailer (SendGrid/Gmail)
- **New endpoints**: analytics, study recommendations, queue control, notifications

## Tech Stack

- **Runtime**: Node.js
- **Framework**: Express.js
- **Database**: MySQL
- **Authentication**: JWT (JSON Web Tokens)
- **Security**: bcryptjs, helmet, cors, express-rate-limit
- **Validation**: Custom middleware

## Project Structure

```
BackEnd/
├── config/
│   └── database.js              # MySQL connection configuration
├── middleware/
│   ├── auth.js                  # JWT authentication middleware
│   └── settingsMiddleware.js    # Dynamic settings middleware
├── routes/
│   ├── admin.js                 # Admin management endpoints
│   ├── assignments.js           # Assignment management endpoints
│   ├── auth.js                  # Authentication endpoints
│   ├── gamification.js          # Gamification endpoints
│   ├── messaging.js             # Messaging endpoints
│   ├── notifications.js         # Notification endpoints
│   ├── parent.js                # Parent functionality endpoints
│   ├── public.js                # Public access endpoints
│   ├── schedules.js             # Schedule management endpoints
│   ├── student.js               # Student functionality endpoints
│   └── teacher.js               # Teacher functionality endpoints
├── services/
│   ├── analyticsQueue.js        # Analytics background processing
│   ├── emailProvider.js         # Email service provider
│   ├── geminiProvider.js        # AI service provider
│   ├── msg91Provider.js         # SMS service provider
│   ├── notificationService.js   # Notification service
│   ├── settingsService.js       # Dynamic settings service
│   ├── studyRecommendationQueue.js # Recommendation processing
│   └── twilioProvider.js        # Twilio service provider
├── scripts/
│   └── seed_admin.js            # Admin seed script
├── tests/
│   └── schedules.test.js        # Schedule tests
├── .env.example                 # Environment variables template
├── .env.production              # Production environment template
├── .gitignore                  # Git ignore rules
├── ecosystem.config.js         # PM2 process configuration
├── package.json                # Dependencies and scripts
├── server.js                   # Main application file
└── README.md                   # This file
```

## Installation

1. **Clone the repository**
   ```bash
   git clone https://github.com/freedomsutra/TargetBackend.git
   cd BackEnd
   ```

2. **Install dependencies**
   ```bash
   npm install
   ```

3. **Environment Setup**
   ```bash
   cp .env.example .env
   ```
   Edit `.env` with your database credentials and JWT secret.

4. **Database Setup**
   - Create a MySQL database
   - Run the SQL schema from `mysql_schema.sql`
   - Update database credentials in `.env`

5. **Start the server**
   ```bash
   # Development
   npm run dev

   # Production
   npm start
   ```

## Environment Variables

| Variable | Description | Default |
|----------|-------------|---------|
| `DB_HOST` | MySQL host | localhost |
| `DB_USER` | MySQL username | - |
| `DB_PASSWORD` | MySQL password | - |
| `DB_NAME` | Database name | tuition_app |
| `DB_PORT` | MySQL port | 3306 |
| `JWT_SECRET` | JWT signing secret | - |
| `JWT_EXPIRES_IN` | JWT expiration time | 7d |
| `PORT` | Server port | 3001 |
| `NODE_ENV` | Environment | development |
| `CORS_ORIGINS` | Allowed CORS origins | localhost URLs |
| `STORAGE_MODE` | Hostinger/local mode | hostinger |
| `ANALYTICS_MODE` | analytics mode | cached |
| `ASYNC_JOBS_ENABLED` | enable background jobs | true |
| `MSG91_AUTH_KEY` | MSG91 authentication key | - |
| `MSG91_SENDER_ID` | MSG91 sender ID | TARGET |
| `MSG91_ROUTE` | MSG91 route (4=transactional) | 4 |
| `MSG91_COUNTRY` | Country code | 91 |
| `EMAIL_HOST` | SMTP host for emails | - |
| `EMAIL_PORT` | SMTP port | 587 |
| `EMAIL_USER` | SMTP username | - |
| `EMAIL_PASS` | SMTP password | - |
| `FROM_EMAIL` | From email address | - |
| `ASYNC_JOBS_MAX_WORKERS` | background worker count | 2 |
| `RECOMMENDATION_CACHE_DAYS` | recommendation retention days | 7 |

## MSG91 SMS Integration

The application uses MSG91 for SMS notifications, optimized for Indian users (especially Gujarat region).

### Setup MSG91 Account

1. **Sign up** at [MSG91](https://msg91.com/)
2. **Get Auth Key** from your MSG91 dashboard
3. **Configure Sender ID** (default: TARGET)
4. **Choose Route 4** (Transactional SMS)

### Environment Configuration

```bash
# MSG91 Configuration
MSG91_AUTH_KEY=your_msg91_auth_key_here
MSG91_SENDER_ID=TARGET
MSG91_ROUTE=4
MSG91_COUNTRY=91
```

### Testing MSG91 Integration

Run the test script to verify MSG91 setup:

```bash
node test_msg91.js
```

This will check your balance and test SMS sending (uncomment the SMS test in the file).

### Notification Templates

The system includes pre-configured templates for:
- Assignment due reminders
- Fee payment reminders
- Exam result notifications

Templates support variable replacement like `{student_name}`, `{assignment_title}`, etc.

## API Endpoints

### Authentication
- `POST /api/auth/login` - User login
- `POST /api/auth/register` - User registration (student/teacher/parent only)
- `POST /api/auth/refresh` - Refresh JWT token
- `POST /api/auth/logout` - User logout

### One-time Admin Seed Script
- Run manually from BackEnd:
  - `node scripts/seed_admin.js --fullName "Administrator" --email admin@targetclasses.in --phone "+911234567890" --password "StrongPass123!"`
  - or set env vars `ADMIN_FULL_NAME`, `ADMIN_EMAIL`, `ADMIN_PHONE`, `ADMIN_PASSWORD` and run `npm run seed:admin`
- Script is idempotent for existing admin accounts and prevents accidental role downgrade.

### Admin Endpoints
- `GET /api/admin/dashboard` - Admin dashboard data
- `GET /api/admin/users` - List all users
- `POST /api/admin/users` - Create new user
- `PUT /api/admin/users/:id` - Update user
- `DELETE /api/admin/users/:id` - Delete user
- `GET /api/admin/batches` - List all batches
- `POST /api/admin/batches` - Create batch
- `GET /api/admin/exams` - List exams
- `POST /api/admin/exams` - Create exam
- `GET /api/admin/reports` - Generate reports

### Teacher Endpoints
- `GET /api/teacher/dashboard` - Teacher dashboard
- `POST /api/teacher/attendance` - Mark attendance
- `GET /api/teacher/students` - Get assigned students
- `GET /api/teacher/quizzes` - Get teacher's quizzes
- `POST /api/teacher/quizzes` - Create quiz
- `GET /api/teacher/exam-results` - Get exam results
- `GET /api/teacher/notifications` - Get notifications
- `POST /api/assignments/teacher/assignments` - Create assignment
- `GET /api/assignments/teacher/assignments` - List teacher assignments
- `GET /api/assignments/teacher/assignments/:assignmentId/submissions` - Get submissions for assignment
- `PUT /api/assignments/teacher/assignments/:assignmentId/submissions/:submissionId/grade` - Grade assignment submission

### Student Endpoints
- `GET /api/student/dashboard` - Student dashboard
- `GET /api/student/attendance` - Get attendance records
- `GET /api/student/quizzes` - Get available quizzes
- `POST /api/student/quizzes/:id/attempt` - Submit quiz attempt
- `GET /api/student/exam-results` - Get exam results
- `GET /api/student/fee-history` - Get fee payment history
- `GET /api/student/notifications` - Get notifications
- `GET /api/student/analytics/performance` - Get cached performance analytics
- `GET /api/student/recommendations` - Get current study recommendations
- `POST /api/student/recommendations/refresh` - Queue refresh of recommendations
- `GET /api/assignments/student/assignments` - List student assignments
- `POST /api/assignments/student/assignments/:assignmentId/submit` - Submit assignment (multipart/form-data file upload)
- `GET /api/assignments/student/assignments/:assignmentId/submission` - Get student assignment submission status

### Parent Endpoints
- `GET /api/parent/dashboard` - Parent dashboard
- `GET /api/parent/children` - Get children information
- `GET /api/parent/child/:id/progress` - Get child's progress
- `GET /api/parent/child/:id/attendance` - Get child's attendance
- `GET /api/parent/child/:id/exam-results` - Get child's exam results
- `GET /api/parent/fee-status` - Get fee payment status
- `GET /api/parent/notifications` - Get notifications

### Gamification Endpoints
- `POST /api/gamification/points/award` - Award points (teacher/admin)
- `GET /api/gamification/students/:studentId/points` - Get points total + history
- `GET /api/gamification/leaderboard/:batchId` - Batch leaderboard
- `POST /api/gamification/badges` - Create badge (admin)
- `POST /api/gamification/badges/assign` - Assign badge (teacher/admin)
- `GET /api/gamification/students/:studentId/badges` - Get student badges

### Public Endpoints
- `GET /api/public/subjects` - Get all subjects
- `GET /api/public/standards` - Get all standards
- `GET /api/public/mediums` - Get all mediums
- `GET /api/public/batches` - Get batches (filtered)
- `GET /api/public/quizzes/active` - Get active quizzes
- `GET /api/public/exams/upcoming` - Get upcoming exams
- `GET /api/public/fee-structure` - Get fee structure
- `GET /api/public/announcements` - Get announcements
- `GET /api/public/contact` - Get contact information
- `GET /api/public/health` - Health check
- `GET /api/public/version` - API version info

## Authentication

The API uses JWT (JSON Web Token) for authentication. Include the token in the Authorization header:

```
Authorization: Bearer <your_jwt_token>
```

## User Roles

- **admin**: Full system access
- **teacher**: Access to assigned batches and students
- **student**: Access to personal data and enrolled content
- **parent**: Access to children's progress and information

## Error Handling

The API returns standardized error responses:

```json
{
  "success": false,
  "message": "Error description",
  "error": "Detailed error information (development only)"
}
```

## Rate Limiting

- 100 requests per 15 minutes per IP address
- Applied to all `/api/` endpoints

## Security Features

- **Helmet**: Security headers
- **CORS**: Cross-origin resource sharing control
- **Rate Limiting**: Prevents abuse
- **Input Validation**: Sanitizes user inputs
- **Password Hashing**: bcryptjs with 12 rounds
- **JWT Tokens**: Secure authentication

## Database Schema

The application uses MySQL with the following main tables:
- `profiles` - User profiles
- `admins`, `teachers`, `students`, `parents` - Role-specific tables
- `batches` - Class batches
- `subjects`, `standards`, `mediums` - Reference data
- `attendance`, `exam_marks` - Academic records
- `online_quizzes`, `online_quiz_attempts` - Quiz system
- `fee_structure`, `fee_payments` - Financial records
- `conversations`, `messages`, `twilio_webhooks` - Parent-Teacher communication records

### Messaging SQL schema (add this to your DB as part of migration)
```sql
CREATE TABLE IF NOT EXISTS conversations (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  student_id BIGINT NOT NULL,
  teacher_id BIGINT NOT NULL,
  parent_id BIGINT NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  last_message_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  archived BOOLEAN DEFAULT FALSE,
  FOREIGN KEY (student_id) REFERENCES students(id),
  FOREIGN KEY (teacher_id) REFERENCES teachers(id),
  FOREIGN KEY (parent_id) REFERENCES parents(id),
  INDEX(teacher_id, parent_id, student_id)
);

CREATE TABLE IF NOT EXISTS messages (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  conversation_id BIGINT NOT NULL,
  sender_type ENUM('teacher', 'parent', 'system') NOT NULL,
  sender_profile_id BIGINT NOT NULL,
  message_text TEXT NOT NULL,
  attachment_url VARCHAR(500),
  platform ENUM('app', 'sms', 'whatsapp') DEFAULT 'app',
  is_read BOOLEAN DEFAULT FALSE,
  twilio_message_sid VARCHAR(100),
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (conversation_id) REFERENCES conversations(id),
  INDEX(conversation_id, sender_profile_id)
);

CREATE TABLE IF NOT EXISTS twilio_webhooks (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  twilio_message_sid VARCHAR(100) UNIQUE,
  from_number VARCHAR(30),
  to_number VARCHAR(30),
  message_text TEXT,
  received_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
```

### Gamification SQL schema (add these to your DB as part of migration)
```sql
CREATE TABLE IF NOT EXISTS badges (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  description TEXT NOT NULL,
  criteria VARCHAR(255),
  points_value INT DEFAULT 10,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS student_points (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  student_id BIGINT NOT NULL,
  points INT NOT NULL,
  reason VARCHAR(255),
  transaction_id VARCHAR(100),
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (student_id) REFERENCES students(id),
  UNIQUE(transaction_id),
  INDEX(student_id)
);

CREATE TABLE IF NOT EXISTS student_badges (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  student_id BIGINT NOT NULL,
  badge_id BIGINT NOT NULL,
  earned_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (student_id) REFERENCES students(id),
  FOREIGN KEY (badge_id) REFERENCES badges(id),
  UNIQUE(student_id, badge_id),
  INDEX(student_id, earned_at)
);
```

## Deployment

1. Set up production environment variables
2. Configure MySQL database on Hostinger
3. Run database migrations
4. Start the server with `npm start`
5. Set up reverse proxy (nginx) for domain routing

## Development

- Use `npm run dev` for development with auto-restart
- Check logs for debugging
- Use Postman or similar for API testing
- Database changes should be versioned

## Contributing

1. Follow the existing code structure
2. Add proper error handling
3. Include input validation
4. Update documentation for new endpoints
5. Test thoroughly before committing

## License

This project is licensed under the MIT License.