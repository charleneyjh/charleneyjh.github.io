// Returns the saved visits to whoever has the password.
import { createHash, timingSafeEqual } from 'node:crypto';
import { redis, ipCode, clientIp, reply } from './_lib/store.mjs';

const hash = s => createHash('sha256').update(s).digest();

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
    const [rows] = await redis(['LRANGE', 'events', 0, -1]);
    return reply({ events: rows.map(r => JSON.parse(r)) });
  } catch (error) {
    console.error('Visits not loaded:', error.message);
    return reply({ error: 'store' }, 502);
  }
}
