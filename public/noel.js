// Thème de Noël : paysage enneigé en fond (ciel, collines, sapins, bonhomme de neige, flocons sur plusieurs
// plans pour la profondeur), guirlande lumineuse, décor autour du plateau, étoiles en cas de victoire.
// S'allume / s'éteint avec la classe « noel » sur <body> (réglage dans Paramètres) ; « no-snow » coupe les flocons.
// Indépendant du jeu : supprimer ce fichier (et noel.css) retire tout le thème.
(() => {
  const body = document.body;
  const reducedMq = matchMedia('(prefers-reduced-motion: reduce)');
  const reduced = () => reducedMq.matches || body.classList.contains('reduce-motion');
  const on = () => body.classList.contains('noel');
  const snowing = () => on() && !body.classList.contains('no-snow') && !reduced();
  const rnd = (a, b) => a + Math.random() * (b - a);

  // ---------- guirlande lumineuse en haut de page ----------
  const garland = document.createElement('div');
  garland.className = 'garland';
  function buildGarland() {
    const n = Math.max(10, Math.round(window.innerWidth / 48));
    garland.innerHTML = `<svg preserveAspectRatio="none" viewBox="0 0 100 26"><path d="M0 6 ${Array.from({ length: n }, (_, i) => `Q ${((i + 0.5) * 100) / n} ${i % 2 ? 12 : 18} ${((i + 1) * 100) / n} 6`).join(' ')}" fill="none" stroke="#2f3d35" stroke-width=".6" vector-effect="non-scaling-stroke"/></svg><div class="bulbs">${'<i class="bulb"></i>'.repeat(n)}</div>`;
  }
  buildGarland();
  body.prepend(garland);
  document.querySelector('.brand')?.insertAdjacentHTML('beforeend', '<span class="noel-tag">Joyeux Noël 🎄</span>');

  // ---------- paysage de fond (dessiné une fois par taille d'écran) ----------
  const bgCanvas = document.createElement('canvas'); bgCanvas.id = 'noelScene'; bgCanvas.setAttribute('aria-hidden', 'true');
  const fx = document.createElement('canvas'); fx.id = 'snow'; fx.setAttribute('aria-hidden', 'true'); // flocons proches, devant le site
  body.prepend(bgCanvas);
  body.append(fx);
  const scene = document.createElement('canvas'); // paysage fixe, recopié à chaque image
  let W = 0, H = 0, dpr = 1;

  function hills(ctx, y0, amp, color, seed, step = 60) {
    let s = seed;
    const r = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
    const pts = [];
    for (let x = -step; x <= W + step; x += step) pts.push([x, y0 - r() * amp]);
    ctx.beginPath(); ctx.moveTo(-step, H);
    ctx.lineTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length - 1; i++) { const [x, y] = pts[i], [nx, ny] = pts[i + 1]; ctx.quadraticCurveTo(x, y, (x + nx) / 2, (y + ny) / 2); }
    ctx.lineTo(W + step, H); ctx.closePath();
    ctx.fillStyle = color; ctx.fill();
    return (x) => { // hauteur de la colline en x (pour poser les sapins)
      const i = Math.max(0, Math.min(pts.length - 2, Math.floor((x + step) / step)));
      const [ax, ay] = pts[i], [bx, by] = pts[i + 1];
      return ay + (by - ay) * ((x - ax) / (bx - ax));
    };
  }
  function tree(ctx, x, y, h, color, snow) {
    const w = h * 0.42;
    ctx.fillStyle = color;
    for (let k = 0; k < 4; k++) { // étages de branches
      const ty = y - h * (0.18 + k * 0.22), bw = w * (1 - k * 0.2);
      ctx.beginPath(); ctx.moveTo(x, ty - h * 0.32); ctx.lineTo(x + bw / 2, ty + h * 0.06); ctx.lineTo(x - bw / 2, ty + h * 0.06); ctx.closePath(); ctx.fill();
      if (snow) {
        ctx.fillStyle = snow;
        ctx.beginPath(); ctx.moveTo(x, ty - h * 0.32); ctx.lineTo(x + bw * 0.22, ty - h * 0.14); ctx.quadraticCurveTo(x, ty - h * 0.1, x - bw * 0.22, ty - h * 0.15); ctx.closePath(); ctx.fill();
        ctx.fillStyle = color;
      }
    }
    ctx.fillRect(x - h * 0.03, y - h * 0.12, h * 0.06, h * 0.12);
  }
  function snowman(ctx, x, y, s) { // x, y = bas du bonhomme ; s = hauteur
    const ball = (cx, cy, r) => {
      const g = ctx.createRadialGradient(cx - r * 0.35, cy - r * 0.4, r * 0.1, cx, cy, r);
      g.addColorStop(0, '#ffffff'); g.addColorStop(0.7, '#e4edf7'); g.addColorStop(1, '#b9c9dc');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
    };
    // ombre au sol
    ctx.fillStyle = 'rgba(70, 95, 130, .28)'; ctx.beginPath(); ctx.ellipse(x + s * 0.08, y, s * 0.3, s * 0.05, 0, 0, Math.PI * 2); ctx.fill();
    const r1 = s * 0.22, r2 = s * 0.16, r3 = s * 0.115;
    const y1 = y - r1 * 0.9, y2 = y1 - r1 - r2 * 0.75, y3 = y2 - r2 - r3 * 0.75;
    // bras en branches
    ctx.strokeStyle = '#5b3a22'; ctx.lineWidth = Math.max(2, s * 0.018); ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(x - r2 * 0.8, y2); ctx.lineTo(x - r2 * 2.1, y2 - r2 * 0.9); ctx.moveTo(x - r2 * 1.7, y2 - r2 * 0.62); ctx.lineTo(x - r2 * 1.9, y2 - r2 * 1.15);
    ctx.moveTo(x + r2 * 0.8, y2); ctx.lineTo(x + r2 * 2.0, y2 - r2 * 0.35); ctx.moveTo(x + r2 * 1.6, y2 - r2 * 0.22); ctx.lineTo(x + r2 * 1.85, y2 - r2 * 0.7); ctx.stroke();
    ball(x, y1, r1); ball(x, y2, r2); ball(x, y3, r3);
    // boutons
    ctx.fillStyle = '#20232a';
    for (const k of [-0.45, 0, 0.45]) { ctx.beginPath(); ctx.arc(x, y2 + k * r2, s * 0.016, 0, Math.PI * 2); ctx.fill(); }
    // écharpe
    ctx.fillStyle = '#d0202f';
    ctx.beginPath(); ctx.ellipse(x, y3 + r3 * 0.85, r3 * 1.02, r3 * 0.28, 0, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.moveTo(x + r3 * 0.35, y3 + r3); ctx.lineTo(x + r3 * 0.75, y3 + r3 * 2.3); ctx.lineTo(x + r3 * 0.25, y3 + r3 * 2.35); ctx.lineTo(x + r3 * 0.05, y3 + r3 * 1.05); ctx.fill();
    ctx.fillStyle = '#f6f1e7';
    for (const k of [0.35, 0.65]) ctx.fillRect(x - r3 * 0.9 + k * r3, y3 + r3 * 0.68, r3 * 0.12, r3 * 0.34);
    // yeux, sourire et nez carotte
    ctx.fillStyle = '#20232a';
    ctx.beginPath(); ctx.arc(x - r3 * 0.35, y3 - r3 * 0.2, s * 0.014, 0, Math.PI * 2); ctx.arc(x + r3 * 0.3, y3 - r3 * 0.2, s * 0.014, 0, Math.PI * 2); ctx.fill();
    for (let k = -2; k <= 2; k++) { ctx.beginPath(); ctx.arc(x + k * r3 * 0.18, y3 + r3 * 0.35 + Math.abs(k) * -r3 * 0.06, s * 0.008, 0, Math.PI * 2); ctx.fill(); }
    ctx.fillStyle = '#f08a24';
    ctx.beginPath(); ctx.moveTo(x, y3 - r3 * 0.05); ctx.lineTo(x + r3 * 0.95, y3 + r3 * 0.08); ctx.lineTo(x, y3 + r3 * 0.18); ctx.closePath(); ctx.fill();
    // chapeau haut-de-forme avec ruban
    ctx.fillStyle = '#16181d';
    ctx.beginPath(); ctx.ellipse(x, y3 - r3 * 0.78, r3 * 0.95, r3 * 0.18, -0.08, 0, Math.PI * 2); ctx.fill();
    ctx.fillRect(x - r3 * 0.6, y3 - r3 * 1.85, r3 * 1.2, r3 * 1.05);
    ctx.fillStyle = '#d0202f'; ctx.fillRect(x - r3 * 0.6, y3 - r3 * 1.05, r3 * 1.2, r3 * 0.2);
    ctx.fillStyle = '#2d8a57'; ctx.beginPath(); ctx.ellipse(x + r3 * 0.35, y3 - r3 * 1.0, r3 * 0.16, r3 * 0.09, 0.6, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#e0262f'; ctx.beginPath(); ctx.arc(x + r3 * 0.25, y3 - r3 * 0.98, r3 * 0.07, 0, Math.PI * 2); ctx.fill();
    // neige accumulée sur le chapeau
    ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.ellipse(x, y3 - r3 * 1.85, r3 * 0.62, r3 * 0.12, 0, Math.PI, 0); ctx.fill();
  }

  function drawScene() {
    dpr = Math.min(2, window.devicePixelRatio || 1);
    W = window.innerWidth; H = window.innerHeight;
    for (const c of [bgCanvas, fx, scene]) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); }
    const ctx = scene.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    // ciel de nuit d'hiver
    const sky = ctx.createLinearGradient(0, 0, 0, H);
    sky.addColorStop(0, '#071428'); sky.addColorStop(0.45, '#163257'); sky.addColorStop(0.7, '#3d5f86');
    ctx.fillStyle = sky; ctx.fillRect(0, 0, W, H);
    // étoiles
    for (let i = 0; i < W * H / 5000; i++) {
      ctx.globalAlpha = rnd(0.25, 0.9); ctx.fillStyle = Math.random() < 0.15 ? '#ffe9a8' : '#ffffff';
      ctx.beginPath(); ctx.arc(rnd(0, W), rnd(0, H * 0.5), rnd(0.4, 1.3), 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalAlpha = 1;
    // lune et son halo
    const mx = W * 0.82, my = H * 0.16, mr = Math.max(22, Math.min(W, H) * 0.045);
    const halo = ctx.createRadialGradient(mx, my, mr, mx, my, mr * 6);
    halo.addColorStop(0, 'rgba(255,248,220,.35)'); halo.addColorStop(1, 'rgba(255,248,220,0)');
    ctx.fillStyle = halo; ctx.fillRect(mx - mr * 6, my - mr * 6, mr * 12, mr * 12);
    const moon = ctx.createRadialGradient(mx - mr * 0.3, my - mr * 0.3, mr * 0.1, mx, my, mr);
    moon.addColorStop(0, '#fffdf2'); moon.addColorStop(1, '#efe4c2');
    ctx.fillStyle = moon; ctx.beginPath(); ctx.arc(mx, my, mr, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = 'rgba(200,185,150,.35)';
    for (const [a, b, r] of [[-0.3, -0.2, 0.18], [0.25, 0.1, 0.12], [-0.05, 0.35, 0.1]]) { ctx.beginPath(); ctx.arc(mx + a * mr, my + b * mr, r * mr, 0, Math.PI * 2); ctx.fill(); }
    // brume au-dessus de l'horizon
    const mist = ctx.createLinearGradient(0, H * 0.45, 0, H * 0.7);
    mist.addColorStop(0, 'rgba(190,210,235,0)'); mist.addColorStop(1, 'rgba(190,210,235,.35)');
    ctx.fillStyle = mist; ctx.fillRect(0, H * 0.45, W, H * 0.25);
    // collines enneigées : de la plus lointaine (bleutée, brumeuse) à la plus proche (blanche)
    const plans = [
      { y: H * 0.6, amp: H * 0.08, color: '#8ea7c4', tree: '#4d6684', snow: '#a9bdd6', n: 26, h: [10, 18], seed: 3 },
      { y: H * 0.68, amp: H * 0.07, color: '#b6c8de', tree: '#355069', snow: '#cddbea', n: 18, h: [18, 30], seed: 11 },
      { y: H * 0.77, amp: H * 0.06, color: '#d9e4f0', tree: '#1f3a2f', snow: '#eef4fa', n: 10, h: [34, 56], seed: 29 },
    ];
    for (const p of plans) {
      const at = hills(ctx, p.y, p.amp, p.color, p.seed, Math.max(50, W / 18));
      for (let i = 0; i < p.n * Math.max(0.6, W / 1400); i++) {
        const x = rnd(0, W);
        tree(ctx, x, at(x) + 3, rnd(...p.h), p.tree, p.snow);
      }
    }
    // la plaine blanche au premier plan
    const ground = ctx.createLinearGradient(0, H * 0.84, 0, H);
    ground.addColorStop(0, '#eef4fb'); ground.addColorStop(1, '#ffffff');
    hills(ctx, H * 0.86, H * 0.03, ground, 47, Math.max(80, W / 10));
    // reflets qui scintillent sur la neige
    for (let i = 0; i < W / 6; i++) { ctx.fillStyle = `rgba(${Math.random() < 0.5 ? '170,200,255' : '255,255,255'},${rnd(0.3, 0.9)})`; ctx.fillRect(rnd(0, W), rnd(H * 0.86, H), 1.2, 1.2); }
    // ombres bleutées sur la plaine (relief)
    ctx.fillStyle = 'rgba(120,150,195,.16)';
    for (let i = 0; i < 6; i++) { ctx.beginPath(); ctx.ellipse(rnd(0, W), rnd(H * 0.9, H), rnd(80, 220), rnd(6, 14), 0, 0, Math.PI * 2); ctx.fill(); }
    // le bonhomme de neige, en bas à droite (à gauche sur téléphone, où la place est plus libre)
    const s = Math.max(90, Math.min(200, H * 0.22));
    const sx = W < 720 ? W * 0.84 : W - Math.max(150, W * 0.11);
    snowman(ctx, sx, H - Math.max(14, H * 0.03), s);
    // petit sapin décoré à côté du bonhomme
    if (W >= 720) {
      const tx = sx + s * 0.62, ty = H - Math.max(10, H * 0.02);
      tree(ctx, tx, ty, s * 0.85, '#1d5a3a', '#f4f8fc');
      for (let i = 0; i < 9; i++) { ctx.fillStyle = ['#e0262f', '#f6c453', '#5ab0ff'][i % 3]; ctx.beginPath(); ctx.arc(tx + rnd(-0.15, 0.15) * s, ty - rnd(0.2, 0.7) * s, s * 0.022, 0, Math.PI * 2); ctx.fill(); }
      ctx.fillStyle = '#ffd34d'; ctx.font = `${s * 0.16}px serif`; ctx.textAlign = 'center'; ctx.fillText('★', tx, ty - s * 0.82);
    }
    seedFlakes();
    paint(0);
  }

  // ---------- flocons sur trois plans (loin, milieu, devant) ----------
  let flakes = [];
  function flake(anywhere, layer) {
    const L = layer ?? (Math.random() < 0.55 ? 0 : Math.random() < 0.75 ? 1 : 2);
    const r = [rnd(0.6, 1.3), rnd(1.4, 2.4), rnd(2.8, 4.6)][L];
    return { L, r, x: rnd(0, W), y: anywhere ? rnd(-10, H) : rnd(-40, -5), vy: [0.25, 0.55, 1.1][L] + r * 0.12, sway: rnd(0, 6.28), sw: rnd(0.004, 0.015), o: [rnd(0.35, 0.6), rnd(0.55, 0.85), rnd(0.75, 0.95)][L], star: L === 2 && Math.random() < 0.35, rot: rnd(0, 6.28) };
  }
  function seedFlakes() {
    const n = Math.min(260, Math.round((W * H) / 7000));
    flakes = Array.from({ length: n }, () => flake(true));
  }
  const bctx = bgCanvas.getContext('2d'), fctx = fx.getContext('2d');
  function drawFlake(ctx, f) {
    ctx.globalAlpha = f.o;
    if (f.star) { // cristal à six branches pour les flocons proches
      ctx.save(); ctx.translate(f.x, f.y); ctx.rotate(f.rot); ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.1;
      ctx.beginPath();
      for (let k = 0; k < 6; k++) { const a = (k * Math.PI) / 3, c = Math.cos(a), s = Math.sin(a); ctx.moveTo(0, 0); ctx.lineTo(c * f.r * 1.6, s * f.r * 1.6); ctx.moveTo(c * f.r * 0.9 - s * f.r * 0.4, s * f.r * 0.9 + c * f.r * 0.4); ctx.lineTo(c * f.r * 0.9, s * f.r * 0.9); }
      ctx.stroke(); ctx.restore();
      return;
    }
    ctx.beginPath(); ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2); ctx.fill();
  }
  function paint(dt) {
    bctx.setTransform(1, 0, 0, 1, 0, 0);
    bctx.drawImage(scene, 0, 0);
    bctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    fctx.setTransform(1, 0, 0, 1, 0, 0); fctx.clearRect(0, 0, fx.width, fx.height); fctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (!snowing()) return;
    bctx.fillStyle = fctx.fillStyle = '#fff';
    const k = dt / 16.7;
    for (const f of flakes) {
      if (dt) { f.y += f.vy * k; f.sway += f.sw * k; f.x += Math.sin(f.sway) * (0.2 + f.L * 0.25) * k; f.rot += 0.01 * k; }
      if (f.y > H + 10) Object.assign(f, flake(false, f.L));
      drawFlake(f.L === 2 ? fctx : bctx, f); // les gros flocons passent devant le site : effet de profondeur
    }
    bctx.globalAlpha = fctx.globalAlpha = 1;
  }
  let raf = 0, last = 0;
  function loop(t) {
    raf = 0;
    paint(last ? Math.min(50, t - last) : 0); last = t;
    if (on() && snowing() && !document.hidden) raf = requestAnimationFrame(loop);
  }
  function refresh() {
    cancelAnimationFrame(raf); raf = 0; last = 0;
    if (!on()) return;
    if (!W) drawScene(); else paint(0);
    if (snowing() && !document.hidden) raf = requestAnimationFrame(loop);
  }
  let rt = 0;
  window.addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(() => { if (on()) { drawScene(); buildGarland(); refresh(); } else W = 0; }, 150); });
  document.addEventListener('visibilitychange', refresh);
  window.addEventListener('noel-change', () => { if (on() && !W) drawScene(); decorateFrame(); refresh(); });
  new MutationObserver(refresh).observe(body, { attributes: true, attributeFilter: ['class'] }); // réduire les animations, etc.

  // ---------- décor autour du plateau : guirlande de sapin, nœud, boules, houx, congère ----------
  const frame = document.getElementById('boardFrame');
  const deco = document.createElement('div');
  deco.className = 'nf-deco'; deco.setAttribute('aria-hidden', 'true');
  function swagSVG(w) {
    const h = 54, n = Math.max(3, Math.round(w / 150)), seg = w / n;
    let s = 7;
    const r = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
    let needles = '', snow = '', lights = '', balls = '', bows = '';
    for (let i = 0; i < n; i++) {
      const x0 = i * seg, x1 = x0 + seg, dip = 26;
      const pt = (t) => { const x = x0 + (x1 - x0) * t; return [x, 8 + 4 * t * (1 - t) * dip]; };
      for (let k = 0; k <= 60; k++) { // aiguilles de sapin le long de la guirlande
        const [x, y] = pt(k / 60);
        for (let j = 0; j < 3; j++) {
          const a = r() * Math.PI * 2, L = 5 + r() * 7;
          needles += `<path d="M${x.toFixed(1)} ${y.toFixed(1)}l${(Math.cos(a) * L).toFixed(1)} ${(Math.sin(a) * L * 0.8).toFixed(1)}" stroke="${['#1d5a3a', '#256f48', '#14432b', '#2f8556'][(r() * 4) | 0]}"/>`;
        }
      }
      for (let k = 1; k < 7; k++) { const [x, y] = pt(k / 7); snow += `<ellipse cx="${x.toFixed(1)}" cy="${(y - 5).toFixed(1)}" rx="${(7 + r() * 6).toFixed(1)}" ry="3.2"/>`; }
      for (let k = 1; k < 6; k++) { const [x, y] = pt(k / 6 + 0.04); lights += `<circle class="nf-l nf-l${(i * 5 + k) % 4}" cx="${x.toFixed(1)}" cy="${(y + 4).toFixed(1)}" r="2.6"/>`; }
      const [bx, by] = pt(0.5), col = ['#e0262f', '#f6c453', '#2f7fd8', '#e0262f'][i % 4];
      balls += `<line x1="${bx}" y1="${by + 4}" x2="${bx}" y2="${by + 12}" stroke="#d9b45a" stroke-width="1"/><circle cx="${bx}" cy="${by + 19}" r="7.5" fill="${col}"/><circle cx="${bx - 2.5}" cy="${by + 16}" r="2.2" fill="#fff" opacity=".55"/><rect x="${bx - 2.5}" y="${by + 10}" width="5" height="3" rx="1" fill="#d9b45a"/>`;
      if (i > 0) bows += bow(x0, 9);
    }
    bows += bow(0, 9) + bow(w, 9);
    return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><g stroke-width="2.1" stroke-linecap="round">${needles}</g><g fill="#fff" opacity=".95">${snow}</g>${lights}${balls}${bows}</svg>`;
  }
  const bow = (x, y) => `<g transform="translate(${x} ${y})"><path d="M0 0 C-12 -10 -16 6 -2 3Z M0 0 C12 -10 16 6 2 3Z" fill="#c8102e" stroke="#7d0a1c" stroke-width="1"/><path d="M-1 2 L-7 16 L-3 14 L-1 17Z M1 2 L7 16 L3 14 L1 17Z" fill="#c8102e"/><circle r="3" fill="#a10d25"/></g>`;
  function decorateFrame() {
    if (!frame) return;
    if (!on()) { deco.remove(); return; }
    if (!deco.isConnected) frame.append(deco);
    const w = frame.getBoundingClientRect().width;
    if (!w || deco.dataset.w === String(Math.round(w))) return;
    deco.dataset.w = Math.round(w);
    deco.innerHTML = `<div class="nf-swag">${swagSVG(Math.round(w) + 24)}</div><i class="nf-holly l"></i><i class="nf-holly r"></i><i class="nf-drift"></i>`;
  }
  if (frame && 'ResizeObserver' in window) new ResizeObserver(decorateFrame).observe(frame);
  decorateFrame();

  // ---------- pluie d'étoiles quand on gagne ----------
  const over = document.getElementById('over');
  if (over) new MutationObserver(() => {
    if (!on() || over.classList.contains('hidden') || over.dataset.result !== 'win' || reduced()) return;
    const box = over.querySelector('.modal-box')?.getBoundingClientRect();
    if (!box) return;
    for (let i = 0; i < 40; i++) {
      const s = document.createElement('span');
      s.className = 'star-burst';
      s.textContent = ['⭐', '✨', '❄', '🎁', '🔔'][i % 5];
      const a = Math.random() * Math.PI * 2, d = 120 + Math.random() * 240;
      s.style.left = `${box.left + box.width / 2}px`; s.style.top = `${box.top + 20}px`;
      s.style.setProperty('--dx', `${Math.cos(a) * d}px`); s.style.setProperty('--dy', `${Math.sin(a) * d + 120}px`); s.style.setProperty('--rot', `${Math.random() * 360}deg`);
      body.append(s);
      setTimeout(() => s.remove(), 1700);
    }
  }).observe(over, { attributes: true, attributeFilter: ['class'] });

  if (on()) drawScene();
  refresh();
})();
