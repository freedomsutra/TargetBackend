const { Queue, Worker } = require('bullmq');
const { query } = require('../config/database');

// Redis connection for BullMQ
const connection = {
  host: process.env.REDIS_HOST || 'localhost',
  port: process.env.REDIS_PORT || 6379,
  password: process.env.REDIS_PASSWORD || '',
};

const recommendationQueue = new Queue('study-recommendations', { connection });

async function generateRecommendations(studentId) {
  // Use exam marks to derive weak subjects
  const [examResult] = await query(`
    SELECT
      s.name as subject,
      AVG(em.marks_obtained) as avg_marks,
      AVG(e.max_marks) as max_marks
    FROM exam_marks em
    JOIN exams e ON em.exam_id = e.id
    LEFT JOIN subjects s ON e.subject_id = s.id
    WHERE em.student_id = ?
    GROUP BY s.name
    ORDER BY avg_marks ASC
  `, [studentId]);

  const weakSubjects = examResult.rows
    .filter((row) => row.avg_marks !== null && row.max_marks > 0 && (row.avg_marks / row.max_marks) * 100 < 60)
    .map((row) => ({ subject: row.subject || 'Unknown', avgMarks: parseFloat(row.avg_marks || 0), maxMarks: parseFloat(row.max_marks || 100) }));

  if (weakSubjects.length === 0) {
    weakSubjects.push({ subject: 'General', avgMarks: 0, maxMarks: 100 });
  }

  // Build human-friendly recommendations
  const createdAt = new Date();
  const expiresAt = new Date(createdAt.getTime() + (process.env.RECOMMENDATION_CACHE_DAYS ? parseInt(process.env.RECOMMENDATION_CACHE_DAYS, 10) : 7) * 24 * 60 * 60 * 1000);

  // Delete any stale recommendations for this student before inserting new
  await query('DELETE FROM study_recommendations WHERE student_id = ?', [studentId]);

  const planned = weakSubjects.slice(0, 5).map((entry) => {
    const chapterName = `Chapter on ${entry.subject}`;
    const reason = `Average score is ${Math.round((entry.avgMarks / entry.maxMarks) * 100)}% in ${entry.subject}. Focus on foundations in ${entry.subject}.`;
    const aiPlan = `1. Revise core concepts in ${entry.subject}. 2. Solve 10 practice problems from ${chapterName}. 3. Take a mini-quiz after 1 day and repeat improvements.`;
    return {
      studentId,
      subject: entry.subject,
      chapter: chapterName,
      reason,
      aiGeneratedPlan: aiPlan,
      expiresAt,
    };
  });

  for (const item of planned) {
    await query(`
      INSERT INTO study_recommendations
      (student_id, subject, chapter, reason, ai_generated_plan, created_at, expires_at, was_helpful)
      VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP, ?, FALSE)
    `, [
      item.studentId,
      item.subject,
      item.chapter,
      item.reason,
      item.aiGeneratedPlan,
      item.expiresAt,
    ]);
  }

  return { success: true, generated: planned.length };
}

const studyRecommendationWorker = new Worker('study-recommendations', async (job) => {
  const { studentId } = job.data;
  return generateRecommendations(studentId);
}, { connection });

const queueStudyRecommendations = async (studentId) => {
  await recommendationQueue.add('generate-study-plan', { studentId }, {
    removeOnComplete: 10,
    removeOnFail: 5,
    attempts: 2,
    backoff: { type: 'exponential', delay: 6000 },
  });
};

const getStudyRecommendationQueueStats = async () => {
  const waiting = await recommendationQueue.getWaiting();
  const active = await recommendationQueue.getActive();
  const completed = await recommendationQueue.getCompleted();
  const failed = await recommendationQueue.getFailed();

  return {
    waiting: waiting.length,
    active: active.length,
    completed: completed.length,
    failed: failed.length,
  };
};

module.exports = {
  generateRecommendations,
  queueStudyRecommendations,
  getStudyRecommendationQueueStats,
  studyRecommendationWorker,
};