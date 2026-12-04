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
`;

const PUBLIC_COLS = 'id, username, rating, peak, games, wins, draws, losses';
const pub = (u) => u && { id: u.id, username: u.username, rating: u.rating, peak: u.peak, games: u.games, wins: u.wins, draws: u.draws, losses: u.losses };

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
    const r = await this.pool.query(`SELECT u.id, u.username, u.rating, u.peak, u.games, u.wins, u.draws, u.losses FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = $1 AND s.expires_at > now()`, [tokenHash]);
    return pub(r.rows[0]) || null;
  }

  async deleteSession(tokenHash) { await this.pool.query('DELETE FROM sessions WHERE token_hash = $1', [tokenHash]); }

  // Enregistre une partie et met à jour les deux classements dans une seule transaction.
  async recordGame(g) {
    const c = await this.pool.connect();
    try {
      await c.query('BEGIN');
      const r = await c.query('SELECT id, rating, games FROM users WHERE id = ANY($1::int[]) ORDER BY id FOR UPDATE', [[g.whiteId, g.blackId]]);
      const w = r.rows.find((x) => x.id === g.whiteId), b = r.rows.find((x) => x.id === g.blackId);
      if (!w || !b) throw new Error('Joueur introuvable');
      const n = computeRatings(w, b, g.result);
      for (const [u, after, s] of [[w, n.w, n.sw], [b, n.b, 1 - n.sw]]) {
        const col = statCol(s);
        await c.query(`UPDATE users SET rating = $2, peak = GREATEST(peak, $2), games = games + 1, ${col} = ${col} + 1 WHERE id = $1`, [u.id, after]);
      }
      await c.query(
        `INSERT INTO ranked_games (id, white_id, black_id, time_control, moves, result, reason, white_before, white_after, black_before, black_after, started_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
        [g.id, g.whiteId, g.blackId, g.tc, g.moves.join(' '), g.result, g.reason, w.rating, n.w, b.rating, n.b, g.startedAt],
      );
      await c.query('COMMIT');
      return { w: { before: w.rating, after: n.w }, b: { before: b.rating, after: n.b } };
    } catch (e) {
      await c.query('ROLLBACK').catch(() => {});
      throw e;
    } finally { c.release(); }
  }

  async leaderboard(limit = 20) {
    const r = await this.pool.query(`SELECT ${PUBLIC_COLS} FROM users WHERE games > 0 ORDER BY rating DESC, games DESC LIMIT $1`, [limit]);
    return r.rows.map(pub);
  }

  async recentGames(userId, limit = 10) {
    const r = await this.pool.query(
      `SELECT g.id, g.time_control, g.result, g.reason, g.white_id, g.black_id, g.white_before, g.white_after, g.black_before, g.black_after, g.ended_at,
              w.username AS white_name, b.username AS black_name, array_length(string_to_array(g.moves, ' '), 1) AS plies, g.moves
       FROM ranked_games g LEFT JOIN users w ON w.id = g.white_id LEFT JOIN users b ON b.id = g.black_id
       WHERE g.white_id = $1 OR g.black_id = $1 ORDER BY g.ended_at DESC LIMIT $2`, [userId, limit]);
    return r.rows.map((x) => ({ ...x, ended_at: x.ended_at.toISOString(), plies: x.plies || 0 }));
  }
}

// ---------- Mémoire (secours en local) ----------
class MemoryStore {
  kind = 'mémoire';
  users = []; sessions = new Map(); rankedGames = [];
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
  async recordGame(g) {
    const w = this.users.find((u) => u.id === g.whiteId), b = this.users.find((u) => u.id === g.blackId);
    const n = computeRatings(w, b, g.result);
    const out = { w: { before: w.rating, after: n.w }, b: { before: b.rating, after: n.b } };
    for (const [u, after, s] of [[w, n.w, n.sw], [b, n.b, 1 - n.sw]]) { u.rating = after; u.peak = Math.max(u.peak, after); u.games++; u[statCol(s)]++; }
    this.rankedGames.unshift({ id: g.id, time_control: g.tc, result: g.result, reason: g.reason, white_id: w.id, black_id: b.id, white_before: out.w.before, white_after: out.w.after, black_before: out.b.before, black_after: out.b.after, ended_at: new Date().toISOString(), white_name: w.username, black_name: b.username, plies: g.moves.length, moves: g.moves.join(' ') });
    return out;
  }
  async leaderboard(limit = 20) { return this.users.filter((u) => u.games > 0).sort((a, b) => b.rating - a.rating || b.games - a.games).slice(0, limit).map(pub); }
  async recentGames(userId, limit = 10) { return this.rankedGames.filter((g) => g.white_id === userId || g.black_id === userId).slice(0, limit); }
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
