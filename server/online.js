// Mode en ligne : joueurs et parties gardés en mémoire uniquement (aucune base de données).
// Tout est effacé au redémarrage du serveur. Communication : Server-Sent Events + POST.
import { randomBytes } from 'node:crypto';
import { GAMES, createGame, isGame, gameId } from '../public/games/index.js';
import { watchOnline, viewersOf, setViewersListener, onChat, postChat, chatHistory, chatOpen, setOnlineNameResolver } from './watch.js';
import { currentUser, setAvatarListener } from './auth.js';

const players = new Map(); // id -> joueur
const byToken = new Map(); // token -> joueur
const games = new Map(); // id -> partie
const ended = new Map(); // id -> joueurs d'une partie finie (pour la discussion d'après-partie)
const replaced = new Set(); // jetons remplacés par le même compte ouvert ailleurs (autre onglet)
const links = new Map(); // code d'un lien d'invitation -> { owner, game }
const MODES = new Set(['ai', 'local', 'online', 'ranked', 'learn', 'watch']);
const GRACE_MS = 25_000; // délai avant de considérer un joueur déconnecté comme parti
const NAME_RE = /^[\p{L}\p{N}_\-. ]{2,16}$/u;

const nameTaken = (name, except) => [...players.values()].some((p) => p !== except && p.name.toLowerCase() === name.toLowerCase());
const rid = (n = 9) => randomBytes(n).toString('base64url');

function emit(p, event, data) {
  if (!p?.res) return;
  try { p.res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); } catch {}
}

// Tout le monde sur le site est dans la liste (pas seulement dans l'onglet « En ligne ») : on peut inviter n'importe qui.
const publicList = () => [...players.values()].map((p) => ({ id: p.id, name: p.name, game: p.game, mode: p.mode, status: p.gameId || p.busy ? 'playing' : 'idle', away: !p.res, avatar: p.avatar, account: p.userId != null }));
let listTimer = null;
function broadcastPlayers() { // regroupe les mises à jour rapprochées
  if (listTimer) return;
  listTimer = setTimeout(() => { listTimer = null; const list = publicList(); for (const p of players.values()) emit(p, 'players', list); }, 120);
}

function gameView(g, p) {
  const color = g.white === p.id ? 'w' : 'b';
  const opp = players.get(color === 'w' ? g.black : g.white);
  return { gameId: g.id, game: g.game, color, opp: { id: opp?.id, name: opp?.name || '?', avatar: opp?.avatar || null }, moves: g.pos.history, viewers: viewersOf(g.id), chat: chatHistory('o-' + g.id) };
}

function endGame(g, winner, reason) {
  if (g.over) return;
  g.over = true;
  watchOnline.end(g, winner, reason);
  ended.set(g.id, { white: g.white, black: g.black });
  setTimeout(() => ended.delete(g.id), 120_000).unref();
  for (const id of [g.white, g.black]) { const p = players.get(id); if (p) p.lastGame = { id: g.id, game: g.game, color: id === g.white ? 'w' : 'b' }; }
  for (const id of [g.white, g.black]) {
    const p = players.get(id);
    if (p) { p.gameId = null; emit(p, 'end', { gameId: g.id, winner, reason }); }
  }
  games.delete(g.id);
  broadcastPlayers();
}

// Nouvelle photo de profil : mise à jour tout de suite pour l'adversaire et la liste des joueurs
setAvatarListener((userId, avatar) => {
  for (const p of players.values()) {
    if (p.userId !== userId) continue;
    p.avatar = avatar; // la liste des joueurs (envoyée à tous) porte la nouvelle photo
  }
  broadcastPlayers();
});

function removePlayer(p, reason = 'déconnexion') {
  if (!players.has(p.id)) return;
  const g = p.gameId && games.get(p.gameId);
  if (g) endGame(g, g.white === p.id ? 'b' : 'w', reason);
  try { p.res?.end(); } catch {}
  if (reason === 'reconnexion') { replaced.add(p.token); setTimeout(() => replaced.delete(p.token), 600_000).unref(); }
  players.delete(p.id);
  byToken.delete(p.token);
  for (const o of players.values()) if (o.incoming.delete(p.id)) emit(o, 'challenge-cancel', { from: p.id });
  if (p.link) links.delete(p.link);
  broadcastPlayers();
}

// Annule tous les défis reçus et envoyés par `p` (il change de jeu ou commence une partie)
function clearChallenges(p) {
  for (const id of p.incoming.keys()) emit(players.get(id), 'declined', { by: p.id, name: p.name, busy: true });
  p.incoming.clear();
  for (const o of players.values()) if (o.incoming.delete(p.id)) emit(o, 'challenge-cancel', { from: p.id });
}

const inviteOf = (from, game) => from && { from: from.id, name: from.name, avatar: from.avatar, game };

// Lance une partie entre deux joueurs (invitation acceptée ou lien d'invitation)
function startOnline(a, b, game) {
  if (a.gameId || b.gameId) throw fail(409, 'Un des joueurs est déjà en partie');
  if (!isGame(game)) throw fail(400, 'Jeu inconnu');
  const whiteFirst = Math.random() < 0.5;
  const g = { id: rid(6), game, white: whiteFirst ? a.id : b.id, black: whiteFirst ? b.id : a.id, pos: createGame(game), over: false };
  games.set(g.id, g);
  watchOnline.start(g, players.get(g.white).name, players.get(g.black).name, { w: players.get(g.white).avatar, b: players.get(g.black).avatar });
  for (const x of [a, b]) {
    x.gameId = g.id; x.game = game; x.busy = false;
    clearChallenges(x);
    emit(x, 'start', gameView(g, x));
  }
  broadcastPlayers();
}

const fail = (status, error) => Object.assign(new Error(error), { status });
function auth(body) {
  const p = byToken.get(String(body.token || ''));
  if (!p) throw fail(401, 'Session expirée');
  return p;
}

// Battement régulier pour garder les connexions ouvertes derrière le proxy Railway
setInterval(() => { for (const p of players.values()) if (p.res) try { p.res.write(': ping\n\n'); } catch {} }, 20_000).unref();

export async function handleOnline(req, res, url, readBody, send) {
  const path = url.pathname;
  if (!path.startsWith('/api/online/')) return false;
  const action = path.slice('/api/online/'.length);

  // ----- lien d'invitation : qui invite, à quel jeu (lecture publique) -----
  const lk = /^invite\/([\w-]{4,20})$/.exec(action);
  if (lk && req.method === 'GET') {
    const l = links.get(lk[1]), owner = l && players.get(l.owner);
    if (!owner) send(res, 404, { error: "Cette invitation n'est plus valable" });
    else send(res, 200, { name: owner.name, avatar: owner.avatar, game: l.game, playing: !!owner.gameId });
    return true;
  }

  // ----- flux d'événements -----
  if (action === 'stream' && req.method === 'GET') {
    const p = byToken.get(url.searchParams.get('token') || '');
    res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache, no-transform', connection: 'keep-alive', 'x-accel-buffering': 'no' });
    if (!p) { // jeton inconnu : serveur redémarré (expired) ou même compte ouvert ailleurs (replaced)
      const tk = url.searchParams.get('token') || '';
      res.write('retry: 3600000\n'); res.end(`event: ${replaced.has(tk) ? 'replaced' : 'expired'}\ndata: {}\n\n`); return true;
    }
    if (p.res && p.res !== res) try { p.res.end(); } catch {}
    p.res = res;
    clearTimeout(p.leaveTimer);
    const g = p.gameId && games.get(p.gameId);
    emit(p, 'hello', { me: { id: p.id, name: p.name, avatar: p.avatar }, players: publicList(), game: g ? gameView(g, p) : null, incoming: [...p.incoming].map(([id, game]) => inviteOf(players.get(id), game)).filter(Boolean) });
    if (g) emit(players.get(g.white === p.id ? g.black : g.white), 'opp-status', { away: false });
    broadcastPlayers();
    req.on('close', () => {
      if (p.res !== res) return;
      p.res = null;
      const g2 = p.gameId && games.get(p.gameId);
      if (g2) emit(players.get(g2.white === p.id ? g2.black : g2.white), 'opp-status', { away: true });
      broadcastPlayers();
      p.leaveTimer = setTimeout(() => { if (!p.res) removePlayer(p); }, GRACE_MS);
    });
    return true;
  }

  if (req.method !== 'POST') { send(res, 405, { error: 'Méthode non autorisée' }); return true; }
  const body = await readBody(req);

  if (action === 'join') {
    // Connecté avec un compte : on joue sous le nom du compte (avec sa photo), sans demander de pseudo
    const user = await currentUser(req).catch(() => null);
    let name = user ? user.username : String(body.name || '').trim().replace(/\s+/g, ' ');
    if (!user && !NAME_RE.test(name)) {
      if (!body.auto) throw fail(400, 'Pseudo : 2 à 16 caractères (lettres, chiffres, _ - .)');
      name = 'Joueur' + Math.floor(1000 + Math.random() * 9000);
    }
    // arrivée automatique sur le site : si le pseudo est pris, on ajoute des chiffres
    if (!user && body.auto) for (let i = 0; i < 20 && nameTaken(name); i++) name = name.replace(/\d*$/, '').slice(0, 12) + Math.floor(10 + Math.random() * 9990);
    if (user) { // le même compte déjà là (autre onglet, ancienne session) : on garde sa partie en cours, sinon on le remplace
      const old = [...players.values()].find((p) => p.userId === user.id);
      if (old?.gameId) throw fail(409, 'Ce compte joue déjà une partie en ligne (autre onglet ?)');
      if (old) removePlayer(old, 'reconnexion');
    }
    if (nameTaken(name)) throw fail(409, user ? 'Ce nom est déjà utilisé par un invité en ligne, réessaie dans un instant' : 'Pseudo déjà pris');
    if (players.size >= 500) throw fail(503, 'Trop de joueurs connectés');
    const p = { id: rid(6), token: rid(18), name, game: gameId(body.game), mode: MODES.has(body.mode) ? body.mode : 'ai', busy: false, res: null, gameId: null, incoming: new Map(), avatar: user?.avatar || null, userId: user?.id ?? null };
    players.set(p.id, p);
    byToken.set(p.token, p);
    p.leaveTimer = setTimeout(() => { if (!p.res) removePlayer(p); }, GRACE_MS);
    broadcastPlayers();
    send(res, 200, { id: p.id, token: p.token, name: p.name, avatar: p.avatar, account: !!user });
    return true;
  }

  const p = auth(body);

  if (action === 'chat') {
    const cur = p.gameId && games.get(p.gameId);
    const ref = cur ? { id: cur.id, game: cur.game, color: cur.white === p.id ? 'w' : 'b' } : p.lastGame;
    if (!ref || !chatOpen('o-' + ref.id)) throw fail(409, 'Aucune partie en cours');
    postChat('o-' + ref.id, GAMES[ref.game].tags[ref.color], p.name, body.text, 'o' + p.id);
    send(res, 200, { ok: true });
    return true;
  }

  if (action === 'game') { // ce que fait le joueur sur le site : jeu choisi, onglet, partie classée en cours
    const game = String(body.game || p.game);
    if (!isGame(game)) throw fail(400, 'Jeu inconnu');
    if (p.gameId) { send(res, 200, { ok: true }); return true; }
    const mode = MODES.has(body.mode) ? body.mode : p.mode, busy = !!body.busy;
    if (p.game !== game || p.mode !== mode || p.busy !== busy) { p.game = game; p.mode = mode; p.busy = busy; broadcastPlayers(); }
    if (busy) clearChallenges(p);
    send(res, 200, { ok: true });
    return true;
  }

  if (action === 'rename') { // un invité (sans compte) change de pseudo
    if (p.userId != null) throw fail(400, 'Avec un compte, tu joues sous le nom du compte');
    const name = String(body.name || '').trim().replace(/\s+/g, ' ');
    if (!NAME_RE.test(name)) throw fail(400, 'Pseudo : 2 à 16 caractères (lettres, chiffres, _ - .)');
    if (nameTaken(name, p)) throw fail(409, 'Pseudo déjà pris');
    p.name = name;
    broadcastPlayers();
    send(res, 200, { name });
    return true;
  }

  if (action === 'link') { // lien d'invitation à envoyer à un ami (valable tant que l'on est sur le site)
    const game = isGame(String(body.game)) ? String(body.game) : p.game;
    if (!p.link) { p.link = rid(6); }
    links.set(p.link, { owner: p.id, game });
    send(res, 200, { code: p.link });
    return true;
  }

  if (action === 'accept-link') { // l'ami ouvre le lien et accepte : la partie commence tout de suite
    const l = links.get(String(body.code || '')), owner = l && players.get(l.owner);
    if (!owner) throw fail(404, "Cette invitation n'est plus valable");
    if (owner === p) throw fail(400, "C'est ton propre lien : envoie-le à un ami");
    if (owner.gameId || owner.busy) throw fail(409, `${owner.name} est déjà en partie, réessaie dans un moment`);
    startOnline(owner, p, l.game);
    send(res, 200, { ok: true });
    return true;
  }

  if (action === 'leave') { removePlayer(p, 'abandon'); send(res, 200, { ok: true }); return true; }

  if (action === 'challenge') {
    const to = players.get(String(body.to));
    if (!to || to === p) throw fail(404, 'Joueur introuvable');
    if (p.gameId) throw fail(409, 'Tu es déjà en partie');
    if (to.gameId || to.busy) throw fail(409, `${to.name} est déjà en partie`);
    const game = isGame(String(body.game)) ? String(body.game) : p.game; // on invite à n'importe quel jeu
    if (to.incoming.get(p.id) !== game) { to.incoming.set(p.id, game); emit(to, 'challenge', inviteOf(p, game)); }
    send(res, 200, { ok: true });
    return true;
  }

  if (action === 'cancel') {
    const to = players.get(String(body.to));
    if (to?.incoming.delete(p.id)) emit(to, 'challenge-cancel', { from: p.id });
    send(res, 200, { ok: true });
    return true;
  }

  if (action === 'respond') {
    const from = players.get(String(body.from));
    const game = p.incoming.get(String(body.from));
    p.incoming.delete(String(body.from));
    if (!from || !game) throw fail(404, 'Invitation expirée');
    if (!body.accept) { emit(from, 'declined', { by: p.id, name: p.name }); send(res, 200, { ok: true }); return true; }
    if (from.busy) throw fail(409, `${from.name} est en partie classée`);
    startOnline(from, p, game);
    send(res, 200, { ok: true });
    return true;
  }

  const g = p.gameId && games.get(p.gameId);
  if (!g) throw fail(409, 'Aucune partie en cours');
  const color = g.white === p.id ? 'w' : 'b';
  const opp = players.get(color === 'w' ? g.black : g.white);

  if (action === 'move') {
    if (g.pos.turn() !== color) throw fail(409, "Ce n'est pas ton tour");
    if (!g.pos.move(String(body.move ?? body.uci ?? ''))) throw fail(400, 'Coup illégal');
    watchOnline.move(g);
    const moves = g.pos.history;
    emit(p, 'move', { gameId: g.id, moves });
    emit(opp, 'move', { gameId: g.id, moves });
    const r = g.pos.result();
    if (r.over) endGame(g, r.winner, r.reason);
    send(res, 200, { ok: true });
    return true;
  }

  if (action === 'resign') { endGame(g, color === 'w' ? 'b' : 'w', 'abandon'); send(res, 200, { ok: true }); return true; }

  send(res, 404, { error: 'Action inconnue' });
  return true;
}

// Prévenir les deux joueurs quand le nombre de spectateurs change
setViewersListener((gameId, count) => {
  const g = games.get(gameId);
  if (g) for (const id of [g.white, g.black]) emit(players.get(id), 'viewers', { gameId, count });
});

onChat('online', (gameId, msg) => {
  const g = games.get(gameId) || ended.get(gameId);
  if (g) for (const id of [g.white, g.black]) emit(players.get(id), 'chat', { gameId, ...msg });
});
setOnlineNameResolver((token) => byToken.get(token)?.name || null);

export const onlineCount = () => players.size;
