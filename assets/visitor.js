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

    const embedded = parent !== window; // the garden runs in a frame on the home page
    let view = null, shownAt = null, shownFor = 0;
    let inView = !embedded, covered = false;
    const send = data => navigator.sendBeacon('/api/visit/',
      JSON.stringify({ user, session, nth, tag, view, page: location.pathname, ...data }));

    function open() {
      view = newId();
      shownFor = 0;
      shownAt = null;
      // Where they came from: a utm_source on the link if there is one, or the site that linked here.
      let referrer = embedded ? '' : (new URLSearchParams(location.search).get('utm_source') || '').toLowerCase().replace(/[^a-z0-9.-]/g, '');
      try {
        const host = new URL(document.referrer).host;
        if (!referrer && host !== location.host) referrer = host;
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

    function update() {
      const shown = document.visibilityState === 'visible' && inView && !covered;
      if (!shown) return pause();
      if (!view) open();
      if (shownAt === null) shownAt = performance.now();
    }

    document.addEventListener('visibilitychange', update);
    addEventListener('pagehide', pause);
    addEventListener('pageshow', e => { if (e.persisted) { view = null; update(); } });
    if (embedded) {
      // The garden counts once half of it, or half the screen, is showing. The home page's clock stops meanwhile.
      new parent.IntersectionObserver(([entry]) => {
        const half = (entry.rootBounds?.height || Infinity) / 2;
        inView = entry.intersectionRatio >= 0.5 || entry.intersectionRect.height >= half;
        parent.document.dispatchEvent(new CustomEvent('embed-shown', { detail: inView }));
        update();
      }, { threshold: [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7] }).observe(frameElement);
    } else {
      document.addEventListener('embed-shown', e => { covered = e.detail; update(); });
    }

    const click = label => {
      if (!view) open();
      send({ type: 'click', label });
    };
    document.addEventListener('track-click', e => click(e.detail));
    document.addEventListener('click', e => {
      if (!e.isTrusted) return;
      const target = e.target.closest?.('a, button, [role="button"], summary');
      if (!target) return;
      const label = (target.getAttribute('aria-label') || target.innerText || target.querySelector('img')?.alt || target.title || '')
        .replace(/\s+/g, ' ').trim().slice(0, 60);
      if (label) click(label);
    }, true);
    if (!embedded) open();
    update();
  } catch {}
})();
