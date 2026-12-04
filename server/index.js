import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { join, extname, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { aiMove, LEVELS, hasKey } from './ai.js';
import { stockfish } from './stockfish.js';
import { handleOnline, onlineCount } from './online.js';
import { handleWatch } from './watch.js';
import { handleAuth } from './auth.js';
import { handleRanked } from './ranked.js';
import { handleLearn } from './learn.js';
import { handleGamesAI } from './games-ai.js';
import { store } from './db.js';

const PUBLIC = fileURLToPath(new URL('../public/', import.meta.url));
const PORT = process.env.PORT || 3000;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };

const send = (res, status, body, type = 'application/json; charset=utf-8') => {
  res.writeHead(status, { 'content-type': type, 'cache-control': 'no-cache' });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
};

const readBody = (req) => new Promise((resolve, reject) => {
  let data = '';
  req.on('data', (c) => { data += c; if (data.length > 1e5) req.destroy(); });
  req.on('end', () => { try { resolve(JSON.parse(data || '{}')); } catch (e) { reject(e); } });
  req.on('error', reject);
});

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  try {
    if (url.pathname === '/api/health') {
      return send(res, 200, { ok: true, claude: hasKey(), stockfish: stockfish.available(), online: onlineCount(), base: store.kind });
    }
    if (await handleOnline(req, res, url, readBody, send)) return;
    if (await handleWatch(req, res, url, readBody, send)) return;
    if (await handleAuth(req, res, url, readBody, send)) return;
    if (await handleRanked(req, res, url, readBody, send)) return;
    if (await handleLearn(req, res, url, readBody, send)) return;
    if (await handleGamesAI(req, res, url, readBody, send)) return;
    if (url.pathname === '/api/levels') {
      return send(res, 200, Object.entries(LEVELS).map(([id, l]) => ({ id: +id, name: l.name, desc: l.desc })));
    }
    if (url.pathname === '/api/move' && req.method === 'POST') {
      const body = await readBody(req);
      if (!Array.isArray(body.moves) || body.moves.length > 600) return send(res, 400, { error: 'moves invalide' });
      const t = Date.now();
      const r = await aiMove({ moves: body.moves.map(String), level: +body.level });
      console.log(`niveau ${body.level} · coup ${body.moves.length + 1} · ${r.san} (${r.engine}) · ${Date.now() - t} ms`);
      return send(res, 200, r);
    }
    if (req.method !== 'GET') return send(res, 405, { error: 'Méthode non autorisée' });
    const rel = normalize(url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname).slice(1));
    if (rel.startsWith('..')) return send(res, 403, 'Interdit', 'text/plain');
    const file = await readFile(join(PUBLIC, rel)).catch(() => null);
    if (!file) return send(res, 404, 'Introuvable', 'text/plain');
    return send(res, 200, file, TYPES[extname(rel)] || 'application/octet-stream');
  } catch (e) {
    if (!e.status || e.status >= 500) console.error(e);
    return send(res, e.status || 500, { error: e.status ? e.message : 'Erreur serveur, réessaie' });
  }
});

try {
  await store.init();
} catch (e) {
  console.error('Base de données inaccessible :', e.message);
  process.exit(1);
}

server.listen(PORT, () => {
  console.log(`♟  Échecs Arena sur le port ${PORT} · base : ${store.kind} · clé Claude : ${hasKey() ? 'oui' : 'NON'} · Stockfish : ${stockfish.available() ? stockfish.path : 'absent (moteur interne)'}`);
});
