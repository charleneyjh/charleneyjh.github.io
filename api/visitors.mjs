// Returns the saved visits to whoever has the password.
import { createHash, timingSafeEqual } from 'node:crypto';
import { AMAZON_OFFICE } from './_lib/company.mjs';
import { redis, ipCode, clientIp, reply } from './_lib/store.mjs';

const hash = s => createHash('sha256').update(s).digest();

// A mistake in the list should not take the whole dashboard down.
let applications = [];
try {
  applications = JSON.parse(process.env.APPLICATIONS || '[]');
  console.log(`Applications list: ${applications.length} companies`);
} catch { console.error('The APPLICATIONS setting is not valid JSON.'); }

export async function GET(request) {
  const password = process.env.VISITORS_PASSWORD;
  if (!password || !process.env.KV_REST_API_URL) return reply({ error: 'setup' }, 503);
  try {
    const key = `tries:${ipCode(clientIp(request))}`;
    const [tries] = await redis(['GET', key]);
    if (Number(tries) >= 10) return reply({ error: 'wait' }, 429);
    let given = '';
    try { given = decodeURIComponent((request.headers.get('authorization') || '').replace(/^Bearer /, '')); } catch {}
    if (!timingSafeEqual(hash(given), hash(password))) {
      await redis(['INCR', key], ['EXPIRE', key, 900]);
      return reply({ error: 'password' }, 401);
    }
    // `applications` is private: it is a server-side setting in Vercel (APPLICATIONS), only sent after the password check.
    const [rows] = await redis(['LRANGE', 'events', 0, -1]);
    const events = rows.map(r => JSON.parse(r));
    for (const e of events) if (AMAZON_OFFICE.test(e.name)) e.kind = 'company';
    return reply({ events, applications });
  } catch (error) {
    console.error('Visits not loaded:', error.message);
    return reply({ error: 'store' }, 502);
  }
}
