const twilio = require('twilio');

const accountSid = process.env.TWILIO_ACCOUNT_SID;
const authToken = process.env.TWILIO_AUTH_TOKEN;
const fromPhone = process.env.TWILIO_PHONE_NUMBER;
const whatsappFrom = process.env.TWILIO_WHATSAPP_NUMBER;

let client;
if (accountSid && authToken) {
  client = twilio(accountSid, authToken);
} else {
  console.warn('Twilio credentials not configured. TwilioService will run in no-op mode.');
}

async function sendSms(to, message) {
  if (!client || !fromPhone) {
    console.warn('Twilio SMS disabled: missing config', { to, message });
    return null;
  }

  const formattedTo = to.startsWith('+') ? to : `+${to}`;

  const result = await client.messages.create({
    body: message,
    from: fromPhone,
    to: formattedTo
  });

  return result;
}

async function sendWhatsapp(to, message) {
  if (!client || !whatsappFrom) {
    console.warn('Twilio WhatsApp disabled: missing config', { to, message });
    return null;
  }

  const formattedTo = to.startsWith('whatsapp:') ? to : `whatsapp:${to.startsWith('+') ? to : `+${to}`}`;

  const result = await client.messages.create({
    body: message,
    from: `whatsapp:${whatsappFrom}`,
    to: formattedTo
  });

  return result;
}

module.exports = {
  sendSms,
  sendWhatsapp
};
