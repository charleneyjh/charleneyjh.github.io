import { lookupCompany } from './_lib/company.mjs';
export async function GET() {
  const ips = ['17.1.1.1','104.132.0.1','63.140.32.5','73.15.1.1','52.10.1.1','171.64.1.1','199.16.156.10','12.15.160.1','2601:640::1','81.2.69.160','131.107.0.1','204.14.232.1','216.113.160.1','108.171.128.1'];
  const out = {};
  await Promise.all(ips.map(async ip => { out[ip] = await lookupCompany(ip); }));
  return Response.json(out);
}
