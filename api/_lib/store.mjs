// Minimal client for the Upstash Redis store connected to this Vercel project.
import { createHmac } from 'node:crypto';

export async function redis(...commands) {
  const url = process.env.KV_REST_API_URL, token = process.env.KV_REST_API_TOKEN;
  if (!url || !token) throw new Error('No visitor store is connected');
  const res = await fetch(`${url}/pipeline`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(commands),
    signal: AbortSignal.timeout(5000)
  });
  if (!res.ok) throw new Error(`Visitor store answered ${res.status}`);
  const rows = await res.json();
  const failed = rows.find(r => r.error);
  if (failed) throw new Error(failed.error);
  return rows.map(r => r.result);
}

// IP addresses are never saved. Only this one-way code is, to avoid repeat lookups.
export const ipCode = ip => createHmac('sha256', process.env.VISITORS_PASSWORD).update(ip).digest('hex').slice(0, 24);

export const clientIp = request =>
  (request.headers.get('x-vercel-forwarded-for') || request.headers.get('x-forwarded-for') || '').split(',')[0].trim();

export const reply = (body, status = 200) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' } });
