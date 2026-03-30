const axios = require('axios');

const authKey = process.env.MSG91_AUTH_KEY;
const senderId = process.env.MSG91_SENDER_ID || 'TARGET';
const route = process.env.MSG91_ROUTE || '4'; // Transactional route
const country = process.env.MSG91_COUNTRY || '91'; // India

let isConfigured = false;
if (authKey) {
  isConfigured = true;
} else {
  console.warn('MSG91 credentials not configured. MSG91Service will run in no-op mode.');
}

async function sendSms(to, message) {
  if (!isConfigured) {
    console.warn('MSG91 SMS disabled: missing config', { to, message });
    return {
      success: false,
      error: 'MSG91 not configured',
      provider: 'msg91'
    };
  }

  try {
    // Clean phone number - remove + and country code if present
    let cleanNumber = to.replace(/\D/g, '');
    if (cleanNumber.startsWith('91') && cleanNumber.length > 10) {
      cleanNumber = cleanNumber.substring(2);
    }

    const url = `https://api.msg91.com/api/sendhttp.php`;

    const params = {
      authkey: authKey,
      mobiles: cleanNumber,
      message: message,
      sender: senderId,
      route: route,
      country: country
    };

    const response = await axios.get(url, { params });

    // MSG91 returns response in format: "message_id|status|description"
    const responseData = response.data;
    const parts = responseData.split('|');

    if (parts[0] && parts[0] !== '0') {
      // Success - message ID is returned
      return {
        success: true,
        messageId: parts[0],
        status: parts[1] || 'sent',
        description: parts[2] || 'Message sent successfully',
        provider: 'msg91'
      };
    } else {
      // Error
      return {
        success: false,
        error: parts[2] || 'Unknown error',
        status: parts[1] || 'failed',
        provider: 'msg91'
      };
    }

  } catch (error) {
    console.error('MSG91 SMS sending failed:', error.response?.data || error.message);
    return {
      success: false,
      error: error.response?.data?.message || error.message,
      provider: 'msg91'
    };
  }
}

async function sendBulkSms(recipients, message) {
  if (!isConfigured) {
    console.warn('MSG91 bulk SMS disabled: missing config', { recipients: recipients.length, message });
    return {
      success: false,
      error: 'MSG91 not configured',
      provider: 'msg91'
    };
  }

  try {
    // Clean phone numbers
    const cleanNumbers = recipients.map(to => {
      let cleanNumber = to.replace(/\D/g, '');
      if (cleanNumber.startsWith('91') && cleanNumber.length > 10) {
        cleanNumber = cleanNumber.substring(2);
      }
      return cleanNumber;
    }).join(',');

    const url = `https://api.msg91.com/api/sendhttp.php`;

    const params = {
      authkey: authKey,
      mobiles: cleanNumbers,
      message: message,
      sender: senderId,
      route: route,
      country: country
    };

    const response = await axios.get(url, { params });

    const responseData = response.data;
    const parts = responseData.split('|');

    if (parts[0] && parts[0] !== '0') {
      return {
        success: true,
        messageId: parts[0],
        status: parts[1] || 'sent',
        description: parts[2] || 'Bulk messages sent successfully',
        provider: 'msg91',
        recipientCount: recipients.length
      };
    } else {
      return {
        success: false,
        error: parts[2] || 'Unknown error',
        status: parts[1] || 'failed',
        provider: 'msg91'
      };
    }

  } catch (error) {
    console.error('MSG91 bulk SMS sending failed:', error.response?.data || error.message);
    return {
      success: false,
      error: error.response?.data?.message || error.message,
      provider: 'msg91'
    };
  }
}

async function getBalance() {
  if (!isConfigured) {
    return { success: false, error: 'MSG91 not configured' };
  }

  try {
    const url = `https://api.msg91.com/api/balance.php`;
    const params = {
      authkey: authKey,
      type: 1 // Get balance
    };

    const response = await axios.get(url, { params });

    // MSG91 balance response format: "balance|type|description"
    const parts = response.data.split('|');

    return {
      success: true,
      balance: parseFloat(parts[0]) || 0,
      type: parts[1] || 'unknown',
      description: parts[2] || 'Balance retrieved'
    };

  } catch (error) {
    console.error('MSG91 balance check failed:', error.response?.data || error.message);
    return {
      success: false,
      error: error.response?.data?.message || error.message
    };
  }
}

module.exports = {
  sendSms,
  sendBulkSms,
  getBalance,
};