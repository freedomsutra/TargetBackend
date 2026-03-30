const { Queue, Worker } = require('bullmq');
const { query } = require('../config/database');

// Redis connection (for BullMQ)
const connection = {
  host: process.env.REDIS_HOST || 'localhost',
  port: process.env.REDIS_PORT || 6379,
  password: process.env.REDIS_PASSWORD || '',
};

// Analytics cache queue
const analyticsQueue = new Queue('analytics-cache', { connection });

// Worker to process analytics cache jobs
const analyticsWorker = new Worker('analytics-cache', async (job) => {
  const { studentId } = job.data;

  console.log(`Processing analytics cache for student ${studentId}`);

  try {
    // Clear existing cache for this student
    await query('DELETE FROM analytics_cache WHERE student_id = ?', [studentId]);

    // Get exam marks grouped by subject and month
    const [marksResult] = await query(`
      SELECT
        s.name as subject,
        DATE_FORMAT(e.exam_date, '%Y-%m') as month_year,
        AVG(em.marks_obtained) as avg_marks,
        COUNT(*) as exam_count
      FROM exam_marks em
      JOIN exams e ON em.exam_id = e.id
      LEFT JOIN subjects s ON e.subject_id = s.id
      WHERE em.student_id = ?
      GROUP BY s.name, DATE_FORMAT(e.exam_date, '%Y-%m')
      ORDER BY month_year ASC
    `, [studentId]);

    // Calculate trends and insert cache
    const marks = marksResult.rows;
    const cacheData = [];

    for (let i = 0; i < marks.length; i++) {
      const current = marks[i];
      let trend = 'stable';

      if (i > 0) {
        const previous = marks[i - 1];
        if (current.subject === previous.subject) {
          if (current.avg_marks > previous.avg_marks + 5) {
            trend = 'up';
          } else if (current.avg_marks < previous.avg_marks - 5) {
            trend = 'down';
          }
        }
      }

      cacheData.push([
        studentId,
        current.subject,
        current.avg_marks,
        trend,
        current.month_year
      ]);
    }

    // Bulk insert cache data
    if (cacheData.length > 0) {
      const placeholders = cacheData.map(() => '(?, ?, ?, ?, ?)').join(', ');
      const values = cacheData.flat();

      await query(`
        INSERT INTO analytics_cache (student_id, subject, avg_marks, trend_direction, month_year)
        VALUES ${placeholders}
      `, values);
    }

    console.log(`Analytics cache updated for student ${studentId}: ${cacheData.length} records`);
    return { success: true, records: cacheData.length };

  } catch (error) {
    console.error(`Analytics cache job failed for student ${studentId}:`, error);
    throw error;
  }
}, { connection });

// Add job to queue
const queueAnalyticsCache = async (studentId) => {
  await analyticsQueue.add('cache-student-analytics', { studentId }, {
    removeOnComplete: 10,
    removeOnFail: 5,
    attempts: 3,
    backoff: {
      type: 'exponential',
      delay: 5000,
    },
  });
};

// Get queue stats
const getQueueStats = async () => {
  const waiting = await analyticsQueue.getWaiting();
  const active = await analyticsQueue.getActive();
  const completed = await analyticsQueue.getCompleted();
  const failed = await analyticsQueue.getFailed();

  return {
    waiting: waiting.length,
    active: active.length,
    completed: completed.length,
    failed: failed.length,
  };
};

module.exports = {
  analyticsQueue,
  analyticsWorker,
  queueAnalyticsCache,
  getQueueStats,
};