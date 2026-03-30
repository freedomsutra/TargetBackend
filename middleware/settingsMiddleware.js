/**
 * Settings Middleware
 * Injects the settings service into requests for easy access
 */

const settingsService = require('../services/settingsService');

/**
 * Middleware to inject settings service into request
 */
const injectSettings = (req, res, next) => {
  req.settings = {
    // Security settings
    minPasswordLength: settingsService.getMinPasswordLength(),
    bcryptRounds: settingsService.getBcryptRounds(),
    jwtExpiresIn: settingsService.getJwtExpiresIn(),
    adminSessionTimeout: settingsService.getAdminSessionTimeoutMinutes(),
    
    // File upload
    maxFileSize: settingsService.getMaxFileSizeBytes(),
    uploadDir: settingsService.getUploadDirectory(),
    allowedExtensions: settingsService.getAllowedExtensions(),
    
    // Pagination
    defaultPageSize: settingsService.getDefaultPageSize(),
    maxResults: settingsService.getMaxResultsLimit(),
    
    // Quiz & Assessment
    defaultQuizDuration: settingsService.getDefaultQuizDurationMinutes(),
    defaultQuizPassingPercentage: settingsService.getDefaultQuizPassingPercentage(),
    defaultAssignmentMaxMarks: settingsService.getDefaultAssignmentMaxMarks(),
    
    // Communication
    emailEnabled: settingsService.isEmailServiceEnabled(),
    smsEnabled: settingsService.isSmsServiceEnabled(),
    smsSenderId: settingsService.getSmsSenderId(),
    
    // AI Services
    aiEnabled: settingsService.isAiServicesEnabled(),
    geminiModel: settingsService.getGeminiModelVersion(),
    
    // Cache
    cacheStaticFiles: settingsService.getCacheStaticFilesDuration(),
    cacheUploads: settingsService.getCacheUploadsDuration(),
    
    // General
    academicYear: settingsService.getCurrentAcademicYear(),
    timezone: settingsService.getDefaultTimezone(),
    instituteName: settingsService.getInstituteNameForBranding(),
    workingDays: settingsService.getWorkingDays(),
    minAttendance: settingsService.getMinimumAttendancePercentage(),
  };
  
  next();
};

/**
 * Utility function to validate file uploads based on settings
 */
const validateFileUpload = (file) => {
  const maxSize = settingsService.getMaxFileSizeBytes();
  const allowedExtensions = settingsService.getAllowedExtensions();
  
  if (!file) {
    return { valid: false, error: 'No file provided' };
  }
  
  if (file.size > maxSize) {
    return {
      valid: false,
      error: `File size exceeds limit of ${maxSize / (1024 * 1024)}MB`
    };
  }
  
  const ext = file.originalname.split('.').pop().toLowerCase();
  if (!allowedExtensions.includes(ext)) {
    return {
      valid: false,
      error: `File type .${ext} not allowed. Allowed: ${allowedExtensions.join(', ')}`
    };
  }
  
  return { valid: true };
};

/**
 * Get paginated query with settings-based defaults
 */
const getPaginationParams = (query = {}) => {
  let page = parseInt(query.page) || 1;
  let limit = parseInt(query.limit) || settingsService.getDefaultPageSize();
  const maxLimit = settingsService.getMaxResultsLimit();
  
  if (limit > maxLimit) {
    limit = maxLimit;
  }
  
  if (page < 1) {
    page = 1;
  }
  
  const offset = (page - 1) * limit;
  
  return { page, limit, offset };
};

module.exports = {
  injectSettings,
  validateFileUpload,
  getPaginationParams
};
