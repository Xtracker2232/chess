// Thème de Noël : guirlande, neige qui tombe, étoiles en cas de victoire.
// Indépendant du jeu : supprimer ce fichier (et noel.css) retire tout le thème.

const body = document.body;
if (body.classList.contains('noel')) {
  // --- guirlande lumineuse
  const garland = document.createElement('div');
  garland.className = 'garland';
  const n = Math.max(10, Math.round(window.innerWidth / 48));
  garland.innerHTML = `<svg preserveAspectRatio="none" viewBox="0 0 100 26"><path d="M0 6 ${Array.from({ length: n }, (_, i) => `Q ${((i + 0.5) * 100) / n} ${i % 2 ? 12 : 18} ${((i + 1) * 100) / n} 6`).join(' ')}" fill="none" stroke="#2f3d35" stroke-width=".6" vector-effect="non-scaling-stroke"/></svg><div class="bulbs">${'<i class="bulb"></i>'.repeat(n)}</div>`;
  body.prepend(garland);

  // --- petit mot dans l'en-tête + bouton neige
  document.querySelector('.brand')?.insertAdjacentHTML('beforeend', '<span class="noel-tag">Joyeux Noël 🎄</span>');
  const snowBtn = document.createElement('button');
  snowBtn.className = 'snow-btn';
  snowBtn.title = 'Activer / couper la neige';
  snowBtn.textContent = '❄';
  const wrap = document.createElement('div'); // garder la neige et le compte groupés à droite
  wrap.style.cssText = 'display:flex;align-items:center;gap:8px';
  const account = document.getElementById('account');
  if (account) { account.replaceWith(wrap); wrap.append(snowBtn, account); }

  // --- neige
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let snowOn = !reduced;
  try { const v = localStorage.getItem('noel-snow'); if (v !== null) snowOn = v === '1'; } catch {}
  const canvas = document.createElement('canvas');
  canvas.id = 'snow';
  body.append(canvas);
  const ctx = canvas.getContext('2d');
  let W = 0, H = 0, flakes = [], raf = 0;
  const count = () => Math.min(140, Math.round((window.innerWidth * window.innerHeight) / 14000));
  function resize() {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    W = window.innerWidth; H = window.innerHeight;
    canvas.width = W * dpr; canvas.height = H * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const target = count();
    while (flakes.length < target) flakes.push(newFlake(true));
    flakes.length = target;
  }
  function newFlake(anywhere) {
    const r = Math.random() * 2.4 + 0.8;
    return { x: Math.random() * W, y: anywhere ? Math.random() * H : -10, r, vy: 0.35 + r * 0.32, sway: Math.random() * Math.PI * 2, swaySpeed: 0.005 + Math.random() * 0.012, o: 0.45 + Math.random() * 0.5 };
  }
  function frame() {
    ctx.clearRect(0, 0, W, H);
    for (const f of flakes) {
      f.y += f.vy; f.sway += f.swaySpeed; f.x += Math.sin(f.sway) * 0.45;
      if (f.y > H + 10) Object.assign(f, newFlake(false));
      ctx.globalAlpha = f.o;
      ctx.beginPath(); ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2); ctx.fillStyle = '#fff'; ctx.fill();
    }
    raf = requestAnimationFrame(frame);
  }
  function setSnow(on) {
    snowOn = on;
    body.classList.toggle('no-snow', !on);
    snowBtn.classList.toggle('off', !on);
    cancelAnimationFrame(raf);
    if (on && !document.hidden) { resize(); frame(); } else ctx.clearRect(0, 0, W, H);
  }
  snowBtn.onclick = () => { setSnow(!snowOn); try { localStorage.setItem('noel-snow', snowOn ? '1' : '0'); } catch {} };
  window.addEventListener('resize', () => snowOn && resize());
  document.addEventListener('visibilitychange', () => { cancelAnimationFrame(raf); if (snowOn && !document.hidden) frame(); }); // pause onglet caché
  setSnow(snowOn);

  // --- pluie d'étoiles quand on gagne
  const over = document.getElementById('over');
  if (over) new MutationObserver(() => {
    if (over.classList.contains('hidden') || !/Victoire/.test(document.getElementById('overTitle')?.textContent || '') || reduced) return;
    const box = over.querySelector('.modal-box')?.getBoundingClientRect();
    if (!box) return;
    for (let i = 0; i < 36; i++) {
      const s = document.createElement('span');
      s.className = 'star-burst';
      s.textContent = ['⭐', '✨', '❄', '🎁'][i % 4];
      const a = Math.random() * Math.PI * 2, d = 120 + Math.random() * 220;
      s.style.left = `${box.left + box.width / 2}px`; s.style.top = `${box.top + 20}px`;
      s.style.setProperty('--dx', `${Math.cos(a) * d}px`); s.style.setProperty('--dy', `${Math.sin(a) * d + 120}px`); s.style.setProperty('--rot', `${Math.random() * 360}deg`);
      body.append(s);
      setTimeout(() => s.remove(), 1700);
    }
  }).observe(over, { attributes: true, attributeFilter: ['class'] });
}
