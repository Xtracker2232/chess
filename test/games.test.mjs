// Tests du registre des jeux, de l'adaptateur des échecs et de l'Elo séparé par jeu (base en mémoire).
import assert from 'node:assert/strict';
import { GAMES, createGame, isGame, isRanked, gameId, DEFAULT_GAME } from '../public/games/index.js';

delete process.env.DATABASE_URL;
const { store } = await import('../server/db.js');

let failures = 0;
async function test(name, fn) {
  try { await fn(); console.log('ok  ', name); }
  catch (e) { failures++; console.log('ÉCHEC', name, '\n     ', e.message); }
}

const API = ['turn', 'moves', 'move', 'undo', 'result', 'key'];

await test('registre : chaque jeu prêt a l’interface commune', () => {
  for (const id of Object.keys(GAMES).filter(isGame)) {
    const g = createGame(id);
    for (const f of API) assert.equal(typeof g[f], 'function', `${id}.${f}`);
    assert.ok(Array.isArray(g.history), `${id}.history`);
    assert.equal(g.turn(), 'w');
    const meta = GAMES[id];
    assert.ok(meta.name && meta.colors.w && meta.tags.b && meta.side.w);
    if (meta.timeControls) assert.ok(meta.timeControls[meta.defaultTc], `${id} : cadence par défaut`);
    if (id !== 'chess') assert.ok(meta.levels.some((l) => l.id === meta.defaultLevel), `${id} : niveau de l'IA par défaut`);
  }
});

await test('registre : jeux inconnus ou pas prêts refusés', () => {
  assert.equal(DEFAULT_GAME, 'chess');
  assert.equal(isGame('chess'), true);
  assert.equal(isGame('nimporte'), false);
  assert.equal(isGame('__proto__'), false);
  assert.equal(gameId('nimporte'), 'chess');
  // mode Classé : échecs uniquement
  assert.equal(isRanked('chess'), true);
  assert.equal(isRanked('connect4'), false);
  assert.equal(isRanked('draughts'), false);
  for (const id of Object.keys(GAMES).filter((x) => !isGame(x))) assert.throws(() => createGame(id));
});

await test('échecs : coups, historique, annulation, clé de position', () => {
  const g = createGame('chess');
  assert.equal(g.moves().length, 20);
  assert.ok(g.moves().includes('e2e4'));
  assert.equal(g.move('e2e4'), 'e2e4');
  assert.equal(g.move('Nf6'), 'g8f6'); // SAN accepté, renvoyé en UCI
  assert.equal(g.move('e2e4'), null); // illégal
  assert.deepEqual(g.history, ['e2e4', 'g8f6']);
  assert.equal(g.turn(), 'w');
  const k = g.key();
  assert.equal(g.undo(), 'g8f6');
  assert.deepEqual(g.history, ['e2e4']);
  assert.notEqual(g.key(), k);
  assert.equal(g.result().over, false);
});

await test('échecs : fin de partie et matériel pour gagner', () => {
  const g = createGame('chess');
  for (const m of ['f3', 'e5', 'g4', 'Qh4#']) assert.ok(g.move(m), m);
  assert.deepEqual(g.result(), { over: true, winner: 'b', reason: 'échec et mat' });
  assert.equal(g.canWin('w'), true);
  const k = createGame('chess');
  k.chess.reset('8/8/8/4k3/8/8/8/4K2N w - - 0 1'); // roi + cavalier contre roi
  assert.equal(k.canWin('w'), false);
  assert.equal(k.canWin('b'), false);
});

await test('Elo séparé par jeu (base en mémoire)', async () => {
  await store.init();
  const a = await store.createUser('Alice', 'x'), b = await store.createUser('Bob', 'x');
  const base = { tc: '2+3', moves: ['d', 'd'], reason: 'test', startedAt: new Date() };
  const r1 = await store.recordGame({ ...base, id: 'g1', game: 'autrejeu', whiteId: a.id, blackId: b.id, result: '1-0' });
  assert.equal(r1.w.before, 1200);
  assert.ok(r1.w.after > 1200 && r1.b.after < 1200);
  // l'Elo des échecs n'a pas bougé
  const ra = await store.ratings(a.id);
  assert.equal(ra.chess.rating, 1200);
  assert.equal(ra.chess.games, 0);
  assert.equal(ra.autrejeu.rating, r1.w.after);
  assert.equal(ra.autrejeu.wins, 1);
  // classement et historique filtrés par jeu
  assert.deepEqual((await store.leaderboard(20, 'autrejeu')).map((u) => u.username), ['Alice', 'Bob']);
  assert.equal((await store.leaderboard(20, 'chess')).length, 0);
  assert.equal((await store.recentGames(a.id, 10, 'autrejeu')).length, 1);
  assert.equal((await store.recentGames(a.id, 10, 'chess')).length, 0);
  // une partie d'échecs met à jour l'Elo des échecs uniquement
  const r2 = await store.recordGame({ ...base, id: 'g2', game: 'chess', tc: '3+2', whiteId: b.id, blackId: a.id, result: '1/2-1/2' });
  assert.equal(r2.w.before, 1200);
  const rb = await store.ratings(b.id);
  assert.equal(rb.chess.draws, 1);
  assert.equal(rb.autrejeu.losses, 1);
  assert.equal((await store.recentGames(a.id, 10, 'chess')).length, 1);
  assert.equal((await store.leaderboard(20, 'chess'))[0].rating, 1200);
});

console.log(failures ? `${failures} TEST(S) EN ÉCHEC` : 'TOUS LES TESTS DES JEUX OK');
process.exit(failures ? 1 : 0);
