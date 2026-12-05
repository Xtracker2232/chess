// Mode spectateur : liste des parties en cours (en ligne et contre l'IA) et diffusion en direct (SSE).
// Tout est en mémoire, comme le mode en ligne.
import { randomBytes } from 'node:crypto';
import { GAMES, createGame, isGame, DEFAULT_GAME } from '../public/games/index.js';
import { LEVELS } from './ai.js';
import { currentUser } from './auth.js';

let onlineName = () => null; // fourni par online.js (pseudo d'un joueur en ligne d'après son jeton)
export const setOnlineNameResolver = (fn) => { onlineName = fn; };

const games = new Map(); // id -> { id, game, kind, white, black, level, moves, comment, over, result, updatedAt, viewers:Set<res>, secret? }
const KEEP_FINISHED_MS = 90_000; // une partie terminée reste visible 1 min 30
const AI_IDLE_MS = 10 * 60_000; // une partie contre l'IA sans coup depuis 10 min disparaît
const MAX_AI_GAMES = 300;
const ID_RE = /^[A-Za-z0-9_-]{12,40}$/;
const NAME_RE = /^[\p{L}\p{N}_\-. ]{2,16}$/u;

let onViewers = () => {}; // rappel pour prévenir les joueurs en ligne du nombre de spectateurs
export const setViewersListener = (fn) => { onViewers = fn; };

function snapshot(g) {
  return {
    id: g.id, game: g.game || DEFAULT_GAME, kind: g.kind, white: g.white, black: g.black,
    avatars: { w: g.avatars?.w || null, b: g.avatars?.b || null }, // photos de profil des joueurs (comptes)
    level: g.level ? { id: g.level, name: g.levelName } : null,
    moves: g.moves, comment: g.comment || '', over: g.over, result: g.result, viewers: g.viewers.size,
    tc: g.tc || null, clock: g.clock ? { ...g.clock, age: Date.now() - g.clockAt } : null,
  };
}

function push(g, event = 'state', data = snapshot(g)) {
  const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of g.viewers) try { res.write(msg); } catch {}
}

function scheduleRemoval(g) {
  clearTimeout(g.removeTimer);
  g.removeTimer = setTimeout(() => {
    push(g, 'gone', { id: g.id });
    for (const res of g.viewers) try { res.end(); } catch {}
    games.delete(g.id);
    chats.delete(g.id);
  }, KEEP_FINISHED_MS);
  g.removeTimer.unref?.();
}

function upsert(id, data) {
  let g = games.get(id);
  if (!g) { g = { id, viewers: new Set(), moves: [], over: false, result: null }; games.set(id, g); }
  Object.assign(g, data, { updatedAt: Date.now() });
  if (g.over) scheduleRemoval(g);
  push(g);
  return g;
}

// ----- parties en ligne (appelé par online.js) -----
export const watchOnline = {
  start: (g, whiteName, blackName, avatars = {}) => upsert('o-' + g.id, { game: g.game, kind: 'online', white: whiteName, black: blackName, avatars, moves: [] }),
  move: (g) => games.has('o-' + g.id) && upsert('o-' + g.id, { moves: g.pos.history }),
  end: (g, winner, reason) => games.has('o-' + g.id) && upsert('o-' + g.id, { over: true, result: { winner, reason } }),
};
// ----- parties classées (appelé par ranked.js) -----
const rname = (p) => `${p.username} (${p.rating})`;
const rres = (r) => (r === '1-0' ? 'w' : r === '0-1' ? 'b' : null);
export const watchRanked = {
  start: (g, clock) => upsert('r-' + g.id, { game: g.game, kind: 'ranked', tc: g.tc, white: rname(g.players.w), black: rname(g.players.b), avatars: { w: g.players.w.avatar || null, b: g.players.b.avatar || null }, moves: [], clock, clockAt: Date.now() }),
  move: (g, clock) => games.has('r-' + g.id) && upsert('r-' + g.id, { moves: g.pos.history, clock, clockAt: Date.now() }),
  end: (g, result, reason, clock) => games.has('r-' + g.id) && upsert('r-' + g.id, { over: true, result: { winner: rres(result), reason }, clock, clockAt: Date.now() }),
};

export const viewersOf = (onlineGameId) => games.get('o-' + onlineGameId)?.viewers.size || 0;

// Nettoyage des parties contre l'IA abandonnées
setInterval(() => {
  const now = Date.now();
  for (const g of games.values()) if (g.kind === 'ai' && !g.over && now - g.updatedAt > AI_IDLE_MS) { g.over = true; g.result = { winner: null, reason: 'partie abandonnée' }; push(g); scheduleRemoval(g); }
}, 60_000).unref();

// Ping pour garder les flux ouverts derrière le proxy Railway
setInterval(() => { for (const g of games.values()) for (const res of g.viewers) try { res.write(': ping\n\n'); } catch {} }, 20_000).unref();

const fail = (status, error) => Object.assign(new Error(error), { status });
// Niveaux de l'IA de chaque jeu (pour l'étiquette « IA · niveau »)
const aiLevels = (game) => (game === 'chess' ? LEVELS : Object.fromEntries((GAMES[game].levels || []).map((l) => [l.id, l])));

// ----- discussion de partie -----
const chats = new Map(); // watchId -> [{ tag, name, text, at }]
const chatHooks = {}; // 'online' | 'ranked' -> fn(gameId, msg) pour prévenir les joueurs
const lastPost = new Map(); // anti-spam : clé expéditeur -> date du dernier message
export const onChat = (kind, fn) => { chatHooks[kind] = fn; };
export const chatHistory = (wid) => chats.get(wid) || [];
export const chatOpen = (wid) => games.has(wid);

export function postChat(wid, tag, name, text, senderKey) {
  if (!games.has(wid)) throw fail(404, 'Cette partie est terminée');
  const clean = String(text || '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200);
  if (!clean) throw fail(400, 'Message vide');
  const now = Date.now();
  if (now - (lastPost.get(senderKey) || 0) < 700) throw fail(429, 'Doucement, un message à la fois');
  lastPost.set(senderKey, now);
  const msg = { tag, name: String(name).slice(0, 30), text: clean, at: now };
  const list = chats.get(wid) || [];
  list.push(msg);
  if (list.length > 60) list.shift();
  chats.set(wid, list);
  push(games.get(wid), 'chat', { id: wid, ...msg });
  const kind = wid[0] === 'o' ? 'online' : wid[0] === 'r' ? 'ranked' : null;
  if (kind) chatHooks[kind]?.(wid.slice(2), msg);
  return msg;
}
setInterval(() => { const t = Date.now() - 60_000; for (const [k, v] of lastPost) if (v < t) lastPost.delete(k); }, 60_000).unref();

export async function handleWatch(req, res, url, readBody, send) {
  const path = url.pathname;
  if (!path.startsWith('/api/watch/')) return false;
  const action = path.slice('/api/watch/'.length);

  // Liste des parties
  if (action === 'games' && req.method === 'GET') {
    const list = [...games.values()]
      .filter((g) => !g.over && (g.moves.length > 0 || g.kind !== 'ai')) // une partie finie quitte la liste
      .sort((a, b) => (a.over - b.over) || (b.viewers.size - a.viewers.size) || (b.updatedAt - a.updatedAt))
      .slice(0, 60)
      .map((g) => { const s = snapshot(g); delete s.comment; s.moveCount = s.moves.length; s.lastMove = s.moves.at(-1) || null; delete s.moves; return s; });
    send(res, 200, list);
    return true;
  }

  // Flux en direct d'une partie
  if (action === 'stream' && req.method === 'GET') {
    const g = games.get(url.searchParams.get('id') || '');
    res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache, no-transform', connection: 'keep-alive', 'x-accel-buffering': 'no' });
    if (!g) { res.write('retry: 3600000\n'); res.end('event: gone\ndata: {}\n\n'); return true; }
    g.viewers.add(res);
    res.write(`event: chat-history\ndata: ${JSON.stringify({ id: g.id, messages: chatHistory(g.id) })}\n\n`);
    push(g); // tout le monde reçoit le nouveau nombre de spectateurs
    if (g.kind === 'online') onViewers(g.id.slice(2), g.viewers.size);
    req.on('close', () => {
      g.viewers.delete(res);
      push(g);
      if (g.kind === 'online') onViewers(g.id.slice(2), g.viewers.size);
    });
    return true;
  }

  // Message d'un spectateur
  if (action === 'chat' && req.method === 'POST') {
    const b = await readBody(req);
    const id = String(b.id || '');
    const user = await currentUser(req).catch(() => null);
    const name = user?.username || onlineName(String(b.token || '')) || 'Invité';
    const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
    postChat(id, 'SPECTATEUR', name, b.text, user ? 'u' + user.id : 'ip' + ip);
    send(res, 200, { ok: true });
    return true;
  }

  // Une partie contre l'IA signale son état (après chaque coup, abandon, etc.)
  if (action === 'report' && req.method === 'POST') {
    const b = await readBody(req);
    const id = String(b.id || '');
    if (!ID_RE.test(id)) throw fail(400, 'id invalide');
    if (!Array.isArray(b.moves) || b.moves.length > 600) throw fail(400, 'moves invalide');
    const key = 'a-' + id;
    let g = games.get(key);
    const secret = String(b.secret || '');
    if (g && g.secret !== secret) throw fail(403, 'Interdit');
    if (!g && [...games.values()].filter((x) => x.kind === 'ai').length >= MAX_AI_GAMES) return send(res, 200, { viewers: 0 }), true;
    const game = b.game == null ? DEFAULT_GAME : String(b.game);
    if (!isGame(game)) throw fail(400, 'Jeu inconnu');
    if (g && g.game !== game) throw fail(400, 'Jeu différent');
    const pos = createGame(game);
    for (const u of b.moves) if (!pos.move(String(u))) throw fail(400, 'Coup illégal');
    const color = b.color === 'b' ? 'b' : 'w';
    const me = await currentUser(req).catch(() => null); // joueur connecté : son nom de compte et sa photo
    const name = me?.username || (NAME_RE.test(String(b.name || '').trim()) ? String(b.name).trim() : 'Invité');
    const levels = aiLevels(game);
    const level = levels[+b.level] ? +b.level : 2;
    const levelName = levels[level]?.name || '';
    const ai = levelName ? `IA · ${levelName}` : 'IA';
    const r = pos.result();
    let over = false, result = null;
    if (r.over) { over = true; result = { winner: r.winner, reason: r.reason }; }
    else if (b.resigned) { over = true; result = { winner: color === 'w' ? 'b' : 'w', reason: 'abandon' }; }
    if (g?.over && !over) { clearTimeout(g.removeTimer); } // « annuler » après la fin : la partie reprend
    g = upsert(key, {
      game, kind: 'ai', secret, level, levelName, white: color === 'w' ? name : ai, black: color === 'w' ? ai : name,
      avatars: { [color]: me?.avatar || null },
      moves: pos.history, comment: typeof b.comment === 'string' ? b.comment.slice(0, 300) : g?.comment || '', over, result,
    });
    send(res, 200, { viewers: g.viewers.size });
    return true;
  }

  send(res, 404, { error: 'Action inconnue' });
  return true;
}

export const newId = () => randomBytes(12).toString('base64url');
