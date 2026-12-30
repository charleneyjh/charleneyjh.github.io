const $ = id => document.getElementById(id);
const LABEL = { home: 'Home or mobile internet', cloud: 'Cloud or VPN', school: 'School', unknown: 'Not identified' };
const ERRORS = {
  password: 'That password is not right.',
  wait: 'Too many tries. Wait 15 minutes, then try again.',
  setup: 'The tracker is not set up yet. It needs its storage and a password in Vercel.',
  store: 'The saved visits could not be loaded. Try again in a minute.'
};
let events = [], applications = [], group = 'users';

const el = (tag, className, ...children) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.append(...children.filter(c => c !== '' && c != null));
  return node;
};
const small = text => text ? el('small', '', text) : '';
const when = at => new Date(at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const pageName = p => {
  const name = p.replace(/index\.html$/, '').replace(/^\/(work\/)?|\/$/g, '').replace(/-/g, ' ');
  return name ? name[0].toUpperCase() + name.slice(1) : 'Home';
};
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const duration = s => !s ? 'under 1s' : s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${Math.floor(s / 3600)}h ${Math.floor(s % 3600 / 60)}m`;
const sum = list => list.reduce((a, b) => a + b, 0);

const SOURCES = [
  [/(^|\.)google\.|^com\.google\.android\.googlequicksearchbox$|^google$/, 'Google'], [/(^|\.)bing\./, 'Bing'], [/duckduckgo/, 'DuckDuckGo'],
  [/search\.yahoo/, 'Yahoo'], [/linkedin|^lnkd\.in$/, 'LinkedIn'], [/^mail\.google|android\.gm$|mail\.|outlook|^e?mail$/, 'Email'],
  [/chatgpt|openai/, 'ChatGPT'], [/claude\.ai/, 'Claude'], [/perplexity/, 'Perplexity'], [/^t\.co$|twitter|^x\.com$/, 'X'],
  [/instagram/, 'Instagram'], [/facebook|^fb/, 'Facebook'], [/slack/, 'Slack'], [/notion/, 'Notion'], [/figma/, 'Figma'],
  [/github/, 'GitHub'], [/greenhouse/, 'Greenhouse'], [/lever\.co/, 'Lever'], [/ashbyhq/, 'Ashby'], [/workday/, 'Workday']
];
const EMAIL = SOURCES.find(([, name]) => name === 'Email')[0];
const sourceName = referrer => !referrer ? 'Direct'
  : EMAIL.test(referrer) ? 'Email'
  : SOURCES.find(([pattern]) => pattern.test(referrer))?.[1] || referrer.replace(/^www\./, '');

// events (newest first) -> users -> visits -> pages, each page with its time and clicks
function groupUsers(rows) {
  const users = new Map();
  for (const e of [...rows].reverse()) {
    if (!users.has(e.user)) users.set(e.user, { visits: new Map(), nth: 1 });
    const user = users.get(e.user);
    // Someone who visits from work once is shown under that company, even if a later visit is from home.
    if (!user.who || e.kind === 'company' || user.who.kind !== 'company') user.who = e;
    user.tag = e.tag || user.tag;
    user.nth = Math.max(user.nth, e.nth || 1);
    user.at = e.at;
    if (!user.visits.has(e.session)) user.visits.set(e.session, { at: e.at, user: e.user, pages: new Map() });
    const visit = user.visits.get(e.session), { pages } = visit;
    visit.referrer ||= e.referrer;
    if (!pages.has(e.view)) pages.set(e.view, { page: e.page, seconds: 0, clicks: [] });
    const page = pages.get(e.view);
    if (e.type === 'time') page.seconds = Math.max(page.seconds, e.seconds);
    if (e.type === 'click') page.clicks.push(e.label);
  }
  return [...users.values()].map(u => {
    const visits = [...u.visits.values()].map(v => ({ ...v, pages: [...v.pages.values()] })).reverse();
    return { ...u, visits, count: Math.max(u.nth, visits.length), seconds: sum(visits.flatMap(v => v.pages.map(p => p.seconds))) };
  }).sort((a, b) => b.at - a.at);
}

// Some networks hide the visitor's company: home internet, and the security services that work computers go through.
const WORK_PROXY = /zscaler|netskope|palo alto|prisma/i, HIDDEN = /zscaler|netskope|palo alto|prisma|cloudflare/i;
const kindLabel = who => WORK_PROXY.test(who.name) ? 'Work computer, company hidden' : /cloudflare/i.test(who.name) ? 'VPN, company hidden' : LABEL[who.kind];
const HOUR = 3600e3, DAY = 24 * HOUR;
const listNames = names => new Intl.ListFormat('en', { type: 'disjunction' }).format(names);
const day = at => new Date(at).toLocaleDateString([], { month: 'short', day: 'numeric' });

// Guesses who a hidden visitor could be, from when Charlene applied to or heard from each company.
// Points: in touch within 12 hours of the visit 3, within 2 days 2; turned down within a day after it 2;
// applied in the 3 days before 1; an office in the visitor's city 1. A guess needs 3.
function guesses(u) {
  if (u.tag || (u.who.kind !== 'home' && !HIDDEN.test(u.who.name))) return [];
  const best = applications.map(a => {
    let top = { points: 0 };
    for (const { at } of u.visits) {
      if (a.closed && at > Date.parse(a.closed)) continue;
      const why = [];
      let points = 0;
      const near = (a.contacts || []).map(c => Date.parse(c) - at).sort((x, y) => Math.abs(x) - Math.abs(y))[0];
      if (Math.abs(near) <= 2 * DAY) {
        const hours = Math.round(Math.abs(near) / HOUR);
        points += Math.abs(near) <= 12 * HOUR ? 3 : 2;
        why.push(`you were in touch ${hours ? plural(hours, 'hour') : 'less than an hour'} ${near < 0 ? 'before' : 'after'} the ${when(at)} visit`);
      }
      if (a.closed && Date.parse(a.closed) - at <= DAY) { points += 2; why.push(`they replied no on ${day(a.closed)}`); }
      const applied = (a.applied || []).map(d => Date.parse(d)).filter(d => at >= d && at - d <= 3 * DAY).pop();
      if (applied) { points++; why.push(`you applied ${day(applied)}`); }
      if (points && a.cities?.includes(u.who.city)) { points++; why.push(`they have an office in ${u.who.city}`); }
      if (points > top.points) top = { name: a.name, points, why };
    }
    return top;
  }).filter(g => g.points >= 3).sort((a, b) => b.points - a.points);
  // When more than three fit equally well, naming any of them would be random.
  return best.length > 3 && best[3].points === best[2].points ? best.filter(g => g.points > best[3].points) : best.slice(0, 3);
}
const applicationFor = who => who.kind === 'company' && who.domain
  && applications.find(a => a.domains?.includes(who.domain));

const isWork = u => Boolean(u.tag) || u.who.kind === 'company' || u.who.kind === 'school';

function userCard(u) {
  const { who } = u;
  const about = [kindLabel(who), who.domain].filter(Boolean).join(', ');
  const back = u.count > 1, maybe = guesses(u), known = applicationFor(who);
  const summary = el('summary', '',
    el('span', '', el('b', '', u.tag || who.name), small(u.tag ? `From your link, on ${who.name}` : about),
      maybe.length ? el('span', 'guess', `Possibly ${listNames(maybe.map(g => g.name))}`) : '',
      known ? el('span', 'guess', 'You applied here') : ''),
    el('span', back ? 'badge back' : 'badge', back ? 'Returning' : 'New'),
    el('span', '', sourceName(u.visits[0].referrer), small('Source')),
    el('span', '', when(u.visits[0].at), small([who.city, who.country].filter(Boolean).join(', '))),
    el('span', '', duration(u.seconds), small(`${plural(u.count, 'visit')}, ${plural(sum(u.visits.map(v => v.pages.length)), 'page view')}`)));
  const visits = u.visits.map(v => el('div', 'visit',
    el('h3', '', when(v.at), small(v.referrer ? `Came from ${sourceName(v.referrer)} (${v.referrer})` : 'Came directly')),
    el('ol', '', ...v.pages.map(p => el('li', '',
      el('span', '', pageName(p.page), small(p.clicks.length ? `Clicked: ${p.clicks.join(', ')}` : '')),
      el('span', '', duration(p.seconds)))))));
  const reasons = maybe.length ? el('div', 'visit', el('h3', '', 'Why these guesses'),
    el('ol', '', ...maybe.map(g => el('li', '', el('span', '', g.name, small(`${g.why.join(', ')}.`.replace(/^./, c => c.toUpperCase())))))),
    small('This is a guess from dates in your email. The visit itself does not name a company.')) : '';
  return el('details', 'user', summary, reasons, ...visits);
}

function eventTable(rows, users) {
  const owner = new Map(users.flatMap(u => u.visits.map(v => [v.user, u.tag || u.who.name])));
  const groups = new Map(), views = new Map();
  for (const e of rows) {
    if (e.type === 'time') { views.set(e.view, Math.max(views.get(e.view) || 0, e.seconds)); continue; }
    const name = e.type === 'view' ? `Viewed ${pageName(e.page)}` : `Clicked “${e.label}”`;
    const key = e.type === 'view' ? name : `${name} ${e.page}`;
    if (!groups.has(key)) groups.set(key, { name, type: e.type, page: e.page, at: e.at, count: 0, users: new Set(), views: [] });
    const g = groups.get(key);
    g.count++; g.users.add(e.user); g.views.push(e.view);
  }
  const heads = ['Event', 'Times', 'Users', 'Average time', 'Last', 'Who'];
  const body = [...groups.values()].sort((a, b) => b.count - a.count).map(g => {
    const name = el('th', '', g.name, small(g.type === 'click' ? `On ${pageName(g.page)}` : ''));
    name.scope = 'row';
    const times = g.views.map(v => views.get(v)).filter(Boolean);
    const names = [...new Set([...g.users].map(id => owner.get(id)))];
    return el('tr', '', name, el('td', 'num', String(g.count)), el('td', 'num', String(g.users.size)),
      el('td', 'num', g.type === 'view' && times.length ? duration(Math.round(sum(times) / times.length)) : '–'),
      el('td', 'num', when(g.at)),
      el('td', '', nameList(names)));
  });
  return table(heads, body);
}

function table(heads, body) {
  const cells = heads.map(h => { const th = el('th', '', h); th.scope = 'col'; return th; });
  return el('table', '', el('thead', '', el('tr', '', ...cells)), el('tbody', '', ...body));
}
const nameList = names => names.slice(0, 5).join(', ') + (names.length > 5 ? ` and ${names.length - 5} more` : '');

function sourceTable(users) {
  const groups = new Map();
  for (const u of users) for (const v of u.visits) {
    const name = sourceName(v.referrer);
    if (!groups.has(name)) groups.set(name, { name, visits: 0, users: new Set(), who: new Set(), at: 0 });
    const g = groups.get(name);
    g.visits++; g.users.add(v.user); g.who.add(u.tag || u.who.name); g.at = Math.max(g.at, v.at);
  }
  return table(['Source', 'Visits', 'Users', 'Last', 'Who'], [...groups.values()].sort((a, b) => b.visits - a.visits).map(g => {
    const name = el('th', '', g.name);
    name.scope = 'row';
    return el('tr', '', name, el('td', 'num', String(g.visits)), el('td', 'num', String(g.users.size)),
      el('td', 'num', when(g.at)), el('td', '', nameList([...g.who])));
  }));
}

function draw() {
  const all = groupUsers(events);
  const users = $('only').checked ? all.filter(isWork) : all;
  const ids = new Set(users.map(u => u.who.user));
  const back = all.filter(u => u.count > 1).length;
  $('summary').textContent = all.length
    ? `${plural(all.length, 'user')} since ${when(events.at(-1).at)}: ${all.length - back} new, ${back} returning.` : '';
  $('users').hidden = group !== 'users';
  $('events').hidden = group !== 'events';
  $('sources').hidden = $('source-note').hidden = group !== 'sources';
  const empty = el('p', 'empty soft', all.length ? 'No companies or schools yet. Clear the filter to see everyone.' : 'No visits yet.');
  $(group).replaceChildren(...(!users.length ? [empty]
    : group === 'users' ? users.map(userCard)
    : group === 'sources' ? [sourceTable(users)] : [eventTable(events.filter(e => ids.has(e.user)), users)]));
}

function drawLink() {
  const tag = $('tag').value.toLowerCase().trim().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '');
  $('link').textContent = tag ? `${location.origin}/?for=${tag}` : '';
  $('copy').disabled = !tag;
}

async function load(password) {
  $('message').textContent = 'Loading…';
  let data;
  try {
    const res = await fetch('/api/visitors/', { headers: { Authorization: `Bearer ${encodeURIComponent(password)}` } });
    data = await res.json();
  } catch { data = { error: 'store' }; }
  $('message').textContent = data.error ? ERRORS[data.error] || ERRORS.store : '';
  if (data.error) { if (data.error === 'password') sessionStorage.removeItem('visitors-password'); return; }
  sessionStorage.setItem('visitors-password', password);
  localStorage.setItem('skip-my-visits', '1');
  events = data.events;
  applications = data.applications || [];
  $('login').hidden = true;
  $('board').hidden = false;
  draw(); drawLink();
}

$('login').addEventListener('submit', e => { e.preventDefault(); load($('password').value); });
document.querySelectorAll('[data-group]').forEach(b => b.addEventListener('click', () => {
  group = b.dataset.group;
  document.querySelectorAll('[data-group]').forEach(x => x.setAttribute('aria-pressed', x === b));
  draw();
}));
$('only').addEventListener('change', draw);
$('tag').addEventListener('input', drawLink);
$('copy').addEventListener('click', async () => {
  await navigator.clipboard.writeText($('link').textContent);
  $('copy').textContent = 'Copied';
  setTimeout(() => { $('copy').textContent = 'Copy link'; }, 1500);
});
const saved = sessionStorage.getItem('visitors-password');
if (saved) load(saved);
