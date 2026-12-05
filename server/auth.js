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
// Prévenir les autres modules quand un joueur change de photo (le mode en ligne la met à jour)
let avatarListener = () => {};
export const setAvatarListener = (fn) => { avatarListener = fn; };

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

// Type d'image d'après ses premiers octets (on ne fait pas confiance à ce que dit le navigateur)
function imageType(buf) {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.length > 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}
const AVATAR_MAX = 70_000; // le navigateur réduit la photo à 256 × 256 avant l'envoi (~20-40 Ko)

export async function handleAuth(req, res, url, readBody, send) {
  // Photo de profil d'un joueur : GET /api/avatar/12?v=… (l'adresse change à chaque nouvelle photo)
  const av = /^\/api\/avatar\/(\d{1,9})$/.exec(url.pathname);
  if (av && req.method === 'GET') {
    const img = await store.getAvatar(+av[1]);
    if (!img) { send(res, 404, { error: 'Introuvable' }); return true; }
    res.writeHead(200, { 'content-type': img.mime, 'cache-control': 'public, max-age=31536000, immutable', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'" });
    res.end(img.data);
    return true;
  }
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

  if (action === 'avatar') { // { image: "data:image/jpeg;base64,…" } ou { image: null } pour retirer la photo
    const u = await requireUser(req);
    if (body.image == null) { await store.setAvatar(u.id, null, null); avatarListener(u.id, null); send(res, 200, { avatar: null }); return true; }
    const m = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(String(body.image));
    const buf = m && Buffer.from(m[2], 'base64');
    const mime = buf && imageType(buf);
    if (!mime) throw fail(400, 'Image invalide (JPEG, PNG ou WebP)');
    if (buf.length > AVATAR_MAX) throw fail(413, 'Image trop lourde (maximum 70 Ko)');
    const avatar = await store.setAvatar(u.id, mime, buf);
    avatarListener(u.id, avatar);
    send(res, 200, { avatar });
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
