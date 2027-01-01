// Turn morning reminders on or off for one device. Needs a signed-in device (the 24-hour sign-in).
const { redisCmd, sessionOk } = require('./calendar');
const { vapid, send, SUBS } = require('../lib/push');

const MAX_DEVICES = 30;
// only real browser push services, so this endpoint can't be used to make the server call other addresses
const PUSH_HOSTS = /(^|\.)(push\.apple\.com|fcm\.googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com)$/;

function validEndpoint(s) {
  try { const u = new URL(s); return u.protocol === 'https:' && PUSH_HOSTS.test(u.hostname) && s.length < 1000; }
  catch (e) { return false; }
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (process.env.FAMCAL_PASSCODE && !sessionOk(req.headers['x-session'])) {
    return res.status(401).json({ error: 'Sign in first' });
  }
  try {
    if (req.method === 'GET') return res.status(200).json({ publicKey: (await vapid()).publicKey });
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body || {};
    const endpoint = body.endpoint;
    if (!validEndpoint(endpoint)) return res.status(400).json({ error: 'Not a push subscription' });

    if (req.method === 'DELETE') {
      await redisCmd(['HDEL', SUBS, endpoint]);
      return res.status(200).json({ ok: true });
    }
    if (req.method === 'POST') {
      const { p256dh, auth } = body.keys || {};
      if (typeof p256dh !== 'string' || typeof auth !== 'string' || p256dh.length > 200 || auth.length > 100) {
        return res.status(400).json({ error: 'Not a push subscription' });
      }
      const known = await redisCmd(['HEXISTS', SUBS, endpoint]);
      if (!Number(known) && Number(await redisCmd(['HLEN', SUBS])) >= MAX_DEVICES) {
        return res.status(429).json({ error: 'Too many devices' });
      }
      const sub = { endpoint, keys: { p256dh, auth } };
      await redisCmd(['HSET', SUBS, endpoint, JSON.stringify(sub)]);
      const sent = await send(sub, { title: 'Reminders are on', body: "At about 9 AM you'll get a list of the next day's activities." });
      return res.status(200).json({ ok: true, sent });
    }
    res.setHeader('Allow', 'GET, POST, DELETE');
    return res.status(405).json({ error: 'Method not allowed' });
  } catch (e) {
    console.error('push api error:', e && e.message);
    return res.status(500).json({ error: 'Server error' });
  }
};
