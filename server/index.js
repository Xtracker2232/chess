import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { join, extname, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzip } from 'node:zlib';
import { promisify } from 'node:util';
import { aiMove, LEVELS, hasKey, useLang } from './ai.js';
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
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.glb': 'model/gltf-binary', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json; charset=utf-8' };

// Fichiers texte compressés (gzip) une fois, gardés en mémoire tant qu'ils ne changent pas
const gz = promisify(gzip);
const gzCache = new Map();
async function gzipped(path, mtime) {
  const hit = gzCache.get(path);
  if (hit?.mtime === mtime) return hit.data;
  const data = await gz(await readFile(path), { level: 9 });
  gzCache.set(path, { mtime, data });
  return data;
}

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
      useLang(body.lang);
      const r = await aiMove({ moves: body.moves.map(String), level: +body.level });
      console.log(`niveau ${body.level} · coup ${body.moves.length + 1} · ${r.san} (${r.engine}) · ${Date.now() - t} ms`);
      return send(res, 200, r);
    }
    if (req.method !== 'GET') return send(res, 405, { error: 'Méthode non autorisée' });
    const rel = normalize(url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname).slice(1));
    if (rel.startsWith('..')) return send(res, 403, 'Interdit', 'text/plain');
    const path = join(PUBLIC, rel);
    const st = await stat(path).catch(() => null);
    if (!st?.isFile()) return send(res, 404, 'Introuvable', 'text/plain');
    // Le navigateur garde les fichiers et redemande seulement s'ils ont changé (304) ;
    // la bibliothèque 3D et les modèles changent rarement : gardés une journée sans redemander.
    const modified = st.mtime.toUTCString();
    const headers = { 'last-modified': modified, 'cache-control': /^vendor[\\/]|\.glb$/.test(rel) ? 'public, max-age=86400' : 'no-cache' };
    if (req.headers['if-modified-since'] === modified) { res.writeHead(304, headers); return res.end(); }
    const type = TYPES[extname(rel)] || 'application/octet-stream';
    if (/^(text\/|application\/json|image\/svg)/.test(type) && st.size > 1024 && /gzip/.test(req.headers['accept-encoding'] || '')) {
      res.writeHead(200, { ...headers, 'content-type': type, 'content-encoding': 'gzip', vary: 'accept-encoding' });
      return res.end(await gzipped(path, st.mtimeMs));
    }
    res.writeHead(200, { ...headers, 'content-type': type, vary: 'accept-encoding' });
    return res.end(await readFile(path));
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
