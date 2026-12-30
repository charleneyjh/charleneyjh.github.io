// Works out which organisation an IP address belongs to, using free public
// records only (no account or key): the RDAP registry, reverse DNS, and
// Team Cymru's network list.
import { Resolver } from 'node:dns/promises';
import { isIPv6 } from 'node:net';

const HOME = /comcast|xfinity|charter comm|spectrum|\bcox comm|verizon|vzw|at&t|\batt-|\batt\.(com|net)|att services|t-mobile|tmobile|sprint|centurylink|lumen|level ?3|frontier comm|optimum|altice|cablevision|mediacom|windstream|google fiber|sonic\.net|sonic telecom|starry|webpass|monkeybrains|\brcn\b|astound|wideopenwest|starlink|space exploration|rogers|bell canada|telus|shaw comm|videotron|vodafone|telefonica|orange s\.?a|deutsche telekom|british telecom|\bbt-|virgin media|sky uk|telstra|optus|chinanet|china (telecom|mobile|unicom)|unicom|cmcc|\bntt\b|kddi|softbank|\bjio\b|airtel|singtel|broadband|telecom|telekom|cellular|wireless|\bmobile\b|cable|\bisp\b|internet service|residential|dsl|fiber|fibre/i;
const CLOUD = /amazon(?!\.com)|\baws\b|google cloud|google-cloud|microsoft|azure|msft|digitalocean|linode|akamai|ovh|hetzner|vultr|choopa|constant company|oracle cloud|cloudflare|fastly|leaseweb|m247|datacamp|cdn77|zscaler|netskope|palo alto networks|prisma access|icloud|private relay|nordvpn|expressvpn|mullvad|proton|packethub|tzulo|quadranet|psychz|hosting|datacenter|data center|\bvpn\b|\bvps\b|colo(cation|crossing)|servers?\b/i;
// Amazon's own offices, as opposed to the servers it rents out.
export const AMAZON_OFFICE = /amazon corporate/i;
const SCHOOL = /universit|college|school|institute of technology|\bacademy\b|\.edu\b|\.ac\.[a-z]{2}\b/i;
const REGISTRY = /(^|\.)(arin|ripe|apnic|lacnic|afrinic|registro|nic)\.(net|br|ad\.jp)$/i;
const PUBLIC_MAIL = /^(gmail|outlook|hotmail|yahoo|icloud|qq|163)\./i;
const TWO_PART = /^(co|com|org|net|ac|gov|edu)$/;

const clean = s => String(s || '').replace(/[\u0000-\u001f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100);

export function baseDomain(host) {
  const parts = String(host || '').toLowerCase().replace(/\.$/, '').split('.');
  if (parts.length < 2 || parts.some(p => !/^[a-z0-9-]+$/.test(p))) return '';
  const n = parts.length > 2 && parts.at(-1).length === 2 && TWO_PART.test(parts.at(-2)) ? 3 : 2;
  return parts.slice(-n).join('.');
}

const field = (entity, key) => entity.vcardArray?.[1]?.find(v => v[0] === key)?.[3];

function walk(entities = [], out = []) {
  for (const e of entities) { out.push(e); walk(e.entities, out); }
  return out;
}

export function readRegistry(record) {
  if (!record) return { name: '', domain: '' };
  const top = record.entities || [];
  const owners = top.filter(e => e.roles?.includes('registrant') && field(e, 'fn') && field(e, 'fn') !== e.handle);
  // When an internet provider hands a block to a customer, ARIN lists both; customer handles look like C01234567.
  const owner = owners.find(e => /^C\d+$/.test(e.handle)) || owners[0];
  const note = record.remarks?.find(r => !/remark/i.test(r.title || '') || /descr/i.test(r.title || ''))?.description?.[0];
  const name = clean((owner && field(owner, 'fn')) || note || record.name);
  const domains = walk(top)
    .map(e => baseDomain(String(field(e, 'email') || '').split('@')[1]))
    .filter(d => d && !REGISTRY.test(d) && !PUBLIC_MAIL.test(d) && !HOME.test(d));
  // Contacts can use an acquired company's address, so prefer the domain that matches the name.
  const plain = name.toLowerCase().replace(/[^a-z0-9]/g, '');
  const domain = domains.find(d => plain.includes(d.split('.')[0].replace(/-/g, ''))) || domains[0] || '';
  return { name, domain };
}

export function classify({ registry, network, host }) {
  // The registry names whoever leases the exact address block, so a company
  // renting a line from a phone company still shows up under its own name.
  const name = registry.name || network;
  const hostDomain = baseDomain(host);
  let kind = 'company';
  if (!name) kind = 'unknown';
  else if (SCHOOL.test(`${name} ${registry.domain} ${hostDomain}`)) kind = 'school';
  else if (CLOUD.test(name) && !AMAZON_OFFICE.test(name)) kind = 'cloud';
  else if (HOME.test(name)) kind = 'home';
  // A bare network code (such as "US-NET-12") on a phone company's network is not a company name.
  else if (/^[A-Z0-9_-]+$/.test(name) && HOME.test(network)) kind = 'home';
  const domain = kind === 'home' ? '' : registry.domain || (HOME.test(hostDomain) || CLOUD.test(hostDomain) ? '' : hostDomain);
  return { name: name || 'Unknown', domain, kind };
}

function reversed(ip) {
  if (!isIPv6(ip)) return ip.split('.').reverse().join('.');
  const [head, tail = ''] = ip.split('::');
  const h = head ? head.split(':') : [], t = tail ? tail.split(':') : [];
  const all = ip.includes('::') ? [...h, ...Array(8 - h.length - t.length).fill('0'), ...t] : h;
  return all.map(x => x.padStart(4, '0')).join('').split('').reverse().join('.');
}

// ARIN covers North America and forwards other addresses to the right regional registry.
async function registry(ip) {
  const res = await fetch(`https://rdap.arin.net/registry/ip/${ip}`, { signal: AbortSignal.timeout(6000) });
  return res.ok ? res.json() : null;
}

async function network(ip, dns) {
  const zone = isIPv6(ip) ? 'origin6' : 'origin';
  const [origin] = await dns.resolveTxt(`${reversed(ip)}.${zone}.asn.cymru.com`);
  const asn = origin.join('').split(/[ |]/)[0];
  const [info] = await dns.resolveTxt(`AS${asn}.asn.cymru.com`);
  return clean(info.join('').split('|').at(-1).replace(/,\s*[A-Z]{2}\s*$/, ''));
}

export async function lookupCompany(ip) {
  const dns = new Resolver({ timeout: 2000, tries: 2 });
  const ok = p => p.catch(() => null);
  const [record, net, hosts] = await Promise.all([ok(registry(ip)), ok(network(ip, dns)), ok(dns.reverse(ip))]);
  const result = classify({ registry: readRegistry(record), network: net || '', host: hosts?.[0] || '' });
  return { ...result, complete: Boolean(record) };
}
