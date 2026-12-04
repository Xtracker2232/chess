// IA des jeux autres que les échecs (Puissance 4, Dames) : POST /api/games/move { game, moves, level } -> { move, comment }
// Les calculs tournent dans des workers (server/ai/worker.js) pour ne pas bloquer le serveur.
import { Worker } from 'node:worker_threads';
import { GAMES, createGame, isGame } from '../public/games/index.js';

const POOL_SIZE = 2;
const TIMEOUT_MS = 15_000;
const pool = []; // { worker, busy }
const waiting = []; // travaux en attente d'un worker libre
const jobs = new Map(); // id -> { resolve, reject, timer, slot }
let nextId = 1;

function spawn() {
  const slot = { worker: new Worker(new URL('./ai/worker.js', import.meta.url)), busy: false };
  slot.worker.on('message', ({ id, move, error }) => {
    const j = jobs.get(id);
    if (!j) return;
    jobs.delete(id); clearTimeout(j.timer);
    slot.busy = false;
    error ? j.reject(new Error(error)) : j.resolve(move);
    next();
  });
  slot.worker.on('error', (e) => {
    console.error('Worker IA :', e.message);
    for (const [id, j] of jobs) if (j.slot === slot) { jobs.delete(id); clearTimeout(j.timer); j.reject(e); }
    pool.splice(pool.indexOf(slot), 1);
    next();
  });
  slot.worker.unref();
  pool.push(slot);
  return slot;
}

function next() {
  if (!waiting.length) return;
  const slot = pool.find((s) => !s.busy) || (pool.length < POOL_SIZE ? spawn() : null);
  if (!slot) return;
  const { msg, resolve, reject } = waiting.shift();
  slot.busy = true;
  const timer = setTimeout(() => { // calcul bloqué : on remplace le worker
    jobs.delete(msg.id);
    slot.worker.terminate();
    pool.splice(pool.indexOf(slot), 1);
    reject(new Error("L'IA a mis trop de temps"));
    next();
  }, TIMEOUT_MS);
  jobs.set(msg.id, { resolve, reject, timer, slot });
  slot.worker.postMessage(msg);
}

const think = (game, moves, level) => new Promise((resolve, reject) => {
  waiting.push({ msg: { id: nextId++, game, moves, level }, resolve, reject });
  next();
});

// Petites phrases de l'IA (taquine, sans jamais dire son nom)
const QUIPS = {
  connect4: ['Je vois quatre coups plus loin… au moins.', 'Le centre, c’est la base.', 'Attention à la diagonale !', 'Tu es sûr de ton coup ?', 'Hmm, intéressant…', 'Je t’ai à l’œil.'],
  draughts: ['La prise est obligatoire, ne l’oublie pas…', 'Mes dames sont prêtes.', 'Attention à la rafle !', 'Tu tiens bien ton centre ?', 'Hmm, intéressant…', 'Je compte les pièces, moi.'],
};
const fail = (status, error) => Object.assign(new Error(error), { status });

export async function handleGamesAI(req, res, url, readBody, send) {
  if (url.pathname === '/api/games/levels' && req.method === 'GET') {
    const game = url.searchParams.get('game');
    if (!isGame(game) || !GAMES[game].levels) throw fail(400, 'Jeu inconnu');
    send(res, 200, GAMES[game].levels);
    return true;
  }
  if (url.pathname !== '/api/games/move') return false;
  if (req.method !== 'POST') { send(res, 405, { error: 'Méthode non autorisée' }); return true; }
  const body = await readBody(req);
  const game = String(body.game || '');
  if (!isGame(game) || !GAMES[game].levels) throw fail(400, 'Jeu inconnu');
  if (!Array.isArray(body.moves) || body.moves.length > 600) throw fail(400, 'moves invalide');
  const level = GAMES[game].levels.some((l) => l.id === +body.level) ? +body.level : GAMES[game].defaultLevel;
  const pos = createGame(game);
  for (const m of body.moves) if (!pos.move(String(m))) throw fail(400, 'Coup illégal');
  if (pos.result().over) throw fail(409, 'La partie est terminée');
  const t = Date.now();
  let move = await think(game, pos.history, level).catch((e) => { console.error(`IA ${game} :`, e.message); return null; });
  if (!move || !pos.move(move)) move = pos.move(pos.moves()[0]); // secours : premier coup légal
  console.log(`${game} niveau ${level} · coup ${body.moves.length + 1} · ${move} · ${Date.now() - t} ms`);
  const quips = QUIPS[game] || [];
  send(res, 200, { move, comment: quips.length && Math.random() < 0.3 ? quips[Math.floor(Math.random() * quips.length)] : '' });
  return true;
}
