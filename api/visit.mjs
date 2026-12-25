// Records one event (a page view, a click, or time on a page) and the visitor's organisation.
import { isIP } from 'node:net';
import { lookupCompany } from './_lib/company.mjs';
import { redis, ipCode, clientIp } from './_lib/store.mjs';

const BOT = /bot|crawl|spider|slurp|preview|headless|lighthouse|monitor|facebookexternalhit|embedly|curl|wget|python|node-fetch|axios/i;
const KEEP = 10000; // about 3 MB, under Vercel's 4.5 MB response limit for the dashboard
const HOURLY_LIMIT = 600;
const ID = /^[a-z0-9-]{8,40}$/;
const done = status => new Response(null, { status });

export async function POST(request) {
  const h = request.headers;
  let from = '';
  try { from = new URL(h.get('origin')).host; } catch {}
  if (!from || from !== h.get('host')) return done(403);
  if (!h.get('user-agent') || BOT.test(h.get('user-agent'))) return done(204);
  if (!process.env.KV_REST_API_URL || !process.env.VISITORS_PASSWORD) return done(204);

  const ip = clientIp(request);
  if (!isIP(ip)) return done(204);

  let body;
  try {
    const raw = await request.text();
    if (raw.length > 1500) return done(413);
    body = JSON.parse(raw);
  } catch { return done(400); }
  const { type, user, session, view: viewId, page, nth, tag, referrer, label, seconds } = body || {};
  if (![user, session, viewId].every(id => ID.test(id)) || !/^\/[\w\-/.]{0,150}$/.test(page)) return done(400);
  const detail = {
    view: () => ({ referrer: /^[a-z0-9.-]{1,100}$/i.test(referrer) ? referrer : undefined }),
    click: () => typeof label === 'string' && label.trim() && { label: label.trim().slice(0, 60) },
    time: () => Number.isInteger(seconds) && seconds > 0 && { seconds: Math.min(seconds, 14400) }
  };
  const extraFields = Object.hasOwn(detail, type) && detail[type]();
  if (!extraFields) return done(400);

  try {
    const code = ipCode(ip);
    const [count, , saved] = await redis(
      ['INCR', `rate:${code}`], ['EXPIRE', `rate:${code}`, 3600, 'NX'], ['GET', `company:${code}`]);
    if (count > HOURLY_LIMIT) return done(429);

    let company = saved && JSON.parse(saved);
    const extra = [];
    if (!company) {
      const { complete, ...found } = await lookupCompany(ip);
      company = found;
      extra.push(['SET', `company:${code}`, JSON.stringify(found), 'EX', complete ? 30 * 86400 : 3600]);
    }
    let city = '';
    try { city = decodeURIComponent(h.get('x-vercel-ip-city') || ''); } catch {}
    const row = {
      at: Date.now(), type, user, session, view: viewId, page, ...extraFields, ...company, city,
      country: h.get('x-vercel-ip-country') || '',
      nth: Number.isInteger(nth) && nth > 0 && nth < 10000 ? nth : 1,
      tag: /^[a-z0-9-]{1,40}$/.test(tag) ? tag : undefined
    };
    await redis(...extra, ['LPUSH', 'events', JSON.stringify(row)], ['LTRIM', 'events', 0, KEEP - 1]);
  } catch (error) {
    console.error('Event not saved:', error.message);
    return done(500);
  }
  return done(204);
}
