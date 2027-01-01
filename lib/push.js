// Web push helpers. The server creates its own VAPID key pair on first use and keeps it in Redis.
const webpush = require('web-push');
const { redisCmd } = require('../api/calendar');

const KEYS = 'famcal:vapid';
const SUBS = 'famcal:push'; // hash: endpoint -> subscription JSON

async function vapid() {
  let raw = await redisCmd(['GET', KEYS]);
  if (!raw) {
    await redisCmd(['SET', KEYS, JSON.stringify(webpush.generateVAPIDKeys()), 'NX']);
    raw = await redisCmd(['GET', KEYS]);
  }
  return JSON.parse(raw);
}

// Send one notification. Subscriptions the push service reports as gone are removed.
async function send(sub, message) {
  const k = await vapid();
  try {
    await webpush.sendNotification(sub, JSON.stringify(message), {
      vapidDetails: { subject: 'https://famcalendar-inky.vercel.app', publicKey: k.publicKey, privateKey: k.privateKey },
      TTL: 12 * 60 * 60,
    });
    return true;
  } catch (e) {
    if (e.statusCode === 404 || e.statusCode === 410) await redisCmd(['HDEL', SUBS, sub.endpoint]);
    else console.error('push failed:', e.statusCode || e.message);
    return false;
  }
}

module.exports = { vapid, send, SUBS };
