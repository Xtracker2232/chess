import { Chess, colorOf } from '/chess.js';

const GLYPH = { k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' };
const $ = (id) => document.getElementById(id);
const boardEl = $('board');

const S = { game: new Chess(), color: 'w', colorPick: 'w', level: 2, flipped: false, selected: null, busy: false, gid: 0, over: false, levels: [] };

// ---------- sauvegarde locale ----------
const save = () => { try { localStorage.setItem('claude-chess', JSON.stringify({ moves: S.game.history.map((m) => m.uci), color: S.color, level: S.level, over: S.over })); } catch {} };
const load = () => { try { return JSON.parse(localStorage.getItem('claude-chess')); } catch { return null; } };

// ---------- rendu ----------
function render() {
  const g = S.game;
  const bottomWhite = (S.color === 'w') !== S.flipped;
  const last = g.history[g.history.length - 1];
  const targets = S.selected != null ? g.moves().filter((m) => m.from === S.selected) : [];
  const checkSq = g.inCheck() ? g.state.board.indexOf(g.turn() === 'w' ? 'K' : 'k') : -1;
  boardEl.innerHTML = '';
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
    if (p) d.innerHTML = `<span class="pc ${colorOf(p)}">${GLYPH[p.toLowerCase()]}︎</span>`;
    if (v % 8 === 0) d.insertAdjacentHTML('beforeend', `<span class="coord r">${8 - r}</span>`);
    if (v >= 56) d.insertAdjacentHTML('beforeend', `<span class="coord f">${'abcdefgh'[f]}</span>`);
    boardEl.appendChild(d);
  }
  renderMoves();
  $('thinking').classList.toggle('hidden', !S.busy);
  $('undo').disabled = S.busy || g.history.length === 0;
  $('resign').disabled = S.over || g.history.length === 0;
  const res = g.result();
  $('status').textContent = S.over ? 'Partie terminée' : g.inCheck() ? 'Échec !' : g.turn() === S.color && !S.busy ? 'À vous de jouer' : '';
  $('topName').textContent = `Claude · ${S.levels.find((l) => l.id === S.level)?.name || ''}`;
  if (res.over && !S.over) finish(res);
}

function renderMoves() {
  const h = S.game.history;
  const ol = $('moves');
  ol.innerHTML = '';
  for (let i = 0; i < h.length; i += 2) {
    const li = document.createElement('li');
    li.innerHTML = `<span class="n">${i / 2 + 1}.</span><span class="m ${i === h.length - 1 ? 'cur' : ''}">${h[i].san}</span><span class="m ${i + 1 === h.length - 1 ? 'cur' : ''}">${h[i + 1]?.san || ''}</span>`;
    ol.appendChild(li);
  }
  ol.scrollTop = ol.scrollHeight;
}

function say(text) { if (text) $('bubble').textContent = text; }

function finish(res) {
  S.over = true;
  save();
  let title, text;
  if (res.resign) { title = 'Abandon'; text = 'Claude remporte la partie. Une revanche ?'; }
  else if (!res.winner) { title = 'Partie nulle'; text = `Nulle par ${res.reason}.`; }
  else if (res.winner === S.color) { title = '🏆 Victoire !'; text = `Vous battez Claude par ${res.reason}.` + (S.level === 5 ? ' Contre le niveau Grand Maître… impressionnant !' : ''); }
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
      b.innerHTML = `<span class="pc ${S.color}" style="font-size:44px">${GLYPH[p]}︎</span>`;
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
    say(data.comment || (data.warning ? `(Claude indisponible : je joue avec le moteur de secours.) ${data.san}` : `Je joue ${data.san}.`));
  } catch (e) {
    if (gid !== S.gid) return;
    say(`Oups, problème de connexion : ${e.message}. Cliquez sur l'échiquier pour réessayer.`);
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
    const ghost = document.createElement('span');
    ghost.className = `pc ${S.color} ghost`;
    ghost.textContent = GLYPH[p.toLowerCase()] + '︎';
    ghost.style.fontSize = getComputedStyle(boardEl.querySelector('.pc')).fontSize;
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
  const lv = S.levels.find((l) => l.id === S.level);
  say(S.level === 5 ? 'Niveau Grand Maître. Je calcule des millions de positions par seconde. Bonne chance 😈' : `C'est parti ! Niveau ${lv?.name || S.level}. Vous avez les ${S.color === 'w' ? 'Blancs' : 'Noirs'}.`);
  save();
  render();
  if (S.color === 'b') aiTurn();
}

function setLevel(id) {
  S.level = id;
  document.querySelectorAll('#levels button').forEach((b) => b.classList.toggle('on', +b.dataset.l === id));
  const lv = S.levels.find((l) => l.id === id);
  $('levelDesc').innerHTML = lv ? `<b>${lv.name}</b> — ${lv.desc}` : '';
  save();
  render();
}

$('newGame').onclick = newGame;
$('overNew').onclick = newGame;
$('flip').onclick = () => { S.flipped = !S.flipped; render(); };
$('resign').onclick = () => { if (!S.over && confirmResign()) finish({ resign: true }); };
function confirmResign() { const b = $('resign'); if (b.dataset.armed) { delete b.dataset.armed; b.textContent = '🏳 Abandonner'; return true; } b.dataset.armed = 1; b.textContent = 'Confirmer ?'; setTimeout(() => { delete b.dataset.armed; b.textContent = '🏳 Abandonner'; }, 2500); return false; }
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
  try { await navigator.clipboard.writeText(pgn); $('copyPgn').textContent = 'Copié ✓'; } catch { $('copyPgn').textContent = 'Copie impossible'; }
  setTimeout(() => ($('copyPgn').textContent = 'Copier la partie (PGN)'), 1500);
};
document.querySelectorAll('#colors button').forEach((b) => (b.onclick = () => {
  S.colorPick = b.dataset.c;
  document.querySelectorAll('#colors button').forEach((x) => x.classList.toggle('on', x === b));
}));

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
    $('health').innerHTML = `API Claude : ${h.claude ? '<b>connectée</b>' : '<i>clé manquante</i>'} · Stockfish : ${h.stockfish ? '<b>actif</b>' : '<i>absent</i>'}`;
  }).catch(() => {});
})();
