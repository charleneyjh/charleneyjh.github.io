// Records page views, clicks and time on page through /api/visit/, for /visitors/.
// Sets no cookies. A random id in localStorage tells new visitors from returning ones.
(() => {
  try {
    if (navigator.webdriver || localStorage.getItem('skip-my-visits')) return;
    const newId = () => Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 12).padEnd(10, '0');
    const user = localStorage.getItem('visitor-id') || newId();
    localStorage.setItem('visitor-id', user);
    let session = sessionStorage.getItem('visit-id');
    if (!session) {
      session = newId();
      sessionStorage.setItem('visit-id', session);
      localStorage.setItem('visit-count', (Number(localStorage.getItem('visit-count')) || 0) + 1);
    }
    const nth = Number(localStorage.getItem('visit-count')) || 1;
    const tag = (new URLSearchParams(location.search).get('for') || sessionStorage.getItem('visit-tag') || '')
      .toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 40);
    if (tag) sessionStorage.setItem('visit-tag', tag);

    let view, shownAt, shownFor;
    const send = data => navigator.sendBeacon('/api/visit/',
      JSON.stringify({ user, session, nth, tag, view, page: location.pathname, ...data }));

    function open() {
      view = newId();
      shownFor = 0;
      shownAt = document.visibilityState === 'visible' ? performance.now() : null;
      let referrer = '';
      try {
        const host = new URL(document.referrer).host;
        if (host !== location.host) referrer = host;
      } catch {}
      send({ type: 'view', referrer });
    }
    // Only time with the page on screen counts. Each report replaces the last one for this view.
    function pause() {
      if (shownAt === null) return;
      shownFor += performance.now() - shownAt;
      shownAt = null;
      const seconds = Math.round(shownFor / 1000);
      if (seconds) send({ type: 'time', seconds });
    }

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') pause();
      else if (shownAt === null) shownAt = performance.now();
    });
    addEventListener('pagehide', pause);
    addEventListener('pageshow', e => { if (e.persisted) open(); });
    document.addEventListener('click', e => {
      const target = e.target.closest?.('a, button, [role="button"], summary');
      if (!target) return;
      const label = (target.getAttribute('aria-label') || target.innerText || target.querySelector('img')?.alt || target.title || '')
        .replace(/\s+/g, ' ').trim().slice(0, 60);
      if (label) send({ type: 'click', label });
    }, true);
    open();
  } catch {}
})();
