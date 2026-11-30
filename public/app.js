import { Chess, colorOf } from '/chess.js';

const GLYPH = { k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' };
const PIECE_URL = (code) => `https://cdn.jsdelivr.net/gh/lichess-org/lila@master/public/piece/cburnett/${code}.svg`;
const VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9 };
const START = { p: 8, n: 2, b: 2, r: 2, q: 1 };
const $ = (id) => document.getElementById(id);
const boardEl = $('board');

const S = { game: new Chess(), color: 'w', colorPick: 'w', level: 2, flipped: false, selected: null, busy: false, gid: 0, over: false, levels: [], glyph: false };

// ---------- pièces (SVG, secours en caractères Unicode) ----------
const probe = new Image();
probe.onerror = () => { S.glyph = true; render(); };
probe.src = PIECE_URL('wN');

function pieceHTML(p, extra = '') {
  const c = colorOf(p), t = p.toLowerCase();
  if (S.glyph) return `<span class="pc glyph ${c} ${extra}">${GLYPH[t]}︎</span>`;
  return `<img class="pc ${extra}" src="${PIECE_URL(c + t.toUpperCase())}" alt="" draggable="false" />`;
}

// ---------- sauvegarde locale ----------
const save = () => { try { localStorage.setItem('claude-chess', JSON.stringify({ moves: S.game.history.map((m) => m.uci), color: S.color, level: S.level, over: S.over })); } catch {} };
const load = () => { try { return JSON.parse(localStorage.getItem('claude-chess')); } catch { return null; } };

function toast(text) {
  const t = $('toast');
  t.textContent = text;
  t.classList.add('show');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => t.classList.remove('show'), 1600);
}

// ---------- rendu ----------
function render() {
  const g = S.game;
  const bottomWhite = (S.color === 'w') !== S.flipped;
  const last = g.history[g.history.length - 1];
  const targets = S.selected != null ? g.moves().filter((m) => m.from === S.selected) : [];
  const checkSq = g.inCheck() ? g.state.board.indexOf(g.turn() === 'w' ? 'K' : 'k') : -1;
  const frag = document.createDocumentFragment();
  for (let v = 0; v < 64; v++) {
    const i = bottomWhite ? v : 63 - v;
    const r = i >> 3, f = i & 7;
    const d = document.createElement('div');
    d.className = 'sq ' + ((r + f) % 2 ? 'd' : 'l');
    d.dataset.sq = i;
    if (last && (last.from === i || last.to === i)) d.classList.add('last');
    if (S.selected === i) d.classList.add('sel');
    if (i === checkSq) d.classList.add('check');
    const t = targets.find((m) => m.to === i);
    if (t) d.classList.add('target', ...(t.captured ? ['cap'] : []));
    const p = g.state.board[i];
    if (p) d.innerHTML = pieceHTML(p);
    if (v % 8 === 0) d.insertAdjacentHTML('beforeend', `<span class="coord r">${8 - r}</span>`);
    if (v >= 56) d.insertAdjacentHTML('beforeend', `<span class="coord f">${'abcdefgh'[f]}</span>`);
    frag.appendChild(d);
  }
  boardEl.replaceChildren(frag);
  renderMoves();
  renderMaterial();
  $('thinking').classList.toggle('hidden', !S.busy);
  $('undo').disabled = S.busy || g.history.length === 0;
  $('resign').disabled = S.over || g.history.length === 0;
  $('status').textContent = S.over ? 'Terminé' : g.inCheck() && g.turn() === S.color ? 'Échec !' : g.turn() === S.color && !S.busy ? 'À toi' : '';
  $('topName').textContent = `Claude · ${S.levels.find((l) => l.id === S.level)?.name || ''}`;
  const res = g.result();
  if (res.over && !S.over) finish(res);
}

function renderMaterial() {
  const count = { w: { ...START }, b: { ...START } };
  for (const p of S.game.state.board) {
    if (!p) continue;
    const t = p.toLowerCase();
    if (t in START) count[colorOf(p)][t]--;
  }
  const score = { w: 0, b: 0 };
  const html = { w: '', b: '' }; // pièces prises PAR cette couleur
  for (const c of ['w', 'b']) {
    const opp = c === 'w' ? 'b' : 'w';
    for (const t of 'pnbrq') {
      const n = Math.max(0, count[opp][t]);
      score[c] += n * VALUE[t];
      for (let k = 0; k < n; k++) html[c] += S.glyph ? `<span class="pc glyph ${opp}" style="font-size:15px">${GLYPH[t]}︎</span>` : `<img src="${PIECE_URL(opp + t.toUpperCase())}" alt="" />`;
    }
  }
  const me = S.color, ai = me === 'w' ? 'b' : 'w';
  const adv = (c) => (score[c] > score[c === 'w' ? 'b' : 'w'] ? `<span class="adv">+${score[c] - score[c === 'w' ? 'b' : 'w']}</span>` : '');
  $('botMat').innerHTML = html[me] + adv(me);
  $('topMat').innerHTML = html[ai] + adv(ai);
}

function renderMoves() {
  const h = S.game.history;
  const ol = $('moves');
  ol.innerHTML = '';
  for (let i = 0; i < h.length; i += 2) {
    const li = document.createElement('li');
    li.innerHTML = `<span class="n">${i / 2 + 1}</span><span class="m ${i === h.length - 1 ? 'cur' : ''}">${h[i].san}</span><span class="m ${i + 1 === h.length - 1 ? 'cur' : ''}">${h[i + 1]?.san || ''}</span>`;
    ol.appendChild(li);
  }
  ol.scrollTop = ol.scrollHeight;
}

function say(text) { if (text) $('bubble').textContent = text; }

function finish(res) {
  S.over = true;
  save();
  let title, text;
  if (res.resign) { title = 'Abandon'; text = 'Claude gagne. Revanche ?'; }
  else if (!res.winner) { title = 'Nulle'; text = `Par ${res.reason}.`; }
  else if (res.winner === S.color) { title = 'Victoire 🏆'; text = `Par ${res.reason}.` + (S.level === 5 ? ' Contre le Grand Maître !' : ''); }
  else { title = 'Défaite'; text = `Claude gagne par ${res.reason}.`; }
  $('overTitle').textContent = title;
  $('overText').textContent = text;
  setTimeout(() => $('over').classList.remove('hidden'), 400);
}

// ---------- coups ----------
const canPlay = () => !S.busy && !S.over && S.game.turn() === S.color;

function choosePromotion() {
  return new Promise((resolve) => {
    const box = $('promoChoices');
    box.innerHTML = '';
    for (const p of 'qrbn') {
      const b = document.createElement('button');
      b.innerHTML = pieceHTML(S.color === 'w' ? p.toUpperCase() : p);
      b.onclick = () => { $('promo').classList.add('hidden'); resolve(p); };
      box.appendChild(b);
    }
    $('promo').classList.remove('hidden');
  });
}

async function tryMove(from, to) {
  const cands = S.game.moves().filter((m) => m.from === from && m.to === to);
  if (!cands.length) return false;
  const promotion = cands[0].promotion ? await choosePromotion() : null;
  S.game.move({ from, to, promotion });
  S.selected = null;
  save();
  render();
  if (!S.game.isGameOver()) aiTurn();
  return true;
}

async function aiTurn() {
  const gid = S.gid;
  S.busy = true;
  render();
  try {
    const r = await fetch('/api/move', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ moves: S.game.history.map((m) => m.uci), level: S.level }) });
    const data = await r.json();
    if (gid !== S.gid) return;
    if (!r.ok) throw new Error(data.error || 'Erreur serveur');
    S.game.move(data.uci);
    say(data.comment || (data.warning ? `Moteur de secours · ${data.san}` : data.san));
  } catch (e) {
    if (gid !== S.gid) return;
    say(`Connexion perdue (${e.message}). Clique sur l'échiquier pour réessayer.`);
    S.retry = true;
  } finally {
    if (gid === S.gid) { S.busy = false; save(); render(); }
  }
}

// ---------- souris / tactile (clic ou glisser) ----------
let drag = null;
const sqAt = (x, y) => { const el = document.elementFromPoint(x, y)?.closest('.sq'); return el ? +el.dataset.sq : null; };

boardEl.addEventListener('pointerdown', async (e) => {
  if (S.retry && !S.busy && S.game.turn() !== S.color) { S.retry = false; return aiTurn(); }
  if (!canPlay()) return;
  const sq = sqAt(e.clientX, e.clientY);
  if (sq == null) return;
  if (S.selected != null && sq !== S.selected && await tryMove(S.selected, sq)) return;
  const p = S.game.state.board[sq];
  if (p && colorOf(p) === S.color) {
    S.selected = sq;
    render();
    const size = boardEl.querySelector('.sq').getBoundingClientRect().width;
    const wrap = document.createElement('div');
    wrap.innerHTML = pieceHTML(p, 'ghost');
    const ghost = wrap.firstElementChild;
    if (S.glyph) ghost.style.fontSize = getComputedStyle(boardEl.querySelector('.pc')).fontSize;
    else { ghost.style.width = size + 'px'; ghost.style.height = size + 'px'; }
    drag = { from: sq, ghost, moved: false, x: e.clientX, y: e.clientY };
  } else { S.selected = null; render(); }
});

window.addEventListener('pointermove', (e) => {
  if (!drag) return;
  if (!drag.moved && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 5) return;
  if (!drag.moved) { drag.moved = true; document.body.appendChild(drag.ghost); boardEl.querySelector(`[data-sq="${drag.from}"]`)?.classList.add('dragging'); }
  drag.ghost.style.left = e.clientX + 'px';
  drag.ghost.style.top = e.clientY + 'px';
});

window.addEventListener('pointerup', async (e) => {
  if (!drag) return;
  const d = drag; drag = null;
  d.ghost.remove();
  boardEl.querySelector('.dragging')?.classList.remove('dragging');
  if (!d.moved) return;
  const to = sqAt(e.clientX, e.clientY);
  if (to != null && to !== d.from && await tryMove(d.from, to)) return;
  render();
});

// ---------- contrôles ----------
function newGame() {
  S.gid++;
  S.game = new Chess();
  S.color = S.colorPick === 'r' ? (Math.random() < 0.5 ? 'w' : 'b') : S.colorPick;
  S.flipped = false; S.selected = null; S.busy = false; S.over = false; S.retry = false;
  $('over').classList.add('hidden');
  say(S.level === 5 ? 'Grand Maître. Bonne chance 😈' : `C'est parti. Tu as les ${S.color === 'w' ? 'Blancs' : 'Noirs'}.`);
  save();
  render();
  if (S.color === 'b') aiTurn();
}

function setLevel(id) {
  S.level = id;
  document.querySelectorAll('#levels button').forEach((b) => b.classList.toggle('on', +b.dataset.l === id));
  const lv = S.levels.find((l) => l.id === id);
  $('levelDesc').innerHTML = lv ? `<b>${lv.name}</b>` : '';
  save();
  render();
}

$('newGame').onclick = newGame;
$('overNew').onclick = newGame;
$('flip').onclick = () => { S.flipped = !S.flipped; render(); };
$('resign').onclick = () => {
  const b = $('resign');
  if (S.over) return;
  if (b.classList.contains('armed')) { b.classList.remove('armed'); return finish({ resign: true }); }
  b.classList.add('armed');
  toast('Clique encore pour abandonner');
  setTimeout(() => b.classList.remove('armed'), 2500);
};
$('undo').onclick = () => {
  if (S.busy) return;
  S.gid++;
  S.game.undo();
  if (S.game.turn() !== S.color) S.game.undo();
  S.over = false; S.selected = null;
  $('over').classList.add('hidden');
  save(); render();
  if (S.game.turn() !== S.color) aiTurn();
};
$('copyPgn').onclick = async () => {
  const pgn = `[Event "Échecs contre Claude"]\n[White "${S.color === 'w' ? 'Vous' : 'Claude'}"]\n[Black "${S.color === 'b' ? 'Vous' : 'Claude'}"]\n\n${S.game.pgnMoves()}`;
  try { await navigator.clipboard.writeText(pgn); toast('PGN copié ✓'); } catch { toast('Copie impossible'); }
};
document.querySelectorAll('#colors button').forEach((b) => (b.onclick = () => {
  S.colorPick = b.dataset.c;
  document.querySelectorAll('#colors button').forEach((x) => x.classList.toggle('on', x === b));
}));
document.querySelectorAll('.modal').forEach((m) => m.addEventListener('click', (e) => { if (e.target === m && m.id === 'over') m.classList.add('hidden'); }));

// ---------- démarrage ----------
(async () => {
  try {
    S.levels = await (await fetch('/api/levels')).json();
  } catch { S.levels = [1, 2, 3, 4, 5].map((id) => ({ id, name: `Niveau ${id}`, desc: '' })); }
  $('levels').innerHTML = S.levels.map((l) => `<button data-l="${l.id}" title="${l.name}">${l.id}</button>`).join('');
  document.querySelectorAll('#levels button').forEach((b) => (b.onclick = () => setLevel(+b.dataset.l)));

  const saved = load();
  if (saved?.moves) {
    S.color = saved.color || 'w';
    S.over = !!saved.over;
    for (const u of saved.moves) if (!S.game.move(u)) break;
    S.level = saved.level || 2;
  }
  setLevel(S.level);
  if (!S.over && !S.game.isGameOver() && S.game.turn() !== S.color) aiTurn();

  fetch('/api/health').then((r) => r.json()).then((h) => {
    const el = $('health');
    el.classList.add(h.claude ? 'ok' : 'warn');
    el.querySelector('span').textContent = h.claude ? 'Claude en ligne' : 'Clé API manquante';
    el.title = `Stockfish : ${h.stockfish ? 'actif' : 'absent'}`;
  }).catch(() => { $('health').querySelector('span').textContent = 'Hors ligne'; });
})();
