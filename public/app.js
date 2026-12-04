import { Chess, colorOf } from '/chess.js';
import { pieceSrc } from '/pieces.js';

const GLYPH = { k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' };
const PIECE_URL = pieceSrc;
const VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9 };
const START = { p: 8, n: 2, b: 2, r: 2, q: 1 };
const $ = (id) => document.getElementById(id);
const boardEl = $('board');

const S = { mode: 'ai', game: new Chess(), color: 'w', colorPick: 'w', level: 2, flipped: false, selected: null, busy: false, gid: 0, over: false, levels: [], glyph: false };
// état du mode en ligne
const W = { id: null, es: null, list: [], snap: null, timer: null };
const O = { token: null, me: null, es: null, players: [], incoming: [], sent: new Set(), game: null, lastOpp: null, oppAway: false, viewers: 0 };
const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const initial = (n) => (String(n || '?').trim()[0] || '?').toUpperCase();

// ---------- pièces (SVG maison, voir pieces.js) ----------

function pieceHTML(p, extra = '') {
  const c = colorOf(p), t = p.toLowerCase();
  if (S.glyph) return `<span class="pc glyph ${c} ${extra}">${GLYPH[t]}︎</span>`;
  return `<img class="pc ${extra}" src="${PIECE_URL(c + t.toUpperCase())}" alt="" draggable="false" />`;
}

// ---------- sauvegarde locale ----------
const save = () => { if (S.mode !== 'ai') return; try { localStorage.setItem('claude-chess', JSON.stringify({ moves: S.game.history.map((m) => m.uci), color: S.color, level: S.level, over: S.over, wid: S.wid, wsecret: S.wsecret })); } catch {} };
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
  const online = S.mode === 'online';
  const waitingOpp = online && O.game && !S.over && g.turn() !== S.color;
  const nv = S.mode === 'ai' ? S.viewers || 0 : online && O.game ? O.viewers : 0;
  $('viewers').classList.toggle('hidden', !nv);
  $('viewers').textContent = `👁 ${nv}`;
  $('thinking').classList.toggle('hidden', !(S.busy || waitingOpp));
  $('undo').disabled = S.busy || g.history.length === 0;
  $('resign').disabled = S.over || (online ? !O.game : g.history.length === 0);
  if (S.mode === 'watch') $('status').textContent = !W.snap ? '' : S.over ? 'Terminé' : `Trait aux ${g.turn() === 'w' ? 'Blancs' : 'Noirs'}`;
  else $('status').textContent = S.over ? 'Terminé' : g.inCheck() && g.turn() === S.color ? 'Échec !' : g.turn() === S.color && !S.busy ? 'À toi' : '';
  if (online) {
    const opp = O.game?.opp?.name || O.lastOpp?.name || 'En attente…';
    $('topName').textContent = opp + (O.oppAway && O.game ? ' · déconnecté' : '');
    $('topAvatar').textContent = initial(opp);
    $('botName').textContent = O.me?.name || 'Vous';
    $('botAvatar').textContent = initial(O.me?.name || 'V');
  } else if (S.mode === 'watch') {
    const sn = W.snap;
    const bw = (S.color === 'w') !== S.flipped;
    const top = sn ? (bw ? sn.black : sn.white) : '—', bot = sn ? (bw ? sn.white : sn.black) : '—';
    const av = (n) => (/^IA\b/.test(n) ? 'IA' : initial(n));
    $('topName').textContent = top; $('topAvatar').textContent = av(top);
    $('botName').textContent = bot; $('botAvatar').textContent = av(bot);
  } else {
    $('topName').textContent = `IA · ${S.levels.find((l) => l.id === S.level)?.name || ''}`;
    $('topAvatar').textContent = 'IA';
    $('botName').textContent = 'Vous';
    $('botAvatar').textContent = 'V';
  }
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
  const me = S.mode === 'watch' ? ((S.color === 'w') !== S.flipped ? 'w' : 'b') : S.color, ai = me === 'w' ? 'b' : 'w';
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
  if (S.mode === 'watch') { say(resultText(W.snap, res)); renderWatch(); return; }
  save();
  if (S.mode === 'ai') report({ resigned: !!res.resign });
  let title, text;
  const online = S.mode === 'online';
  const oppName = online ? (O.game?.opp?.name || O.lastOpp?.name || "L'adversaire") : "L'IA";
  if (res.resign) { title = 'Abandon'; text = "L'IA gagne. Revanche ?"; }
  else if (!res.winner) { title = 'Nulle'; text = `Par ${res.reason}.`; }
  else if (res.winner === S.color) { title = 'Victoire 🏆'; text = `Par ${res.reason}.` + (!online && S.level === 5 ? ' Contre le Grand Maître !' : ''); }
  else { title = 'Défaite'; text = `${oppName} gagne par ${res.reason}.`; }
  $('overNew').textContent = online ? 'Revanche' : 'Rejouer';
  $('overTitle').textContent = title;
  $('overText').textContent = text;
  setTimeout(() => $('over').classList.remove('hidden'), 400);
}

// ---------- coups ----------
const canPlay = () => S.mode !== 'watch' && !S.busy && !S.over && S.game.turn() === S.color && (S.mode === 'ai' || !!O.game);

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
  const mv = S.game.move({ from, to, promotion });
  S.selected = null;
  save();
  render();
  if (S.mode === 'online') {
    api('move', { uci: mv.uci }).catch((e) => { toast(e.message); if (S.game.history.at(-1)?.uci === mv.uci) { S.game.undo(); render(); } });
  } else { report(); if (!S.game.isGameOver()) aiTurn(); }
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
    report({ comment: data.comment || '' });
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
  if (S.mode === 'watch') return;
  if (S.mode === 'ai' && S.retry && !S.busy && S.game.turn() !== S.color) { S.retry = false; return aiTurn(); }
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
  S.flipped = false; S.selected = null; S.busy = false; S.over = false; S.retry = false; S.viewers = 0;
  newWatchId();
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
$('overNew').onclick = () => {
  if (S.mode !== 'online') return newGame();
  $('over').classList.add('hidden');
  const opp = O.lastOpp && O.players.find((p) => p.id === O.lastOpp.id);
  if (opp && opp.status === 'idle') challenge(opp.id);
  else toast(`${O.lastOpp?.name || "L'adversaire"} n'est plus disponible`);
};
$('flip').onclick = () => { S.flipped = !S.flipped; render(); };
$('resign').onclick = () => {
  const b = $('resign');
  if (S.over) return;
  if (b.classList.contains('armed')) {
    b.classList.remove('armed');
    if (S.mode === 'online') return api('resign').catch((e) => toast(e.message));
    return finish({ resign: true });
  }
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
  save(); render(); report();
  if (S.game.turn() !== S.color) aiTurn();
};
$('copyPgn').onclick = async () => {
  const me = S.mode === 'online' ? O.me?.name || 'Vous' : 'Vous';
  const opp = S.mode === 'online' ? O.lastOpp?.name || '?' : 'IA';
  const names = S.mode === 'watch' && W.snap ? [W.snap.white, W.snap.black] : [S.color === 'w' ? me : opp, S.color === 'b' ? me : opp];
  const pgn = `[Event "Échecs Arena"]\n[White "${names[0]}"]\n[Black "${names[1]}"]\n\n${S.game.pgnMoves()}`;
  try { await navigator.clipboard.writeText(pgn); toast('PGN copié ✓'); } catch { toast('Copie impossible'); }
};
document.querySelectorAll('#colors button').forEach((b) => (b.onclick = () => {
  S.colorPick = b.dataset.c;
  document.querySelectorAll('#colors button').forEach((x) => x.classList.toggle('on', x === b));
}));
document.querySelectorAll('.modal').forEach((m) => m.addEventListener('click', (e) => { if (e.target === m && m.id === 'over') m.classList.add('hidden'); }));

// ---------- modes ----------
function loadAI() {
  S.gid++;
  S.game = new Chess(); S.color = 'w'; S.over = false; S.busy = false; S.selected = null; S.flipped = false;
  const saved = load();
  if (saved?.moves) {
    S.color = saved.color || 'w';
    S.over = !!saved.over;
    for (const u of saved.moves) if (!S.game.move(u)) break;
    S.level = saved.level || 2;
    S.wid = saved.wid; S.wsecret = saved.wsecret;
  }
  if (!S.wid) newWatchId();
  setLevel(S.level);
  if (S.game.history.length && !S.over) report();
  if (!S.over && !S.game.isGameOver() && S.game.turn() !== S.color) aiTurn();
}

function setMode(m) {
  if (m === S.mode) return;
  if (m !== 'online' && O.game) return toast('Partie en ligne en cours');
  if (S.mode === 'watch') stopWatching();
  S.mode = m;
  try { const x = JSON.parse(sessionStorage.getItem('chess-online') || 'null'); if (x) sessionStorage.setItem('chess-online', JSON.stringify({ ...x, mode: m })); } catch {}
  document.body.classList.toggle('online-mode', m === 'online');
  document.body.classList.toggle('watch-mode', m === 'watch');
  $('watchCard').classList.toggle('hidden', m !== 'watch');
  document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('on', b.dataset.mode === m));
  $('onlineCard').classList.toggle('hidden', m !== 'online');
  $('over').classList.add('hidden');
  if (m === 'ai') { say('Choisis un niveau et lance la partie.'); loadAI(); }
  else if (m === 'watch') {
    S.gid++; S.busy = false; S.selected = null; S.flipped = false; S.color = 'w';
    S.game = new Chess(); S.over = false; W.snap = null;
    say('Choisis une partie à regarder.');
    refreshGames(); render(); renderWatch();
  } else {
    S.gid++; S.busy = false; S.selected = null; S.flipped = false;
    if (!O.game) { S.game = new Chess(); S.color = 'w'; S.over = false; say(O.token ? 'Défie un joueur de la liste.' : 'Choisis un pseudo pour jouer en ligne.'); }
    render();
    if (!O.token) setTimeout(() => $('pseudo').focus(), 50);
  }
  renderLobby();
}
document.querySelectorAll('#tabs button').forEach((b) => (b.onclick = () => setMode(b.dataset.mode)));

// ---------- en ligne ----------
async function api(action, body = {}) {
  const r = await fetch('/api/online/' + action, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...body, token: O.token }) });
  const data = await r.json().catch(() => ({}));
  if (r.status === 401) resetOnline('Session expirée');
  if (!r.ok) throw new Error(data.error || 'Erreur serveur');
  return data;
}

function saveSession() { try { sessionStorage.setItem('chess-online', JSON.stringify({ token: O.token, name: O.me?.name, mode: S.mode })); } catch {} }

function connect() {
  O.es?.close();
  const es = new EventSource('/api/online/stream?token=' + encodeURIComponent(O.token));
  O.es = es;
  const on = (ev, fn) => es.addEventListener(ev, (e) => { if (O.es === es) fn(JSON.parse(e.data || '{}')); });
  on('hello', (d) => {
    O.me = d.me; O.players = d.players; O.incoming = d.incoming || [];
    if (d.game) { startGame(d.game, true); setMode('online'); }
    else if (O.game) { O.game = null; S.over = true; render(); }
    renderLobby();
  });
  on('players', (list) => {
    O.players = list;
    for (const id of [...O.sent]) if (!list.some((p) => p.id === id && p.status === 'idle')) O.sent.delete(id);
    renderLobby();
  });
  on('challenge', (c) => {
    if (!O.incoming.some((x) => x.from === c.from)) O.incoming.push(c);
    toast(`${c.name} te défie !`);
    navigator.vibrate?.(120);
    renderLobby();
  });
  on('challenge-cancel', (c) => { O.incoming = O.incoming.filter((x) => x.from !== c.from); renderLobby(); });
  on('declined', (d) => { if (O.sent.delete(d.by)) toast(`${d.name} a refusé`); renderLobby(); });
  on('start', (g) => { startGame(g); setMode('online'); });
  on('viewers', (d) => { if (O.game?.gameId === d.gameId) { O.viewers = d.count; render(); } });
  on('move', (d) => { if (O.game?.gameId === d.gameId) syncMoves(d.moves); });
  on('opp-status', (d) => { O.oppAway = d.away; $('oppAway').classList.toggle('hidden', !d.away); render(); });
  on('end', (d) => {
    if (O.game?.gameId !== d.gameId) return;
    O.lastOpp = O.game.opp;
    const already = S.over;
    O.game = null; O.oppAway = false;
    if (!already) finish({ winner: d.winner, reason: d.reason });
    S.over = true;
    render(); renderLobby();
  });
  on('expired', () => resetOnline('Session expirée, rentre ton pseudo à nouveau'));
}

function resetOnline(msg) {
  O.es?.close();
  Object.assign(O, { token: null, me: null, es: null, players: [], incoming: [], game: null, oppAway: false });
  O.sent.clear();
  try { sessionStorage.removeItem('chess-online'); } catch {}
  if (S.mode === 'online') { S.game = new Chess(); S.color = 'w'; S.over = false; render(); }
  if (msg) toast(msg);
  renderLobby();
}

function startGame(g, resume = false) {
  O.game = { gameId: g.gameId, opp: g.opp };
  O.lastOpp = g.opp; O.oppAway = false; O.viewers = g.viewers || 0;
  $('oppAway').classList.add('hidden');
  S.gid++;
  S.game = new Chess();
  for (const u of g.moves) S.game.move(u);
  S.color = g.color; S.flipped = false; S.over = false; S.selected = null; S.busy = false;
  $('over').classList.add('hidden');
  say(resume ? `Reprise de la partie contre ${g.opp.name}.` : `Partie contre ${g.opp.name}. Tu as les ${g.color === 'w' ? 'Blancs' : 'Noirs'}.`);
  if (!resume) { toast('La partie commence !'); navigator.vibrate?.([60, 40, 60]); }
  render(); renderLobby();
  if (window.innerWidth <= 720) document.querySelector('.stage').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function syncMoves(moves) {
  const cur = S.game.history.map((m) => m.uci);
  if (cur.length !== moves.length || cur.some((u, i) => u !== moves[i])) {
    S.game = new Chess();
    for (const u of moves) S.game.move(u);
    S.selected = null;
    if (S.game.turn() === S.color) navigator.vibrate?.(40);
  }
  render();
}

async function challenge(id) {
  try { await api('challenge', { to: id }); O.sent.add(id); toast('Défi envoyé'); }
  catch (e) { toast(e.message); }
  renderLobby();
}
async function cancelChallenge(id) { O.sent.delete(id); renderLobby(); api('cancel', { to: id }).catch(() => {}); }
async function respond(from, accept) {
  O.incoming = O.incoming.filter((x) => x.from !== from);
  renderLobby();
  try { await api('respond', { from, accept }); } catch (e) { toast(e.message); }
}

function renderLobby() {
  const logged = !!O.token;
  $('joinForm').classList.toggle('hidden', logged);
  $('lobby').classList.toggle('hidden', !logged);
  document.body.classList.toggle('in-lobby', S.mode === 'online' && !O.game);
  const others = O.players.filter((p) => p.id !== O.me?.id);
  const badge = $('onlineBadge');
  badge.textContent = others.length;
  badge.classList.toggle('hidden', !logged || !others.length);
  if (!logged) return;
  $('meName').textContent = O.me?.name || '';
  $('meAvatar').textContent = initial(O.me?.name);
  $('gameBar').classList.toggle('hidden', !O.game);
  $('oppName').textContent = O.game?.opp?.name || '';
  $('playerCount').textContent = others.length ? `· ${others.length}` : '';

  $('incoming').innerHTML = O.game ? '' : O.incoming.map((c) => `<div class="inv"><span><b>${esc(c.name)}</b> te défie</span><button class="yes" data-acc="${esc(c.from)}">Accepter</button><button data-dec="${esc(c.from)}">✕</button></div>`).join('');

  others.sort((a, b) => (a.status === b.status ? a.name.localeCompare(b.name) : a.status === 'idle' ? -1 : 1));
  $('playerList').innerHTML = others.length ? others.map((p) => {
    const inv = O.incoming.some((c) => c.from === p.id);
    let btn;
    if (p.status === 'playing') btn = `<button disabled>En partie</button>`;
    else if (inv) btn = `<button class="go" data-acc="${esc(p.id)}">Accepter</button>`;
    else if (O.sent.has(p.id)) btn = `<button data-cancel="${esc(p.id)}">Annuler</button>`;
    else btn = `<button class="go" data-ch="${esc(p.id)}" ${O.game ? 'disabled' : ''}>Défier</button>`;
    const st = p.away ? 'absent' : p.status === 'playing' ? 'en partie' : O.sent.has(p.id) ? 'défi envoyé…' : 'disponible';
    return `<li><i class="on-dot ${p.away ? 'away' : p.status === 'playing' ? 'busy' : ''}"></i><div class="pn">${esc(p.name)}<div class="st">${st}</div></div>${btn}</li>`;
  }).join('') : `<li class="empty">Personne d'autre pour l'instant… envoie le lien à un ami !</li>`;
}

$('playerList').onclick = $('incoming').onclick = (e) => {
  const b = e.target.closest('button');
  if (!b || b.disabled) return;
  if (b.dataset.ch) challenge(b.dataset.ch);
  else if (b.dataset.cancel) cancelChallenge(b.dataset.cancel);
  else if (b.dataset.acc) respond(b.dataset.acc, true);
  else if (b.dataset.dec) respond(b.dataset.dec, false);
};

$('joinForm').onsubmit = async (e) => {
  e.preventDefault();
  const name = $('pseudo').value.trim();
  const btn = $('joinForm').querySelector('button');
  $('joinErr').textContent = '';
  btn.disabled = true;
  try {
    const r = await fetch('/api/online/join', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name }) });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || 'Erreur');
    O.token = d.token; O.me = { id: d.id, name: d.name };
    saveSession();
    connect();
    say('Défie un joueur de la liste.');
    renderLobby();
  } catch (err) { $('joinErr').textContent = err.message; }
  finally { btn.disabled = false; }
};

$('leaveBtn').onclick = () => {
  if (O.game && !confirm('Quitter ? La partie en cours sera perdue.')) return;
  api('leave').catch(() => {});
  resetOnline();
  say('Choisis un pseudo pour jouer en ligne.');
};

// ---------- diffusion des parties contre l'IA ----------
function newWatchId() {
  const rnd = (n) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_'[b & 63]).join('');
  S.wid = rnd(16); S.wsecret = rnd(24); S.viewers = 0;
}
const isPublic = () => { try { return localStorage.getItem('chess-public') !== '0'; } catch { return true; } };
function report(extra = {}) {
  if (S.mode !== 'ai' || !isPublic() || !S.wid || !S.game.history.length) return;
  fetch('/api/watch/report', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id: S.wid, secret: S.wsecret, moves: S.game.history.map((m) => m.uci), level: S.level, color: S.color, name: O.me?.name || '', ...extra }),
  }).then((r) => r.json()).then((d) => { if (typeof d.viewers === 'number' && d.viewers !== S.viewers) { S.viewers = d.viewers; render(); } }).catch(() => {});
}
$('publicAi').checked = isPublic();
$('publicAi').onchange = (e) => {
  try { localStorage.setItem('chess-public', e.target.checked ? '1' : '0'); } catch {}
  if (e.target.checked) report();
  else { newWatchId(); save(); render(); } // la partie diffusée n'est plus mise à jour et disparaîtra
};

// ---------- regarder les parties en cours ----------
const kindLabel = (g) => (g.kind === 'online' ? 'En ligne' : g.level?.name ? `Contre l'IA · ${g.level.name}` : "Contre l'IA");
function resultText(g, res = g?.result) {
  if (!g || !res) return 'Partie terminée.';
  if (!res.winner) return `Nulle (${res.reason}).`;
  return `${res.winner === 'w' ? g.white : g.black} gagne par ${res.reason}.`;
}

async function refreshGames() {
  try { W.list = await (await fetch('/api/watch/games')).json(); } catch { return; }
  const live = W.list.filter((g) => !g.over).length;
  $('watchBadge').textContent = live;
  $('watchBadge').classList.toggle('hidden', !live);
  if (S.mode === 'watch') renderWatch();
}
setInterval(refreshGames, 5000);

function renderWatch() {
  const watching = !!W.id;
  document.body.classList.toggle('watch-list', S.mode === 'watch' && !watching);
  $('watchBar').classList.toggle('hidden', !watching);
  $('watchListWrap').classList.toggle('hidden', watching);
  if (watching && W.snap) {
    const g = W.snap;
    $('wWhite').textContent = g.white;
    $('wBlack').textContent = g.black;
    $('wKind').textContent = `${kindLabel(g)} · coup ${Math.ceil(g.moves.length / 2) || 1}`;
    $('wViewers').textContent = `👁 ${g.viewers} spectateur${g.viewers > 1 ? 's' : ''}`;
    $('watchLive').classList.toggle('ended', !!S.over);
    $('watchLive').lastChild.textContent = S.over ? 'Terminée' : 'En direct';
  }
  const live = W.list.filter((g) => !g.over).length;
  $('gameCount').textContent = live ? `· ${live}` : '';
  $('gameList').innerHTML = W.list.length ? W.list.map((g) => `
    <li class="${g.over ? 'over' : ''}">
      <div class="pn">${esc(g.white)}<span class="vs">contre</span>${esc(g.black)}
        <div class="st"><span class="tag ${g.over ? 'done' : g.kind === 'online' ? 'on' : ''}">${g.over ? 'Terminée' : esc(kindLabel(g))}</span>coup ${Math.ceil(g.moveCount / 2) || 1}${g.viewers ? ` · 👁 ${g.viewers}` : ''}</div>
      </div>
      <button class="go" data-watch="${esc(g.id)}">Regarder</button>
    </li>`).join('') : `<li class="empty">Aucune partie en cours pour l'instant.</li>`;
}

function watchGame(id) {
  stopWatching();
  W.id = id; W.snap = null;
  S.gid++; S.game = new Chess(); S.over = false; S.selected = null; S.flipped = false; S.color = 'w';
  say('Connexion à la partie…');
  render(); renderWatch();
  try { history.replaceState(null, '', '?regarder=' + encodeURIComponent(id)); } catch {}
  const es = new EventSource('/api/watch/stream?id=' + encodeURIComponent(id));
  W.es = es;
  es.addEventListener('state', (e) => {
    if (W.es !== es) return;
    const g = JSON.parse(e.data);
    const first = !W.snap;
    W.snap = g;
    const cur = S.game.history.map((m) => m.uci);
    if (cur.length !== g.moves.length || cur.some((u, i) => u !== g.moves[i])) {
      S.game = new Chess();
      for (const u of g.moves) S.game.move(u);
    }
    if (g.over && !S.over) { S.over = true; say(resultText(g)); }
    else if (!g.over) {
      S.over = false;
      if (g.kind === 'ai' && g.comment) say(g.comment);
      else if (first) say(`Vous regardez ${g.white} contre ${g.black}.`);
    }
    render(); renderWatch();
  });
  es.addEventListener('gone', () => {
    if (W.es !== es) return;
    es.close(); W.es = null;
    if (!W.snap) { toast('Cette partie est terminée'); W.id = null; try { history.replaceState(null, '', location.pathname); } catch {} say('Choisis une partie à regarder.'); refreshGames(); }
    else { S.over = true; render(); renderWatch(); }
  });
}

function stopWatching() {
  W.es?.close(); W.es = null; W.id = null; W.snap = null;
  try { if (location.search) history.replaceState(null, '', location.pathname); } catch {}
}

$('gameList').onclick = (e) => { const b = e.target.closest('[data-watch]'); if (b) watchGame(b.dataset.watch); };
$('watchBack').onclick = () => { stopWatching(); S.game = new Chess(); S.over = false; say('Choisis une partie à regarder.'); render(); refreshGames(); renderWatch(); };
$('watchLink').onclick = async () => {
  try { await navigator.clipboard.writeText(`${location.origin}/?regarder=${encodeURIComponent(W.id)}`); toast('Lien copié ✓'); } catch { toast('Copie impossible'); }
};

// ---------- démarrage ----------
(async () => {
  try {
    S.levels = await (await fetch('/api/levels')).json();
  } catch { S.levels = [1, 2, 3, 4, 5].map((id) => ({ id, name: `Niveau ${id}`, desc: '' })); }
  $('levels').innerHTML = S.levels.map((l) => `<button data-l="${l.id}" title="${l.name}">${l.id}</button>`).join('');
  document.querySelectorAll('#levels button').forEach((b) => (b.onclick = () => setLevel(+b.dataset.l)));

  loadAI();
  const sess = (() => { try { return JSON.parse(sessionStorage.getItem('chess-online')); } catch { return null; } })();
  if (sess?.token) { O.token = sess.token; O.me = { name: sess.name }; connect(); if (sess.mode === 'online') setMode('online'); }
  renderLobby();
  refreshGames();
  const toWatch = new URLSearchParams(location.search).get('regarder');
  if (toWatch && !O.game) { setMode('watch'); watchGame(toWatch); }

  fetch('/api/health').then((r) => r.json()).then((h) => {
    const el = $('health');
    el.classList.add(h.claude ? 'ok' : 'warn');
    el.querySelector('span').textContent = h.claude ? 'IA prête' : 'Clé API manquante';
    el.title = `Stockfish : ${h.stockfish ? 'actif' : 'absent'}`;
  }).catch(() => { $('health').querySelector('span').textContent = 'Hors ligne'; });
})();
