// IA du Puissance 4 : negamax avec élagage alpha-bêta, approfondissement itératif limité en temps,
// colonnes du centre d'abord, table de transposition (clés de Zobrist), gains / parades immédiats.
import { COLS, ROWS, LINES } from '../../public/games/connect4.js';

const N = COLS * ROWS;
const CELL_LINES = Array.from({ length: N }, (_, i) => LINES.flatMap((l, k) => (l.includes(i) ? [k] : [])));
const ORDER = [3, 2, 4, 1, 5, 0, 6];
const WIN = 100_000;
const W = [0, 1, 8, 60]; // valeur d'un alignement encore possible avec 0..3 de mes pions

let seed = 0x9e3779b9;
const rnd32 = () => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return seed >>> 0; };
const Z = [0, 1].map(() => [Uint32Array.from({ length: N }, rnd32), Uint32Array.from({ length: N }, rnd32)]);

export const LEVELS = {
  1: { name: 'Facile', depth: 2, random: 0.2, noise: 30 },
  2: { name: 'Moyen', depth: 5, ms: 1000, noise: 2 },
  3: { name: 'Fort', depth: 9, ms: 1500 },
  4: { name: 'Expert', depth: N, ms: 1500 },
};

const STOP = Symbol('stop');

class Search {
  constructor(history) {
    this.cells = new Int8Array(N).fill(-1);
    this.h = new Int8Array(COLS);
    this.cnt = [new Int8Array(LINES.length), new Int8Array(LINES.length)];
    this.n = 0; this.k1 = 0; this.k2 = 0;
    this.tt = new Map();
    this.nodes = 0; this.deadline = Infinity;
    for (const m of history) this.play(+m - 1);
  }
  play(c) {
    const p = this.n & 1, i = this.h[c] * COLS + c;
    this.cells[i] = p; this.h[c]++;
    for (const k of CELL_LINES[i]) this.cnt[p][k]++;
    this.k1 ^= Z[p][0][i]; this.k2 ^= Z[p][1][i]; this.n++;
  }
  unplay(c) {
    this.n--;
    const p = this.n & 1;
    this.h[c]--;
    const i = this.h[c] * COLS + c;
    this.cells[i] = -1;
    for (const k of CELL_LINES[i]) this.cnt[p][k]--;
    this.k1 ^= Z[p][0][i]; this.k2 ^= Z[p][1][i];
  }
  // Le camp p gagnerait-il en jouant dans la colonne c ?
  winsAt(c, p) {
    if (this.h[c] >= ROWS) return false;
    const cnt = this.cnt[p];
    for (const k of CELL_LINES[this.h[c] * COLS + c]) if (cnt[k] === 3) return true;
    return false;
  }
  evaluate() { // du point de vue du camp au trait
    const me = this.n & 1, a = this.cnt[me], b = this.cnt[me ^ 1];
    let s = 0;
    for (let k = 0; k < a.length; k++) {
      if (b[k] === 0) { s += W[a[k]]; if (a[k] === 3) s += this.threat(k, me); }
      else if (a[k] === 0) { s -= W[b[k]]; if (b[k] === 3) s -= this.threat(k, me ^ 1); }
    }
    for (let r = 0; r < ROWS; r++) { const p = this.cells[r * COLS + 3]; if (p === me) s += 4; else if (p >= 0) s -= 4; } // colonne du centre
    return s;
  }
  // Bonus d'une menace (3 pions + 1 case vide) : en fin de partie, Rouge (camp 0) profite des menaces
  // sur les rangées impaires (1, 3, 5) et Jaune des rangées paires : c'est la règle de parité.
  threat(k, p) {
    const e = LINES[k].find((i) => this.cells[i] < 0);
    const r = (e / COLS) | 0;
    return (r & 1) === p ? 50 : 15;
  }
  key() { return this.k1 * 2097152 + (this.k2 >>> 11); }

  negamax(depth, alpha, beta, ply) {
    if ((++this.nodes & 4095) === 0 && Date.now() > this.deadline) throw STOP;
    if (this.n === N) return 0;
    const me = this.n & 1;
    for (const c of ORDER) if (this.winsAt(c, me)) return WIN - ply;
    let forced = -1, threats = 0;
    for (const c of ORDER) if (this.winsAt(c, me ^ 1)) { forced = c; threats++; }
    if (threats > 1) return -(WIN - ply - 1); // deux menaces : on ne peut pas tout parer
    if (depth <= 0) return this.evaluate();
    const key = this.key();
    const e = this.tt.get(key);
    let ttMove = -1;
    if (e) {
      ttMove = e.m;
      if (e.d >= depth) {
        if (e.f === 0) return e.v;
        if (e.f === 1 && e.v > alpha) alpha = e.v;
        else if (e.f === 2 && e.v < beta) beta = e.v;
        if (alpha >= beta) return e.v;
      }
    }
    const a0 = alpha;
    let best = -Infinity, bestMove = -1;
    const moves = forced >= 0 ? [forced] : ttMove >= 0 ? [ttMove, ...ORDER.filter((c) => c !== ttMove)] : ORDER;
    for (const c of moves) {
      if (this.h[c] >= ROWS) continue;
      // jouer sous une case gagnante de l'adversaire lui offre la victoire : on le regarde en dernier recours
      this.play(c);
      const v = -this.negamax(depth - 1, -beta, -alpha, ply + 1);
      this.unplay(c);
      if (v > best) { best = v; bestMove = c; }
      if (v > alpha) alpha = v;
      if (alpha >= beta) break;
    }
    if (this.tt.size > 2_000_000) this.tt.clear();
    this.tt.set(key, { d: depth, v: best, m: bestMove, f: best <= a0 ? 2 : best >= beta ? 1 : 0 });
    return best;
  }

  // Score exact de chaque coup à la profondeur donnée (fenêtre complète)
  scoreAll(cols, depth) {
    return cols.map((c) => { this.play(c); const v = -this.negamax(depth - 1, -Infinity, Infinity, 1); this.unplay(c); return { c, v }; });
  }
}

const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

// Meilleur coup pour la partie (liste des coups '1'..'7') au niveau donné. Renvoie '1'..'7'.
export function bestMove(history, level = 2) {
  const L = LEVELS[level] || LEVELS[2];
  const s = new Search(history);
  const me = s.n & 1;
  const legal = ORDER.filter((c) => s.h[c] < ROWS);
  if (!legal.length) return null;
  const win = legal.find((c) => s.winsAt(c, me));
  if (win != null) return String(win + 1);
  if (L.random && Math.random() < L.random) return String(pick(legal) + 1);
  if (s.n === 0 && !L.noise) return '4'; // ouverture : le centre est le meilleur premier coup
  s.deadline = L.ms ? Date.now() + L.ms : Infinity;

  if (L.noise) { // niveaux faciles : un peu de hasard entre les coups proches
    let scored;
    for (let d = 1; d <= L.depth; d++) {
      try { scored = s.scoreAll(legal, d); } catch (e) { if (e !== STOP) throw e; break; }
    }
    const top = Math.max(...scored.map((x) => x.v));
    const close = scored.filter((x) => x.v === top || (x.v > -WIN / 2 && x.v >= top - L.noise));
    return String(pick(close).c + 1);
  }

  let best = legal[0], bestScore = -Infinity;
  let order = legal;
  for (let d = 1; d <= L.depth && d <= N - s.n; d++) {
    let iterBest = -1, iterScore = -Infinity, alpha = -Infinity;
    const scores = new Map();
    try {
      for (const c of order) {
        s.play(c);
        const v = -s.negamax(d - 1, -Infinity, -alpha, 1);
        s.unplay(c);
        scores.set(c, v);
        if (v > iterScore) { iterScore = v; iterBest = c; }
        if (v > alpha) alpha = v;
      }
    } catch (e) { if (e !== STOP) throw e; break; }
    best = iterBest; bestScore = iterScore;
    order = [...order].sort((x, y) => scores.get(y) - scores.get(x));
    if (Math.abs(bestScore) > WIN / 2) break; // gain ou perte forcés trouvés
  }
  return String(best + 1);
}
