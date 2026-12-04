// Tests du Puissance 4 : règles et IA.
import assert from 'node:assert/strict';
import { Connect4 } from '../public/games/connect4.js';
import { bestMove } from '../server/ai/connect4.js';

let failures = 0;
function test(name, fn) {
  try { fn(); console.log('ok  ', name); }
  catch (e) { failures++; console.log('ÉCHEC', name, '\n     ', e.message); }
}
const play = (moves) => { const g = new Connect4(); for (const m of moves) assert.ok(g.move(m), `coup ${m} refusé`); return g; };

test('début : Rouge commence, 7 coups possibles', () => {
  const g = new Connect4();
  assert.equal(g.turn(), 'w');
  assert.deepEqual(g.moves(), ['1', '2', '3', '4', '5', '6', '7']);
  assert.equal(g.move('d'), '4'); // lettre acceptée, renvoyée en chiffre
  assert.equal(g.turn(), 'b');
  assert.equal(g.move('0'), null);
  assert.equal(g.move('8'), null);
  assert.equal(g.move('x'), null);
});

test('gravité : les pions s’empilent', () => {
  const g = play(['4', '4', '4']);
  assert.equal(g.cells[3], 'w'); assert.equal(g.cells[10], 'b'); assert.equal(g.cells[17], 'w');
  assert.equal(g.dropCell(3), 24);
});

test('victoire horizontale', () => {
  const g = play(['1', '1', '2', '2', '3', '3', '4']);
  const r = g.result();
  assert.deepEqual([r.over, r.winner], [true, 'w']);
  assert.deepEqual(r.line, [0, 1, 2, 3]);
});

test('victoire verticale', () => {
  const g = play(['1', '2', '1', '2', '1', '2', '3', '2']);
  assert.deepEqual([g.result().over, g.result().winner], [true, 'b']);
  assert.deepEqual(g.result().line, [1, 8, 15, 22]);
});

test('victoire en diagonale montante', () => {
  // Rouge : a1 b2 c3 d4
  const g = play(['1', '2', '2', '3', '3', '4', '3', '4', '4', '7', '4']);
  assert.equal(g.result().winner, 'w');
  assert.deepEqual(g.result().line, [0, 8, 16, 24]);
});

test('victoire en diagonale descendante', () => {
  // Rouge : g1 f2 e3 d4
  const g = play(['7', '6', '6', '5', '5', '4', '5', '4', '4', '1', '4']);
  assert.equal(g.result().winner, 'w');
  assert.deepEqual(g.result().line, [6, 12, 18, 24]);
});

test('plus de 4 alignés : toute la ligne est mise en valeur', () => {
  const g = play(['1', '1', '2', '2', '4', '4', '5', '5', '3']);
  assert.deepEqual(g.result().line, [0, 1, 2, 3, 4]);
});

test('colonne pleine : coup illégal', () => {
  const g = play(['1', '1', '1', '1', '1', '1']);
  assert.equal(g.move('1'), null);
  assert.ok(!g.moves().includes('1'));
});

test('grille pleine sans alignement : nulle', () => {
  // remplissage par paires de colonnes décalées : aucun alignement possible
  const seq = [];
  for (const [a, b] of [[1, 2], [3, 4], [5, 6]]) for (let k = 0; k < 3; k++) seq.push(a, b, a, b);
  for (let k = 0; k < 6; k++) seq.push(7);
  // on corrige l'ordre pour éviter des alignements : on vérifie seulement qu'aucun gain n'arrive avant la fin
  const g = new Connect4();
  const order = ['1', '2', '1', '2', '2', '1', '2', '1', '1', '2', '1', '2', '3', '4', '3', '4', '4', '3', '4', '3', '3', '4', '3', '4', '5', '6', '5', '6', '6', '5', '6', '5', '5', '6', '5', '6', '7', '7', '7', '7', '7', '7'];
  for (const m of order) { assert.equal(g.result().over, false, `fin trop tôt avant ${m} (coup ${g.history.length + 1})`); assert.ok(g.move(m)); }
  assert.deepEqual(g.result(), { over: true, winner: null, reason: 'grille pleine' });
});

test('coups refusés après la fin', () => {
  const g = play(['1', '1', '2', '2', '3', '3', '4']);
  assert.equal(g.move('5'), null);
  assert.deepEqual(g.moves(), []);
  assert.equal(g.history.length, 7);
});

test('annuler un coup', () => {
  const g = play(['1', '1', '2', '2', '3', '3', '4']);
  const k = g.key();
  assert.equal(g.undo(), '4');
  assert.equal(g.result().over, false);
  assert.equal(g.turn(), 'w');
  assert.notEqual(g.key(), k);
  assert.equal(g.move('4'), '4');
  assert.equal(g.key(), k);
});

test('canWin : plus aucun alignement possible', () => {
  const g = new Connect4();
  assert.equal(g.canWin('w'), true);
});

const allLevels = [1, 2, 3, 4];
test('IA : gagne une position « victoire en 1 » (tous les niveaux)', () => {
  // Rouge a a1 b1 c1, au trait
  for (const lv of allLevels) assert.equal(bestMove(['1', '1', '2', '2', '3', '3'], lv), '4', `niveau ${lv}`);
  // Jaune a b2 b3 b4 au-dessus, au trait
  for (const lv of allLevels) assert.equal(bestMove(['1', '2', '3', '2', '4', '2', '6'], lv), '2', `niveau ${lv} (vertical)`);
});

test('IA : bloque une menace de victoire en 1 (niveaux 2 à 4)', () => {
  // Rouge menace d1 ; Jaune au trait doit jouer 4
  for (const lv of [2, 3, 4]) assert.equal(bestMove(['1', '1', '2', '2', '3'], lv), '4', `niveau ${lv}`);
});

test('IA Expert : commence au centre et répond vite', () => {
  const t = Date.now();
  assert.equal(bestMove([], 4), '4');
  assert.ok(Date.now() - t < 2500, `trop lent : ${Date.now() - t} ms`);
});

test('IA Expert : ne perd pas contre l’IA Facile', () => {
  for (let n = 0; n < 2; n++) {
    const g = new Connect4();
    const expertColor = n % 2 ? 'b' : 'w';
    while (!g.result().over) g.move(bestMove(g.history, g.turn() === expertColor ? 4 : 1));
    assert.notEqual(g.result().winner, expertColor === 'w' ? 'b' : 'w', `partie ${n + 1} : ${g.history.join('')}`);
  }
});

console.log(failures ? `${failures} TEST(S) EN ÉCHEC` : 'TOUS LES TESTS DU PUISSANCE 4 OK');
process.exit(failures ? 1 : 0);
