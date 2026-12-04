// Stockage des comptes, sessions et parties classées.
// PostgreSQL si DATABASE_URL est défini (Railway), sinon mémoire (développement local : tout est perdu au redémarrage).

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  username TEXT NOT NULL,
  username_lower TEXT NOT NULL UNIQUE,
  pass_hash TEXT NOT NULL,
  rating INTEGER NOT NULL DEFAULT 1200,
  peak INTEGER NOT NULL DEFAULT 1200,
  games INTEGER NOT NULL DEFAULT 0,
  wins INTEGER NOT NULL DEFAULT 0,
  draws INTEGER NOT NULL DEFAULT 0,
  losses INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS users_rating_idx ON users (rating DESC);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_user_idx ON sessions (user_id);
CREATE TABLE IF NOT EXISTS ranked_games (
  id TEXT PRIMARY KEY,
  white_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  black_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  time_control TEXT NOT NULL,
  moves TEXT NOT NULL,
  result TEXT NOT NULL,
  reason TEXT NOT NULL,
  white_before INTEGER NOT NULL,
  white_after INTEGER NOT NULL,
  black_before INTEGER NOT NULL,
  black_after INTEGER NOT NULL,
  started_at TIMESTAMPTZ NOT NULL,
  ended_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ranked_white_idx ON ranked_games (white_id, ended_at DESC);
CREATE INDEX IF NOT EXISTS ranked_black_idx ON ranked_games (black_id, ended_at DESC);
-- Plusieurs jeux : chaque partie classée porte son jeu ; l'Elo des échecs reste dans users,
-- celui des autres jeux est dans ratings (une ligne par joueur et par jeu).
ALTER TABLE ranked_games ADD COLUMN IF NOT EXISTS game TEXT NOT NULL DEFAULT 'chess';
CREATE TABLE IF NOT EXISTS ratings (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  game TEXT NOT NULL,
  rating INTEGER NOT NULL DEFAULT 1200,
  peak INTEGER NOT NULL DEFAULT 1200,
  games INTEGER NOT NULL DEFAULT 0,
  wins INTEGER NOT NULL DEFAULT 0,
  draws INTEGER NOT NULL DEFAULT 0,
  losses INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, game)
);
CREATE INDEX IF NOT EXISTS ratings_game_idx ON ratings (game, rating DESC);
-- Photos de profil : l'image est à part (pour ne pas alourdir les listes), users.avatar_v change à chaque nouvelle photo
ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_v BIGINT;
CREATE TABLE IF NOT EXISTS avatars (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  mime TEXT NOT NULL,
  data BYTEA NOT NULL
);
`;

const PUBLIC_COLS = 'id, username, rating, peak, games, wins, draws, losses, avatar_v';
export const avatarUrl = (id, v) => (v ? `/api/avatar/${id}?v=${v}` : null);
const pub = (u) => u && { id: u.id, username: u.username, rating: u.rating, peak: u.peak, games: u.games, wins: u.wins, draws: u.draws, losses: u.losses, avatar: avatarUrl(u.id, u.avatar_v) };
const stats = (x) => ({ rating: x.rating, peak: x.peak, games: x.games, wins: x.wins, draws: x.draws, losses: x.losses });
const isChess = (game) => !game || game === 'chess';

export class ConflictError extends Error {}

// ---------- Elo ----------
export function eloUpdate(ra, rb, score, gamesA) {
  const expected = 1 / (1 + 10 ** ((rb - ra) / 400));
  const k = gamesA < 30 ? 40 : ra >= 2400 ? 10 : 20;
  return Math.max(100, Math.round(ra + k * (score - expected)));
}

function computeRatings(w, b, result) {
  const sw = result === '1-0' ? 1 : result === '0-1' ? 0 : 0.5;
  return { w: eloUpdate(w.rating, b.rating, sw, w.games), b: eloUpdate(b.rating, w.rating, 1 - sw, b.games), sw };
}
const statCol = (s) => (s === 1 ? 'wins' : s === 0 ? 'losses' : 'draws');

// ---------- PostgreSQL ----------
class PgStore {
  constructor(url) { this.url = url; this.kind = 'postgresql'; }

  async init() {
    const { default: pg } = await import('pg');
    this.pool = new pg.Pool({
      connectionString: this.url,
      max: 10,
      ssl: /sslmode=require/.test(this.url) || process.env.PGSSL === '1' ? { rejectUnauthorized: false } : undefined,
    });
    this.pool.on('error', (e) => console.error('PostgreSQL :', e.message));
    // Railway peut mettre quelques secondes à rendre la base accessible au démarrage
    for (let i = 1; ; i++) {
      try { await this.pool.query(SCHEMA); break; } catch (e) {
        if (i >= 10) throw e;
        console.log(`PostgreSQL pas encore prêt (${e.message}), nouvel essai…`);
        await new Promise((r) => setTimeout(r, 2000));
      }
    }
    setInterval(() => this.pool.query('DELETE FROM sessions WHERE expires_at < now()').catch(() => {}), 3600_000).unref();
  }

  async createUser(username, passHash) {
    try {
      const r = await this.pool.query(`INSERT INTO users (username, username_lower, pass_hash) VALUES ($1, $2, $3) RETURNING ${PUBLIC_COLS}`, [username, username.toLowerCase(), passHash]);
      return pub(r.rows[0]);
    } catch (e) {
      if (e.code === '23505') throw new ConflictError('Ce nom est déjà pris');
      throw e;
    }
  }

  async userForLogin(username) {
    const r = await this.pool.query(`SELECT ${PUBLIC_COLS}, pass_hash FROM users WHERE username_lower = $1`, [username.toLowerCase()]);
    return r.rows[0] ? { ...pub(r.rows[0]), pass_hash: r.rows[0].pass_hash } : null;
  }

  async userByName(username) {
    const r = await this.pool.query(`SELECT ${PUBLIC_COLS} FROM users WHERE username_lower = $1`, [username.toLowerCase()]);
    return pub(r.rows[0]) || null;
  }

  async createSession(tokenHash, userId, expiresAt) {
    await this.pool.query('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, $3)', [tokenHash, userId, expiresAt]);
  }

  async sessionUser(tokenHash) {
    const r = await this.pool.query(`SELECT u.id, u.username, u.rating, u.peak, u.games, u.wins, u.draws, u.losses, u.avatar_v FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = $1 AND s.expires_at > now()`, [tokenHash]);
    return pub(r.rows[0]) || null;
  }

  async deleteSession(tokenHash) { await this.pool.query('DELETE FROM sessions WHERE token_hash = $1', [tokenHash]); }

  // Enregistre une partie et met à jour les deux classements (du jeu de la partie) dans une seule transaction.
  async recordGame(g) {
    const game = g.game || 'chess';
    const c = await this.pool.connect();
    try {
      await c.query('BEGIN');
      let r;
      if (isChess(game)) r = await c.query('SELECT id, rating, games FROM users WHERE id = ANY($1::int[]) ORDER BY id FOR UPDATE', [[g.whiteId, g.blackId]]);
      else {
        await c.query('INSERT INTO ratings (user_id, game) VALUES ($1, $3), ($2, $3) ON CONFLICT DO NOTHING', [g.whiteId, g.blackId, game]);
        r = await c.query('SELECT user_id AS id, rating, games FROM ratings WHERE game = $2 AND user_id = ANY($1::int[]) ORDER BY user_id FOR UPDATE', [[g.whiteId, g.blackId], game]);
      }
      const w = r.rows.find((x) => x.id === g.whiteId), b = r.rows.find((x) => x.id === g.blackId);
      if (!w || !b) throw new Error('Joueur introuvable');
      const n = computeRatings(w, b, g.result);
      for (const [u, after, s] of [[w, n.w, n.sw], [b, n.b, 1 - n.sw]]) {
        const col = statCol(s);
        if (isChess(game)) await c.query(`UPDATE users SET rating = $2, peak = GREATEST(peak, $2), games = games + 1, ${col} = ${col} + 1 WHERE id = $1`, [u.id, after]);
        else await c.query(`UPDATE ratings SET rating = $2, peak = GREATEST(peak, $2), games = games + 1, ${col} = ${col} + 1 WHERE user_id = $1 AND game = $3`, [u.id, after, game]);
      }
      await c.query(
        `INSERT INTO ranked_games (id, game, white_id, black_id, time_control, moves, result, reason, white_before, white_after, black_before, black_after, started_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
        [g.id, game, g.whiteId, g.blackId, g.tc, g.moves.join(' '), g.result, g.reason, w.rating, n.w, b.rating, n.b, g.startedAt],
      );
      await c.query('COMMIT');
      return { w: { before: w.rating, after: n.w }, b: { before: b.rating, after: n.b } };
    } catch (e) {
      await c.query('ROLLBACK').catch(() => {});
      throw e;
    } finally { c.release(); }
  }

  async leaderboard(limit = 20, game = 'chess') {
    const r = isChess(game)
      ? await this.pool.query(`SELECT ${PUBLIC_COLS} FROM users WHERE games > 0 ORDER BY rating DESC, games DESC LIMIT $1`, [limit])
      : await this.pool.query(`SELECT u.id, u.username, u.avatar_v, r.rating, r.peak, r.games, r.wins, r.draws, r.losses FROM ratings r JOIN users u ON u.id = r.user_id
         WHERE r.game = $2 AND r.games > 0 ORDER BY r.rating DESC, r.games DESC LIMIT $1`, [limit, game]);
    return r.rows.map(pub);
  }

  // Elo et bilan du joueur pour chaque jeu : { chess: {...}, connect4: {...} } (absent = jamais joué)
  async ratings(userId) {
    const u = await this.pool.query(`SELECT ${PUBLIC_COLS} FROM users WHERE id = $1`, [userId]);
    const r = await this.pool.query('SELECT game, rating, peak, games, wins, draws, losses FROM ratings WHERE user_id = $1', [userId]);
    return { ...(u.rows[0] ? { chess: stats(u.rows[0]) } : {}), ...Object.fromEntries(r.rows.map((x) => [x.game, stats(x)])) };
  }

  // Photo de profil : data = Buffer (ou null pour la retirer) ; renvoie la nouvelle adresse de l'image
  async setAvatar(userId, mime, data) {
    if (!data) {
      await this.pool.query('DELETE FROM avatars WHERE user_id = $1', [userId]);
      await this.pool.query('UPDATE users SET avatar_v = NULL WHERE id = $1', [userId]);
      return null;
    }
    const v = Date.now();
    await this.pool.query('INSERT INTO avatars (user_id, mime, data) VALUES ($1, $2, $3) ON CONFLICT (user_id) DO UPDATE SET mime = $2, data = $3', [userId, mime, data]);
    await this.pool.query('UPDATE users SET avatar_v = $2 WHERE id = $1', [userId, v]);
    return avatarUrl(userId, v);
  }
  async getAvatar(userId) {
    const r = await this.pool.query('SELECT mime, data FROM avatars WHERE user_id = $1', [userId]);
    return r.rows[0] || null;
  }
  async avatarOf(userId) {
    const r = await this.pool.query('SELECT avatar_v FROM users WHERE id = $1', [userId]);
    return avatarUrl(userId, r.rows[0]?.avatar_v);
  }

  async recentGames(userId, limit = 10, game = 'chess') {
    const r = await this.pool.query(
      `SELECT g.id, g.time_control, g.result, g.reason, g.white_id, g.black_id, g.white_before, g.white_after, g.black_before, g.black_after, g.ended_at,
              w.username AS white_name, b.username AS black_name, array_length(string_to_array(g.moves, ' '), 1) AS plies, g.moves
       FROM ranked_games g LEFT JOIN users w ON w.id = g.white_id LEFT JOIN users b ON b.id = g.black_id
       WHERE (g.white_id = $1 OR g.black_id = $1) AND g.game = $3 ORDER BY g.ended_at DESC LIMIT $2`, [userId, limit, game]);
    return r.rows.map((x) => ({ ...x, ended_at: x.ended_at.toISOString(), plies: x.plies || 0 }));
  }
}

// ---------- Mémoire (secours en local) ----------
class MemoryStore {
  kind = 'mémoire';
  users = []; sessions = new Map(); rankedGames = []; gameRatings = new Map(); // `${userId}:${jeu}` -> Elo d'un autre jeu
  avatars = new Map(); // userId -> { mime, data }
  async init() {}
  async createUser(username, passHash) {
    if (this.users.some((u) => u.username_lower === username.toLowerCase())) throw new ConflictError('Ce nom est déjà pris');
    const u = { id: this.users.length + 1, username, username_lower: username.toLowerCase(), pass_hash: passHash, rating: 1200, peak: 1200, games: 0, wins: 0, draws: 0, losses: 0 };
    this.users.push(u);
    return pub(u);
  }
  async userForLogin(username) { const u = this.users.find((x) => x.username_lower === username.toLowerCase()); return u ? { ...pub(u), pass_hash: u.pass_hash } : null; }
  async userByName(username) { return pub(this.users.find((x) => x.username_lower === username.toLowerCase())) || null; }
  async createSession(h, userId, expiresAt) { this.sessions.set(h, { userId, expiresAt }); }
  async sessionUser(h) { const s = this.sessions.get(h); return s && s.expiresAt > new Date() ? pub(this.users.find((u) => u.id === s.userId)) : null; }
  async deleteSession(h) { this.sessions.delete(h); }
  rowFor(userId, game) { // ligne d'Elo du joueur pour ce jeu (créée au besoin)
    if (isChess(game)) return this.users.find((u) => u.id === userId);
    const k = `${userId}:${game}`;
    if (!this.gameRatings.has(k)) this.gameRatings.set(k, { id: userId, game, rating: 1200, peak: 1200, games: 0, wins: 0, draws: 0, losses: 0 });
    return this.gameRatings.get(k);
  }
  async recordGame(g) {
    const game = g.game || 'chess';
    const wu = this.users.find((u) => u.id === g.whiteId), bu = this.users.find((u) => u.id === g.blackId);
    const w = this.rowFor(g.whiteId, game), b = this.rowFor(g.blackId, game);
    const n = computeRatings(w, b, g.result);
    const out = { w: { before: w.rating, after: n.w }, b: { before: b.rating, after: n.b } };
    for (const [u, after, s] of [[w, n.w, n.sw], [b, n.b, 1 - n.sw]]) { u.rating = after; u.peak = Math.max(u.peak, after); u.games++; u[statCol(s)]++; }
    this.rankedGames.unshift({ id: g.id, game, time_control: g.tc, result: g.result, reason: g.reason, white_id: w.id, black_id: b.id, white_before: out.w.before, white_after: out.w.after, black_before: out.b.before, black_after: out.b.after, ended_at: new Date().toISOString(), white_name: wu.username, black_name: bu.username, plies: g.moves.length, moves: g.moves.join(' ') });
    return out;
  }
  async leaderboard(limit = 20, game = 'chess') {
    const rows = isChess(game) ? this.users : [...this.gameRatings.values()].filter((r) => r.game === game).map((r) => { const u = this.users.find((x) => x.id === r.id); return { ...r, username: u.username, avatar_v: u.avatar_v }; });
    return rows.filter((u) => u.games > 0).sort((a, b) => b.rating - a.rating || b.games - a.games).slice(0, limit).map(pub);
  }
  async ratings(userId) {
    const u = this.users.find((x) => x.id === userId);
    return { ...(u ? { chess: stats(u) } : {}), ...Object.fromEntries([...this.gameRatings.values()].filter((r) => r.id === userId).map((r) => [r.game, stats(r)])) };
  }
  async setAvatar(userId, mime, data) {
    const u = this.users.find((x) => x.id === userId);
    if (!u) return null;
    if (!data) { this.avatars.delete(userId); u.avatar_v = null; return null; }
    this.avatars.set(userId, { mime, data });
    u.avatar_v = Date.now();
    return avatarUrl(userId, u.avatar_v);
  }
  async getAvatar(userId) { return this.avatars.get(userId) || null; }
  async avatarOf(userId) { const u = this.users.find((x) => x.id === userId); return avatarUrl(userId, u?.avatar_v); }
  async recentGames(userId, limit = 10, game = 'chess') { return this.rankedGames.filter((g) => (g.white_id === userId || g.black_id === userId) && g.game === game).slice(0, limit); }
}

// Adresse de la base : DATABASE_URL, sinon les autres noms que Railway peut fournir
function databaseUrl() {
  const e = process.env;
  const url = [e.DATABASE_URL, e.DATABASE_PRIVATE_URL, e.POSTGRES_URL, e.DATABASE_PUBLIC_URL].map((v) => (v || '').trim()).find((v) => /^postgres(ql)?:\/\//.test(v));
  if (url) return url;
  if (e.PGHOST && e.PGUSER) return `postgresql://${encodeURIComponent(e.PGUSER)}:${encodeURIComponent(e.PGPASSWORD || '')}@${e.PGHOST}:${e.PGPORT || 5432}/${e.PGDATABASE || 'railway'}`;
  if ((e.DATABASE_URL || '').trim()) console.error(`⚠️  DATABASE_URL ne ressemble pas à une adresse PostgreSQL (elle commence par « ${e.DATABASE_URL.trim().slice(0, 12)}… »)`);
  return null;
}
const DB_URL = databaseUrl();
export const store = DB_URL ? new PgStore(DB_URL) : new MemoryStore();
if (!DB_URL && process.env.NODE_ENV === 'production') {
  console.error('⚠️  AUCUNE BASE DE DONNÉES : la variable DATABASE_URL est absente ou vide sur ce service.');
  console.error('⚠️  Les comptes et le classement sont gardés en mémoire et seront EFFACÉS au prochain redémarrage.');
}
