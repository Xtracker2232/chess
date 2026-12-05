import { Chess, colorOf, sqIndex } from '/chess.js';
import { pieceSrc } from '/pieces.js';
import { GAMES, isGame, isRanked, createGame } from '/games/index.js';
import * as C4 from '/boards/connect4.js';
import * as DR from '/boards/draughts.js';
import { prefs, onPref, initSettings, setPref } from '/settings.js';
import { play } from '/sound.js';
import { t, lang, onLangChange } from '/i18n.js';

const GLYPH = { k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' };
const PIECE_URL = pieceSrc;
const VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9 };
const START = { p: 8, n: 2, b: 2, r: 2, q: 1 };
const $ = (id) => document.getElementById(id);
const boardEl = $('board');

// jeu choisi dans le menu (mémorisé) ; S.kind = jeu de la partie affichée (peut différer en mode Regarder)
const G = { current: (() => { try { const v = localStorage.getItem('arena-game'); return isGame(v) ? v : 'chess'; } catch { return 'chess'; } })() };
const S = { mode: 'ai', kind: G.current, game: new Chess(), color: 'w', colorPick: 'w', level: 2, flipped: false, selected: null, busy: false, gid: 0, over: false, levels: [], glyph: prefs.pieces === 'symboles' };
// état du mode en ligne
const W = { id: null, es: null, list: [], snap: null, snapAt: 0, timer: null };
const L = { sub: 'coach', level: 2, colorPick: 'w', coach: false, coachMoves: null, coachColor: 'w', marks: {}, feedback: null, hint: null, lastGame: null, review: null, rgid: 0 };
const C = { key: null, msgs: [] }; // discussion de la partie affichée
// mode « À deux » (deux joueurs sur le même appareil) : face à face = téléphone posé à plat entre les joueurs
const LO = { flip: false, facing: (() => { try { const v = localStorage.getItem('arena-facing'); return v === null ? matchMedia('(pointer: coarse)').matches : v === '1'; } catch { return false; } })() };
const tcKey = (game) => (game === 'chess' ? 'rk-tc' : 'rk-tc-' + game); // cadence préférée, par jeu
const loadTc = (game) => { try { return localStorage.getItem(tcKey(game)) || GAMES[game].defaultTc || ''; } catch { return GAMES[game].defaultTc || ''; } };
const R = { user: null, ratings: {}, es: null, tcs: null, tc: loadTc(G.current), queue: null, game: null, clock: null, clockAt: 0, oppOnline: true, board: [], history: [] };
const O = { token: null, me: null, es: null, players: [], incoming: [], sent: new Set(), game: null, lastOpp: null, oppAway: false, viewers: 0 };
// ---------- partie affichée, quel que soit le jeu ----------
const newPos = (kind = S.kind) => (kind === 'chess' ? new Chess() : createGame(kind));
const movesOf = (g = S.game) => (g instanceof Chess ? g.history.map((m) => m.uci) : [...g.history]);
const posFrom = (moves, kind = S.kind) => { const g = newPos(kind); for (const u of moves) if (!g.move(u)) break; return g; };
const sameMoves = (moves) => { const cur = movesOf(); return cur.length === moves.length && cur.every((u, i) => u === moves[i]); };
const sideName = (c, kind = S.kind) => GAMES[kind].side[c]; // « les Blancs », « les Rouges »…
const aiLevels = (kind = S.kind) => (kind === 'chess' ? S.levels : GAMES[kind].levels);
const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const initial = (n) => (String(n || '?').trim()[0] || '?').toUpperCase();
// Photo de profil sur un avatar (adresse donnée par le serveur : /api/avatar/12?v=…), sinon l'initiale
const AVATAR_RE = /^\/api\/avatar\/\d+\?v=\d+$/;
function setPhoto(el, url) {
  const ok = typeof url === 'string' && AVATAR_RE.test(url);
  el.classList.toggle('photo', ok);
  el.style.backgroundImage = ok ? `url("${url}")` : '';
  if (ok) el.textContent = ''; // pas d'initiale par-dessus la photo
}

// ---------- pièces (SVG maison, voir pieces.js) ----------

function pieceHTML(p, extra = '') {
  const c = colorOf(p), t = p.toLowerCase();
  if (S.glyph) return `<span class="pc glyph ${c} pc-${c} ${extra}">${GLYPH[t]}︎</span>`;
  return `<img class="pc pc-${c} ${extra}" src="${PIECE_URL(c + t.toUpperCase())}" alt="" draggable="false" />`;
}

// ---------- sauvegarde locale ----------
const saveKey = () => (S.kind === 'chess' ? 'claude-chess' : 'arena-ai-' + S.kind); // partie contre l'IA, une par jeu
const localKey = () => 'arena-local-' + S.kind; // partie « À deux », une par jeu
const save = () => {
  try {
    if (S.mode === 'local') return localStorage.setItem(localKey(), JSON.stringify({ moves: movesOf(), over: S.over, flip: LO.flip }));
    if (S.mode !== 'ai') return;
    localStorage.setItem(saveKey(), JSON.stringify({ moves: movesOf(), color: S.color, level: S.level, over: S.over, wid: S.wid, wsecret: S.wsecret }));
  } catch {}
};
const load = () => { try { return JSON.parse(localStorage.getItem(saveKey())); } catch { return null; } };

function toast(text) {
  const t = $('toast');
  t.textContent = text;
  t.classList.add('show');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => t.classList.remove('show'), 1600);
}

// ---------- rendu ----------
// Dessin du plateau, liste des coups et matériel : une entrée par jeu
const BOARDS = {
  chess: { draw: drawChessBoard, moves: renderMoves, material: renderMaterial },
  connect4: {
    draw: () => C4.draw(boardEl, S.game, { canPlay: canPlay() }),
    moves: () => { const ol = $('moves'); ol.innerHTML = C4.movesHTML(S.game); ol.scrollTop = ol.scrollHeight; },
    material: () => { $('botMat').innerHTML = ''; $('topMat').innerHTML = ''; },
    tap: (e) => { const c = C4.columnAt(e); if (c >= 0) playMove(String(c + 1)); },
    hover: (e) => C4.preview(boardEl, S.game, canPlay() ? C4.columnAt(e) : -1, S.color),
    notation: () => C4.notation(S.game),
    label: C4.moveLabel,
  },
  draughts: {
    draw: () => { DR.draw(boardEl, S.game, { canPlay: canPlay(), color: S.color, flipped: S.flipped, numbers: drNumbers() }); renderDrConfirm(); },
    moves: () => { const ol = $('moves'); ol.innerHTML = DR.movesHTML(S.game); ol.scrollTop = ol.scrollHeight; },
    material: () => {
      const cap = DR.captured(S.game), me = S.mode === 'watch' ? ((S.color === 'w') !== S.flipped ? 'w' : 'b') : S.color, opp = me === 'w' ? 'b' : 'w';
      const html = (c) => (cap[c] ? `<span class="dr-cap">${DR.pieceSVG(c === 'w' ? -1 : 1)}<b>× ${cap[c]}</b></span>` : '');
      $('botMat').innerHTML = html(me); $('topMat').innerHTML = html(opp);
    },
    tap: (e) => {
      const el = e.target.closest?.('[data-sq]') || document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-sq]');
      drTap(el ? +el.dataset.sq : null);
    },
    notation: () => DR.notation(S.game),
    label: DR.moveLabel,
  },
};
function drTap(i) {
  const r = DR.tap(i, S.game, S.color);
  if (r.play) return playMove(r.play);
  if (r.hint) toast(r.hint);
  render();
}
// Numéros des cases des Dames (affichés par défaut, mémorisé)
const drNumbers = () => { try { return localStorage.getItem('dames-numeros') !== '0'; } catch { return true; } };
$('nums').onclick = () => { try { localStorage.setItem('dames-numeros', drNumbers() ? '0' : '1'); } catch {} render(); };
// Barre « Valider la prise » : montre la rafle choisie avant de la jouer
function renderDrConfirm() {
  const m = S.kind === 'draughts' && canPlay() ? DR.D.pending : null;
  $('drConfirm').classList.toggle('hidden', !m);
  if (m) $('drConfirmText').innerHTML = `<b>${m.path.map((x) => x + 1).join('×')}</b> · ${m.caps.length} pièce${m.caps.length > 1 ? 's' : ''} prise${m.caps.length > 1 ? 's' : ''}`;
}
$('drOk').onclick = () => { const m = DR.D.pending; DR.reset(); if (m) playMove(m); else render(); };
$('drCancel').onclick = () => { DR.reset(); render(); };
const board = (kind = S.kind) => BOARDS[kind] || BOARDS.chess;

function drawChessBoard() {
  boardEl.className = 'board';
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
    if (S.mode === 'learn' && S.hint?.includes(i)) d.classList.add('hint');
    const t = targets.find((m) => m.to === i);
    if (t) d.classList.add('target', ...(t.captured ? ['cap'] : []));
    const p = g.state.board[i];
    if (p) d.innerHTML = pieceHTML(p);
    if (v % 8 === 0) d.insertAdjacentHTML('beforeend', `<span class="coord r">${8 - r}</span>`);
    if (v >= 56) d.insertAdjacentHTML('beforeend', `<span class="coord f">${'abcdefgh'[f]}</span>`);
    frag.appendChild(d);
  }
  boardEl.replaceChildren(frag);
}

// Son du dernier coup : seulement quand la partie affichée avance d'un coup
let sndMoves = [];
function moveSound() {
  const cur = movesOf();
  const one = cur.length === sndMoves.length + 1 && sndMoves.every((m, i) => m === cur[i]);
  sndMoves = cur;
  if (!one) return;
  if (S.kind === 'connect4') return play('drop');
  if (S.kind === 'draughts') return play(cur.at(-1).includes('x') ? 'capture' : 'move');
  const san = S.game.history.at(-1)?.san || '';
  play(/[+#]/.test(san) ? 'check' : san.includes('x') ? 'capture' : 'move');
}

function render() {
  pushStatus();
  if (S.mode === 'local') syncLocal();
  if (S.mode === 'learn' && L.sub === 'coach' && L.coach) { try { localStorage.setItem('arena-coach', JSON.stringify({ moves: movesOf(), color: S.color, level: L.level })); } catch {} }
  moveSound();
  if (DR.D.sel != null && (S.kind !== 'draughts' || !canPlay() || DR.D.game !== S.game || S.game.history.length !== DR.D.ply)) DR.reset();
  const g = S.game;
  const B = board();
  document.body.dataset.kind = S.kind;
  B.draw();
  B.moves();
  B.material();
  const online = S.mode === 'online';
  const ranked = S.mode === 'ranked';
  const waitingOpp = (online && O.game && !S.over && g.turn() !== S.color) || (ranked && R.game && !S.over && g.turn() !== S.color);
  const nv = S.mode === 'ai' ? S.viewers || 0 : online && O.game ? O.viewers : 0;
  $('viewers').classList.toggle('hidden', !nv);
  $('viewers').textContent = `👁 ${nv}`;
  $('thinking').classList.toggle('hidden', !(S.busy || waitingOpp));
  $('undo').disabled = S.busy || g.history.length === 0;
  $('resign').disabled = S.over || (online ? !O.game : ranked ? !R.game : g.history.length === 0);
  if (S.mode === 'watch') $('status').textContent = !W.snap ? '' : S.over ? 'Terminé' : `Trait aux ${sideName(g.turn()).slice(4)}`;
  else if (S.mode === 'learn' && L.sub === 'review') $('status').textContent = '';
  else if (ranked && !R.game) $('status').textContent = S.over ? 'Terminé' : '';
  else if (S.mode === 'local') $('status').textContent = S.over ? 'Terminé' : `Trait aux ${sideName(g.turn()).slice(4)}`;
  else $('status').textContent = S.over ? 'Terminé' : S.kind === 'chess' && g.inCheck() && g.turn() === S.color ? 'Échec !' : g.turn() === S.color && !S.busy ? 'À toi' : '';
  if (S.mode === 'learn') {
    const bw = (S.color === 'w') !== S.flipped;
    let top, bot;
    if (L.sub === 'review') {
      const nm = L.review?.names || { w: 'Blancs', b: 'Noirs' };
      top = bw ? nm.b : nm.w; bot = bw ? nm.w : nm.b;
    } else { top = `Ordinateur · ${['', 'Facile', 'Moyen', 'Fort', 'Expert'][L.level]}`; bot = 'Vous'; }
    $('topName').textContent = top; $('topAvatar').textContent = L.sub === 'review' ? initial(top) : 'IA';
    $('botName').textContent = bot; $('botAvatar').textContent = initial(bot);
  } else if (ranked) {
    const opp = R.game?.opp, me = R.game?.me || R.user;
    const oppName = opp ? `${opp.username} (${opp.rating})` : 'Adversaire';
    $('topName').textContent = oppName + (R.game && !R.oppOnline ? ' · déconnecté' : '');
    $('topAvatar').textContent = initial(opp?.username || '?');
    $('botName').textContent = me ? `${me.username} (${me.rating})` : 'Vous';
    $('botAvatar').textContent = initial(me?.username || 'V');
  } else if (online) {
    const opp = O.game?.opp?.name || O.lastOpp?.name || 'En attente…';
    $('topName').textContent = opp + (O.oppAway && O.game ? ' · déconnecté' : '');
    $('topAvatar').textContent = initial(opp);
    $('botName').textContent = O.me?.name || 'Vous';
    $('botAvatar').textContent = initial(O.me?.name || 'V');
  } else if (S.mode === 'local') {
    const bw = (S.color === 'w') !== S.flipped, cols = GAMES[S.kind].colors;
    const top = bw ? 'b' : 'w', bot = bw ? 'w' : 'b';
    $('topName').textContent = `Joueur ${top === 'w' ? 1 : 2} · ${cols[top]}`; $('topAvatar').textContent = top === 'w' ? '1' : '2';
    $('botName').textContent = `Joueur ${bot === 'w' ? 1 : 2} · ${cols[bot]}`; $('botAvatar').textContent = bot === 'w' ? '1' : '2';
    document.body.dataset.top = top;
    document.body.classList.toggle('top-turn', !S.over && S.game.turn() === top);
  } else if (S.mode === 'watch') {
    const sn = W.snap;
    const bw = (S.color === 'w') !== S.flipped;
    const top = sn ? (bw ? sn.black : sn.white) : '—', bot = sn ? (bw ? sn.white : sn.black) : '—';
    const av = (n) => (/^IA\b/.test(n) ? 'IA' : initial(n));
    $('topName').textContent = top; $('topAvatar').textContent = av(top);
    $('botName').textContent = bot; $('botAvatar').textContent = av(bot);
  } else {
    $('topName').textContent = `IA · ${aiLevels().find((l) => l.id === S.level)?.name || ''}`;
    $('topAvatar').textContent = 'IA';
    $('botName').textContent = 'Vous';
    $('botAvatar').textContent = 'V';
  }
  const [topPh, botPh] = photos();
  setPhoto($('topAvatar'), topPh); setPhoto($('botAvatar'), botPh);
  renderClocks();
  update3d();
  const res = g.result();
  if (res.over && !S.over && !ranked) finish(res);
}

// Photos des deux joueurs affichés [en haut, en bas]
function photos() {
  const me = R.user?.avatar || null;
  const bw = (S.color === 'w') !== S.flipped;
  if (S.mode === 'watch') { const a = W.snap?.avatars || {}; return [bw ? a.b : a.w, bw ? a.w : a.b]; }
  if (S.mode === 'ranked') return [R.game?.opp?.avatar, R.game?.me?.avatar || me];
  if (S.mode === 'online') { // la liste des joueurs a la photo la plus récente
    const opp = O.game?.opp || O.lastOpp, live = (id) => O.players.find((p) => p.id === id)?.avatar;
    return [live(opp?.id) || opp?.avatar, live(O.me?.id) || O.me?.avatar];
  }
  if (S.mode === 'learn' && L.sub === 'review') return [null, null];
  return [null, me];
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
  if (S.mode === 'learn' && L.sub === 'review' && L.review && !L.review.loading) return renderReviewMoves();
  const h = S.game.history;
  if (S.mode === 'learn' && L.sub === 'coach') {
    const ol = $('moves'), mk = (i) => (L.marks[i + 1] ? `<span class="mk ${L.marks[i + 1]}">${MARK[L.marks[i + 1]] || ''}</span>` : '');
    ol.innerHTML = '';
    for (let i = 0; i < h.length; i += 2) {
      const li = document.createElement('li');
      li.innerHTML = `<span class="n">${i / 2 + 1}</span><span class="m ${i === h.length - 1 ? 'cur' : ''}">${h[i].san}${mk(i)}</span><span class="m ${i + 1 === h.length - 1 ? 'cur' : ''}">${h[i + 1] ? h[i + 1].san + mk(i + 1) : ''}</span>`;
      ol.appendChild(li);
    }
    ol.scrollTop = ol.scrollHeight;
    return;
  }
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
  if (S.mode === 'local') { // à deux : on annonce le camp gagnant
    const winner = res.resign ? (S.game.turn() === 'w' ? 'b' : 'w') : res.winner;
    title = winner ? `Victoire ${sideName(winner).replace(/^les /, 'des ')} 🏆` : 'Nulle';
    text = res.resign ? `${GAMES[S.kind].colors[S.game.turn()]} abandonne.` : winner ? `Par ${res.reason}.` : `Par ${res.reason}.`;
    $('overNew').textContent = 'Rejouer';
    $('overAnalyze').classList.toggle('hidden', S.kind !== 'chess');
    $('overTitle').textContent = title; $('overText').textContent = text;
    $('over').dataset.result = winner ? 'win' : 'draw';
    play(winner ? 'win' : 'draw');
    rememberGame();
    say(title);
    setTimeout(() => $('over').classList.remove('hidden'), 400);
    return;
  }
  const online = S.mode === 'online';
  const oppName = online ? (O.game?.opp?.name || O.lastOpp?.name || "L'adversaire") : "L'IA";
  if (res.resign) { title = 'Abandon'; text = "L'IA gagne. Revanche ?"; }
  else if (!res.winner) { title = 'Nulle'; text = `Par ${res.reason}.`; }
  else if (res.winner === S.color) { title = 'Victoire 🏆'; text = `Par ${res.reason}.` + (!online && S.kind === 'chess' && S.level === 5 ? ' Contre le Grand Maître !' : ''); }
  else { title = 'Défaite'; text = `${oppName} gagne par ${res.reason}.`; }
  $('overNew').textContent = online ? 'Revanche' : 'Rejouer';
  $('overAnalyze').classList.toggle('hidden', S.kind !== 'chess');
  $('overTitle').textContent = title;
  $('overText').textContent = text;
  const result = res.resign || (res.winner && res.winner !== S.color) ? 'loss' : res.winner ? 'win' : 'draw';
  $('over').dataset.result = result;
  play(result);
  rememberGame();
  setTimeout(() => $('over').classList.remove('hidden'), 400);
}

// ---------- coups ----------
const canPlay = () => S.mode !== 'watch' && !S.busy && !S.over && S.game.turn() === S.color && (S.mode === 'ai' || S.mode === 'local' || (S.mode === 'learn' && L.sub === 'coach' && L.coach) || (S.mode === 'online' && !!O.game) || (S.mode === 'ranked' && !!R.game));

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
  afterMove(mv.uci);
  return true;
}

// Jouer un coup (tous les jeux sauf le glisser-déposer des échecs) ; renvoie true s'il est légal
function playMove(x) {
  if (!canPlay()) return false;
  const text = S.game.move(x);
  if (!text) return false;
  afterMove(typeof text === 'string' ? text : text.uci);
  return true;
}

// Après un coup du joueur : l'envoyer au serveur ou faire jouer l'IA
function afterMove(text) {
  S.selected = null;
  save();
  render();
  const undoIfRefused = (e) => { toast(e.message); if (movesOf().at(-1) === text) { S.game.undo(); render(); } };
  if (S.mode === 'learn') coachMove();
  else if (S.mode === 'ranked') rkApi('move', { move: text }).catch(undoIfRefused);
  else if (S.mode === 'online') api('move', { move: text }).catch(undoIfRefused);
  else if (S.mode === 'local') say(`Au tour ${sideName(S.game.turn()).replace(/^les /, 'des ')}.`);
  else { report(); if (!S.game.result().over) aiTurn(); }
}

async function aiTurn() {
  const gid = S.gid;
  S.busy = true;
  render();
  try {
    const chess = S.kind === 'chess';
    const r = await fetch(chess ? '/api/move' : '/api/games/move', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ game: S.kind, moves: movesOf(), level: S.level, lang: lang() }) });
    const data = await r.json();
    if (gid !== S.gid) return;
    if (!r.ok) throw new Error(data.error || 'Erreur serveur');
    if (chess) {
      S.game.move(data.uci);
      say(data.comment || (data.warning ? `Moteur de secours · ${data.san}` : data.san));
    } else {
      S.game.move(data.move);
      say(data.comment || `L'IA joue ${board().label(data.move)}.`);
    }
    report({ comment: data.comment || '' });
  } catch (e) {
    if (gid !== S.gid) return;
    say(`Connexion perdue (${e.message}). Clique sur le plateau pour réessayer.`);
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
  if (S.kind !== 'chess') { if (canPlay()) board().tap?.(e); return; }
  if (!canPlay()) return;
  const sq = sqAt(e.clientX, e.clientY);
  if (sq == null) return;
  const p = await chessTap(sq);
  if (p) {
    const size = boardEl.querySelector('.sq').getBoundingClientRect().width;
    const wrap = document.createElement('div');
    wrap.innerHTML = pieceHTML(p, 'ghost');
    const ghost = wrap.firstElementChild;
    if (S.glyph) ghost.style.fontSize = getComputedStyle(boardEl.querySelector('.pc')).fontSize;
    else { ghost.style.width = size + 'px'; ghost.style.height = size + 'px'; }
    drag = { from: sq, ghost, moved: false, x: e.clientX, y: e.clientY };
  }
});
// Toucher une case aux échecs : jouer vers cette case, ou choisir la pièce (renvoyée pour la glisser)
async function chessTap(sq) {
  if (sq != null && S.selected != null && sq !== S.selected && await tryMove(S.selected, sq)) return null;
  const p = sq == null ? null : S.game.state.board[sq];
  if (p && colorOf(p) === S.color) { S.selected = sq; render(); return p; }
  S.selected = null; render(); return null;
}

// ---------- vue 3D (chargée seulement quand on l'active) ----------
let V3 = null, v3Loading = null;
function update3d() {
  if (!V3 || !prefs.view3d) return;
  V3.update({ kind: S.kind, game: S.game, boardEl, bottomWhite: (S.color === 'w') !== S.flipped, canPlay: canPlay(), color: S.color, numbers: drNumbers() });
}
async function tap3d(i) {
  if (S.mode === 'watch') return;
  if (S.mode === 'ai' && S.retry && !S.busy && S.game.turn() !== S.color) { S.retry = false; return aiTurn(); }
  if (!canPlay()) return;
  if (S.kind === 'connect4') { if (i != null) playMove(String(i + 1)); return; }
  if (S.kind === 'draughts') return drTap(i);
  chessTap(i);
}
async function setView3d(on) {
  document.body.classList.toggle('view3d', on);
  $('view3dBtn').classList.toggle('on', on);
  if (!on) { V3?.pause(); return; }
  if (!V3) {
    if (!v3Loading) {
      $('board3d').innerHTML = `<div class="v3d-load">${t('Chargement de la 3D…')}</div>`;
      v3Loading = import('/view3d.js').then((m) => m.create($('board3d'), { onTap: tap3d }));
    }
    try { V3 = await v3Loading; } catch (e) {
      console.error(e); v3Loading = null;
      $('board3d').innerHTML = '';
      toast(t('La 3D ne marche pas sur cet appareil'));
      setPref('view3d', false);
      return;
    }
    if (!prefs.view3d) return;
  }
  V3.resume();
  update3d();
}

boardEl.addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse' && S.kind !== 'chess') board().hover?.(e); });
boardEl.addEventListener('pointerleave', () => { if (S.kind !== 'chess') boardEl.querySelector('.ghost-disc')?.remove(); });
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
  if (S.mode === 'ai' && !S.over && S.game.history.length) report({ resigned: true }); // l'ancienne partie quitte « Regarder »
  S.gid++;
  S.game = newPos();
  S.color = S.colorPick === 'r' ? (Math.random() < 0.5 ? 'w' : 'b') : S.colorPick;
  S.flipped = false; S.selected = null; S.busy = false; S.over = false; S.retry = false; S.viewers = 0;
  newWatchId();
  $('over').classList.add('hidden');
  say(S.kind === 'chess' && S.level === 5 ? 'Grand Maître. Bonne chance 😈' : `C'est parti. Tu joues ${sideName(S.color)}.`);
  save();
  render();
  if (S.color === 'b') aiTurn();
}

function setLevel(id) {
  S.level = id;
  document.querySelectorAll('#levels button').forEach((b) => b.classList.toggle('on', +b.dataset.l === id));
  const lv = aiLevels().find((l) => l.id === id);
  $('levelDesc').innerHTML = lv ? `<b>${lv.name}</b>` : '';
  save();
  render();
}

$('newGame').onclick = newGame;
$('overNew').onclick = () => {
  if (S.mode === 'learn') { $('over').classList.add('hidden'); return coachStart(); }
  if (S.mode === 'ranked') { $('over').classList.add('hidden'); return rkQueue(); }
  if (S.mode === 'local') return localNew();
  if (S.mode !== 'online') return newGame();
  $('over').classList.add('hidden');
  const opp = O.lastOpp && O.players.find((p) => p.id === O.lastOpp.id);
  if (opp && opp.status === 'idle') challenge(opp.id);
  else toast(`${O.lastOpp?.name || "L'adversaire"} n'est plus disponible`);
};
$('flip').onclick = () => { if (S.mode === 'local') { LO.flip = !LO.flip; save(); } else S.flipped = !S.flipped; render(); };
$('resign').onclick = () => {
  const b = $('resign');
  if (S.over) return;
  if (b.classList.contains('armed')) {
    b.classList.remove('armed');
    if (S.mode === 'online') return api('resign').catch((e) => toast(e.message));
    if (S.mode === 'ranked') return rkApi('resign').catch((e) => toast(e.message));
    return finish({ resign: true });
  }
  b.classList.add('armed');
  toast('Clique encore pour abandonner');
  setTimeout(() => b.classList.remove('armed'), 2500);
};
$('undo').onclick = () => {
  if (S.busy) return;
  if (S.mode === 'local') { S.game.undo(); S.over = false; S.selected = null; DR.reset(); $('over').classList.add('hidden'); save(); render(); return; }
  S.gid++;
  S.game.undo();
  if (S.game.turn() !== S.color) S.game.undo();
  S.over = false; S.selected = null;
  $('over').classList.add('hidden');
  save(); render(); report();
  if (S.game.turn() !== S.color) aiTurn();
};
$('copyPgn').onclick = async () => {
  if (S.kind !== 'chess') {
    try { await navigator.clipboard.writeText(`${GAMES[S.kind].name} — ${board().notation()}`); toast('Coups copiés ✓'); } catch { toast('Copie impossible'); }
    return;
  }
  const me = S.mode === 'online' ? O.me?.name || 'Vous' : 'Vous';
  const opp = S.mode === 'online' ? O.lastOpp?.name || '?' : 'IA';
  const names = S.mode === 'watch' && W.snap ? [W.snap.white, W.snap.black] : [S.color === 'w' ? me : opp, S.color === 'b' ? me : opp];
  const pgn = `[Event "ChessArena"]\n[White "${names[0]}"]\n[Black "${names[1]}"]\n\n${S.game.pgnMoves()}`;
  try { await navigator.clipboard.writeText(pgn); toast('PGN copié ✓'); } catch { toast('Copie impossible'); }
};
document.querySelectorAll('#colors button').forEach((b) => (b.onclick = () => {
  S.colorPick = b.dataset.c;
  document.querySelectorAll('#colors button').forEach((x) => x.classList.toggle('on', x === b));
}));
document.querySelectorAll('.modal').forEach((m) => m.addEventListener('click', (e) => { if (e.target === m && m.id === 'over') m.classList.add('hidden'); }));

// ---------- mode « À deux » ----------
// Le camp qui a le trait joue : S.color suit le trait, et S.flipped compense pour garder le plateau dans le même sens.
function syncLocal() {
  S.color = S.game.turn();
  S.flipped = (S.color === 'b') !== LO.flip;
  document.body.classList.toggle('facing', LO.facing && S.kind !== 'connect4');
}
function loadLocal() {
  S.gid++; S.busy = false; S.selected = null; S.retry = false; S.kind = G.current;
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(localKey())); } catch {}
  S.game = saved?.moves ? posFrom(saved.moves) : newPos();
  S.over = !!saved?.over; LO.flip = !!saved?.flip;
  C4.resetAnimation(S.game); DR.reset();
  $('localFacing').checked = LO.facing;
  say(S.over ? 'Partie terminée. Nouvelle partie ?' : S.game.history.length ? `Au tour ${sideName(S.game.turn()).replace(/^les /, 'des ')}.` : `À deux : ${sideName('w')} commencent.`);
  render();
}
function localNew() {
  S.gid++; S.game = newPos(); S.over = false; S.selected = null; S.busy = false;
  C4.resetAnimation(S.game); DR.reset();
  $('over').classList.add('hidden');
  say(`Nouvelle partie à deux : ${sideName('w')} commencent.`);
  play('start');
  save(); render();
}
$('localNew').onclick = () => { if (S.game.history.length && !S.over && !confirm(t('Recommencer ? La partie en cours sera effacée.'))) return; localNew(); };
$('localFacing').onchange = (e) => { LO.facing = e.target.checked; try { localStorage.setItem('arena-facing', LO.facing ? '1' : '0'); } catch {} render(); };

// ---------- modes ----------
function loadAI() {
  S.gid++;
  S.game = newPos(); S.color = 'w'; S.over = false; S.busy = false; S.selected = null; S.flipped = false;
  S.wid = null; S.level = S.kind === 'chess' ? 2 : GAMES[S.kind].defaultLevel;
  renderLevels();
  const saved = load();
  if (saved?.moves) {
    S.color = saved.color || 'w';
    S.over = !!saved.over;
    S.game = posFrom(saved.moves);
    S.level = saved.level || S.level;
    S.wid = saved.wid; S.wsecret = saved.wsecret;
  }
  C4.resetAnimation(S.game);
  if (!S.wid) newWatchId();
  setLevel(S.level);
  if (S.game.history.length && !S.over) report();
  if (!S.over && !S.game.result().over && S.game.turn() !== S.color) aiTurn();
}

function setMode(m) {
  if (m === S.mode) return;
  if (m === 'ranked' && !isRanked(G.current)) return toast(`Pas de mode classé pour ${GAMES[G.current].name}`);
  if (m === 'learn' && G.current !== 'chess') return; // « Apprendre » : échecs uniquement
  if (m !== 'online' && O.game) return toast('Partie en ligne en cours');
  if (m !== 'ranked' && R.game) return toast('Partie classée en cours');
  if (S.mode === 'watch') stopWatching();
  if (S.mode === 'learn' && L.sub === 'coach' && L.coach) L.coachMoves = S.game.history.map((m) => m.uci);
  else if (S.mode !== 'learn' && S.game.history.length) rememberGame();
  S.mode = m;
  renderGameLabels();
  S.kind = G.current;
  try { const x = JSON.parse(sessionStorage.getItem('chess-online') || 'null'); if (x) sessionStorage.setItem('chess-online', JSON.stringify({ ...x, mode: m })); } catch {}
  document.body.classList.toggle('online-mode', m === 'online');
  document.body.classList.toggle('watch-mode', m === 'watch');
  document.body.classList.toggle('ranked-mode', m === 'ranked');
  document.body.classList.toggle('learn-mode', m === 'learn');
  document.body.classList.toggle('local-mode', m === 'local');
  $('localCard').classList.toggle('hidden', m !== 'local');
  try { localStorage.setItem('arena-mode', m); } catch {}
  $('learnCard').classList.toggle('hidden', m !== 'learn');
  $('rankedCard').classList.toggle('hidden', m !== 'ranked');
  $('watchCard').classList.toggle('hidden', m !== 'watch');
  document.querySelectorAll('#tabs button, #bottomNav button[data-mode]').forEach((b) => b.classList.toggle('on', b.dataset.mode === m));
  $('bnMenu').classList.toggle('on', m === 'ranked' || m === 'learn');
  $('onlineCard').classList.toggle('hidden', m !== 'online');
  $('over').classList.add('hidden');
  if (m === 'ai') { say('Choisis un niveau et lance la partie.'); loadAI(); }
  else if (m === 'local') loadLocal();
  else if (m === 'watch') {
    S.gid++; S.busy = false; S.selected = null; S.flipped = false; S.color = 'w';
    S.game = newPos(); S.over = false; W.snap = null;
    say('Choisis une partie à regarder.');
    refreshGames(); render(); renderWatch();
  } else if (m === 'learn') {
    S.gid++; S.busy = false; S.selected = null; S.flipped = false;
    setLearnSub(L.sub, true);
  } else if (m === 'ranked') {
    S.gid++; S.busy = false; S.selected = null; S.flipped = false;
    if (!R.game) { S.game = newPos(); S.color = 'w'; S.over = false; say(R.user ? 'Choisis une cadence et lance une partie classée.' : 'Connecte-toi pour jouer en classé.'); }
    render(); refreshBoards();
  } else {
    S.gid++; S.busy = false; S.selected = null; S.flipped = false;
    if (!O.game) { S.game = newPos(); S.color = 'w'; S.over = false; say('Invite un joueur de la liste, ou envoie un lien à un ami.'); }
    render();
    if (!O.token && !O.replaced) presenceJoin();
  }
  renderLobby();
  renderRanked();
  renderChat();
}
document.querySelectorAll('#tabs button, #bottomNav button[data-mode]').forEach((b) => (b.onclick = () => setMode(b.dataset.mode)));
$('bnMenu').onclick = () => $('navToggle').click(); // barre du bas (téléphone) : « Plus » ouvre le menu complet

// ---------- en ligne ----------
// Tout visiteur du site est « présent » (avec son compte, sinon un pseudo) : on peut l'inviter depuis n'importe quel onglet.
async function api(action, body = {}) {
  const r = await fetch('/api/online/' + action, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...body, token: O.token }) });
  const data = await r.json().catch(() => ({}));
  if (r.status === 401) resetOnline();
  if (!r.ok) throw new Error(data.error || 'Erreur serveur');
  return data;
}

function saveSession() { try { sessionStorage.setItem('chess-online', JSON.stringify({ token: O.token, name: O.me?.name, account: O.me?.account, mode: S.mode })); } catch {} }

// Prévenir le serveur de ce qu'on fait (jeu, onglet, partie classée) : affiché dans la liste des joueurs
var lastStatus = ''; // var : render() peut l'utiliser avant cette ligne
function pushStatus(force = false) {
  if (!O.token || O.game) return;
  const st = { game: G.current, mode: S.mode, busy: !!(R.game || R.queue) };
  const key = JSON.stringify(st);
  if (key === lastStatus && !force) return;
  lastStatus = key;
  api('game', st).catch(() => { lastStatus = ''; });
}

function connect() {
  O.es?.close();
  const es = new EventSource('/api/online/stream?token=' + encodeURIComponent(O.token));
  O.es = es;
  const on = (ev, fn) => es.addEventListener(ev, (e) => { if (O.es === es) fn(JSON.parse(e.data || '{}')); });
  on('hello', (d) => {
    O.me = { ...d.me, account: O.me?.account }; O.players = d.players; O.incoming = d.incoming || [];
    O.replaced = false;
    saveSession();
    if (d.game) { startGame(d.game, true); setMode('online'); }
    else if (O.game) { O.game = null; S.over = true; render(); }
    if (!d.game) pushStatus(true);
    renderLobby();
  });
  on('players', (list) => {
    O.players = list;
    for (const id of [...O.sent]) if (!list.some((p) => p.id === id && p.status === 'idle')) O.sent.delete(id);
    renderLobby();
    if (S.mode === 'online') render();
  });
  on('challenge', (c) => {
    O.incoming = O.incoming.filter((x) => x.from !== c.from).concat(c);
    play('notify');
    navigator.vibrate?.([120, 60, 120]);
    renderLobby();
  });
  on('challenge-cancel', (c) => { O.incoming = O.incoming.filter((x) => x.from !== c.from); renderLobby(); });
  on('declined', (d) => { if (O.sent.delete(d.by)) toast(d.busy ? t("{0} n'est plus disponible", d.name) : t('{0} a refusé ton invitation', d.name)); renderLobby(); });
  on('start', (g) => { O.linkInvite = null; startGame(g); setMode('online'); closeModal('inviteModal'); });
  on('chat', (d) => chatAdd('o-' + d.gameId, d));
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
    lastStatus = '';
    render(); renderLobby();
  });
  on('expired', () => resetOnline()); // serveur redémarré : on revient tout seul
  on('replaced', () => { resetOnline(null, false); O.replaced = true; renderLobby(); }); // même compte ouvert dans un autre onglet
}

function resetOnline(msg, rejoin = true) {
  O.es?.close();
  Object.assign(O, { token: null, me: null, es: null, players: [], incoming: [], game: null, oppAway: false });
  O.sent.clear();
  lastStatus = '';
  try { sessionStorage.removeItem('chess-online'); } catch {}
  if (S.mode === 'online') { S.game = newPos(); S.color = 'w'; S.over = false; render(); }
  if (msg) toast(msg);
  renderLobby();
  if (rejoin) setTimeout(presenceJoin, 800);
}

function startGame(g, resume = false) {
  if (g.game && g.game !== G.current) setGame(g.game);
  O.game = { gameId: g.gameId, opp: g.opp };
  O.lastOpp = g.opp; O.oppAway = false; O.viewers = g.viewers || 0;
  O.incoming = []; O.sent.clear();
  chatReset('o-' + g.gameId, g.chat);
  $('oppAway').classList.add('hidden');
  S.gid++;
  S.kind = g.game || 'chess';
  S.game = posFrom(g.moves);
  C4.resetAnimation(S.game);
  S.color = g.color; S.flipped = false; S.over = false; S.selected = null; S.busy = false;
  $('over').classList.add('hidden');
  say(resume ? `Reprise de la partie contre ${g.opp.name}.` : `Partie contre ${g.opp.name}. Tu joues ${sideName(g.color)}.`);
  if (!resume) { toast('La partie commence !'); play('start'); navigator.vibrate?.([60, 40, 60]); }
  render(); renderLobby();
  if (window.innerWidth <= 720) document.querySelector('.stage').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function syncMoves(moves) {
  if (!sameMoves(moves)) {
    S.game = posFrom(moves);
    S.selected = null;
    if (S.game.turn() === S.color) navigator.vibrate?.(40);
  }
  render();
}

// ----- invitations -----
async function challenge(id, game = G.current) {
  if (!O.token) return toast('Connexion en cours, réessaie dans un instant');
  if (R.game) return toast('Partie classée en cours');
  try { await api('challenge', { to: id, game }); O.sent.add(id); toast('Invitation envoyée'); }
  catch (e) { toast(e.message); }
  renderLobby();
}
async function cancelChallenge(id) { O.sent.delete(id); renderLobby(); api('cancel', { to: id }).catch(() => {}); }
async function respond(from, accept) {
  if (accept && R.game) return toast('Partie classée en cours');
  O.incoming = O.incoming.filter((x) => x.from !== from);
  renderLobby();
  try { await api('respond', { from, accept }); } catch (e) { toast(e.message); }
}
async function respondLink(accept) {
  const inv = O.linkInvite;
  O.linkInvite = null;
  renderInvites();
  if (!accept || !inv) return;
  try { await api('accept-link', { code: inv.code }); } catch (e) { toast(e.message); }
}

// Lien d'invitation : l'ami qui l'ouvre arrive directement dans une partie contre nous
async function shareInviteLink(game = G.current) {
  if (!O.token) return toast('Connexion en cours, réessaie dans un instant');
  try {
    const { code } = await api('link', { game });
    const url = `${location.origin}/?invite=${code}`;
    const text = t('{0} t\'invite à une partie de {1} sur ChessArena', O.me?.name || '', t(GAMES[game].name));
    if (navigator.share && matchMedia('(pointer: coarse)').matches) { await navigator.share({ title: 'ChessArena', text, url }).catch(() => {}); return; }
    await navigator.clipboard.writeText(url);
    toast('Lien copié : envoie-le à ton ami');
  } catch (e) { toast(e.message || 'Impossible de copier le lien'); }
}

const MODE_TXT = { ai: "contre l'IA", local: 'à deux', online: 'dans le salon', ranked: 'en classé', learn: 'apprend', watch: 'regarde une partie' };
function personHTML(p, game) {
  const inv = O.incoming.some((c) => c.from === p.id);
  let btn;
  if (p.status === 'playing') btn = `<button disabled>En partie</button>`;
  else if (inv) btn = `<button class="go" data-acc="${esc(p.id)}">Accepter</button>`;
  else if (O.sent.has(p.id)) btn = `<button data-cancel="${esc(p.id)}">Annuler</button>`;
  else btn = `<button class="go" data-ch="${esc(p.id)}" data-game="${esc(game)}" ${O.game ? 'disabled' : ''}>Inviter</button>`;
  const what = p.away ? t('absent') : p.status === 'playing' ? t('en partie') : O.sent.has(p.id) ? t('invitation envoyée…') : t(MODE_TXT[p.mode] || 'sur le site');
  const g = GAMES[p.game];
  const st = `${esc(what)}${g && !p.away ? ` · <span class="pg">${g.icon} ${esc(t(g.name))}</span>` : ''}`;
  const av = p.avatar && AVATAR_RE.test(p.avatar) ? `<i class="mini-av" style="background-image:url('${p.avatar}')"></i>` : `<i class="mini-av txt">${esc(initial(p.name))}</i>`;
  return `<li><span class="av-wrap">${av}<i class="on-dot ${p.away ? 'away' : p.status === 'playing' ? 'busy' : ''}"></i></span><div class="pn"><span translate="no">${esc(p.name)}</span>${p.account ? '' : `<em class="guest">${esc(t('invité'))}</em>`}<div class="st">${st}</div></div>${btn}</li>`;
}
function peopleHTML(filter, game) {
  const q = (filter || '').trim().toLowerCase();
  const others = O.players.filter((p) => p.id !== O.me?.id && (!q || p.name.toLowerCase().includes(q)));
  const rank = (p) => (p.away ? 2 : p.status === 'idle' ? 0 : 1); // disponibles d'abord
  others.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
  if (!O.token) return `<li class="empty">${esc(t(O.replaced ? 'Tu es connecté dans un autre onglet.' : 'Connexion…'))}</li>`;
  if (others.length) return others.map((p) => personHTML(p, game)).join('');
  return `<li class="empty">${esc(t(q ? 'Personne ne porte ce nom.' : "Personne d'autre sur le site pour l'instant… envoie un lien d'invitation à un ami !"))}</li>`;
}

// Invitations reçues : petites fenêtres en haut de l'écran, quel que soit l'onglet ouvert
function renderInvites() {
  const list = O.game ? [] : O.incoming.map((c) => ({ ...c, key: c.from }));
  if (O.linkInvite && !O.game) list.unshift({ ...O.linkInvite, key: 'link' });
  $('invites').innerHTML = list.map((c) => {
    const g = GAMES[c.game] || GAMES.chess;
    const av = c.avatar && AVATAR_RE.test(c.avatar) ? `<i class="mini-av lg" style="background-image:url('${c.avatar}')"></i>` : `<i class="mini-av lg txt">${esc(initial(c.name))}</i>`;
    return `<div class="invite-pop" role="alertdialog" aria-label="${esc(t('Invitation'))}">${av}<div class="ip-t"><b translate="no">${esc(c.name)}</b> ${esc(t("t'invite à jouer"))}<div class="ip-game">${g.icon} ${esc(t(g.name))}</div></div>`
      + `<div class="ip-btns"><button class="ip-no" data-dec="${esc(c.key)}">${esc(t('Refuser'))}</button><button class="ip-yes" data-acc="${esc(c.key)}">${esc(t('Accepter'))}</button></div></div>`;
  }).join('');
}

function renderLobby() {
  const logged = !!O.token;
  const others = O.players.filter((p) => p.id !== O.me?.id);
  const badge = $('onlineBadge');
  const idle = others.filter((p) => !p.away).length;
  badge.textContent = idle;
  badge.classList.toggle('hidden', !logged || !idle);
  $('bnBadge').classList.toggle('hidden', !O.incoming.length && !O.linkInvite);
  renderInvites();
  document.body.classList.toggle('in-lobby', S.mode === 'online' && !O.game);
  $('meName').textContent = O.me?.name || '…';
  $('meAvatar').textContent = initial(O.me?.name);
  setPhoto($('meAvatar'), O.me?.avatar);
  $('meSub').textContent = t(O.me?.account ? 'Ton compte · visible par tous' : 'Invité · visible par tous');
  $('renameBtn').classList.toggle('hidden', !logged || !!O.me?.account || !!O.game);
  $('onlineOff').classList.toggle('hidden', !O.replaced);
  $('gameBar').classList.toggle('hidden', !O.game);
  $('oppName').textContent = O.game?.opp?.name || '';
  $('inviteLinkBtn').disabled = !logged;
  $('inviteLinkBtn').classList.toggle('hidden', !!O.game);
  $('playerCount').textContent = others.length ? `· ${others.length}` : '';
  $('peopleSearch').classList.toggle('hidden', O.players.length <= 7);
  $('playerList').innerHTML = peopleHTML($('peopleSearch').value, G.current);
  if (!$('inviteModal').classList.contains('hidden')) renderInviteModal();
}

// ----- fenêtre « Inviter un ami » (bouton du menu, accessible depuis tous les onglets) -----
// On invite toujours au jeu choisi en ce moment (menu, ou en haut sur téléphone)
function renderInviteModal() {
  const g = GAMES[G.current];
  $('invGameName').textContent = `${g.icon} ${t(g.name)}`;
  $('invSearch').classList.toggle('hidden', O.players.length <= 7);
  $('invList').innerHTML = peopleHTML($('invSearch').value, G.current);
}
function openInvite() {
  if (O.game) return toast('Partie en ligne en cours');
  $('invSearch').value = '';
  renderInviteModal();
  $('inviteModal').classList.remove('hidden');
}
function closeModal(id) { $(id)?.classList.add('hidden'); }
$('inviteBtn').onclick = openInvite;
$('topInvite').onclick = openInvite;
$('invSearch').oninput = renderInviteModal;
$('invLink').onclick = () => shareInviteLink(G.current);
$('inviteLinkBtn').onclick = () => shareInviteLink(G.current);
$('peopleSearch').oninput = () => { $('playerList').innerHTML = peopleHTML($('peopleSearch').value, G.current); };

$('playerList').onclick = $('invList').onclick = (e) => {
  const b = e.target.closest('button');
  if (!b || b.disabled) return;
  if (b.dataset.ch) challenge(b.dataset.ch, b.dataset.game);
  else if (b.dataset.cancel) cancelChallenge(b.dataset.cancel);
  else if (b.dataset.acc) respond(b.dataset.acc, true);
};
$('invites').onclick = (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  const key = b.dataset.acc || b.dataset.dec, yes = !!b.dataset.acc;
  if (key === 'link') respondLink(yes);
  else respond(key, yes);
};

// ----- présence sur le site -----
const savedPseudo = () => { try { return localStorage.getItem('arena-pseudo') || ''; } catch { return ''; } };
async function presenceJoin() {
  if (O.token || presenceJoin.busy) return;
  presenceJoin.busy = true;
  try {
    const r = await fetch('/api/online/join', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: savedPseudo(), auto: true, game: G.current, mode: S.mode }) });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || 'Erreur');
    O.token = d.token; O.me = { id: d.id, name: d.name, avatar: d.avatar, account: d.account };
    O.replaced = false;
    if (!d.account) try { localStorage.setItem('arena-pseudo', d.name); } catch {}
    lastStatus = JSON.stringify({ game: G.current, mode: S.mode, busy: false });
    saveSession();
    connect();
    renderLobby();
  } catch { /* ce compte joue déjà ailleurs, ou serveur indisponible : on réessaiera plus tard */ }
  finally { presenceJoin.busy = false; }
}
// Connexion / déconnexion d'un compte : on réapparaît sous le bon nom
function presenceForUser(u) {
  if (!O.token || O.game) return;
  const want = u ? u.username : null;
  if (want ? O.me?.name === want && O.me?.account : !O.me?.account) return;
  api('leave').catch(() => {});
  resetOnline(null, false);
  presenceJoin();
}
$('onlineBack').onclick = () => { O.replaced = false; presenceJoin(); };

// Changer de pseudo (invités seulement : avec un compte, c'est le nom du compte)
$('renameBtn').onclick = () => {
  $('joinForm').classList.remove('hidden');
  $('pseudo').value = O.me?.name || '';
  $('joinErr').textContent = '';
  setTimeout(() => $('pseudo').select(), 30);
};
$('renameCancel').onclick = () => $('joinForm').classList.add('hidden');
$('joinForm').onsubmit = async (e) => {
  e.preventDefault();
  try {
    const { name } = await api('rename', { name: $('pseudo').value.trim() });
    O.me.name = name;
    try { localStorage.setItem('arena-pseudo', name); } catch {}
    saveSession();
    $('joinForm').classList.add('hidden');
    renderLobby();
  } catch (err) { $('joinErr').textContent = err.message; }
};

// Arrivée par un lien d'invitation (?invite=…)
async function openInviteLink(code) {
  try { history.replaceState(null, '', location.pathname); } catch {}
  try {
    const r = await fetch('/api/online/invite/' + encodeURIComponent(code));
    const d = await r.json();
    if (!r.ok) return toast(d.error || "Cette invitation n'est plus valable");
    if (d.name === O.me?.name) return toast("C'est ton propre lien : envoie-le à un ami");
    O.linkInvite = { code, name: d.name, avatar: d.avatar, game: d.game };
    play('notify');
    renderInvites();
  } catch { toast("Cette invitation n'est plus valable"); }
}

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
    body: JSON.stringify({ id: S.wid, secret: S.wsecret, game: S.kind, moves: movesOf(), level: S.level, color: S.color, name: O.me?.name || '', ...extra }),
  }).then((r) => r.json()).then((d) => { if (typeof d.viewers === 'number' && d.viewers !== S.viewers) { S.viewers = d.viewers; render(); } }).catch(() => {});
}
$('publicAi').checked = isPublic();
$('publicAi').onchange = (e) => {
  try { localStorage.setItem('chess-public', e.target.checked ? '1' : '0'); } catch {}
  if (e.target.checked) report();
  else { newWatchId(); save(); render(); } // la partie diffusée n'est plus mise à jour et disparaîtra
};

// ---------- regarder les parties en cours ----------
const gameName = (g) => GAMES[g.game || 'chess']?.name || '';
const kindLabel = (g) => (g.kind === 'ranked' ? `Classé · ${g.tc}` : g.kind === 'online' ? 'En ligne' : g.level?.name ? `Contre l'IA · ${g.level.name}` : "Contre l'IA");
function resultText(g, res = g?.result) {
  if (!g || !res) return 'Partie terminée.';
  if (!res.winner) return /^partie annulée/.test(res.reason) ? 'Partie annulée, aucun point en jeu.' : `Nulle (${res.reason}).`;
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
    $('wKind').textContent = `${gameName(g)} · ${kindLabel(g)} · coup ${Math.ceil(g.moves.length / 2) || 1}`;
    $('wViewers').textContent = `👁 ${g.viewers} spectateur${g.viewers > 1 ? 's' : ''}`;
    $('watchLive').classList.toggle('ended', !!S.over);
    $('watchLive').lastChild.textContent = S.over ? 'Terminée' : 'En direct';
  }
  const live = W.list.filter((g) => !g.over).length;
  $('gameCount').textContent = live ? `· ${live}` : '';
  $('gameList').innerHTML = W.list.length ? W.list.map((g) => `
    <li class="${g.over ? 'over' : ''}">
      <div class="pn">${esc(g.white)}<span class="vs">contre</span>${esc(g.black)}
        <div class="st"><span class="tag game">${esc(gameName(g))}</span><span class="tag ${g.over ? 'done' : g.kind === 'online' || g.kind === 'ranked' ? 'on' : ''}">${g.over ? 'Terminée' : esc(kindLabel(g))}</span>coup ${Math.ceil(g.moveCount / 2) || 1}${g.viewers ? ` · 👁 ${g.viewers}` : ''}</div>
      </div>
      <button class="go" data-watch="${esc(g.id)}">Regarder</button>
    </li>`).join('') : `<li class="empty">Aucune partie en cours pour l'instant.</li>`;
}

function watchGame(id) {
  stopWatching();
  W.id = id; W.snap = null;
  chatReset(id);
  S.gid++; S.game = newPos(); S.over = false; S.selected = null; S.flipped = false; S.color = 'w';
  say('Connexion à la partie…');
  render(); renderWatch();
  try { history.replaceState(null, '', '?regarder=' + encodeURIComponent(id)); } catch {}
  const es = new EventSource('/api/watch/stream?id=' + encodeURIComponent(id));
  W.es = es;
  es.addEventListener('state', (e) => {
    if (W.es !== es) return;
    const g = JSON.parse(e.data);
    const first = !W.snap;
    W.snap = g; W.snapAt = Date.now();
    const kind = g.game || 'chess';
    if (kind !== S.kind || !sameMoves(g.moves)) {
      if (kind !== S.kind) { S.kind = kind; S.game = newPos(); C4.resetAnimation(S.game); }
      S.game = posFrom(g.moves);
    }
    if (g.over && !S.over) { S.over = true; say(resultText(g)); }
    else if (!g.over) {
      S.over = false;
      if (g.kind === 'ai' && g.comment) say(g.comment);
      else if (first) say(`Vous regardez ${g.white} contre ${g.black}.`);
    }
    render(); renderWatch();
  });
  es.addEventListener('chat-history', (e) => { if (W.es === es) chatReset(id, JSON.parse(e.data).messages); });
  es.addEventListener('chat', (e) => { if (W.es === es) chatAdd(id, JSON.parse(e.data)); });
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
$('watchBack').onclick = () => { stopWatching(); S.kind = G.current; S.game = newPos(); S.over = false; say('Choisis une partie à regarder.'); render(); refreshGames(); renderWatch(); };
$('watchLink').onclick = async () => {
  try { await navigator.clipboard.writeText(`${location.origin}/?regarder=${encodeURIComponent(W.id)}`); toast('Lien copié ✓'); } catch { toast('Copie impossible'); }
};

// ---------- apprentissage ----------
const MARK = { best: '!', inaccuracy: '?!', mistake: '?', blunder: '??' };
const CLS_LABEL = { best: 'Meilleur coup', excellent: 'Excellent', good: 'Bon coup', inaccuracy: 'Imprécision', mistake: 'Erreur', blunder: 'Gaffe' };
const winPct = (cp) => 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);
const moveNum = (ply) => `${Math.ceil(ply / 2)}${ply % 2 ? '.' : '…'}`;

function rememberGame() {
  if (S.kind !== 'chess' || !S.game.history.length) return; // l'analyse n'existe qu'aux échecs
  const names = S.mode === 'watch' && W.snap ? { w: W.snap.white, b: W.snap.black } : null;
  L.lastGame = { moves: S.game.history.map((m) => m.uci), color: S.mode === 'watch' ? 'w' : S.color, names };
}

async function learnApi(action, body) {
  const r = await fetch('/api/learn/' + action, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...body, lang: lang() }) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || 'Erreur serveur');
  return d;
}

function setLearnSub(sub, entering = false) {
  if (!entering && S.mode === 'learn' && L.sub === 'coach' && L.coach) L.coachMoves = S.game.history.map((m) => m.uci);
  L.sub = sub;
  document.querySelectorAll('#learnTabs button').forEach((b) => b.classList.toggle('on', b.dataset.sub === sub));
  S.gid++; S.busy = false; S.selected = null; S.hint = null;
  if (sub === 'coach') {
    S.game = new Chess();
    if (L.coach && L.coachMoves) { for (const u of L.coachMoves) S.game.move(u); S.color = L.coachColor; }
    else S.color = 'w';
    S.over = S.game.isGameOver();
  } else if (L.review && !L.review.loading) { S.color = L.review.color; reviewGoto(L.review.ply, true); }
  else { S.game = new Chess(); S.color = L.review?.color || 'w'; S.over = true; }
  render(); renderLearn();
}
document.querySelectorAll('#learnTabs button').forEach((b) => (b.onclick = () => setLearnSub(b.dataset.sub)));

// --- coach
function coachStart() {
  S.gid++;
  S.game = new Chess();
  S.color = L.colorPick === 'r' ? (Math.random() < 0.5 ? 'w' : 'b') : L.colorPick;
  L.coachColor = S.color; L.coach = true; L.coachMoves = []; L.marks = {}; L.hint = null; S.hint = null;
  L.feedback = { text: S.color === 'w' ? 'À toi de commencer ! Joue ton premier coup, je te dirai ce que j’en pense.' : 'L’ordinateur commence, à toi de répondre.' };
  S.over = false; S.selected = null; S.busy = false; S.flipped = false;
  $('over').classList.add('hidden');
  render(); renderLearn();
  if (S.color === 'b') coachMove(false);
}

async function coachMove(judge = true) {
  const gid = S.gid;
  S.busy = true; S.hint = null; L.hint = null;
  if (judge) L.feedback = { loading: true };
  render(); renderLearn();
  try {
    const d = await learnApi('coach', { moves: S.game.history.map((m) => m.uci), level: L.level, judge });
    if (gid !== S.gid) return;
    if (d.feedback) { L.marks[S.game.history.length] = d.feedback.cls; L.feedback = d.feedback; }
    if (d.reply) S.game.move(d.reply.uci);
  } catch (e) {
    if (gid !== S.gid) return;
    L.feedback = { text: `Le coach n'a pas pu répondre (${e.message}). Utilise « Reprendre » puis rejoue ton coup.` };
  } finally {
    if (gid === S.gid) { S.busy = false; L.coachMoves = S.game.history.map((m) => m.uci); render(); renderLearn(); }
  }
}

$('lnStart').onclick = coachStart;
$('lnNew').onclick = () => { try { localStorage.removeItem('arena-coach'); } catch {} L.coach = false; L.coachMoves = null; S.game = new Chess(); S.over = false; S.hint = null; render(); renderLearn(); };
document.querySelectorAll('#lnLevels button').forEach((b) => (b.onclick = () => { L.level = +b.dataset.lv; document.querySelectorAll('#lnLevels button').forEach((x) => x.classList.toggle('on', x === b)); }));
document.querySelectorAll('#lnColors button').forEach((b) => (b.onclick = () => { L.colorPick = b.dataset.c; document.querySelectorAll('#lnColors button').forEach((x) => x.classList.toggle('on', x === b)); }));

$('lnHint').onclick = async () => {
  if (!canPlay()) return;
  if (L.hint && S.hint?.length === 1) { // 2e clic : on dévoile le coup
    S.hint = [L.hint.from, L.hint.to];
    L.feedback = { text: `${L.hint.text}`, reveal: L.hint.san };
    render(); renderLearn(); return;
  }
  const gid = S.gid;
  $('lnHint').disabled = true;
  try {
    const d = await learnApi('hint', { moves: S.game.history.map((m) => m.uci) });
    if (gid !== S.gid) return;
    L.hint = d; S.hint = [d.from];
    L.feedback = { text: d.text, hintNote: 'Clique encore sur « Indice » pour voir le coup.' };
    render(); renderLearn();
  } catch (e) { toast(e.message); }
  finally { $('lnHint').disabled = false; }
};

$('lnTakeback').onclick = () => {
  if (S.busy || !S.game.history.length) return;
  S.gid++;
  const undoOne = () => { delete L.marks[S.game.history.length]; S.game.undo(); };
  if (S.game.turn() === S.color) undoOne(); // dernier coup = l'ordinateur
  if (S.game.history.length && S.game.turn() !== S.color) undoOne(); // puis le tien
  if (S.game.turn() !== S.color && !S.game.history.length) { /* les Noirs : l'ordinateur rejoue son 1er coup */ }
  S.over = false; S.hint = null; L.hint = null; S.selected = null;
  L.feedback = { text: 'Coup repris. Cherche une meilleure idée !' };
  $('over').classList.add('hidden');
  L.coachMoves = S.game.history.map((m) => m.uci);
  render(); renderLearn();
  if (S.game.turn() !== S.color) coachMove(false);
};
$('lnAnalyze').onclick = () => {
  if (!S.game.history.length) return toast('Joue quelques coups d’abord');
  L.coachMoves = S.game.history.map((m) => m.uci);
  startReview(L.coachMoves, S.color);
};

// --- analyse de partie
function parsePgn(text) {
  const clean = String(text).replace(/\[[^\]]*\]/g, ' ').replace(/\{[^}]*\}/g, ' ').replace(/\([^)]*\)/g, ' ').replace(/\$\d+/g, ' ')
    .replace(/\d+\.(\.\.)?/g, ' ').replace(/(1-0|0-1|1\/2-1\/2|\*)\s*$/, ' ');
  const g = new Chess();
  for (const tok of clean.split(/\s+/).filter(Boolean)) {
    if (!g.move(tok.replace(/[!?]+$/, ''))) throw new Error(`Coup illisible : ${tok}`);
  }
  return g.history.map((m) => m.uci);
}

async function startReview(moves, color = 'w', names = null) {
  if (!moves?.length) return toast('Aucun coup à analyser');
  if (S.mode !== 'learn') setMode('learn');
  const g = new Chess(), sans = [];
  for (const u of moves) { const m = g.move(u); if (!m) break; sans.push(m.san); }
  moves = moves.slice(0, sans.length);
  const gid = ++L.rgid;
  L.review = { moves, sans, color, names, evals: new Array(moves.length + 1), cls: [], ply: moves.length, loading: true, done: 0, comments: {}, moments: [] };
  setLearnSub('review');
  const n = moves.length;
  try {
    for (let from = 0; from <= n; from += 8) {
      const to = Math.min(n, from + 7);
      const r = await learnApi('evals', { moves, from, to });
      if (gid !== L.rgid) return;
      for (const e of r) L.review.evals[e.ply] = e;
      L.review.done = to + 1;
      renderLearn();
    }
  } catch (e) { if (gid === L.rgid) { toast(e.message); L.review = null; renderLearn(); } return; }
  const R2 = L.review, acc = { w: [], b: [] }, cnt = { w: {}, b: {} };
  for (let i = 1; i <= n; i++) {
    const side = i % 2 ? 'w' : 'b', sign = side === 'w' ? 1 : -1;
    const before = R2.evals[i - 1], after = R2.evals[i];
    const loss = Math.max(0, winPct(sign * before.cp) - winPct(sign * after.cp));
    const cls = moves[i - 1] === before.best ? 'best' : loss >= 30 ? 'blunder' : loss >= 20 ? 'mistake' : loss >= 10 ? 'inaccuracy' : loss < 2 ? 'excellent' : 'good';
    R2.cls[i] = cls; R2.evals[i].loss = loss;
    acc[side].push(Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * loss) - 3.1669)));
    cnt[side][cls] = (cnt[side][cls] || 0) + 1;
  }
  const avg = (a) => (a.length ? Math.round(a.reduce((x, y) => x + y, 0) / a.length) : null);
  R2.acc = { w: avg(acc.w), b: avg(acc.b) }; R2.cnt = cnt;
  R2.moments = [];
  for (let i = 1; i <= n; i++) if (['blunder', 'mistake', 'inaccuracy'].includes(R2.cls[i])) R2.moments.push(i);
  R2.loading = false;
  const firstBad = R2.moments.find((i) => R2.cls[i] !== 'inaccuracy');
  reviewGoto(firstBad || n);
  // explications de l'IA pour les plus grosses erreurs
  const top = R2.moments.filter((i) => R2.cls[i] !== 'inaccuracy').sort((a, b) => R2.evals[b].loss - R2.evals[a].loss).slice(0, 6);
  if (top.length) {
    R2.explaining = true; renderLearn();
    try {
      const d = await learnApi('explain', { moves, moments: top.map((i) => ({ ply: i, cls: R2.cls[i], best: R2.evals[i - 1].best, before: R2.evals[i - 1].cp, after: R2.evals[i].cp })) });
      if (gid === L.rgid) R2.comments = d.comments || {};
    } catch {}
    if (gid === L.rgid) { R2.explaining = false; renderLearn(); }
  }
}

function reviewGoto(ply, quiet = false) {
  const R2 = L.review;
  if (!R2 || R2.loading) return;
  R2.ply = Math.max(0, Math.min(R2.moves.length, ply));
  S.game = new Chess();
  for (const u of R2.moves.slice(0, R2.ply)) S.game.move(u);
  S.over = true; S.selected = null; S.color = R2.color;
  const cls = R2.cls[R2.ply], best = R2.evals[R2.ply - 1]?.best;
  S.hint = R2.ply && best && ['inaccuracy', 'mistake', 'blunder'].includes(cls) ? [sqIndex(best.slice(0, 2)), sqIndex(best.slice(2, 4))] : null;
  if (!quiet) { render(); renderLearn(); }
}

function renderReviewMoves() {
  const R2 = L.review, ol = $('moves');
  ol.innerHTML = '';
  const cell = (i) => (i <= R2.sans.length ? `<span class="m ${i === R2.ply ? 'cur' : ''}" data-ply="${i}">${R2.sans[i - 1]}${MARK[R2.cls[i]] && R2.cls[i] !== 'best' ? `<span class="mk ${R2.cls[i]}">${MARK[R2.cls[i]]}</span>` : ''}</span>` : '<span class="m"></span>');
  for (let i = 1; i <= R2.sans.length; i += 2) {
    const li = document.createElement('li');
    li.innerHTML = `<span class="n">${(i + 1) / 2}</span>${cell(i)}${cell(i + 1)}`;
    ol.appendChild(li);
  }
  ol.querySelector('.cur')?.scrollIntoView({ block: 'nearest' });
}
$('moves').addEventListener('click', (e) => { const m = e.target.closest('[data-ply]'); if (m && S.mode === 'learn' && L.sub === 'review') reviewGoto(+m.dataset.ply); });

function renderGraph() {
  const R2 = L.review, n = R2.moves.length || 1;
  const pts = R2.evals.map((e, i) => [(i / n) * 300, 70 - (winPct(Math.max(-1500, Math.min(1500, e.cp))) / 100) * 70]);
  const line = pts.map((p) => p.map((v) => v.toFixed(1)).join(',')).join(' ');
  const dots = R2.moments.filter((i) => R2.cls[i] !== 'inaccuracy').map((i) => `<circle cx="${pts[i][0].toFixed(1)}" cy="${pts[i][1].toFixed(1)}" r="3" fill="${R2.cls[i] === 'blunder' ? '#ff6b7f' : '#fb923c'}"/>`).join('');
  const x = (R2.ply / n) * 300;
  $('lnGraph').innerHTML = `<path d="M0,70 L${line.replace(/ /g, ' L')} L300,70 Z" fill="#e9e6e0"/><line x1="0" y1="35" x2="300" y2="35" stroke="#888" stroke-width=".5" stroke-dasharray="3 3"/>${dots}<line x1="${x}" y1="0" x2="${x}" y2="70" stroke="var(--accent)" stroke-width="1.5"/>`;
}
$('lnGraph').addEventListener('click', (e) => {
  if (!L.review || L.review.loading) return;
  const r = $('lnGraph').getBoundingClientRect();
  reviewGoto(Math.round(((e.clientX - r.left) / r.width) * L.review.moves.length));
});
document.querySelectorAll('[data-nav]').forEach((b) => (b.onclick = () => {
  const R2 = L.review; if (!R2) return;
  reviewGoto({ first: 0, prev: R2.ply - 1, next: R2.ply + 1, last: R2.moves.length }[b.dataset.nav]);
}));
window.addEventListener('keydown', (e) => {
  if (S.mode !== 'learn' || L.sub !== 'review' || !L.review || L.review.loading || /INPUT|TEXTAREA/.test(document.activeElement?.tagName)) return;
  if (e.key === 'ArrowLeft') { reviewGoto(L.review.ply - 1); e.preventDefault(); }
  if (e.key === 'ArrowRight') { reviewGoto(L.review.ply + 1); e.preventDefault(); }
});
$('lnMoments').onclick = (e) => { const li = e.target.closest('[data-ply]'); if (li) reviewGoto(+li.dataset.ply); };
$('lnBack').onclick = () => { L.rgid++; L.review = null; S.game = new Chess(); S.hint = null; render(); renderLearn(); refreshBoards(); };
$('lnCurrent').onclick = () => L.lastGame && startReview(L.lastGame.moves, L.lastGame.color, L.lastGame.names);
$('lnPgnGo').onclick = () => { try { startReview(parsePgn($('lnPgn').value), 'w'); } catch (e) { toast(e.message); } };
$('lnRanked').onclick = (e) => {
  const b = e.target.closest('[data-rg]'); if (!b) return;
  const g = R.history.find((x) => x.id === b.dataset.rg); if (!g?.moves) return;
  startReview(g.moves.split(' '), g.white_id === R.user?.id ? 'w' : 'b', { w: g.white_name, b: g.black_name });
};
$('overAnalyze').onclick = () => {
  rememberGame();
  $('over').classList.add('hidden');
  if (L.lastGame) startReview(L.lastGame.moves, L.lastGame.color, L.lastGame.names);
};

function feedbackHTML(f) {
  if (!f) return '<span class="muted">Le coach commentera ton prochain coup.</span>';
  if (f.loading) return '<div class="spinner"></div><span>Le coach regarde ton coup…</span>';
  if (!f.cls) return `${esc(f.text)}${f.reveal ? `<div class="fb-best">Le coup : <b>${esc(f.reveal)}</b></div>` : ''}${f.hintNote ? `<div class="fb-best">${esc(f.hintNote)}</div>` : ''}`;
  return `<div class="fb-head"><span class="fb-move">${esc(f.san || '')}</span><span class="cls ${f.cls}">${esc(f.label)}</span><span class="fb-eval">${esc(f.eval || '')}</span></div>${esc(f.text || '')}${!['best', 'excellent'].includes(f.cls) && f.bestSan ? `<div class="fb-best">Meilleur coup : <b>${esc(f.bestSan)}</b></div>` : ''}`;
}

function renderLearn() {
  if (S.mode !== 'learn') return;
  const coach = L.sub === 'coach';
  $('lnCoach').classList.toggle('hidden', !coach);
  $('lnReview').classList.toggle('hidden', coach);
  document.body.classList.toggle('learn-pick', (coach && !L.coach) || (!coach && !L.review));
  if (coach) {
    $('lnSetup').classList.toggle('hidden', L.coach);
    $('lnPlay').classList.toggle('hidden', !L.coach);
    const fb = $('lnFeedback');
    fb.className = 'feedback ' + (L.feedback?.cls || '') + (L.feedback?.loading ? ' muted' : '');
    fb.innerHTML = feedbackHTML(L.feedback);
    $('lnHint').disabled = !canPlay();
    $('lnTakeback').disabled = S.busy || !S.game.history.length;
    return;
  }
  const R2 = L.review;
  $('lnPick').classList.toggle('hidden', !!R2);
  $('lnProgress').classList.toggle('hidden', !R2 || !R2.loading);
  $('lnResult').classList.toggle('hidden', !R2 || R2.loading);
  if (!R2) {
    $('lnCurrent').disabled = !L.lastGame;
    $('lnCurrent').textContent = L.lastGame ? `Analyser ma dernière partie (${Math.ceil(L.lastGame.moves.length / 2)} coups)` : 'Joue une partie pour pouvoir l’analyser';
    const list = (R.history || []).filter((g) => g.moves);
    $('lnRankedWrap').classList.toggle('hidden', !list.length);
    $('lnRanked').innerHTML = list.map((g) => {
      const white = g.white_id === R.user?.id;
      const score = g.result === '1/2-1/2' ? 'n' : (g.result === '1-0') === white ? 'v' : 'd';
      return `<li><span class="res ${score}" data-i18n="lettre:${score.toUpperCase()}">${score.toUpperCase()}</span><span class="who"><span translate="no">${esc((white ? g.black_name : g.white_name) || '?')}</span> <span class="tc">· ${esc(g.time_control)}</span></span><button class="ghost-btn" data-rg="${esc(g.id)}">Analyser</button></li>`;
    }).join('');
    return;
  }
  if (R2.loading) {
    const total = R2.moves.length + 1;
    $('lnProgText').textContent = `Analyse de ${R2.moves.length} demi-coups… ${Math.min(100, Math.round((R2.done / total) * 100))} %`;
    $('lnBar').style.width = `${(R2.done / total) * 100}%`;
    return;
  }
  for (const c of ['w', 'b']) {
    $(c === 'w' ? 'lnAccW' : 'lnAccB').textContent = R2.acc[c] != null ? `${R2.acc[c]} %` : '–';
    const k = R2.cnt[c];
    $(c === 'w' ? 'lnCntW' : 'lnCntB').innerHTML = `<span class="mk blunder">${k.blunder || 0} ??</span><span class="mk mistake">${k.mistake || 0} ?</span><span class="mk inaccuracy">${k.inaccuracy || 0} ?!</span>`;
  }
  renderGraph();
  const p = R2.ply, info = $('lnMoveInfo');
  if (!p) { info.className = 'feedback'; info.innerHTML = 'Position de départ. Utilise ◀ ▶, les flèches du clavier ou clique sur le graphique.'; }
  else {
    const cls = R2.cls[p], e = R2.evals[p], before = R2.evals[p - 1];
    const comment = R2.comments[p];
    info.className = 'feedback ' + cls;
    info.innerHTML = `<div class="fb-head"><span class="fb-move">${moveNum(p)} ${esc(R2.sans[p - 1])}</span><span class="cls ${cls}">${CLS_LABEL[cls]}</span><span class="fb-eval">${esc(e.disp)}</span></div>`
      + (comment ? esc(comment) : R2.explaining && R2.moments.includes(p) && cls !== 'inaccuracy' ? '<span class="muted">Le coach rédige son explication…</span>' : '')
      + (!['best', 'excellent'].includes(cls) && before.bestSan ? `<div class="fb-best">Meilleur coup : <b>${esc(before.bestSan)}</b> (en vert sur l'échiquier)</div>` : '');
  }
  $('lnMoments').innerHTML = R2.moments.length ? R2.moments.map((i) => `<li data-ply="${i}" class="${i === p ? 'cur' : ''}"><div class="mm-head"><b>${moveNum(i)} ${esc(R2.sans[i - 1])}</b><span class="cls ${R2.cls[i]}">${CLS_LABEL[R2.cls[i]]}</span><span class="tc">${i % 2 ? 'Blancs' : 'Noirs'}</span></div>${R2.comments[i] ? `<p>${esc(R2.comments[i])}</p>` : ''}</li>`).join('')
    : '<li class="empty">Aucune erreur notable, bravo !</li>';
}

// ---------- discussion de partie ----------
const TAG_CLASS = { BLANC: 'w', NOIR: 'b', ROUGE: 'w', JAUNE: 'b', SPECTATEUR: 's' };
function chatReset(key, msgs = []) { C.key = key; C.msgs = [...(msgs || [])]; renderChat(); }
function chatAdd(key, msg) {
  if (key !== C.key) return;
  C.msgs.push(msg);
  if (C.msgs.length > 100) C.msgs.shift();
  renderChat();
  if (msg.tag !== 'SPECTATEUR' && chatContext() !== 'watch' && document.hidden) navigator.vibrate?.(30);
}
function chatContext() {
  if (!C.key) return null;
  if (S.mode === 'ranked' && C.key.startsWith('r-')) return 'ranked';
  if (S.mode === 'online' && C.key.startsWith('o-')) return 'online';
  if (S.mode === 'watch' && W.id && C.key === W.id) return 'watch';
  return null;
}
function renderChat() {
  const ctx = chatContext();
  $('chatCard').classList.toggle('hidden', !ctx);
  if (!ctx) return;
  const myTag = ctx === 'watch' ? 'SPECTATEUR' : GAMES[S.kind].tags[S.color];
  $('chatWho').textContent = `· tu écris en [${myTag}]`;
  const list = $('chatList');
  const atBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 40;
  list.innerHTML = C.msgs.length
    ? C.msgs.map((m) => `<li class="t-${TAG_CLASS[m.tag] || 's'}"><span class="ctag">[${esc(m.tag)}]</span> <b translate="no">${esc(m.name)}</b> <span class="ctext" translate="no">${esc(m.text)}</span></li>`).join('')
    : `<li class="empty">Aucun message pour l'instant.</li>`;
  if (atBottom || C.msgs.length <= 1) list.scrollTop = list.scrollHeight;
}
$('chatForm').onsubmit = async (e) => {
  e.preventDefault();
  const input = $('chatInput');
  const text = input.value.trim();
  const ctx = chatContext();
  if (!text || !ctx) return;
  input.disabled = true;
  try {
    if (ctx === 'ranked') await rkApi('chat', { text });
    else if (ctx === 'online') await api('chat', { text });
    else {
      const r = await fetch('/api/watch/chat', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: W.id, text, token: O.token }) });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Erreur');
    }
    input.value = '';
  } catch (err) { toast(err.message); }
  finally { input.disabled = false; input.focus(); }
};

// ---------- pendule ----------
function fmtClock(ms) {
  if (ms < 10_000) return `${Math.floor(ms / 1000)}.${Math.floor((ms % 1000) / 100)}`;
  const t = Math.ceil(ms / 1000);
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
}
function clockSource() {
  if (S.mode === 'ranked' && R.clock) return { c: R.clock, at: R.clockAt };
  if (S.mode === 'watch' && W.snap?.clock) return { c: W.snap.clock, at: W.snapAt - (W.snap.clock.age || 0) };
  return null;
}
function renderClocks() {
  const src = clockSource();
  for (const id of ['topClock', 'botClock']) $(id).classList.toggle('hidden', !src);
  if (!src) return;
  const { c, at } = src;
  const bottom = (S.color === 'w') !== S.flipped ? 'w' : 'b';
  for (const [id, col] of [['botClock', bottom], ['topClock', bottom === 'w' ? 'b' : 'w']]) {
    const live = c.running && c.turn === col && !S.over;
    const ms = Math.max(0, c[col] - (live ? Date.now() - at : 0));
    const el = $(id);
    el.textContent = fmtClock(ms);
    el.classList.toggle('active', live);
    el.classList.toggle('low', ms < 20_000 && c.running);
  }
  if (S.mode === 'ranked' && R.game && !c.running && c.firstMoveMs != null && S.game.turn() === S.color) {
    $('status').textContent = `Premier coup : ${Math.ceil(Math.max(0, c.firstMoveMs - (Date.now() - at)) / 1000)} s`;
  }
}
setInterval(() => {
  if (clockSource()) renderClocks();
  if (R.queue && S.mode === 'ranked') $('rkSearchInfo').textContent = `${R.queue.tc} · ${Math.floor((Date.now() - R.queue.since) / 1000)} s`;
}, 100);

// ---------- comptes ----------
let authMode = 'login';
function openAuth(mode = 'login') {
  authMode = mode;
  document.querySelectorAll('[data-auth]').forEach((b) => b.classList.toggle('on', b.dataset.auth === mode));
  $('authPass2Wrap').classList.toggle('hidden', mode !== 'register');
  $('authPass').autocomplete = mode === 'register' ? 'new-password' : 'current-password';
  $('authSubmit').textContent = mode === 'register' ? 'Créer mon compte' : 'Se connecter';
  $('authErr').textContent = '';
  $('authModal').classList.remove('hidden');
  setTimeout(() => $('authUser').focus(), 50);
}
document.querySelectorAll('[data-auth]').forEach((b) => (b.onclick = () => openAuth(b.dataset.auth)));
document.querySelectorAll('[data-close]').forEach((b) => (b.onclick = () => $(b.dataset.close).classList.add('hidden')));
['authModal', 'accountModal'].forEach((id) => $(id).addEventListener('click', (e) => { if (e.target.id === id) $(id).classList.add('hidden'); }));

$('authForm').onsubmit = async (e) => {
  e.preventDefault();
  const username = $('authUser').value.trim(), password = $('authPass').value;
  if (authMode === 'register' && password !== $('authPass2').value) { $('authErr').textContent = 'Les mots de passe ne correspondent pas'; return; }
  const btn = $('authSubmit');
  btn.disabled = true; $('authErr').textContent = '';
  try {
    const r = await fetch('/api/auth/' + authMode, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username, password }) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || 'Erreur');
    $('authModal').classList.add('hidden');
    $('authPass').value = ''; $('authPass2').value = '';
    setUser(d.user);
    toast(authMode === 'register' ? `Bienvenue ${d.user.username} !` : `Content de te revoir, ${d.user.username}`);
  } catch (err) { $('authErr').textContent = err.message; }
  finally { btn.disabled = false; }
};

function setUser(u) {
  R.user = u;
  presenceForUser(u);
  if (u) connectRanked();
  else { R.es?.close(); R.es = null; R.queue = null; }
  renderAccount(); renderRanked(); refreshBoards();
  if (S.mode === 'ranked' && !R.game) { say(u ? 'Choisis une cadence et lance une partie classée.' : 'Connecte-toi pour jouer en classé.'); render(); }
}

function renderAccount() {
  const u = R.user;
  $('account').innerHTML = u
    ? `<button class="acc-chip" id="accBtn"><span class="avatar you" id="chipAvatar">${esc(initial(u.username))}</span><span class="nm" translate="no">${esc(u.username)}</span><span class="elo" title="Elo ${esc(GAMES[G.current].name)}">${myStats().rating}</span></button>`
    : `<button id="loginBtn" class="ghost-btn">Se connecter</button>`;
  if (u) setPhoto($('chipAvatar'), u.avatar);
  renderProfile();
  if (u) $('accBtn').onclick = () => {
    const st = myStats();
    $('accAvatar').textContent = initial(u.username);
    setPhoto($('accAvatar'), u.avatar);
    $('avatarRemove').classList.toggle('hidden', !u.avatar);
    $('accName').textContent = `${u.username} · ${GAMES[G.current].name}`;
    $('accRating').textContent = st.rating; $('accPeak').textContent = st.peak;
    $('accGames').textContent = st.games; $('accWdl').textContent = `${st.wins} / ${st.draws} / ${st.losses}`;
    $('accountModal').classList.remove('hidden');
  };
  else $('loginBtn').onclick = () => openAuth('login');
}

// ---------- photo de profil ----------
// La photo est recadrée en carré et réduite à 256 × 256 dans le navigateur avant l'envoi.
async function shrinkPhoto(file) {
  const img = await new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const im = new Image();
    im.onload = () => { URL.revokeObjectURL(url); resolve(im); };
    im.onerror = () => { URL.revokeObjectURL(url); reject(new Error(t('Cette image est illisible'))); };
    im.src = url;
  });
  const side = Math.min(img.naturalWidth, img.naturalHeight);
  if (!side) throw new Error(t('Cette image est illisible'));
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const ctx = c.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, 256, 256);
  for (const q of [0.86, 0.72, 0.55]) {
    const data = c.toDataURL('image/jpeg', q);
    if (data.length < 90_000) return data;
  }
  return c.toDataURL('image/jpeg', 0.4);
}
async function uploadPhoto(image) {
  const r = await fetch('/api/auth/avatar', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ image }) });
  const d = await r.json().catch(() => ({}));
  if (r.status === 401) setUser(null);
  if (!r.ok) throw new Error(d.error || 'Erreur serveur');
  R.user.avatar = d.avatar;
  renderAccount(); render(); renderRanked(); renderLobby();
  setPhoto($('accAvatar'), d.avatar);
  $('avatarRemove').classList.toggle('hidden', !d.avatar);
  toast(d.avatar ? 'Photo enregistrée ✓' : 'Photo retirée');
}
async function pickPhoto(input) {
  const file = input.files?.[0];
  input.value = '';
  if (!file || !R.user) return;
  try { await uploadPhoto(await shrinkPhoto(file)); } catch (e) { toast(e.message); }
}
$('avatarFile').onchange = (e) => pickPhoto(e.target);
$('avatarRemove').onclick = () => uploadPhoto(null).catch((e) => toast(e.message));
// Section « Profil » des paramètres
function renderProfile() {
  const box = $('setProfile');
  if (!box) return;
  const u = R.user;
  box.innerHTML = u
    ? `<div class="avatar you xl" id="setAvatar">${esc(initial(u.username))}</div><div class="acc-photo-btns"><b translate="no">${esc(u.username)}</b><label class="ghost-btn file-btn">${u.avatar ? 'Changer la photo' : 'Choisir une photo'}<input type="file" accept="image/*" hidden id="setAvatarFile" /></label>${u.avatar ? '<button class="link" id="setAvatarRemove">Retirer la photo</button>' : ''}<small class="muted">Elle s'affiche à côté de ton nom pour tous les joueurs.</small></div>`
    : `<p>Connecte-toi pour mettre une photo de profil.</p><button class="ghost-btn" id="setLogin">Se connecter</button>`;
  if (u) {
    setPhoto($('setAvatar'), u.avatar);
    $('setAvatarFile').onchange = (e) => pickPhoto(e.target);
    if ($('setAvatarRemove')) $('setAvatarRemove').onclick = () => uploadPhoto(null).catch((e) => toast(e.message));
  } else $('setLogin').onclick = () => { $('settingsModal').classList.add('hidden'); openAuth('login'); };
}

$('logoutBtn').onclick = async () => {
  if (R.game) return toast('Termine ta partie classée avant de te déconnecter');
  if (R.queue) await rkApi('cancel').catch(() => {});
  await fetch('/api/auth/logout', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }).catch(() => {});
  $('accountModal').classList.add('hidden');
  setUser(null);
  toast('Déconnecté');
};

async function initAccount() {
  renderAccount();
  try { const d = await (await fetch('/api/auth/me')).json(); if (d.user) setUser(d.user); } catch {}
  refreshBoards();
}

// ---------- classé ----------
// Elo et bilan du joueur dans le jeu choisi (celui des échecs est sur le compte)
function myStats(game = G.current) {
  if (game === 'chess') return R.user;
  return (R.ratings[game] ||= { rating: 1200, peak: 1200, games: 0, wins: 0, draws: 0, losses: 0 });
}

async function rkApi(action, body = {}) {
  const r = await fetch('/api/ranked/' + action, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const d = await r.json().catch(() => ({}));
  if (r.status === 401) setUser(null);
  if (!r.ok) throw new Error(d.error || 'Erreur serveur');
  return d;
}

function connectRanked() {
  R.es?.close();
  const es = new EventSource('/api/ranked/stream');
  R.es = es;
  const on = (ev, fn) => es.addEventListener(ev, (e) => { if (R.es === es) fn(JSON.parse(e.data || '{}')); });
  on('hello', (d) => {
    R.user = d.me; R.ratings = d.ratings || {}; R.tcs = d.tcs; R.queue = d.queue;
    if (d.game) { startRanked(d.game, true); setMode('ranked'); }
    else if (d.queue && d.queue.game !== G.current) setGame(d.queue.game);
    else if (R.game) { R.game = null; }
    renderAccount(); renderRanked();
  });
  on('start', (g) => { startRanked(g); setMode('ranked'); });
  on('move', (d) => {
    if (R.game?.gameId !== d.gameId) return;
    R.clock = d.clock; R.clockAt = Date.now(); R.game.drawOffer = d.drawOffer;
    if (!sameMoves(d.moves)) {
      S.game = posFrom(d.moves);
      S.selected = null;
      if (S.game.turn() === S.color) navigator.vibrate?.(40);
    }
    render(); renderRanked();
  });
  on('draw', (d) => {
    if (R.game?.gameId !== d.gameId) return;
    const mine = R.game.color;
    if (d.drawOffer && d.drawOffer !== mine) toast('Ton adversaire propose la nulle');
    if (d.declined && R.game.drawOffer === mine) toast('Nulle refusée');
    R.game.drawOffer = d.drawOffer;
    renderRanked();
  });
  on('chat', (d) => chatAdd('r-' + d.gameId, d));
  on('opp-status', (d) => { R.oppOnline = d.online; $('rkOppAway').classList.toggle('hidden', d.online); render(); });
  on('end', finishRanked);
  on('logged-out', () => setUser(null));
}

function startRanked(g, resume = false) {
  if (g.game && g.game !== G.current) setGame(g.game);
  R.game = { gameId: g.gameId, game: g.game || 'chess', tc: g.tc, color: g.color, me: g.me, opp: g.opp, drawOffer: g.drawOffer };
  R.queue = null; R.clock = g.clock; R.clockAt = Date.now(); R.oppOnline = g.opp.online !== false;
  chatReset('r-' + g.gameId, g.chat);
  S.gid++;
  S.kind = g.game || 'chess';
  S.game = posFrom(g.moves);
  C4.resetAnimation(S.game);
  S.color = g.color; S.flipped = false; S.over = false; S.selected = null; S.busy = false;
  $('over').classList.add('hidden');
  $('rkOppAway').classList.toggle('hidden', R.oppOnline);
  say(resume ? `Reprise de ta partie classée contre ${g.opp.username}.` : `Partie classée ${g.tc} contre ${g.opp.username} (${g.opp.rating}). Tu joues ${sideName(g.color)}.`);
  if (!resume) { toast('Adversaire trouvé !'); play('start'); navigator.vibrate?.([60, 40, 60]); }
  render(); renderRanked();
  if (window.innerWidth <= 720) document.querySelector('.stage').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function finishRanked(d) {
  if (R.game?.gameId !== d.gameId) return;
  const color = R.game.color, opp = R.game.opp, stats = myStats(R.game.game);
  R.lastTc = R.game.tc;
  R.game = null;
  R.clock = d.clock; R.clockAt = Date.now();
  if (d.moves && !sameMoves(d.moves)) S.game = posFrom(d.moves);
  S.over = true;
  let title, text = `Par ${d.reason}.`;
  if (d.aborted) { title = 'Partie annulée'; text = `${d.reason[0].toUpperCase()}${d.reason.slice(1)}. Aucun point en jeu.`; }
  else if (d.result === '1/2-1/2') title = 'Nulle';
  else if ((d.result === '1-0') === (color === 'w')) title = 'Victoire 🏆';
  else { title = 'Défaite'; text = `${opp.username} gagne par ${d.reason}.`; }
  const r = d.ratings?.[color];
  const box = $('overRating');
  box.classList.toggle('hidden', !r);
  if (r) {
    const diff = r.after - r.before;
    box.innerHTML = `Elo <b>${r.after}</b> <span class="delta ${diff >= 0 ? 'up' : 'down'}">${diff >= 0 ? '+' : ''}${diff}</span>`;
    if (stats) {
      stats.rating = r.after; stats.peak = Math.max(stats.peak, r.after); stats.games++;
      if (title === 'Nulle') stats.draws++; else if (title === 'Défaite') stats.losses++; else stats.wins++;
    }
  }
  $('overTitle').textContent = title;
  $('overText').textContent = text;
  $('over').dataset.result = title === 'Victoire 🏆' ? 'win' : title === 'Défaite' ? 'loss' : 'draw';
  play($('over').dataset.result);
  $('overNew').textContent = 'Nouvelle partie';
  $('overAnalyze').classList.toggle('hidden', S.kind !== 'chess');
  rememberGame();
  say(title === 'Partie annulée' ? 'Partie annulée.' : `${title} · ${d.reason}.`);
  setTimeout(() => $('over').classList.remove('hidden'), 400);
  render(); renderRanked(); renderAccount(); refreshBoards();
}

async function rkQueue() {
  if (!R.user) return openAuth('login');
  const tc = R.tc, game = G.current;
  R.queue = { game, tc, since: Date.now() };
  chatReset(null);
  S.game = newPos(); S.over = false; S.color = 'w'; R.clock = null;
  say(`Recherche d'un adversaire en ${tc}…`);
  render(); renderRanked();
  try { await rkApi('queue', { game, tc }); } catch (e) { R.queue = null; toast(e.message); renderRanked(); }
}

async function refreshBoards() {
  const game = G.current;
  if (!isRanked(game)) { R.board = []; R.history = []; renderLearn(); return; }
  try { const b = await (await fetch('/api/ranked/leaderboard?game=' + game)).json(); if (game === G.current) R.board = b; } catch {}
  if (R.user) { try { const r = await fetch('/api/ranked/history?game=' + game); if (r.ok && game === G.current) R.history = await r.json(); } catch {} } else R.history = [];
  renderRanked();
  renderLearn();
}

function renderRanked() {
  const u = R.user;
  document.body.classList.toggle('ranked-lobby', S.mode === 'ranked' && !R.game);
  $('rkGuest').classList.toggle('hidden', !!u);
  $('rkLobby').classList.toggle('hidden', !u || !!R.game);
  $('rkGame').classList.toggle('hidden', !R.game);
  $('rkBoards').classList.toggle('hidden', !!R.game);
  if (u) {
    const st = myStats();
    $('rkRating').textContent = st.rating;
    $('rkW').textContent = st.wins; $('rkD').textContent = st.draws; $('rkL').textContent = st.losses;
  }
  const tcs = R.tcs?.[G.current] || GAMES[G.current].timeControls || {};
  if (!tcs[R.tc]) R.tc = GAMES[G.current].defaultTc;
  $('tcGrid').innerHTML = Object.entries(tcs).map(([k, v]) => `<button data-tc="${k}" class="${k === R.tc ? 'on' : ''}"><b>${k}</b><span>${v.name}</span></button>`).join('');
  $('rkPick').classList.toggle('hidden', !!R.queue);
  $('rkSearch').classList.toggle('hidden', !R.queue);
  if (R.game) {
    const g = R.game, oppCol = g.color === 'w' ? 'b' : 'w';
    $('rkTc').textContent = g.tc;
    $('rkOpp').textContent = `${g.opp.username} (${g.opp.rating})`;
    $('rkDrawIn').classList.toggle('hidden', g.drawOffer !== oppCol);
    $('rkDraw').disabled = g.drawOffer === g.color || S.game.history.length < 2;
    $('rkDraw').textContent = g.drawOffer === g.color ? 'Nulle proposée…' : '½ Proposer nulle';
  }
  $('leaderboard').innerHTML = R.board.length
    ? R.board.map((p, i) => `<li class="${u && p.id === u.id ? 'me' : ''}"><span class="pos">${i + 1}</span>${p.avatar && AVATAR_RE.test(p.avatar) ? `<i class="mini-av" style="background-image:url('${p.avatar}')"></i>` : ''}<span class="nm" translate="no">${esc(p.username)}</span><span class="el">${p.rating}</span></li>`).join('')
    : `<li class="empty">Aucune partie classée pour l'instant.</li>`;
  $('rkHistWrap').classList.toggle('hidden', !u);
  if (u) $('rkHistory').innerHTML = R.history.length ? R.history.map((g) => {
    const white = g.white_id === u.id;
    const score = g.result === '1/2-1/2' ? 'n' : (g.result === '1-0') === white ? 'v' : 'd';
    const diff = white ? g.white_after - g.white_before : g.black_after - g.black_before;
    return `<li><span class="res ${score}" data-i18n="lettre:${score.toUpperCase()}">${score.toUpperCase()}</span><span class="who"><span translate="no">${esc((white ? g.black_name : g.white_name) || '?')}</span> <span class="tc">· ${esc(g.time_control)} · ${esc(g.reason)}</span></span><span class="delta ${diff >= 0 ? 'up' : 'down'}">${diff >= 0 ? '+' : ''}${diff}</span></li>`;
  }).join('') : `<li class="empty">Pas encore de partie classée.</li>`;
}

$('tcGrid').onclick = (e) => {
  const b = e.target.closest('[data-tc]');
  if (!b) return;
  R.tc = b.dataset.tc;
  try { localStorage.setItem(tcKey(G.current), R.tc); } catch {}
  renderRanked();
};
$('rkPlay').onclick = rkQueue;
$('rkCancel').onclick = () => { R.queue = null; renderRanked(); say('Recherche annulée.'); rkApi('cancel').catch(() => {}); };
$('rkLogin').onclick = () => openAuth('login');
$('rkRegister').onclick = () => openAuth('register');
$('rkDraw').onclick = () => rkApi('draw').then(() => toast('Nulle proposée')).catch((e) => toast(e.message));
$('rkDrawYes').onclick = () => rkApi('draw').catch((e) => toast(e.message));
$('rkDrawNo').onclick = () => rkApi('decline').catch((e) => toast(e.message));
$('rkResign').onclick = () => {
  const b = $('rkResign');
  if (!R.game) return;
  if (b.classList.contains('armed')) { b.classList.remove('armed'); b.textContent = 'Abandonner'; return rkApi('resign').catch((e) => toast(e.message)); }
  b.classList.add('armed'); b.textContent = 'Confirmer ?';
  setTimeout(() => { b.classList.remove('armed'); b.textContent = 'Abandonner'; }, 2500);
};

// ---------- choix du jeu ----------
// Boutons de niveau de l'IA du jeu affiché
function renderLevels() {
  $('levels').innerHTML = aiLevels().map((l) => `<button data-l="${l.id}" title="${esc(l.name)}">${l.id}</button>`).join('');
  $('levels').style.setProperty('--n', aiLevels().length);
}
$('levels').onclick = (e) => { const b = e.target.closest('[data-l]'); if (b) setLevel(+b.dataset.l); };

// Noms des couleurs du jeu choisi (« Blancs / Noirs » ou « Rouge / Jaune ») et boutons propres au jeu
function renderGameLabels() {
  const g = GAMES[G.current];
  for (const c of ['w', 'b']) { const b = document.querySelector(`#colors [data-c="${c}"]`); if (b) b.lastChild.textContent = g.colors[c]; }
  $('copyPgn').title = G.current === 'chess' ? 'Copier PGN' : 'Copier les coups';
}

function setGame(id) {
  G.current = id;
  if (S.mode !== 'watch') S.kind = id;
  renderGameLabels();
  R.tc = loadTc(id);
  try { localStorage.setItem('arena-game', id); } catch {}
  document.body.dataset.game = id;
  renderGamePick();
  if (R.user) renderAccount();
}

function renderGamePick() {
  $('topGames').innerHTML = Object.values(GAMES).filter((g) => g.ready).map((g) => `<button data-game="${g.id}" class="${g.id === G.current ? 'on' : ''}" aria-pressed="${g.id === G.current}"><span aria-hidden="true">${g.icon}</span>${esc(g.name)}</button>`).join('');
  $('gamePick').innerHTML = Object.values(GAMES).map((g) => `<button data-game="${g.id}" class="${g.id === G.current ? 'on' : ''}${g.ready ? '' : ' soon'}" title="${esc(g.name)}${g.ready ? '' : ' (bientôt)'}" aria-pressed="${g.id === G.current}"><span class="gp-ico" aria-hidden="true">${g.icon}</span><span class="gp-t">${esc(g.name)}</span>${g.ready ? '' : '<small class="gp-soon">bientôt</small>'}</button>`).join('');
}

function selectGame(id) {
  if (id === G.current) return;
  if (!isGame(id)) return toast(`${GAMES[id]?.name || 'Ce jeu'} arrive bientôt !`);
  if (O.game) return toast('Partie en ligne en cours');
  if (R.game) return toast('Partie classée en cours');
  if (R.queue) { R.queue = null; rkApi('cancel').catch(() => {}); }
  setGame(id);
  if (S.mode === 'watch') return renderWatch(); // on continue de regarder la partie en cours
  const m = (S.mode === 'learn' && id !== 'chess') || (S.mode === 'ranked' && !isRanked(id)) ? 'ai' : S.mode; // « Apprendre » et « Classé » : échecs uniquement
  S.mode = null; // recharge le mode avec le nouveau jeu
  setMode(m);
  refreshBoards();
}
$('gamePick').onclick = $('topGames').onclick = (e) => { const b = e.target.closest('[data-game]'); if (b) selectGame(b.dataset.game); };

// ---------- paramètres ----------
initSettings();
onPref((k) => {
  if (k === 'pieces') { S.glyph = prefs.pieces === 'symboles'; render(); }
  if (k === 'view3d') setView3d(prefs.view3d);
  if (k === 'board' || k === 'noel') update3d();
});
$('view3dBtn').onclick = () => setPref('view3d', !prefs.view3d);
// Plein écran : vrai plein écran du navigateur quand c'est possible, sinon (iPhone) le plateau remplit la page
function setFullscreen(on) {
  document.body.classList.toggle('fs', on);
  const de = document.documentElement;
  if (on && !document.fullscreenElement) de.requestFullscreen?.().catch(() => {});
  if (!on && document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
}
$('fullBtn').onclick = () => setFullscreen(!document.body.classList.contains('fs'));
$('fsExit').onclick = () => setFullscreen(false);
document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement) document.body.classList.remove('fs'); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && document.body.classList.contains('fs')) setFullscreen(false); });
if (prefs.view3d) setView3d(true);
onLangChange(() => { renderLevels(); setLevel(S.level); });

// ---------- démarrage ----------
(async () => {
  try {
    S.levels = await (await fetch('/api/levels')).json();
  } catch { S.levels = [1, 2, 3, 4, 5].map((id) => ({ id, name: `Niveau ${id}`, desc: '' })); }

  setGame(G.current);
  // partie avec le coach gardée (rechargement de la page, appli fermée)
  try { const c = JSON.parse(localStorage.getItem('arena-coach')); if (c?.moves) Object.assign(L, { coach: true, coachMoves: c.moves, coachColor: c.color || 'w', level: c.level || L.level }); } catch {}
  loadAI();
  const sess = (() => { try { return JSON.parse(sessionStorage.getItem('chess-online')); } catch { return null; } })();
  if (sess?.token) { O.token = sess.token; O.me = { name: sess.name, account: sess.account }; connect(); if (sess.mode === 'online') setMode('online'); }
  const joined = sess?.token ? Promise.resolve() : presenceJoin(); // tout visiteur est présent : on peut l'inviter
  const invCode = new URLSearchParams(location.search).get('invite');
  if (invCode) joined.then(() => openInviteLink(invCode));
  renderLobby();
  refreshGames();
  const toWatch = new URLSearchParams(location.search).get('regarder');
  if (toWatch && !O.game) { setMode('watch'); watchGame(toWatch); }
  else if (!sess?.token || sess.mode !== 'online') { // on revient dans le mode où on était
    const last = (() => { try { return localStorage.getItem('arena-mode'); } catch { return null; } })();
    if (last === 'local' || last === 'watch' || (last === 'learn' && G.current === 'chess')) setMode(last);
  }

  initAccount();
})();
