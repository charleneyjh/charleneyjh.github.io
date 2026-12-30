const $ = id => document.getElementById(id);
const LABEL = { home: 'Home or mobile internet', cloud: 'Cloud, VPN or security service', school: 'School', unknown: 'Not identified' };
const ERRORS = {
  password: 'That password is not right.',
  wait: 'Too many tries. Wait 15 minutes, then try again.',
  setup: 'The tracker is not set up yet. It needs its storage and a password in Vercel.',
  store: 'The saved visits could not be loaded. Try again in a minute.'
};
let events = [], group = 'users';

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

// Only a company's or school's own network says who the visitor is. Anything else is shown as unknown, with the network name.
const isNamed = who => who.kind === 'company' || who.kind === 'school';
const nameOf = u => u.tag || (isNamed(u.who) ? u.who.name : `Company unknown (${u.who.name})`);
const isWork = u => Boolean(u.tag) || isNamed(u.who);

function userCard(u) {
  const { who } = u;
  const about = isNamed(who) ? [LABEL[who.kind], who.domain].filter(Boolean).join(', ')
    : who.kind === 'unknown' ? 'Network not identified' : `Network: ${who.name} (${LABEL[who.kind].replace(/^./, c => c.toLowerCase())})`;
  const back = u.count > 1;
  const summary = el('summary', '',
    el('span', '', el('b', '', u.tag || (isNamed(who) ? who.name : 'Company unknown')), small(u.tag ? `From your link, on ${who.name}` : about)),
    el('span', back ? 'badge back' : 'badge', back ? 'Returning' : 'New'),
    el('span', '', sourceName(u.visits[0].referrer), small('Source')),
    el('span', '', when(u.visits[0].at), small([who.city, who.country].filter(Boolean).join(', '))),
    el('span', '', duration(u.seconds), small(`${plural(u.count, 'visit')}, ${plural(sum(u.visits.map(v => v.pages.length)), 'page view')}`)));
  const visits = u.visits.map(v => el('div', 'visit',
    el('h3', '', when(v.at), small(v.referrer ? `Came from ${sourceName(v.referrer)} (${v.referrer})` : 'Came directly')),
    el('ol', '', ...v.pages.map(p => el('li', '',
      el('span', '', pageName(p.page), small(p.clicks.length ? `Clicked: ${p.clicks.join(', ')}` : '')),
      el('span', '', duration(p.seconds)))))));
  return el('details', 'user', summary, ...visits);
}

function eventTable(rows, users) {
  const owner = new Map(users.flatMap(u => u.visits.map(v => [v.user, nameOf(u)])));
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
    g.visits++; g.users.add(v.user); g.who.add(nameOf(u)); g.at = Math.max(g.at, v.at);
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
