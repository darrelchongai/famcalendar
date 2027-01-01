// Run once a day by Vercel Cron (see vercel.json): 01:00 UTC = 9 AM Singapore time.
// Sends each signed-up device the list of TOMORROW's activities. Sends nothing if there are none.
// It sends at most once per day. Without CRON_SECRET set, it also only runs during the 9 AM hour.
const { redisCmd } = require('./calendar');
const { send, SUBS } = require('../lib/push');

const DAY = 86400000;
const SG_OFFSET = 8 * 3600000; // Singapore has no daylight saving
const dayNum = (k) => { const [y, m, d] = k.split('-').map(Number); return Date.UTC(y, m - 1, d) / DAY; };
const dayKey = (n) => new Date(n * DAY).toISOString().slice(0, 10);

function monthShift(k, n) { // same day-of-month n months later, clamped to month end
  const [y, m, d] = k.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  t.setUTCDate(Math.min(d, last));
  return t.toISOString().slice(0, 10);
}

// Does event e happen on date `key`? Same rules as the app (repeats, multi-day, single deleted dates).
function occursOn(e, key) {
  if (!e.date || key < e.date) return false;
  const end = e.endDate && e.endDate >= e.date ? e.endDate : e.date;
  if (!e.repeat || e.repeat === 'none') return key <= end;
  const span = dayNum(end) - dayNum(e.date);
  const skipped = (s) => Array.isArray(e.skip) && e.skip.includes(s);
  const covers = (s) => key >= s && dayNum(key) - dayNum(s) <= span && !skipped(s) && !(e.until && s > e.until);
  if (e.repeat === 'weekly') {
    const diff = dayNum(key) - dayNum(e.date);
    for (let k = Math.max(0, Math.ceil((diff - span) / 7)); k <= Math.floor(diff / 7); k++) {
      if (covers(dayKey(dayNum(e.date) + k * 7))) return true;
    }
    return false;
  }
  const [ky, km] = key.split('-').map(Number), [ey, em] = e.date.split('-').map(Number);
  const months = (ky - ey) * 12 + (km - em);
  for (let k = Math.max(0, months - Math.ceil(span / 28) - 1); k <= months; k++) {
    if (covers(monthShift(e.date, k))) return true;
  }
  return false;
}

const fmt12 = (t) => { const [h, m] = t.split(':').map(Number); return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; };

// The notification for date `key`, or null if nothing is on.
function message(data, key) {
  const list = (data.events || []).filter((e) => occursOn(e, key))
    .sort((a, b) => (a.allDay ? '' : a.start || '').localeCompare(b.allDay ? '' : b.start || ''));
  if (!list.length) return null;
  const name = (id) => ((data.members || []).find((m) => m.id === id) || {}).name;
  const lines = list.map((e) => {
    const when = e.allDay ? 'All day' : e.start ? fmt12(e.start) : '';
    const who = name(e.memberId);
    return `${when ? when + ' · ' : ''}${e.title}${who ? ` (${who})` : ''}`;
  });
  const day = new Date(dayNum(key) * DAY).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
  return { title: `Tomorrow, ${day}`, body: lines.join('\n') };
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const now = new Date(Date.now() + SG_OFFSET);
  const secret = process.env.CRON_SECRET;
  if (secret ? req.headers.authorization !== `Bearer ${secret}` : now.getUTCHours() !== 9) {
    return res.status(403).json({ error: 'Not allowed' });
  }
  try {
    const tomorrow = dayKey(Math.floor(now.getTime() / DAY) + 1);
    const first = await redisCmd(['SET', `famcal:reminded:${tomorrow}`, '1', 'NX', 'EX', 3 * 86400]);
    if (!first) return res.status(200).json({ sent: 0, note: 'already sent today' });
    const raw = await redisCmd(['GET', 'famcal:data']);
    const msg = raw && message(JSON.parse(raw), tomorrow);
    if (!msg) return res.status(200).json({ sent: 0, note: 'nothing tomorrow' });
    const subs = (await redisCmd(['HVALS', SUBS])) || [];
    const results = await Promise.all(subs.map((s) => send(JSON.parse(s), msg)));
    return res.status(200).json({ sent: results.filter(Boolean).length });
  } catch (e) {
    console.error('remind error:', e && e.message);
    return res.status(500).json({ error: 'Server error' });
  }
};
module.exports.message = message;
module.exports.occursOn = occursOn;
