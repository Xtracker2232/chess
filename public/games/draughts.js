// Dames internationales (10 × 10, règles de la FMJD) — module ES partagé entre le navigateur et le serveur.
// Les 50 cases foncées sont numérotées de 1 à 50, de gauche à droite et de haut en bas (case 1 en haut à
// gauche, du côté des Noirs). Dans le code, la case n a l'indice n - 1. Les Blancs ('w') commencent, en bas.
// Pièces : 1 = pion blanc, 2 = dame blanche, -1 = pion noir, -2 = dame noire, 0 = vide.
// Notation : déplacement « 32-28 », prise « 28x19 ». Si deux rafles vont de la même case à la même case,
// on écrit toutes les cases d'arrivée : « 28x19x10 ».

export const SIZE = 10;
// ligne / colonne (0 en haut à gauche) de la case d'indice i, et inversement
export const rowOf = (i) => (i / 5) | 0;
export const colOf = (i) => { const r = rowOf(i); return 2 * (i % 5) + (r % 2 === 0 ? 1 : 0); };
export const squareAt = (r, c) => (r < 0 || r >= SIZE || c < 0 || c >= SIZE || (r + c) % 2 === 0 ? -1 : r * 5 + (c >> 1));

// Diagonales : 0 = haut-gauche, 1 = haut-droite, 2 = bas-gauche, 3 = bas-droite
const DIRS = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
// RAYS[i][d] = cases rencontrées depuis i dans la direction d, dans l'ordre
export const RAYS = Array.from({ length: 50 }, (_, i) => DIRS.map(([dr, dc]) => {
  const out = [];
  for (let r = rowOf(i) + dr, c = colOf(i) + dc, s; (s = squareAt(r, c)) >= 0; r += dr, c += dc) out.push(s);
  return out;
}));
const FORWARD = { 1: [0, 1], [-1]: [2, 3] }; // les Blancs montent, les Noirs descendent

export function startCells() {
  const cells = new Int8Array(50);
  for (let i = 0; i < 20; i++) cells[i] = -1;
  for (let i = 30; i < 50; i++) cells[i] = 1;
  return cells;
}

// Toutes les prises du camp `side` (1 ou -1) ; seules celles qui prennent le plus de pièces sont gardées.
function captureMoves(cells, side) {
  let best = 1, out = [];
  const seen = new Set();
  for (let from = 0; from < 50; from++) {
    const piece = cells[from];
    if (piece * side <= 0) continue;
    const king = piece === 2 || piece === -2;
    cells[from] = 0; // la case de départ est libre pendant la rafle
    const path = [from], caps = [];
    const dfs = (at) => {
      let more = false;
      for (let d = 0; d < 4; d++) {
        const ray = RAYS[at][d];
        let i = 0;
        if (king) while (i < ray.length && cells[ray[i]] === 0) i++;
        if (i >= ray.length - 1) continue;
        const victim = ray[i];
        if (cells[victim] * side >= 0 || caps.includes(victim)) continue; // pièce amie, vide, ou déjà prise (coup turc)
        for (let j = i + 1; j < ray.length && cells[ray[j]] === 0; j++) {
          more = true;
          path.push(ray[j]); caps.push(victim);
          dfs(ray[j]);
          path.pop(); caps.pop();
          if (!king) break; // un pion atterrit juste derrière
        }
      }
      if (!more && caps.length >= best) {
        const key = `${from}-${at}:${[...caps].sort((a, b) => a - b).join(',')}`;
        if (caps.length > best) { best = caps.length; out = []; seen.clear(); }
        if (!seen.has(key)) { seen.add(key); out.push({ from, to: at, path: [...path], caps: [...caps] }); }
      }
    };
    dfs(from);
    cells[from] = piece;
  }
  return out;
}

function quietMoves(cells, side) {
  const out = [];
  for (let from = 0; from < 50; from++) {
    const piece = cells[from];
    if (piece * side <= 0) continue;
    const king = piece === 2 || piece === -2;
    for (const d of king ? [0, 1, 2, 3] : FORWARD[side]) {
      for (const to of RAYS[from][d]) {
        if (cells[to] !== 0) break;
        out.push({ from, to, path: [from, to], caps: [] });
        if (!king) break;
      }
    }
  }
  return out;
}

// Coups légaux : la prise est obligatoire, et il faut prendre le plus de pièces possible.
export function legalMoves(cells, side) {
  const caps = captureMoves(cells, side);
  return caps.length ? caps : quietMoves(cells, side);
}

// Joue le coup sur une copie et la renvoie. Promotion seulement si le pion termine sur la dernière rangée.
export function applyMove(cells, m) {
  const next = Int8Array.from(cells);
  const piece = next[m.from];
  next[m.from] = 0;
  for (const c of m.caps) next[c] = 0;
  next[m.to] = piece === 1 && m.to < 5 ? 2 : piece === -1 && m.to >= 45 ? -2 : piece;
  return next;
}

const num = (i) => i + 1;
export const moveText = (m, full = false) => (m.caps.length ? (full ? m.path.map(num).join('x') : `${num(m.from)}x${num(m.to)}`) : `${num(m.from)}-${num(m.to)}`);
// Notation d'un coup parmi les coups légaux : chemin complet seulement s'il y a ambiguïté
export function notationOf(m, legal) {
  const twin = legal.some((x) => x !== m && x.from === m.from && x.to === m.to);
  return moveText(m, twin);
}

// Coups correspondant à un texte « 32-28 », « 28x19 » ou « 28x19x10 » (cases intermédiaires facultatives)
export function matchMoves(text, legal) {
  const n = String(text ?? '').match(/\d+/g)?.map((x) => +x - 1);
  if (!n || n.length < 2 || n.some((x) => x < 0 || x > 49)) return [];
  return legal.filter((m) => {
    if (m.from !== n[0] || m.to !== n[n.length - 1]) return false;
    let k = 1; // les cases intermédiaires données doivent apparaître dans l'ordre sur le chemin
    for (const p of m.path.slice(1, -1)) if (k < n.length - 1 && p === n[k]) k++;
    return k === n.length - 1;
  });
}

export function perft(cells, side, depth) {
  const ms = legalMoves(cells, side);
  if (depth === 1) return ms.length;
  let n = 0;
  for (const m of ms) n += perft(applyMove(cells, m), -side, depth - 1);
  return n;
}

export class Draughts {
  constructor() {
    this.cells = startCells();
    this.side = 1; // 1 = Blancs au trait
    this.quiet = 0; // demi-coups consécutifs de dames sans prise ni mouvement de pion (règle des 25 coups)
    this.history = [];
    this.stack = [];
    this.keys = [this.key()];
    this._legal = null;
  }
  get id() { return 'draughts'; }
  turn() { return this.side === 1 ? 'w' : 'b'; }
  key() { return this.cells.join(',') + (this.side === 1 ? 'w' : 'b'); }
  // Coups légaux détaillés : { from, to, path, caps } (indices 0 à 49)
  legal() {
    if (!this._legal) this._legal = this.isDrawn() ? [] : legalMoves(this.cells, this.side);
    return this._legal;
  }
  moves() { const l = this.legal(); return l.map((m) => notationOf(m, l)); }
  mustCapture() { return this.legal().length > 0 && this.legal()[0].caps.length > 0; }
  move(x) {
    const legal = this.legal();
    const found = typeof x === 'object' && x ? legal.filter((m) => m === x) : matchMoves(x, legal);
    if (found.length !== 1) return null;
    const m = found[0];
    const text = notationOf(m, legal);
    const piece = this.cells[m.from];
    this.stack.push({ cells: this.cells, quiet: this.quiet });
    this.quiet = (piece === 2 || piece === -2) && !m.caps.length ? this.quiet + 1 : 0;
    this.cells = applyMove(this.cells, m);
    this.side = -this.side;
    this.history.push(text);
    this.keys.push(this.key());
    this._legal = null;
    this.last = m;
    return text;
  }
  undo() {
    const s = this.stack.pop();
    if (!s) return null;
    this.cells = s.cells; this.quiet = s.quiet; this.side = -this.side;
    this.keys.pop();
    this._legal = null; this.last = null;
    return this.history.pop();
  }
  isThreefold() { const k = this.keys[this.keys.length - 1]; return this.keys.filter((x) => x === k).length >= 3; }
  isDrawn() { return this.isThreefold() || this.quiet >= 50; }
  result() {
    if (this.isThreefold()) return { over: true, winner: null, reason: 'triple répétition' };
    if (this.quiet >= 50) return { over: true, winner: null, reason: 'règle des 25 coups' };
    if (!this.legal().length) {
      const hasPieces = this.cells.some((p) => p * this.side > 0);
      return { over: true, winner: this.side === 1 ? 'b' : 'w', reason: hasPieces ? 'blocage (plus de coup possible)' : 'plus de pièces' };
    }
    return { over: false };
  }
  canWin(c) { const s = c === 'w' ? 1 : -1; return this.cells.some((p) => p * s > 0); }
}
