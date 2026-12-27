/* Trajet's help pages (FAQ, roadmap) in English or Quebec French ("tu").
   They follow the app: the language you picked there (saved on this phone), else your phone's language.
   Each translated element carries its French in data-fr; the English stays in the page itself. */
(() => {
  const d = document.documentElement;
  let L = (() => {
    try { const v = JSON.parse(localStorage.getItem('lang')); if (v === 'fr' || v === 'en') return v; } catch {}
    return /^fr\b/i.test(navigator.language || '') ? 'fr' : 'en';
  })();
  const swap = (el, key, get, set) => {
    const en = 'en' + key, fr = 'fr' + key;
    if (el.dataset[en] == null) el.dataset[en] = get(el);
    set(el, L === 'fr' ? el.dataset[fr] : el.dataset[en]);
  };
  const apply = () => {
    d.lang = L;
    for (const el of document.querySelectorAll('[data-fr]')) swap(el, '', e => e.innerHTML, (e, v) => { e.innerHTML = v; });
    for (const el of document.querySelectorAll('[data-fr-label]')) swap(el, 'Label', e => e.getAttribute('aria-label'), (e, v) => e.setAttribute('aria-label', v));
    for (const el of document.querySelectorAll('[data-fr-content]')) swap(el, 'Content', e => e.getAttribute('content'), (e, v) => e.setAttribute('content', v));
    const b = document.getElementById('langBtn');
    if (b) {
      b.textContent = b.dataset.long != null ? (L === 'fr' ? 'English' : 'Français') : (L === 'fr' ? 'EN' : 'FR');
      b.lang = L === 'fr' ? 'en' : 'fr';
      b.setAttribute('aria-label', L === 'fr' ? 'Switch to English' : 'Passer en français');
    }
  };
  document.getElementById('langBtn')?.addEventListener('click', () => {
    L = L === 'fr' ? 'en' : 'fr';
    try { localStorage.setItem('lang', JSON.stringify(L)); } catch {}
    apply();
  });
  apply();
})();
