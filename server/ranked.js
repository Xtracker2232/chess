// Mode classé : file d'attente par jeu + cadence, pendule gérée par le serveur, Elo enregistré en base.
import { randomBytes } from 'node:crypto';
import { GAMES, createGame, isRanked, DEFAULT_GAME } from '../public/games/index.js';
import { store } from './db.js';
import { requireUser, currentUser } from './auth.js';
import { watchRanked, onChat, postChat, chatHistory, chatOpen } from './watch.js';

// Cadences de chaque jeu (définies dans le registre des jeux)
const tcsOf = (game) => GAMES[game].timeControls;
const FIRST_MOVE_MS = 30_000; // délai pour jouer son premier coup, sinon la partie est annulée

const conns = new Map(); // userId -> Set<res>
const queue = new Map(); // userId -> { user, game, tc, rating, since }
const games = new Map(); // gameId -> partie
const userGame = new Map(); // userId -> gameId
const lastGame = new Map(); // userId -> { id, game, color } dernière partie (discussion d'après-partie)
const ended = new Map(); // gameId -> joueurs d'une partie finie

const rid = () => randomBytes(8).toString('base64url');
const fail = (status, error) => Object.assign(new Error(error), { status });
const other = (c) => (c === 'w' ? 'b' : 'w');

function emit(userId, event, data) {
  const set = conns.get(userId);
  if (!set) return;
  const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of set) try { res.write(msg); } catch {}
}
const online = (userId) => (conns.get(userId)?.size || 0) > 0;

// ---------- pendule ----------
const clockRunning = (g) => g.pos.history.length >= 2;
function clockView(g) {
  const now = Date.now();
  const turn = g.pos.turn();
  const left = { ...g.clock };
  if (clockRunning(g) && !g.over) left[turn] = Math.max(0, left[turn] - (now - g.turnStart));
  return { w: left.w, b: left.b, turn, running: clockRunning(g) && !g.over, firstMoveMs: clockRunning(g) ? null : Math.max(0, FIRST_MOVE_MS - (now - g.turnStart)) };
}

function view(g, userId) {
  const color = g.players.w.id === userId ? 'w' : 'b';
  return {
    gameId: g.id, game: g.game, tc: g.tc, color,
    me: g.players[color], opp: { ...g.players[other(color)], online: online(g.players[other(color)].id) },
    moves: g.pos.history, clock: clockView(g), drawOffer: g.drawOffer, chat: chatHistory('r-' + g.id),
  };
}

function schedule(g) {
  clearTimeout(g.timer);
  if (g.over) return;
  const turn = g.pos.turn();
  if (!clockRunning(g)) {
    g.timer = setTimeout(() => endGame(g, null, `${GAMES[g.game].side[turn]} n'ont pas joué leur premier coup`, true), Math.max(0, FIRST_MOVE_MS - (Date.now() - g.turnStart)));
  } else {
    g.timer = setTimeout(() => flag(g), Math.max(0, g.clock[turn] - (Date.now() - g.turnStart)) + 20);
  }
}

function flag(g) {
  if (g.over) return;
  const turn = g.pos.turn();
  const left = g.clock[turn] - (Date.now() - g.turnStart);
  if (left > 0) return schedule(g); // réveil un peu en avance
  g.clock[turn] = 0;
  if (g.pos.canWin?.(other(turn)) ?? true) endGame(g, turn === 'w' ? '0-1' : '1-0', 'temps écoulé');
  else endGame(g, '1/2-1/2', 'temps écoulé, matériel insuffisant');
}

// e = entrée de la file : l'Elo affiché est celui du jeu de la partie
function publicPlayer(e) { return { id: e.user.id, username: e.user.username, rating: e.rating, avatar: e.user.avatar || null }; }

function startGame(a, b) {
  const { game, tc } = a;
  const whiteFirst = Math.random() < 0.5;
  const [w, bl] = whiteFirst ? [a, b] : [b, a];
  const T = tcsOf(game)[tc];
  const g = {
    id: rid(), game, tc, pos: createGame(game), players: { w: publicPlayer(w), b: publicPlayer(bl) },
    clock: { w: T.base, b: T.base }, turnStart: Date.now(), startedAt: new Date(), drawOffer: null, over: false, timer: null,
  };
  games.set(g.id, g);
  for (const { user: u } of [w, bl]) { queue.delete(u.id); userGame.set(u.id, g.id); emit(u.id, 'start', view(g, u.id)); }
  schedule(g);
  watchRanked.start(g, clockView(g));
  console.log(`classé ${game} ${tc} : ${w.user.username} (${w.rating}) contre ${bl.user.username} (${bl.rating})`);
}

async function endGame(g, result, reason, aborted = false) {
  if (g.over) return;
  g.over = true;
  clearTimeout(g.timer);
  for (const c of ['w', 'b']) { userGame.delete(g.players[c].id); lastGame.set(g.players[c].id, { id: g.id, game: g.game, color: c }); }
  ended.set(g.id, g.players);
  setTimeout(() => ended.delete(g.id), 120_000).unref();
  games.delete(g.id);
  let ratings = null;
  if (!aborted) {
    try {
      ratings = await store.recordGame({ id: g.id, game: g.game, whiteId: g.players.w.id, blackId: g.players.b.id, tc: g.tc, moves: g.pos.history, result, reason, startedAt: g.startedAt });
    } catch (e) { console.error('Enregistrement de la partie classée impossible :', e.message); }
  }
  const data = { gameId: g.id, game: g.game, result, reason, aborted, ratings, clock: clockView(g), moves: g.pos.history };
  for (const c of ['w', 'b']) emit(g.players[c].id, 'end', data);
  watchRanked.end(g, result, aborted ? `partie annulée (${reason})` : reason, clockView(g));
}

// ---------- appariement ----------
function tryMatch() {
  const now = Date.now();
  const entries = [...queue.values()].sort((x, y) => x.since - y.since);
  const window = (e) => Math.min(1000, 100 + 25 * ((now - e.since) / 1000));
  const used = new Set();
  for (const a of entries) {
    if (used.has(a.user.id)) continue;
    let best = null;
    for (const b of entries) {
      if (b === a || used.has(b.user.id) || b.game !== a.game || b.tc !== a.tc) continue;
      const d = Math.abs(a.rating - b.rating);
      if (d <= window(a) && d <= window(b) && (!best || d < best.d)) best = { b, d };
    }
    if (best) { used.add(a.user.id); used.add(best.b.user.id); startGame(a, best.b); }
  }
}
setInterval(tryMatch, 2000).unref();

// Pings pour garder les flux ouverts derrière le proxy Railway
setInterval(() => { for (const set of conns.values()) for (const res of set) try { res.write(': ping\n\n'); } catch {} }, 20_000).unref();

// ---------- API ----------
export async function handleRanked(req, res, url, readBody, send) {
  if (!url.pathname.startsWith('/api/ranked/')) return false;
  const action = url.pathname.slice('/api/ranked/'.length);

  const qGame = url.searchParams.get('game') || DEFAULT_GAME;
  if ((action === 'leaderboard' || action === 'history') && !isRanked(qGame)) throw fail(400, 'Pas de mode classé pour ce jeu');
  if (action === 'leaderboard' && req.method === 'GET') {
    send(res, 200, await store.leaderboard(20, qGame));
    return true;
  }
  if (action === 'history' && req.method === 'GET') {
    const u = await requireUser(req);
    send(res, 200, await store.recentGames(u.id, 8, qGame));
    return true;
  }

  if (action === 'stream' && req.method === 'GET') {
    const u = await currentUser(req);
    res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache, no-transform', connection: 'keep-alive', 'x-accel-buffering': 'no' });
    if (!u) { res.write('retry: 3600000\n'); res.end('event: logged-out\ndata: {}\n\n'); return true; }
    if (!conns.has(u.id)) conns.set(u.id, new Set());
    conns.get(u.id).add(res);
    const g = games.get(userGame.get(u.id));
    const q = queue.get(u.id);
    const ratings = await store.ratings(u.id).catch(() => ({}));
    const tcs = Object.fromEntries(Object.keys(GAMES).filter(isRanked).map((id) => [id, tcsOf(id)]));
    res.write(`event: hello\ndata: ${JSON.stringify({ me: u, ratings, tcs, queue: q ? { game: q.game, tc: q.tc, since: q.since } : null, game: g ? view(g, u.id) : null })}\n\n`);
    if (g) emit(g.players[g.players.w.id === u.id ? 'b' : 'w'].id, 'opp-status', { online: true });
    req.on('close', () => {
      const set = conns.get(u.id);
      set?.delete(res);
      if (set && !set.size) {
        conns.delete(u.id);
        queue.delete(u.id); // plus personne derrière l'écran : on quitte la file
        const g2 = games.get(userGame.get(u.id));
        if (g2) emit(g2.players[g2.players.w.id === u.id ? 'b' : 'w'].id, 'opp-status', { online: false });
      }
    });
    return true;
  }

  if (req.method !== 'POST') { send(res, 405, { error: 'Méthode non autorisée' }); return true; }
  const u = await requireUser(req);
  const body = await readBody(req);

  if (action === 'queue') {
    const game = body.game == null ? DEFAULT_GAME : String(body.game);
    if (!isRanked(game)) throw fail(400, 'Pas de mode classé pour ce jeu');
    const tc = String(body.tc);
    if (!tcsOf(game)[tc]) throw fail(400, 'Cadence inconnue');
    if (userGame.has(u.id)) throw fail(409, 'Tu as déjà une partie en cours');
    const rating = game === 'chess' ? u.rating : (await store.ratings(u.id))[game]?.rating ?? 1200;
    queue.set(u.id, { user: u, game, tc, rating, since: Date.now() });
    tryMatch();
    send(res, 200, { ok: true, queued: queue.has(u.id) ? tc : null });
    return true;
  }
  if (action === 'cancel') { queue.delete(u.id); send(res, 200, { ok: true }); return true; }

  if (action === 'chat') {
    const cur = games.get(userGame.get(u.id));
    const ref = cur ? { id: cur.id, game: cur.game, color: cur.players.w.id === u.id ? 'w' : 'b' } : lastGame.get(u.id);
    if (!ref || !chatOpen('r-' + ref.id)) throw fail(409, 'Aucune partie en cours');
    postChat('r-' + ref.id, GAMES[ref.game].tags[ref.color], u.username, body.text, 'u' + u.id);
    send(res, 200, { ok: true });
    return true;
  }

  const g = games.get(userGame.get(u.id));
  if (!g) throw fail(409, 'Aucune partie classée en cours');
  const color = g.players.w.id === u.id ? 'w' : 'b';
  const oppId = g.players[other(color)].id;

  if (action === 'move') {
    if (g.pos.turn() !== color) throw fail(409, "Ce n'est pas ton tour");
    const now = Date.now();
    const running = clockRunning(g);
    if (running) {
      const left = g.clock[color] - (now - g.turnStart);
      if (left <= 0) { flag(g); throw fail(409, 'Temps écoulé'); }
    }
    const mv = g.pos.move(String(body.move ?? body.uci ?? ''));
    if (!mv) throw fail(400, 'Coup illégal');
    if (running) g.clock[color] = g.clock[color] - (now - g.turnStart) + tcsOf(g.game)[g.tc].inc;
    g.turnStart = now;
    if (g.drawOffer === other(color)) g.drawOffer = null; // jouer un coup refuse la nulle proposée
    const clock = clockView(g);
    const moves = g.pos.history;
    for (const id of [u.id, oppId]) emit(id, 'move', { gameId: g.id, moves, clock, drawOffer: g.drawOffer });
    watchRanked.move(g, clock);
    const r = g.pos.result();
    if (r.over) await endGame(g, r.winner === 'w' ? '1-0' : r.winner === 'b' ? '0-1' : '1/2-1/2', r.reason);
    else schedule(g);
    send(res, 200, { ok: true });
    return true;
  }

  if (action === 'resign') {
    if (g.pos.history.length < 2) await endGame(g, null, 'annulée par un joueur', true);
    else await endGame(g, color === 'w' ? '0-1' : '1-0', 'abandon');
    send(res, 200, { ok: true });
    return true;
  }

  if (action === 'draw') {
    if (g.drawOffer === other(color)) { await endGame(g, '1/2-1/2', 'nulle acceptée'); }
    else if (g.drawOffer !== color) { g.drawOffer = color; for (const id of [u.id, oppId]) emit(id, 'draw', { gameId: g.id, drawOffer: color }); }
    send(res, 200, { ok: true });
    return true;
  }

  if (action === 'decline') {
    if (g.drawOffer === other(color)) { g.drawOffer = null; for (const id of [u.id, oppId]) emit(id, 'draw', { gameId: g.id, drawOffer: null, declined: true }); }
    send(res, 200, { ok: true });
    return true;
  }

  send(res, 404, { error: 'Action inconnue' });
  return true;
}

onChat('ranked', (gameId, msg) => {
  const pl = games.get(gameId)?.players || ended.get(gameId);
  if (pl) for (const c of ['w', 'b']) emit(pl[c].id, 'chat', { gameId, ...msg });
});

export const rankedStats = () => ({ playing: games.size * 2, queued: queue.size });
