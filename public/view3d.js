// Vue 3D des plateaux (échecs, Dames, Puissance 4), avec Three.js (copié dans /vendor/three).
// Le plateau 2D reste dessiné, caché : la 3D lui emprunte les surbrillances (classes CSS des cases),
// et chaque toucher sur une case est renvoyé à app.js (onTap) qui joue comme en 2D.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { squareAt, rowOf, colOf } from '/games/draughts.js';
import { D as DRS } from '/boards/draughts.js';

const coarse = matchMedia('(pointer: coarse)').matches;
const css = (name, fallback) => getComputedStyle(document.body).getPropertyValue(name).trim() || fallback;
const reduced = () => document.body.classList.contains('reduce-motion');
const ease = (k) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);
const easeOut = (k) => 1 - Math.pow(1 - k, 3);
const bounce = (k) => { // rebond du pion qui tombe
  const n = 7.5625, d = 2.75;
  if (k < 1 / d) return n * k * k;
  if (k < 2 / d) return n * (k -= 1.5 / d) * k + 0.75;
  if (k < 2.5 / d) return n * (k -= 2.25 / d) * k + 0.9375;
  return n * (k -= 2.625 / d) * k + 0.984375;
};

// ---------- textures dessinées ----------
function canvas(w, h = w) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
function rand(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

// Veinage du bois (fibres ondulées + grain)
function woodCanvas(size, base, dark, light, seed = 7) {
  const c = canvas(size), x = c.getContext('2d'), r = rand(seed);
  x.fillStyle = base; x.fillRect(0, 0, size, size);
  for (let i = 0; i < size / 5; i++) {
    const y0 = r() * size, amp = 2 + r() * 10, fr = (1 + r() * 3) * Math.PI * 2 / size, ph = r() * 6;
    x.strokeStyle = r() < 0.6 ? dark : light;
    x.globalAlpha = 0.05 + r() * 0.16;
    x.lineWidth = 0.6 + r() * 2.6;
    x.beginPath();
    for (let px = 0; px <= size; px += 8) x.lineTo(px, y0 + Math.sin(px * fr + ph) * amp + Math.sin(px * fr * 3.1) * amp * 0.25);
    x.stroke();
  }
  x.globalAlpha = 0.06;
  for (let i = 0; i < size * 6; i++) { x.fillStyle = r() < 0.5 ? '#000' : '#fff'; x.fillRect(r() * size, r() * size, 1 + r() * 3, 1); }
  x.globalAlpha = 1;
  return c;
}
// Grain clair (pour les cases), en gris : appliqué en « multiply »
const GRAIN = (() => woodCanvas(256, '#ffffff', '#9a8f80', '#ffffff', 3))();

function tex(c, renderer, repeat = 1) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = renderer.capabilities.getMaxAnisotropy();
  if (repeat !== 1) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(repeat, repeat); }
  return t;
}
function radialTex(inner = 'rgba(255,255,255,1)', outer = 'rgba(255,255,255,0)') {
  const c = canvas(128), x = c.getContext('2d');
  const g = x.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, inner); g.addColorStop(1, outer);
  x.fillStyle = g; x.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}

// Dessus du plateau : cadre en bois avec coordonnées + cases marquetées (fil du bois alterné)
function drawTop(c, { n, margin, light, dark, labels, flipped, numbers, dr }) {
  const x = c.getContext('2d'), S = c.width, P = n + 2 * margin, u = S / P;
  x.drawImage(woodCanvas(S, '#5a321b', '#2a1408', '#8a5530', 11), 0, 0);
  const o = margin * u;
  // filet doré autour des cases
  x.fillStyle = '#c9a35c'; x.fillRect(o - u * 0.07, o - u * 0.07, n * u + u * 0.14, n * u + u * 0.14);
  x.fillStyle = '#2a1408'; x.fillRect(o - u * 0.035, o - u * 0.035, n * u + u * 0.07, n * u + u * 0.07);
  for (let r = 0; r < n; r++) for (let f = 0; f < n; f++) {
    const isDark = dr ? squareAt(r, f) >= 0 : (r + f) % 2 === 1;
    const X = o + f * u, Y = o + r * u;
    x.fillStyle = isDark ? dark : light; x.fillRect(X, Y, u + 0.5, u + 0.5);
    x.save(); x.beginPath(); x.rect(X, Y, u, u); x.clip();
    x.globalCompositeOperation = 'multiply'; x.globalAlpha = isDark ? 0.35 : 0.5;
    x.translate(X + u / 2, Y + u / 2); if ((r + f) % 2) x.rotate(Math.PI / 2);
    x.drawImage(GRAIN, ((r * 37 + f * 91) % 160), ((r * 53 + f * 17) % 160), 96, 96, -u / 2, -u / 2, u, u);
    x.restore();
    if (dr && numbers && isDark) {
      x.save(); x.translate(X + u / 2, Y + u / 2); if (flipped) x.rotate(Math.PI);
      x.fillStyle = 'rgba(255,255,255,.55)'; x.font = `700 ${u * 0.2}px system-ui, sans-serif`; x.textAlign = 'left'; x.textBaseline = 'top';
      x.fillText(String(squareAt(r, f) + 1), -u * 0.44, -u * 0.44); x.restore();
    }
  }
  if (labels) { // lettres et chiffres sur le cadre, lisibles depuis le joueur du bas
    x.fillStyle = '#e8cf9f'; x.font = `700 ${u * 0.3}px Georgia, serif`; x.textAlign = 'center'; x.textBaseline = 'middle';
    const put = (t, X, Y) => { x.save(); x.translate(X, Y); if (flipped) x.rotate(Math.PI); x.fillText(t, 0, 0); x.restore(); };
    for (let i = 0; i < n; i++) {
      const L = labels.files[i], R = labels.ranks[i];
      put(L, o + (i + 0.5) * u, o + n * u + margin * u * 0.5); put(L, o + (i + 0.5) * u, margin * u * 0.5);
      put(R, margin * u * 0.5, o + (i + 0.5) * u); put(R, o + n * u + margin * u * 0.5, o + (i + 0.5) * u);
    }
  }
}

// ---------- géométries des pièces ----------
// Pion de Dames : disque tourné, rainures sur le dessus, bord strié
function draughtsGeometry() {
  const pts = [[0, 0], [0.355, 0], [0.392, 0.014], [0.405, 0.04], [0.405, 0.128], [0.392, 0.152], [0.36, 0.166], [0.315, 0.168], [0.3, 0.155], [0.285, 0.168],
    [0.205, 0.168], [0.195, 0.158], [0.185, 0.168], [0.08, 0.166], [0, 0.162]].map(([a, b]) => new THREE.Vector2(a, b));
  const g = new THREE.LatheGeometry(pts, 144);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const X = p.getX(i), Y = p.getY(i), Z = p.getZ(i), r = Math.hypot(X, Z);
    if (r > 0.398 && Y > 0.03 && Y < 0.14) { const a = Math.atan2(Z, X), k = 1 + 0.016 * Math.cos(a * 48); p.setX(i, X * k); p.setZ(i, Z * k); }
  }
  g.computeVertexNormals();
  return g;
}
// Couronne en relief (dame)
function crownGeometry() {
  const s = new THREE.Shape(), P = [[30, 58], [26, 38], [38, 48], [50, 32], [62, 48], [74, 38], [70, 58]].map(([a, b]) => [(a - 50) * 0.0058, -(b - 47) * 0.0058]);
  s.moveTo(...P[0]); P.slice(1).forEach((q) => s.lineTo(...q)); s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: 0.025, bevelEnabled: true, bevelThickness: 0.008, bevelSize: 0.008, bevelSegments: 2 });
  g.rotateX(-Math.PI / 2);
  return g;
}
// Pion du Puissance 4 : disque épais à bord strié, axe le long de z
function discGeometry() {
  const pts = [[0, -0.15], [0.33, -0.15], [0.345, -0.135], [0.3, -0.12], [0.3, -0.1], [0.4, -0.1], [0.425, -0.075], [0.425, 0.075], [0.4, 0.1], [0.3, 0.1], [0.3, 0.12], [0.345, 0.135], [0.33, 0.15], [0, 0.15]]
    .map(([a, b]) => new THREE.Vector2(a, b));
  const g = new THREE.LatheGeometry(pts, 96);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const X = p.getX(i), Y = p.getY(i), Z = p.getZ(i), r = Math.hypot(X, Z);
    if (r > 0.42 && Math.abs(Y) < 0.07) { const a = Math.atan2(Z, X), k = 1 + 0.012 * Math.cos(a * 40); p.setX(i, X * k); p.setZ(i, Z * k); }
  }
  g.computeVertexNormals();
  g.rotateX(Math.PI / 2);
  return g;
}

// Pièces d'échecs modélisées dans Blender (public/models/chess.glb), posées à plat, centrées sur leur socle
async function loadChess() {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const gltf = await loader.loadAsync('/models/chess.glb');
  gltf.scene.updateMatrixWorld(true);
  const out = {};
  gltf.scene.traverse((o) => {
    if (!o.isMesh) return;
    const name = (o.name + ' ' + (o.parent?.name || '')).toLowerCase();
    const kind = ['pawn', 'rook', 'knight', 'bishop', 'queen', 'king'].find((k) => name.includes(k));
    if (!kind || out[kind]) return;
    const g = o.geometry.clone().applyMatrix4(o.matrixWorld);
    g.computeBoundingBox();
    const minY = g.boundingBox.min.y, p = g.attributes.position;
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (let i = 0; i < p.count; i++) if (p.getY(i) < minY + 0.03) { x0 = Math.min(x0, p.getX(i)); x1 = Math.max(x1, p.getX(i)); z0 = Math.min(z0, p.getZ(i)); z1 = Math.max(z1, p.getZ(i)); }
    g.translate(-(x0 + x1) / 2, -minY, -(z0 + z1) / 2);
    if (!g.attributes.normal) g.computeVertexNormals();
    out[kind] = g;
  });
  return { p: out.pawn, r: out.rook, n: out.knight, b: out.bishop, q: out.queen, k: out.king };
}

// ---------- matières ----------
const M = {
  ivory: new THREE.MeshPhysicalMaterial({ color: 0xe6d3ad, roughness: 0.36, clearcoat: 0.6, clearcoatRoughness: 0.18, sheen: 0.3, sheenColor: new THREE.Color(0xfff4e0) }),
  ebony: new THREE.MeshPhysicalMaterial({ color: 0x1b1614, roughness: 0.3, clearcoat: 0.9, clearcoatRoughness: 0.12 }),
  cream: new THREE.MeshPhysicalMaterial({ color: 0xf4ede0, roughness: 0.36, clearcoat: 0.5, clearcoatRoughness: 0.2 }),
  coal: new THREE.MeshPhysicalMaterial({ color: 0x24201f, roughness: 0.32, clearcoat: 0.8, clearcoatRoughness: 0.15 }),
  gold: new THREE.MeshStandardMaterial({ color: 0xe6b84a, metalness: 1, roughness: 0.22 }),
  red: new THREE.MeshPhysicalMaterial({ color: 0xd81f36, roughness: 0.28, clearcoat: 0.8, clearcoatRoughness: 0.1 }),
  yellow: new THREE.MeshPhysicalMaterial({ color: 0xf6c20e, roughness: 0.28, clearcoat: 0.8, clearcoatRoughness: 0.1 }),
  blue: new THREE.MeshPhysicalMaterial({ color: 0x1748c9, roughness: 0.32, clearcoat: 0.7, clearcoatRoughness: 0.15 }),
  ghost: new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.3, transparent: true, opacity: 0.42, depthWrite: false }),
};
const winMats = { w: M.red.clone(), b: M.yellow.clone() };
winMats.w.emissive = new THREE.Color(0xff3048); winMats.b.emissive = new THREE.Color(0xffd23a);
const takenMat = { w: M.cream.clone(), b: M.coal.clone() };
for (const m of Object.values(takenMat)) { m.transparent = true; m.opacity = 0.45; m.color.lerp(new THREE.Color(0xe0334a), 0.55); }

// Surbrillances posées sur les cases
const OV = (() => {
  const plane = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const dot = new THREE.CircleGeometry(0.15, 32).rotateX(-Math.PI / 2);
  const ring = new THREE.RingGeometry(0.38, 0.47, 48).rotateX(-Math.PI / 2);
  const glow = new THREE.RingGeometry(0.4, 0.54, 48).rotateX(-Math.PI / 2);
  const mat = (color, opacity, map) => new THREE.MeshBasicMaterial({ color, opacity, transparent: true, depthWrite: false, map, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const radial = radialTex('rgba(255,255,255,1)', 'rgba(255,255,255,0)');
  return {
    last: [plane, mat(0xf3b27a, 0.5)], sel: [plane, mat(0xe08a5f, 0.62)], check: [plane, mat(0xff2a3a, 0.95, radial)],
    hint: [plane, mat(0x4ade80, 0.45)], target: [dot, mat(0x0f141e, 0.42)], cap: [ring, mat(0x0f141e, 0.42)],
    path: [plane, mat(0xf3b27a, 0.55)], dest: [plane, mat(0xe08a5f, 0.7)], step: [dot, mat(0xe08a5f, 0.9)],
    must: [glow, mat(0xffc857, 0.95)],
  };
})();

// ---------- décor de Noël ----------
function stripeTex() {
  const c = canvas(64, 256), x = c.getContext('2d');
  x.fillStyle = '#fbf7f2'; x.fillRect(0, 0, 64, 256);
  x.fillStyle = '#d0162b';
  for (let y = -64; y < 256; y += 42) { x.beginPath(); x.moveTo(0, y); x.lineTo(64, y + 40); x.lineTo(64, y + 58); x.lineTo(0, y + 18); x.fill(); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(1, 6);
  return t;
}
function gift(size, paper, ribbon) {
  const g = new THREE.Group();
  const box = new THREE.Mesh(new RoundedBoxGeometry(size, size * 0.8, size, 3, size * 0.05), new THREE.MeshPhysicalMaterial({ color: paper, roughness: 0.55, sheen: 0.6, sheenColor: new THREE.Color(0xffffff) }));
  box.position.y = size * 0.4;
  const rib = new THREE.MeshStandardMaterial({ color: ribbon, metalness: 0.6, roughness: 0.3 });
  const b1 = new THREE.Mesh(new THREE.BoxGeometry(size * 1.02, size * 0.82, size * 0.16), rib); b1.position.y = size * 0.4;
  const b2 = new THREE.Mesh(new THREE.BoxGeometry(size * 0.16, size * 0.82, size * 1.02), rib); b2.position.y = size * 0.4;
  g.add(box, b1, b2);
  for (const s of [-1, 1]) {
    const loop = new THREE.Mesh(new THREE.TorusGeometry(size * 0.16, size * 0.045, 12, 32), rib);
    loop.position.set(s * size * 0.15, size * 0.86, 0); loop.rotation.set(0, Math.PI / 2, s * 0.6); loop.scale.set(1, 1, 0.6);
    g.add(loop);
  }
  g.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  return g;
}
function bauble(r, color) {
  const g = new THREE.Group();
  const ball = new THREE.Mesh(new THREE.SphereGeometry(r, 40, 28), new THREE.MeshPhysicalMaterial({ color, metalness: 0.9, roughness: 0.12, clearcoat: 1 }));
  ball.position.y = r;
  const cap = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.22, r * 0.26, r * 0.25, 20), M.gold);
  cap.position.set(r * 0.98, r, 0); cap.rotation.z = -Math.PI / 2;
  const hook = new THREE.Mesh(new THREE.TorusGeometry(r * 0.12, r * 0.03, 8, 20), M.gold);
  hook.position.set(r * 1.18, r, 0); hook.rotation.y = Math.PI / 2;
  g.add(ball, cap, hook);
  g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  return g;
}
function candyCane(len) {
  const pts = [new THREE.Vector3(0, 0, 0), new THREE.Vector3(len * 0.75, 0, 0)];
  for (let a = 0; a <= Math.PI; a += Math.PI / 8) pts.push(new THREE.Vector3(len * 0.75 + Math.sin(a) * len * 0.16, 0, -len * 0.16 + Math.cos(a) * len * 0.16));
  const m = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 64, len * 0.05, 16), new THREE.MeshPhysicalMaterial({ map: stripeTex(), roughness: 0.25, clearcoat: 1 }));
  m.position.y = len * 0.05; m.castShadow = true;
  return m;
}
function flakeTex() {
  const c = canvas(64), x = c.getContext('2d');
  const g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.35, 'rgba(255,255,255,.85)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = g; x.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

// =====================================================================
export async function create(host, { onTap }) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, coarse ? 2 : 2.5));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.95;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  const chessGeo = await loadChess();
  host.replaceChildren(renderer.domElement);

  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.6;
  const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 200);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true; controls.dampingFactor = 0.09; controls.enablePan = false;
  controls.rotateSpeed = coarse ? 0.7 : 0.55; controls.zoomSpeed = 0.8;

  const key = new THREE.DirectionalLight(0xfff0dc, 2.3);
  key.castShadow = true;
  key.shadow.mapSize.set(coarse ? 1024 : 2048, coarse ? 1024 : 2048);
  key.shadow.bias = -0.0003; key.shadow.normalBias = 0.025; key.shadow.radius = 4;
  const rim = new THREE.DirectionalLight(0xbcd2ff, 0.7);
  scene.add(key, key.target, rim, new THREE.HemisphereLight(0xe6eeff, 0x2a2018, 0.45));
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(80, 80).rotateX(-Math.PI / 2), new THREE.ShadowMaterial({ opacity: 0.38 }));
  ground.receiveShadow = true;
  scene.add(ground);

  const world = new THREE.Group(); // tourné d'un demi-tour quand les Noirs sont en bas
  scene.add(world);

  // ---------- boucle d'affichage (seulement quand quelque chose bouge) ----------
  const anims = [];
  let raf = 0, running = true, last = performance.now();
  const animate = (dur, step, done) => {
    if (reduced() || dur <= 0) { step(1); done?.(); kick(); return; }
    anims.push({ t0: performance.now(), dur, step, done }); kick();
  };
  function kick() { if (running && !raf) raf = requestAnimationFrame(frame); }
  function frame(now) {
    raf = 0;
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    for (let i = anims.length - 1; i >= 0; i--) {
      const a = anims[i], k = Math.min(1, (now - a.t0) / a.dur);
      a.step(k);
      if (k >= 1) { anims.splice(i, 1); a.done?.(); }
    }
    const moved = controls.update();
    const live = tickSnow(dt) | tickWin(now);
    renderer.render(scene, camera);
    if (anims.length || moved || live) kick();
  }
  controls.addEventListener('change', kick);

  // ---------- les trois scènes ----------
  const stages = {};
  let stage = null, kind = null;

  function boardStage(n, margin, dr) {
    const W = n + 2 * margin, H = 0.42;
    const g = new THREE.Group();
    const woodMat = new THREE.MeshPhysicalMaterial({ map: tex(woodCanvas(512, '#5a321b', '#2a1408', '#8a5530', 5), renderer), roughness: 0.42, clearcoat: 0.6, clearcoatRoughness: 0.2 });
    const base = new THREE.Mesh(new RoundedBoxGeometry(W, H, W, 4, 0.1), woodMat);
    base.position.y = -H / 2 - 0.001; base.castShadow = base.receiveShadow = true;
    const topCanvas = canvas(coarse ? 1536 : 2048);
    const topTex = tex(topCanvas, renderer);
    const top = new THREE.Mesh(new THREE.PlaneGeometry(W - 0.2, W - 0.2).rotateX(-Math.PI / 2), new THREE.MeshPhysicalMaterial({ map: topTex, roughness: 0.4, clearcoat: 0.55, clearcoatRoughness: 0.16 }));
    top.receiveShadow = true;
    // le dessus couvre (W - 0.2) : on le dessine avec une marge réduite d'autant
    const m2 = margin - 0.1;
    const pieces = new THREE.Group(), overlays = new THREE.Group(), decor = new THREE.Group();
    g.add(base, top, overlays, pieces, decor);
    // décor de Noël sur la table, derrière le plateau
    const y0 = -H;
    const gA = gift(0.9, 0xb3122a, 0xf2d27a); gA.position.set(-W / 2 - 0.2, y0, -W / 2 + 0.5); gA.rotation.y = 0.4;
    const gB = gift(0.62, 0x14633a, 0xf6f1e7); gB.position.set(-W / 2 + 0.75, y0, -W / 2 - 0.55); gB.rotation.y = -0.3;
    const gC = gift(0.7, 0xf2efe8, 0xc8102e); gC.position.set(W / 2 + 0.25, y0, -W / 2 + 0.2); gC.rotation.y = 0.9;
    const bA = bauble(0.26, 0xc8102e); bA.position.set(W / 2 - 0.6, y0, -W / 2 - 0.45);
    const bB = bauble(0.2, 0xd4af37); bB.position.set(W / 2 + 0.3, y0, -W / 2 - 0.75);
    const bC = bauble(0.18, 0x1f6f9f); bC.position.set(-W / 2 - 0.55, y0, W / 2 - 0.4);
    const cane = candyCane(1.3); cane.position.set(W / 2 + 0.15, y0, W / 2 - 0.9); cane.rotation.y = 2.2;
    decor.add(gA, gB, gC, bA, bB, bC, cane);
    return {
      g, n, W, groundY: -H, pieces, overlays, decor, topTex, key: '',
      cam: [0, W * 1.42, W * 1.16], target: [0, -0.3, 0.3],
      refresh(opts) {
        const light = dr ? css('--dr-l', '#f0d9b5') : css('--light', '#e9edf0');
        const dark = dr ? css('--dr-d', '#8b5a3c') : css('--dark', '#8aa2b2');
        const k = [light, dark, opts.flipped, opts.numbers].join('|');
        if (k === this.key) return;
        this.key = k;
        drawTop(topCanvas, { n, margin: m2, light, dark, flipped: opts.flipped, numbers: opts.numbers, dr,
          labels: dr ? null : { files: 'abcdefgh', ranks: '87654321' } });
        topTex.needsUpdate = true;
      },
    };
  }

  function c4Stage() {
    const g = new THREE.Group();
    const Wd = 7.7, Hd = 6.7;
    const shape = new THREE.Shape();
    const r = 0.35, x0 = -Wd / 2, y0 = 0;
    shape.moveTo(x0 + r, y0); shape.lineTo(x0 + Wd - r, y0); shape.quadraticCurveTo(x0 + Wd, y0, x0 + Wd, y0 + r);
    shape.lineTo(x0 + Wd, y0 + Hd - r); shape.quadraticCurveTo(x0 + Wd, y0 + Hd, x0 + Wd - r, y0 + Hd);
    shape.lineTo(x0 + r, y0 + Hd); shape.quadraticCurveTo(x0, y0 + Hd, x0, y0 + Hd - r); shape.lineTo(x0, y0 + r); shape.quadraticCurveTo(x0, y0, x0 + r, y0);
    for (let row = 0; row < 6; row++) for (let c = 0; c < 7; c++) {
      const h = new THREE.Path(); h.absarc(c - 3, 0.85 + row, 0.41, 0, Math.PI * 2, true); shape.holes.push(h);
    }
    const panel = new THREE.ExtrudeGeometry(shape, { depth: 0.12, bevelEnabled: true, bevelThickness: 0.035, bevelSize: 0.035, bevelSegments: 3, curveSegments: 28 });
    const front = new THREE.Mesh(panel, M.blue); front.position.z = 0.2;
    const back = new THREE.Mesh(panel, M.blue); back.position.z = -0.32;
    const sideGeo = new RoundedBoxGeometry(0.3, Hd + 0.5, 0.78, 3, 0.08);
    const sideL = new THREE.Mesh(sideGeo, M.blue); sideL.position.set(-Wd / 2 - 0.1, Hd / 2 - 0.25, -0.06);
    const sideR = sideL.clone(); sideR.position.x = Wd / 2 + 0.1;
    const footGeo = new RoundedBoxGeometry(0.45, 0.22, 2.4, 3, 0.08);
    const footL = new THREE.Mesh(footGeo, M.blue); footL.position.set(-Wd / 2 - 0.1, -0.39, -0.06);
    const footR = footL.clone(); footR.position.x = Wd / 2 + 0.1;
    const parts = [front, back, sideL, sideR, footL, footR];
    parts.forEach((m) => { m.castShadow = true; m.receiveShadow = true; });
    const pieces = new THREE.Group(), decor = new THREE.Group();
    const gA = gift(0.9, 0xb3122a, 0xf2d27a); gA.position.set(-Wd / 2 - 0.9, -0.5, 0.9); gA.rotation.y = 0.5;
    const gB = gift(0.6, 0x14633a, 0xf6f1e7); gB.position.set(Wd / 2 + 0.85, -0.5, 1.1); gB.rotation.y = -0.4;
    const bA = bauble(0.24, 0xd4af37); bA.position.set(Wd / 2 + 0.7, -0.5, -0.2);
    const cane = candyCane(1.2); cane.position.set(-Wd / 2 + 0.2, -0.5, 1.7); cane.rotation.y = -0.6;
    decor.add(gA, gB, bA, cane);
    g.add(...parts, pieces, decor);
    const ghost = new THREE.Mesh(discGeometry(), M.ghost.clone()); ghost.visible = false; g.add(ghost);
    return { g, groundY: -0.5, pieces, decor, ghost, cam: [0, 5.2, 15.8], target: [0, 2.9, 0], refresh() {} };
  }

  function useStage(k) {
    if (kind === k) return;
    kind = k;
    stages[k] ||= k === 'connect4' ? c4Stage() : k === 'draughts' ? boardStage(10, 0.55, true) : boardStage(8, 0.6, false);
    if (stage) world.remove(stage.g);
    stage = stages[k];
    world.add(stage.g);
    ground.position.y = stage.groundY;
    const s = k === 'draughts' ? 1.25 : 1;
    key.position.set(5 * s, 13 * s, 7 * s); key.target.position.set(0, 0, 0);
    const sc = key.shadow.camera; sc.left = sc.bottom = -9 * s; sc.right = sc.top = 9 * s; sc.near = 1; sc.far = 40 * s; sc.updateProjectionMatrix();
    rim.position.set(-6, 5, -8);
    camera.position.set(...stage.cam); controls.target.set(...stage.target);
    if (k === 'connect4') { controls.minPolarAngle = 0.55; controls.maxPolarAngle = 1.62; controls.minAzimuthAngle = -1.1; controls.maxAzimuthAngle = 1.1; }
    else { controls.minPolarAngle = 0.12; controls.maxPolarAngle = 1.32; controls.minAzimuthAngle = -Infinity; controls.maxAzimuthAngle = Infinity; }
    const d = camera.position.distanceTo(controls.target);
    controls.minDistance = d * 0.55; controls.maxDistance = d * 1.6;
    controls.update();
    pieces.clear(); discs.clear(); prev = null;
    stage.pieces.clear();
    placeSnow();
  }

  // ---------- pièces (échecs et Dames) ----------
  let pieces = new Map(); // case → { obj, type }
  let prev = null;
  const posOf = (sq) => {
    if (kind === 'draughts') return new THREE.Vector3(colOf(sq) - 4.5, 0, rowOf(sq) - 4.5);
    return new THREE.Vector3((sq & 7) - 3.5, 0, (sq >> 3) - 3.5);
  };
  const dGeo = draughtsGeometry(), crown = crownGeometry();
  function makePiece(type) {
    let obj;
    if (kind === 'draughts') {
      const white = type > 0, mat = white ? M.cream : M.coal;
      obj = new THREE.Group();
      const a = new THREE.Mesh(dGeo, mat); obj.add(a);
      if (Math.abs(type) === 2) {
        const b = new THREE.Mesh(dGeo, mat); b.position.y = 0.168; b.rotation.y = 0.3; obj.add(b);
        const c = new THREE.Mesh(crown, M.gold); c.position.y = 0.168 * 2 - 0.004; obj.add(c);
      }
      obj.userData.mat = mat;
    } else {
      const white = type === type.toUpperCase();
      obj = new THREE.Group();
      const m = new THREE.Mesh(chessGeo[type.toLowerCase()], white ? M.ivory : M.ebony);
      if (type.toLowerCase() === 'n') m.rotation.y = white ? Math.PI / 2 : -Math.PI / 2;
      else if (!white) m.rotation.y = Math.PI;
      obj.add(m);
    }
    obj.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    stage.pieces.add(obj);
    return obj;
  }
  const colorOfType = (t) => (kind === 'draughts' ? (t > 0 ? 'w' : 'b') : t === t.toUpperCase() ? 'w' : 'b');

  function remove(obj, anim) {
    if (!anim) { stage.pieces.remove(obj); return; }
    const y = obj.position.y, s0 = obj.scale.x;
    animate(380, (k) => { const e = ease(k); obj.position.y = y - 0.35 * e; obj.scale.setScalar(s0 * (1 - e)); }, () => stage.pieces.remove(obj));
  }
  function popIn(obj, delay = 0) {
    obj.scale.setScalar(0.001);
    setTimeout(() => animate(300, (k) => obj.scale.setScalar(Math.max(0.001, easeOut(k) * (1 + 0.12 * Math.sin(k * Math.PI))))), delay);
  }
  // Déplacement : glissé en arc (plus haut pour le cavalier), ou sauts successifs pour une rafle
  function travel(obj, path, high, done) {
    const pts = path.map(posOf);
    const legs = pts.length - 1;
    const dur = Math.min(1100, 260 + legs * 190);
    obj.userData.moving = true;
    animate(dur, (k) => {
      const t = ease(k) * legs, i = Math.min(legs - 1, Math.floor(t)), f = t - i;
      const a = pts[i], b = pts[i + 1], len = a.distanceTo(b);
      obj.position.lerpVectors(a, b, f);
      obj.position.y = Math.sin(f * Math.PI) * (high ? 0.9 : Math.min(0.55, 0.12 + len * 0.1));
    }, () => { obj.userData.moving = false; done?.(); });
  }

  function syncPieces(list, animated, hint) {
    const next = new Map(list);
    const free = [];
    const keep = new Map();
    for (const [sq, p] of pieces) if (next.get(sq) === p.type) keep.set(sq, p); else free.push({ sq, ...p });
    for (const [sq, type] of next) {
      if (keep.has(sq)) continue;
      const to = posOf(sq);
      const same = free.filter((f) => f.type === type).sort((a, b) => (hint && a.sq === hint.from ? -1 : 0) - (hint && b.sq === hint.from ? -1 : 0) || posOf(a.sq).distanceTo(to) - posOf(b.sq).distanceTo(to));
      let src = same[0];
      if (src) {
        free.splice(free.indexOf(src), 1);
        if (animated) travel(src.obj, hint && hint.from === src.sq && hint.to === sq && hint.path ? hint.path : [src.sq, sq], kind === 'chess' && type.toLowerCase() === 'n');
        else src.obj.position.copy(to);
        keep.set(sq, { obj: src.obj, type });
        continue;
      }
      // promotion : la pièce avance puis se transforme
      const promo = animated ? free.find((f) => colorOfType(f.type) === colorOfType(type) && hint && f.sq === hint.from) : null;
      const obj = makePiece(type); obj.position.copy(to);
      if (promo) {
        free.splice(free.indexOf(promo), 1);
        obj.visible = false;
        travel(promo.obj, hint.path || [promo.sq, sq], false, () => { stage.pieces.remove(promo.obj); obj.visible = true; popIn(obj); });
      } else if (animated) popIn(obj);
      keep.set(sq, { obj, type });
    }
    for (const f of free) remove(f.obj, animated);
    pieces = keep;
  }

  // ---------- Puissance 4 ----------
  const discGeo = discGeometry();
  let discs = new Map(); // cellule → mesh
  let winSet = new Set();
  function syncDiscs(game, animated) {
    const cells = game.cells;
    const n = game.history.length;
    const lastCell = n ? (game.heights[+game.history[n - 1] - 1] - 1) * 7 + (+game.history[n - 1] - 1) : -1;
    for (const [i, m] of discs) if (cells[i] !== m.userData.color) { stage.pieces.remove(m); discs.delete(i); }
    for (let i = 0; i < 42; i++) {
      const c = cells[i];
      if (!c || discs.has(i)) continue;
      const m = new THREE.Mesh(discGeo, c === 'w' ? M.red : M.yellow);
      m.userData.color = c; m.castShadow = true; m.receiveShadow = true;
      const x = (i % 7) - 3, y = 0.85 + Math.floor(i / 7);
      m.position.set(x, y, 0);
      if (animated && i === lastCell) {
        const top = 7.5;
        m.position.y = top;
        animate(320 + (top - y) * 45, (k) => { m.position.y = top - (top - y) * bounce(k); });
      }
      stage.pieces.add(m); discs.set(i, m);
    }
    const res = game.result();
    winSet = new Set(res.over ? res.line || [] : []);
    for (const [i, m] of discs) m.material = winSet.has(i) ? winMats[m.userData.color] : m.userData.color === 'w' ? M.red : M.yellow;
    if (winSet.size) kick();
  }
  function tickWin(now) {
    if (kind !== 'connect4' || !winSet.size || reduced()) { winMats.w.emissiveIntensity = winMats.b.emissiveIntensity = winSet.size ? 0.35 : 0; return false; }
    winMats.w.emissiveIntensity = winMats.b.emissiveIntensity = 0.25 + 0.3 * (0.5 + 0.5 * Math.sin(now / 260));
    return true;
  }

  // ---------- surbrillances lues sur le plateau 2D ----------
  function syncOverlays(boardEl) {
    stage.overlays.clear();
    const add = (type, sq, y = 0.004) => { const [geo, mat] = OV[type]; const m = new THREE.Mesh(geo, mat); m.position.copy(posOf(sq)); m.position.y = y; m.renderOrder = 2; stage.overlays.add(m); };
    const sel = new Set();
    if (kind === 'chess') {
      for (const el of boardEl.querySelectorAll('.sq')) {
        const sq = +el.dataset.sq, c = el.classList;
        if (c.contains('last')) add('last', sq);
        if (c.contains('check')) add('check', sq, 0.006);
        if (c.contains('hint')) add('hint', sq, 0.005);
        if (c.contains('sel')) { add('sel', sq, 0.005); sel.add(sq); }
        if (c.contains('target')) add(c.contains('cap') ? 'cap' : 'target', sq, 0.008);
      }
    } else {
      for (const el of boardEl.querySelectorAll('.drs[data-sq]')) {
        const sq = +el.dataset.sq, c = el.classList;
        if (c.contains('last')) add('last', sq);
        if (c.contains('path')) add('path', sq, 0.005);
        if (c.contains('dest')) add('dest', sq, 0.006);
        if (c.contains('sel')) { add('sel', sq, 0.005); sel.add(sq); }
        if (c.contains('target')) add('target', sq, 0.008);
        if (c.contains('step')) add('step', sq, 0.008);
        if (el.querySelector('.drpc.must')) add('must', sq, 0.007);
        const p = pieces.get(sq);
        if (p) p.obj.children.forEach((m) => { if (m.material !== M.gold) m.material = el.querySelector('.drpc.taken') ? takenMat[colorOfType(p.type)] : p.obj.userData.mat; });
      }
      const pend = DRS.pending; // rafle choisie : pièce fantôme à l'arrivée
      if (pend && pieces.get(pend.from)) {
        const t = pieces.get(pend.from).type, gh = makePiece(t);
        stage.pieces.remove(gh); gh.traverse((o) => { if (o.isMesh && o.material !== M.gold) o.material = M.ghost; o.castShadow = false; });
        gh.position.copy(posOf(pend.to)); stage.overlays.add(gh);
      }
    }
    // la pièce choisie se soulève un peu
    for (const [sq, p] of pieces) {
      const want = sel.has(sq) ? 0.16 : 0;
      const o = p.obj;
      if (Math.abs(o.position.y - want) > 0.001 && !o.userData.moving) {
        const from = o.position.y;
        o.userData.moving = true;
        animate(160, (k) => { o.position.y = from + (want - from) * easeOut(k); }, () => { o.userData.moving = false; });
      }
    }
  }

  // ---------- neige (thème de Noël) ----------
  const snowN = coarse ? 320 : 700;
  const snowGeo = new THREE.BufferGeometry();
  const snowPos = new Float32Array(snowN * 3), snowVel = new Float32Array(snowN * 2);
  snowGeo.setAttribute('position', new THREE.BufferAttribute(snowPos, 3));
  const snow = new THREE.Points(snowGeo, new THREE.PointsMaterial({ size: 0.11, map: flakeTex(), transparent: true, depthWrite: false, opacity: 0.95, color: 0xffffff }));
  snow.frustumCulled = false;
  scene.add(snow);
  function placeSnow() {
    const r = Math.random;
    const cy = kind === 'connect4' ? 3 : 0;
    for (let i = 0; i < snowN; i++) {
      snowPos[i * 3] = (r() - 0.5) * 20; snowPos[i * 3 + 1] = cy - 2 + r() * 14; snowPos[i * 3 + 2] = (r() - 0.5) * 20;
      snowVel[i * 2] = 0.35 + r() * 0.6; snowVel[i * 2 + 1] = r() * 6.28;
    }
    snowGeo.attributes.position.needsUpdate = true;
  }
  const noelOn = () => document.body.classList.contains('noel');
  const snowOn = () => noelOn() && !document.body.classList.contains('no-snow') && !reduced();
  let t = 0;
  function tickSnow(dt) {
    snow.visible = snowOn();
    if (!snow.visible || !running) return false;
    t += dt;
    const floor = stage ? stage.groundY : -0.5, cy = kind === 'connect4' ? 3 : 0;
    for (let i = 0; i < snowN; i++) {
      const v = snowVel[i * 2], ph = snowVel[i * 2 + 1];
      snowPos[i * 3 + 1] -= v * dt;
      snowPos[i * 3] += Math.sin(t * 0.8 + ph) * 0.12 * dt;
      snowPos[i * 3 + 2] += Math.cos(t * 0.6 + ph) * 0.1 * dt;
      if (snowPos[i * 3 + 1] < floor) { snowPos[i * 3 + 1] = cy + 12; snowPos[i * 3] = (Math.random() - 0.5) * 20; snowPos[i * 3 + 2] = (Math.random() - 0.5) * 20; }
    }
    snowGeo.attributes.position.needsUpdate = true;
    return true;
  }

  // ---------- toucher : case visée ----------
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
  const yPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), zPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
  function pick(e) {
    const r = renderer.domElement.getBoundingClientRect();
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const p = new THREE.Vector3();
    if (kind === 'connect4') {
      if (!ray.ray.intersectPlane(zPlane, p)) return null;
      const c = Math.floor(p.x + 3.5);
      return c >= 0 && c < 7 && p.y > -0.6 && p.y < 8.5 ? c : null;
    }
    const hit = ray.intersectObjects(stage.pieces.children, true)[0];
    if (hit) { let o = hit.object; while (o && o.parent !== stage.pieces) o = o.parent; for (const [sq, q] of pieces) if (q.obj === o) return sq; }
    if (!ray.ray.intersectPlane(yPlane, p)) return null;
    world.worldToLocal(p);
    const N = kind === 'draughts' ? 10 : 8, f = Math.floor(p.x + N / 2), rr = Math.floor(p.z + N / 2);
    if (f < 0 || f >= N || rr < 0 || rr >= N) return null;
    return kind === 'draughts' ? (squareAt(rr, f) >= 0 ? squareAt(rr, f) : null) : rr * 8 + f;
  }
  let down = null;
  const el = renderer.domElement;
  el.addEventListener('pointerdown', (e) => { down = { x: e.clientX, y: e.clientY, t: performance.now() }; kick(); });
  el.addEventListener('pointerup', (e) => {
    if (!down) return;
    const tap = Math.hypot(e.clientX - down.x, e.clientY - down.y) < 8 && performance.now() - down.t < 600;
    down = null;
    if (tap) onTap(pick(e));
  });
  // aperçu du pion du Puissance 4 au survol (souris)
  let hoverOk = false, hoverColor = 'w', hoverGame = null;
  el.addEventListener('pointermove', (e) => {
    if (kind !== 'connect4' || e.pointerType !== 'mouse' || down) return;
    const gh = stage.ghost, c = hoverOk ? pick(e) : null;
    const cell = c == null ? -1 : hoverGame.dropCell(c);
    const vis = cell >= 0;
    if (vis) { gh.position.set(c - 3, 7.35, 0); gh.material.color.set(hoverColor === 'w' ? 0xe0263c : 0xf6c90e); }
    if (vis !== gh.visible || vis) { gh.visible = vis; kick(); }
  });
  el.addEventListener('pointerleave', () => { if (stage?.ghost?.visible) { stage.ghost.visible = false; kick(); } });

  // ---------- taille ----------
  const ro = new ResizeObserver(() => {
    const w = host.clientWidth, h = host.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.fov = w / h < 1 ? 34 / Math.max(0.75, w / h) : 34;
    camera.updateProjectionMatrix();
    kick();
  });
  ro.observe(host);
  window.addEventListener('noel-change', () => { if (stage) stage.decor.visible = noelOn(); kick(); });

  // ---------- mise à jour depuis app.js ----------
  // s = { kind, game, boardEl, bottomWhite, canPlay, color, numbers }
  function update(s) {
    useStage(s.kind === 'connect4' || s.kind === 'draughts' ? s.kind : 'chess');
    stage.decor.visible = noelOn();
    stage.refresh({ flipped: !s.bottomWhite, numbers: s.numbers });
    world.rotation.y = kind !== 'connect4' && !s.bottomWhite ? Math.PI : 0;
    const g = s.game, n = g.history.length;
    const animatedAny = !!prev && n === prev.n + 1; // un coup de plus : on l'anime
    if (kind === 'connect4') {
      syncDiscs(g, animatedAny);
      hoverOk = s.canPlay; hoverColor = s.color; hoverGame = g;
      if (!s.canPlay) stage.ghost.visible = false;
    } else {
      let list, hint = null;
      if (kind === 'chess') {
        list = []; g.state.board.forEach((p, i) => { if (p) list.push([i, p]); });
        const h = g.history.at(-1); if (h) hint = { from: h.from, to: h.to };
      } else {
        list = []; g.cells.forEach((p, i) => { if (p) list.push([i, p]); });
        const m = g.last; if (m) hint = { from: m.from, to: m.to, path: m.path };
      }
      syncPieces(list, !!animatedAny, animatedAny ? hint : null);
      syncOverlays(s.boardEl);
    }
    prev = { n };
    kick();
  }

  return {
    update,
    pause() { running = false; cancelAnimationFrame(raf); raf = 0; },
    resume() { running = true; last = performance.now(); kick(); },
  };
}
