// Barre latérale : ouverture sur téléphone (☰), mode réduit sur ordinateur, nom du mode dans l'en-tête.
(() => {
  const body = document.body;
  const sidebar = document.getElementById('sidebar');
  const toggle = document.getElementById('navToggle');
  const overlay = document.getElementById('sbOverlay');
  const collapse = document.getElementById('sbCollapse');
  const tabs = document.getElementById('tabs');
  if (!sidebar || !toggle) return;

  const isMobile = () => window.matchMedia('(max-width: 1023px)').matches;

  // --- ouvrir / fermer (téléphone)
  function setOpen(open) {
    body.classList.toggle('nav-open', open);
    toggle.setAttribute('aria-expanded', String(open));
    toggle.setAttribute('aria-label', open ? 'Fermer le menu' : 'Ouvrir le menu');
    if (open) sidebar.querySelector('.tabs button.on, .tabs button')?.focus({ preventScroll: true });
  }
  toggle.addEventListener('click', () => setOpen(!body.classList.contains('nav-open')));
  overlay.addEventListener('click', () => setOpen(false));
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && body.classList.contains('nav-open')) { setOpen(false); toggle.focus(); } });
  // choisir un mode ferme le menu (le clic est traité par le jeu avant)
  tabs.addEventListener('click', (e) => { if (e.target.closest('button') && isMobile()) setTimeout(() => setOpen(false), 120); });
  // glisser vers la gauche pour fermer
  let x0 = null;
  sidebar.addEventListener('touchstart', (e) => { x0 = e.touches[0].clientX; }, { passive: true });
  sidebar.addEventListener('touchend', (e) => { if (x0 != null && e.changedTouches[0].clientX - x0 < -60) setOpen(false); x0 = null; }, { passive: true });
  // ouvrir le compte depuis le menu ferme aussi le menu (les fenêtres s'affichent par-dessus)
  sidebar.querySelector('.sb-foot')?.addEventListener('click', (e) => { if (e.target.closest('#loginBtn, #accBtn') && isMobile()) setOpen(false); });

  // --- mode réduit (ordinateur) : choix mémorisé, sinon automatique selon la largeur
  let pref = null;
  try { pref = localStorage.getItem('sb-mini'); } catch {}
  function applyMini() {
    const mini = pref != null ? pref === '1' : window.innerWidth < 1280;
    body.classList.toggle('sb-mini', mini && !isMobile());
    collapse.title = mini ? 'Agrandir le menu' : 'Réduire le menu';
    collapse.setAttribute('aria-label', collapse.title);
  }
  collapse.addEventListener('click', () => {
    pref = body.classList.contains('sb-mini') ? '0' : '1';
    try { localStorage.setItem('sb-mini', pref); } catch {}
    applyMini();
  });
  window.addEventListener('resize', () => { applyMini(); if (!isMobile()) setOpen(false); });
  applyMini();

  // --- infobulles en mode réduit + nom du mode dans l'en-tête (téléphone)
  const buttons = [...tabs.querySelectorAll('button')];
  for (const b of buttons) b.title = b.querySelector('.nav-t')?.textContent.trim() || '';
  const topMode = document.getElementById('topMode');
  const syncMode = () => { const on = tabs.querySelector('button.on'); if (topMode && on) topMode.textContent = on.querySelector('.nav-t')?.textContent.trim() || ''; };
  new MutationObserver(syncMode).observe(tabs, { subtree: true, attributes: true, attributeFilter: ['class'] });
  syncMode();

  // --- pastille rouge sur ☰ quand quelqu'un te défie
  const incoming = document.getElementById('incoming');
  const dot = document.getElementById('navDot');
  if (incoming && dot) new MutationObserver(() => dot.classList.toggle('hidden', !incoming.children.length)).observe(incoming, { childList: true });
})();
