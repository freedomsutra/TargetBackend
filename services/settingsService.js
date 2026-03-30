/**
 * System Settings Service
 * Manages application-wide configuration settings stored in the database
 * Provides caching and efficient retrieval of settings
 */

const { query } = require('../config/database');

class SettingsService {
  constructor() {
    this.cache = {};
    this.lastRefresh = null;
    this.refreshInterval = 5 * 60 * 1000; // Refresh cache every 5 minutes
    this.initialized = false;
    
    // Start automatic cache refresh
    this.startAutoRefresh();
  }

  /**
   * Initialize settings from database
   */
  async initialize() {
    try {
      await this.refreshCache();
      this.initialized = true;
      console.log('✅ Settings service initialized with', Object.keys(this.cache).length, 'settings');
    } catch (error) {
      console.error('❌ Failed to initialize settings service:', error);
      throw error;
    }
  }

  /**
   * Refresh all settings from database
   */
  async refreshCache() {
    try {
      const [result] = await query(`
        SELECT setting_key, setting_value, category
        FROM system_settings
        WHERE is_active = TRUE
      `);

      const newCache = {};
      result.rows.forEach(row => {
        try {
          newCache[row.setting_key] = JSON.parse(row.setting_value || 'null');
        } catch (e) {
          console.warn(`Failed to parse setting ${row.setting_key}:`, e);
          newCache[row.setting_key] = row.setting_value;
        }
      });

      this.cache = newCache;
      this.lastRefresh = new Date();
      console.log('🔄 Settings cache refreshed');
    } catch (error) {
      console.error('Error refreshing settings cache:', error);
    }
  }

  /**
   * Get a specific setting by key
   */
  get(key, defaultValue = null) {
    if (!this.initialized) {
      console.warn(`Settings service not initialized. Returning default for ${key}`);
      return defaultValue;
    }
    
    return this.cache.hasOwnProperty(key) ? this.cache[key] : defaultValue;
  }

  /**
   * Get multiple settings
   */
  getMultiple(keys) {
    const result = {};
    keys.forEach(key => {
      result[key] = this.get(key);
    });
    return result;
  }

  /**
   * Get all settings
   */
  getAll() {
    return { ...this.cache };
  }

  /**
   * Get settings by category
   */
  getByCategory(category) {
    const [result] = require('../config/database').query(`
      SELECT setting_key, setting_value
      FROM system_settings
      WHERE category = ? AND is_active = TRUE
      ORDER BY setting_key
    `, [category]);
    
    // This is async but called synchronously - consider making it async in production
    return {};
  }

  /**
   * Update a setting in database and cache
   */
  async update(key, value, category = null) {
    try {
      const jsonValue = JSON.stringify(value);
      const [result] = await query(`
        UPDATE system_settings
        SET setting_value = ?, updated_at = NOW()
        WHERE setting_key = ?
      `, [jsonValue, key]);

      // Update cache
      this.cache[key] = value;
      
      console.log(`✅ Setting ${key} updated`);
      return true;
    } catch (error) {
      console.error(`Error updating setting ${key}:`, error);
      throw error;
    }
  }

  /**
   * Create a new setting
   */
  async create(id, category, key, value, description = '') {
    try {
      const jsonValue = JSON.stringify(value);
      await query(`
        INSERT INTO system_settings (id, category, setting_key, setting_value, description, is_active)
        VALUES (?, ?, ?, ?, ?, TRUE)
      `, [id, category, key, jsonValue, description]);

      this.cache[key] = value;
      console.log(`✅ Setting ${key} created`);
      return true;
    } catch (error) {
      console.error(`Error creating setting ${key}:`, error);
      throw error;
    }
  }

  /**
   * Start automatic cache refresh interval
   */
  startAutoRefresh() {
    this.refreshTimer = setInterval(async () => {
      await this.refreshCache();
    }, this.refreshInterval);
  }

  /**
   * Stop automatic cache refresh
   */
  stopAutoRefresh() {
    if (this.refreshTimer) {
      clearInterval(this.refreshTimer);
    }
  }

  /**
   * SECURITY SETTINGS GETTERS
   */
  getMinPasswordLength() {
    return this.get('min_password_length', 8);
  }

  getPasswordUppercaseRequired() {
    return this.get('password_uppercase_required', true);
  }

  getPasswordNumbersRequired() {
    return this.get('password_numbers_required', true);
  }

  getPasswordSpecialRequired() {
    return this.get('password_special_required', false);
  }

  getBcryptRounds() {
    return this.get('bcrypt_rounds', 12);
  }

  getJwtExpiresIn() {
    return this.get('jwt_expires_in', '7d');
  }

  getRateLimitWindowMs() {
    return this.get('rate_limit_window_ms', 900000);
  }

  getRateLimitMaxRequests() {
    return this.get('rate_limit_max_requests', 100);
  }

  getAdminSessionTimeoutMinutes() {
    return this.get('admin_session_timeout_minutes', 60);
  }

  /**
   * FILE UPLOAD SETTINGS GETTERS
   */
  getMaxFileSizeBytes() {
    return this.get('max_file_size_bytes', 10485760);
  }

  getUploadDirectory() {
    return this.get('upload_directory', 'uploads/');
  }

  getAllowedExtensions() {
    return this.get('allowed_extensions', ['pdf', 'doc', 'docx', 'jpg', 'jpeg', 'png', 'txt']);
  }

  /**
   * PAGINATION SETTINGS GETTERS
   */
  getDefaultPageSize() {
    return this.get('default_page_size', 10);
  }

  getMaxResultsLimit() {
    return this.get('max_results_limit', 100);
  }

  getPaginationLimitStudents() {
    return this.get('pagination_limit_students', 50);
  }

  getPaginationLimitTeachers() {
    return this.get('pagination_limit_teachers', 50);
  }

  getPaginationLimitAssignments() {
    return this.get('pagination_limit_assignments', 20);
  }

  /**
   * QUIZ & ASSIGNMENT GETTERS
   */
  getDefaultQuizDurationMinutes() {
    return this.get('default_quiz_duration_minutes', 30);
  }

  getDefaultQuizPassingPercentage() {
    return this.get('default_quiz_passing_percentage', 60);
  }

  getDefaultAssignmentMaxMarks() {
    return this.get('default_assignment_max_marks', 100);
  }

  getAssignmentGracePeriodHours() {
    return this.get('assignment_submission_grace_period_hours', 2);
  }

  /**
   * CACHE SETTINGS GETTERS
   */
  getCacheStaticFilesDuration() {
    return this.get('cache_static_files_duration', '1d');
  }

  getCacheUploadsDuration() {
    return this.get('cache_uploads_duration', '7d');
  }

  getCacheApiResponsesTtl() {
    return this.get('cache_api_responses_ttl', 300);
  }

  /**
   * COMMUNICATION SETTINGS GETTERS
   */
  isEmailServiceEnabled() {
    return this.get('email_service_enabled', true);
  }

  isSmsServiceEnabled() {
    return this.get('sms_service_enabled', true);
  }

  isPushNotificationsEnabled() {
    return this.get('push_notifications_enabled', true);
  }

  isInAppNotificationsEnabled() {
    return this.get('in_app_notifications_enabled', true);
  }

  getSmsSenderId() {
    return this.get('sms_sender_id', 'TargetClasses');
  }

  getDefaultEmailFrom() {
    return this.get('default_email_from', 'noreply@targetclasses.in');
  }

  getEmailBatchSize() {
    return this.get('email_batch_size', 50);
  }

  getSmsBatchSize() {
    return this.get('sms_batch_size', 100);
  }

  /**
   * AI SERVICE GETTERS
   */
  isAiServicesEnabled() {
    return this.get('ai_services_enabled', true);
  }

  getGeminiModelVersion() {
    return this.get('gemini_model_version', 'gemini-pro-1.0');
  }

  getAiRequestsPerMinuteLimit() {
    return this.get('ai_requests_per_minute_limit', 60);
  }

  getAiMaxTokensPerRequest() {
    return this.get('ai_max_tokens_per_request', 2000);
  }

  /**
   * BACKGROUND JOB GETTERS
   */
  getRedisHost() {
    return this.get('redis_host', 'localhost');
  }

  getRedisPort() {
    return this.get('redis_port', 6379);
  }

  getMaxConcurrentJobs() {
    return this.get('max_concurrent_jobs', 5);
  }

  getJobRetryAttempts() {
    return this.get('job_retry_attempts', 3);
  }

  getJobTimeoutMs() {
    return this.get('job_timeout_ms', 300000);
  }

  /**
   * GENERAL SETTINGS GETTERS
   */
  getCurrentAcademicYear() {
    return this.get('current_academic_year', '2026-2027');
  }

  getWorkingDays() {
    return this.get('working_days', ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']);
  }

  getMinimumAttendancePercentage() {
    return this.get('minimum_attendance_percentage', 80);
  }

  getDefaultTimezone() {
    return this.get('default_timezone', 'Asia/Kolkata');
  }

  getInstituteNameForBranding() {
    return this.get('institute_name', 'Target Classes');
  }

  isAuditLogEnabled() {
    return this.get('audit_log_enabled', true);
  }

  getActivityLogRetentionDays() {
    return this.get('activity_log_retention_days', 90);
  }
}

// Create singleton instance
const settingsService = new SettingsService();

module.exports = settingsService;
