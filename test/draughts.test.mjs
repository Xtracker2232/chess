// Tests des Dames internationales : perft, règles de prise, promotion, fins de partie, IA.
import assert from 'node:assert/strict';
import { Draughts, perft, startCells } from '../public/games/draughts.js';
import { bestMove } from '../server/ai/draughts.js';

let failures = 0;
function test(name, fn) {
  try { fn(); console.log('ok  ', name); }
  catch (e) { failures++; console.log('ÉCHEC', name, '\n     ', e.message); }
}
// Position à la main : { w: [cases des pions blancs], W: [dames blanches], b: [...], B: [...] }
function setup(pieces, side = 'w') {
  const g = new Draughts();
  g.cells = new Int8Array(50);
  for (const [k, list] of Object.entries(pieces)) for (const n of list) g.cells[n - 1] = { w: 1, W: 2, b: -1, B: -2 }[k];
  g.side = side === 'w' ? 1 : -1;
  g.keys = [g.key()]; g._legal = null;
  return g;
}

test('perft depuis la position de départ (valeurs de référence)', () => {
  // valeurs publiées par les auteurs de moteurs (damforum.nl) : 9, 81, 658, 4265, 27117, 167140
  [9, 81, 658, 4265, 27117, 167140].forEach((n, d) => assert.equal(perft(startCells(), 1, d + 1), n, `profondeur ${d + 1}`));
});

test('départ : 20 pions chacun, les Blancs commencent', () => {
  const g = new Draughts();
  assert.equal(g.turn(), 'w');
  assert.equal(g.cells.filter((p) => p === 1).length, 20);
  assert.equal(g.cells.filter((p) => p === -1).length, 20);
  assert.deepEqual(g.moves().sort(), ['31-26', '31-27', '32-27', '32-28', '33-28', '33-29', '34-29', '34-30', '35-30']);
  assert.equal(g.move('32-28'), '32-28');
  assert.equal(g.turn(), 'b');
  assert.equal(g.move('28-23'), null); // pas son tour
  assert.equal(g.move('19-24'), '19-24');
});

test('prise obligatoire', () => {
  const g = setup({ w: [32, 40], b: [27] });
  assert.deepEqual(g.moves(), ['32x21']);
  assert.equal(g.mustCapture(), true);
  assert.equal(g.move('40-35'), null);
});

test('règle de la majorité : la rafle de 3 plutôt que celle de 2', () => {
  const g = setup({ w: [32], b: [27, 17, 8, 28, 19] });
  const l = g.legal();
  assert.equal(l.length, 1);
  assert.equal(l[0].caps.length, 3);
  assert.deepEqual(g.moves(), ['32x3']);
  assert.equal(g.move('32x21x12x3'), '32x3'); // les cases intermédiaires sont acceptées
  assert.equal(g.cells[2], 2); // finit sur la dernière rangée : dame
  assert.equal(g.cells.filter((p) => p === -1).length, 2); // 27, 17, 8 retirées, 28 et 19 restent
});

test('pion qui prend en arrière', () => {
  const g = setup({ w: [23], b: [29] });
  assert.deepEqual(g.moves(), ['23x34']);
});

test('promotion seulement en fin de rafle', () => {
  const g = setup({ w: [11], b: [7, 8] });
  assert.deepEqual(g.moves(), ['11x13']); // passe par la case 2 (dernière rangée) puis repart
  g.move('11x13');
  assert.equal(g.cells[12], 1, 'reste un pion');
});

test('dame : prise à distance, plusieurs cases d’arrivée', () => {
  const g = setup({ W: [46], b: [32] });
  assert.deepEqual(g.moves().sort(), ['46x10', '46x14', '46x19', '46x23', '46x28', '46x5']);
});

test('coup turc : on ne saute pas deux fois la même pièce, et elle bloque le passage', () => {
  // depuis 28, revenir vers le bas-gauche ferait repasser sur 32 (déjà prise)
  const g = setup({ W: [46], b: [32] });
  for (const m of g.legal()) assert.equal(m.caps.length, 1);
  // pièce prise encore sur le damier : elle bloque. Dame en 50 : prend 39 puis 18 (deux prises), et ne peut
  // pas traverser 39 à nouveau pour prendre 44.
  const h = setup({ W: [50], b: [39, 18, 44] });
  for (const m of h.legal()) assert.equal(new Set(m.caps).size, m.caps.length, 'pièce prise deux fois');
});

test('dame volante : déplacement de plusieurs cases', () => {
  const g = setup({ W: [46], b: [5] });
  assert.ok(g.moves().includes('46-10'));
  assert.ok(g.moves().includes('46-41'));
});

test('victoire par blocage', () => {
  const g = setup({ w: [46], b: [41, 37] });
  assert.deepEqual(g.moves(), []);
  const r = g.result();
  assert.deepEqual([r.over, r.winner], [true, 'b']);
  assert.match(r.reason, /blocage/);
});

test('victoire : plus de pièces', () => {
  const g = setup({ w: [32], b: [27] });
  g.move('32x21');
  assert.deepEqual(g.result(), { over: true, winner: 'w', reason: 'plus de pièces' });
});

test('nulle des 25 coups (dames seulement, sans prise)', () => {
  const g = setup({ W: [46], B: [5] });
  g.quiet = 49;
  assert.equal(g.result().over, false);
  g.move('46-41');
  assert.deepEqual(g.result(), { over: true, winner: null, reason: 'règle des 25 coups' });
  assert.deepEqual(g.moves(), []);
  g.undo();
  assert.equal(g.result().over, false);
  const h = setup({ W: [46], b: [5] }, 'b'); h.quiet = 49;
  h.move('5-10'); // mouvement de pion : le compteur repart
  assert.equal(h.quiet, 0);
});

test('nulle par triple répétition', () => {
  const g = setup({ W: [46], B: [1] });
  for (const m of ['46-41', '1-6', '41-46', '6-1', '46-41', '1-6', '41-46', '6-1']) assert.ok(g.move(m), m);
  assert.deepEqual(g.result(), { over: true, winner: null, reason: 'triple répétition' });
});

test('annuler un coup', () => {
  const g = new Draughts();
  const k = g.key();
  g.move('32-28'); g.move('19-23'); g.move('28x19');
  assert.equal(g.history.join(' '), '32-28 19-23 28x19');
  g.undo(); g.undo(); g.undo();
  assert.equal(g.key(), k);
  assert.equal(g.history.length, 0);
});

test('notation complète en cas d’ambiguïté', () => {
  // Dame en 46 : deux rafles différentes de 46 vers la même case ? On vérifie surtout que chaque texte rejoue le bon coup.
  const g = new Draughts();
  for (const t of g.moves()) { const c = new Draughts(); assert.equal(c.move(t), t); }
});

test('IA : prend la rafle obligatoire et gagne du matériel', () => {
  for (const lv of [1, 2, 3, 4]) {
    const g = setup({ w: [32], b: [27, 17, 8, 28, 19] });
    assert.equal(bestMove(g, lv), '32x3', `niveau ${lv}`);
  }
});

test('IA : évite de donner une pièce', () => {
  // Pion blanc en 33 : 33-28 se ferait prendre par 22 (22x33) ; 33-29 est sûr
  const g = setup({ w: [33, 47], b: [22, 3] });
  for (const lv of [2, 3, 4]) assert.equal(bestMove(g, lv) === '33-28', false, `niveau ${lv}`);
});

test('IA Expert : répond dans le temps', () => {
  const g = new Draughts();
  const t = Date.now();
  const m = bestMove(g, 4);
  assert.ok(g.moves().includes(m));
  assert.ok(Date.now() - t < 4000, `${Date.now() - t} ms`);
});

test('IA Fort contre IA Facile : le Fort ne perd pas', () => {
  const g = new Draughts();
  while (!g.result().over && g.history.length < 200) g.move(bestMove(g, g.turn() === 'w' ? 3 : 1));
  assert.notEqual(g.result().winner, 'b', g.history.join(' '));
});

console.log(failures ? `${failures} TEST(S) EN ÉCHEC` : 'TOUS LES TESTS DES DAMES OK');
process.exit(failures ? 1 : 0);
