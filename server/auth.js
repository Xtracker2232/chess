// Comptes : inscription, connexion, déconnexion. Mots de passe hachés avec scrypt, session dans un cookie HttpOnly.
import { scrypt, randomBytes, timingSafeEqual, createHash } from 'node:crypto';
import { store, ConflictError } from './db.js';

const USER_RE = /^[A-Za-z0-9_-]{3,20}$/;
const SESSION_DAYS = 30;
const fail = (status, error) => Object.assign(new Error(error), { status });

const scryptAsync = (pw, salt) => new Promise((res, rej) => scrypt(pw, salt, 64, { N: 16384, r: 8, p: 1 }, (e, k) => (e ? rej(e) : res(k))));

export async function hashPassword(pw) {
  const salt = randomBytes(16);
  return `scrypt$${salt.toString('base64')}$${(await scryptAsync(pw, salt)).toString('base64')}`;
}

export async function verifyPassword(pw, stored) {
  const [algo, salt, hash] = String(stored).split('$');
  if (algo !== 'scrypt' || !salt || !hash) return false;
  const expected = Buffer.from(hash, 'base64');
  const got = await scryptAsync(pw, Buffer.from(salt, 'base64'));
  return got.length === expected.length && timingSafeEqual(got, expected);
}

const sha = (t) => createHash('sha256').update(t).digest('hex');

function parseCookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

const isHttps = (req) => (req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https';
const cookie = (req, value, maxAge) => `sid=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${isHttps(req) ? '; Secure' : ''}`;

// Utilisateur connecté (ou null), mis en cache sur la requête
export async function currentUser(req) {
  if (req._user !== undefined) return req._user;
  const sid = parseCookies(req).sid;
  req._user = sid ? await store.sessionUser(sha(sid)) : null;
  return req._user;
}

export async function requireUser(req) {
  const u = await currentUser(req);
  if (!u) throw fail(401, 'Connecte-toi pour continuer');
  return u;
}

// Limite simple contre les essais de mot de passe en rafale (par adresse IP)
const attempts = new Map();
function throttle(req) {
  const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
  const now = Date.now();
  const a = (attempts.get(ip) || []).filter((t) => now - t < 5 * 60_000);
  if (a.length >= 15) throw fail(429, 'Trop de tentatives, réessaie dans quelques minutes');
  a.push(now);
  attempts.set(ip, a);
}
setInterval(() => { const now = Date.now(); for (const [ip, a] of attempts) if (a.every((t) => now - t > 5 * 60_000)) attempts.delete(ip); }, 60_000).unref();

async function openSession(req, res, user) {
  const token = randomBytes(32).toString('base64url');
  await store.createSession(sha(token), user.id, new Date(Date.now() + SESSION_DAYS * 86400_000));
  res.setHeader('set-cookie', cookie(req, token, SESSION_DAYS * 86400));
}

export async function handleAuth(req, res, url, readBody, send) {
  if (!url.pathname.startsWith('/api/auth/')) return false;
  const action = url.pathname.slice('/api/auth/'.length);

  if (action === 'me' && req.method === 'GET') { send(res, 200, { user: await currentUser(req) }); return true; }
  if (req.method !== 'POST') { send(res, 405, { error: 'Méthode non autorisée' }); return true; }
  const body = await readBody(req);
  const username = String(body.username || '').trim();
  const password = String(body.password || '');

  if (action === 'register') {
    throttle(req);
    if (!USER_RE.test(username)) throw fail(400, "Nom d'utilisateur : 3 à 20 caractères (lettres, chiffres, _ ou -)");
    if (password.length < 6 || password.length > 100) throw fail(400, 'Mot de passe : au moins 6 caractères');
    let user;
    try { user = await store.createUser(username, await hashPassword(password)); } catch (e) {
      if (e instanceof ConflictError) throw fail(409, e.message);
      throw e;
    }
    await openSession(req, res, user);
    send(res, 200, { user });
    return true;
  }

  if (action === 'login') {
    throttle(req);
    const u = await store.userForLogin(username);
    if (!u || !(await verifyPassword(password, u.pass_hash))) throw fail(401, "Nom d'utilisateur ou mot de passe incorrect");
    delete u.pass_hash;
    await openSession(req, res, u);
    send(res, 200, { user: u });
    return true;
  }

  if (action === 'logout') {
    const sid = parseCookies(req).sid;
    if (sid) await store.deleteSession(sha(sid));
    res.setHeader('set-cookie', cookie(req, '', 0));
    send(res, 200, { ok: true });
    return true;
  }

  send(res, 404, { error: 'Action inconnue' });
  return true;
}
