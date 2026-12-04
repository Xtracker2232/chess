// Puissance 4 — module ES partagé entre le navigateur et le serveur.
// Grille de 7 colonnes × 6 rangées. Rouge = 'w' (commence), Jaune = 'b'.
// Un coup = numéro de colonne, de '1' à '7' (les lettres 'a' à 'g' sont aussi acceptées).
// Case i = rangée * 7 + colonne, la rangée 0 étant celle du bas.

export const COLS = 7, ROWS = 6;
export const LETTERS = 'abcdefg';

// Les 69 alignements de 4 cases possibles
export const LINES = (() => {
  const lines = [];
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
    for (const [dr, dc] of [[0, 1], [1, 0], [1, 1], [1, -1]]) {
      const r3 = r + 3 * dr, c3 = c + 3 * dc;
      if (r3 < 0 || r3 >= ROWS || c3 < 0 || c3 >= COLS) continue;
      lines.push([0, 1, 2, 3].map((k) => (r + k * dr) * COLS + c + k * dc));
    }
  }
  return lines;
})();

// Colonne (0 à 6) désignée par un coup, ou -1
export function parseColumn(x) {
  const s = String(x ?? '').trim().toLowerCase();
  if (/^[1-7]$/.test(s)) return +s - 1;
  if (/^[a-g]$/.test(s)) return LETTERS.indexOf(s);
  return -1;
}

// Cases alignées (4 ou plus) passant par la case i, sinon null
function winningCells(cells, i) {
  const p = cells[i];
  const r = Math.floor(i / COLS), c = i % COLS;
  const found = new Set();
  for (const [dr, dc] of [[0, 1], [1, 0], [1, 1], [1, -1]]) {
    const run = [i];
    for (const s of [1, -1]) {
      let rr = r + s * dr, cc = c + s * dc;
      while (rr >= 0 && rr < ROWS && cc >= 0 && cc < COLS && cells[rr * COLS + cc] === p) { run.push(rr * COLS + cc); rr += s * dr; cc += s * dc; }
    }
    if (run.length >= 4) run.forEach((x) => found.add(x));
  }
  return found.size ? [...found].sort((a, b) => a - b) : null;
}

export class Connect4 {
  constructor() {
    this.cells = new Array(COLS * ROWS).fill(null); // null | 'w' | 'b'
    this.heights = new Array(COLS).fill(0);
    this.history = []; // coups joués : '1' à '7'
    this.win = null; // cases gagnantes
  }
  get id() { return 'connect4'; }
  turn() { return this.history.length % 2 ? 'b' : 'w'; }
  isOver() { return !!this.win || this.history.length === COLS * ROWS; }
  moves() {
    if (this.isOver()) return [];
    const out = [];
    for (let c = 0; c < COLS; c++) if (this.heights[c] < ROWS) out.push(String(c + 1));
    return out;
  }
  // Case où tomberait un pion joué dans la colonne c (0 à 6), ou -1 si elle est pleine
  dropCell(c) { return this.heights[c] < ROWS ? this.heights[c] * COLS + c : -1; }
  move(x) {
    const c = parseColumn(x);
    if (c < 0 || this.isOver() || this.heights[c] >= ROWS) return null;
    const i = this.heights[c] * COLS + c;
    this.cells[i] = this.turn();
    this.heights[c]++;
    this.history.push(String(c + 1));
    this.win = winningCells(this.cells, i);
    return String(c + 1);
  }
  undo() {
    const last = this.history.pop();
    if (!last) return null;
    const c = +last - 1;
    this.heights[c]--;
    this.cells[this.heights[c] * COLS + c] = null;
    this.win = null;
    return last;
  }
  result() {
    if (this.win) return { over: true, winner: this.cells[this.win[0]], reason: '4 pions alignés', line: this.win };
    if (this.history.length === COLS * ROWS) return { over: true, winner: null, reason: 'grille pleine' };
    return { over: false };
  }
  key() { return this.cells.map((x) => x || '.').join('') + this.turn(); }
  // Le camp c peut-il encore aligner 4 pions ? (fin au temps : sinon c'est nulle)
  canWin(c) {
    const opp = c === 'w' ? 'b' : 'w';
    return LINES.some((l) => l.every((i) => this.cells[i] !== opp));
  }
}
