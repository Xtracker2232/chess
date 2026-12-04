// IA des Dames internationales : negamax alpha-bêta, approfondissement itératif limité en temps,
// recherche prolongée tant qu'il y a des prises (quiescence), évaluation matériel + position.
import { Draughts, legalMoves, applyMove, notationOf, rowOf, colOf } from '../../public/games/draughts.js';

export const LEVELS = {
  1: { name: 'Facile', depth: 2, noise: 60, random: 0.15 },
  2: { name: 'Moyen', depth: 4, ms: 800, noise: 10 },
  3: { name: 'Fort', depth: 7, ms: 1500 },
  4: { name: 'Expert', depth: 30, ms: 3000 },
};
const WIN = 100_000;
const STOP = Symbol('stop');

// Bonus de position précalculés par case (point de vue des Blancs ; on retourne le damier pour les Noirs)
const ADV = Array.from({ length: 50 }, (_, i) => (9 - rowOf(i)) * 4); // avancement d'un pion blanc
const CENTER = Array.from({ length: 50 }, (_, i) => { const r = rowOf(i), c = colOf(i); return (c >= 2 && c <= 7 ? 4 : 0) + (r >= 3 && r <= 6 && c >= 3 && c <= 6 ? 6 : 0); });
const BACK = Array.from({ length: 50 }, (_, i) => (rowOf(i) === 9 && [46, 48].includes(i) ? 12 : rowOf(i) === 9 ? 6 : 0)); // cases 47 et 49 : gardes classiques

// Évaluation du point de vue du camp `side` (1 = Blancs)
function evaluate(cells, side) {
  let s = 0, men = 0;
  for (let i = 0; i < 50; i++) { const p = cells[i]; if (p === 1 || p === -1) men++; }
  const endgame = men <= 12;
  for (let i = 0; i < 50; i++) {
    const p = cells[i];
    if (!p) continue;
    let v;
    if (p === 1) v = 100 + ADV[i] * (endgame ? 2 : 1) + CENTER[i] + (endgame ? 0 : BACK[i]);
    else if (p === -1) v = -(100 + ADV[49 - i] * (endgame ? 2 : 1) + CENTER[49 - i] + (endgame ? 0 : BACK[49 - i]));
    else if (p === 2) v = 320 + CENTER[i];
    else v = -(320 + CENTER[49 - i]);
    s += v;
  }
  return s * side;
}

class Search {
  constructor() { this.nodes = 0; this.deadline = Infinity; }
  negamax(cells, side, depth, alpha, beta, ply) {
    if ((++this.nodes & 2047) === 0 && Date.now() > this.deadline) throw STOP;
    const moves = legalMoves(cells, side);
    if (!moves.length) return -(WIN - ply); // plus de coup : perdu
    const capture = moves[0].caps.length > 0;
    if (depth <= 0 && !capture) return evaluate(cells, side);
    if (depth <= 0 && ply > 40) return evaluate(cells, side); // garde-fou
    if (moves.length === 1) depth++; // coup forcé : on ne compte pas la profondeur
    let best = -Infinity;
    for (const m of moves) {
      const v = -this.negamax(applyMove(cells, m), -side, depth - 1, -beta, -alpha, ply + 1);
      if (v > best) best = v;
      if (v > alpha) alpha = v;
      if (alpha >= beta) break;
    }
    return best;
  }
}

const pick = (a) => a[Math.floor(Math.random() * a.length)];

// Meilleur coup (notation officielle) pour une partie : liste de coups depuis le départ, ou objet Draughts.
export function bestMove(game, level = 2) {
  if (Array.isArray(game)) { const g = new Draughts(); for (const m of game) g.move(m); game = g; }
  const L = LEVELS[level] || LEVELS[2];
  const legal = game.legal();
  if (!legal.length) return null;
  const text = (m) => notationOf(m, legal);
  if (legal.length === 1) return text(legal[0]);
  if (L.random && Math.random() < L.random) return text(pick(legal));
  const s = new Search();
  s.deadline = L.ms ? Date.now() + L.ms : Infinity;
  const side = game.side;
  let order = legal.map((m) => ({ m, v: 0 }));
  let best = order[0].m;
  for (let d = 1; d <= L.depth; d++) {
    let alpha = -Infinity;
    const scored = [];
    try {
      for (const x of order) {
        // niveaux faciles : fenêtre complète pour avoir le vrai score de chaque coup (et choisir parmi les proches)
        const v = -s.negamax(applyMove(game.cells, x.m), -side, d - 1, -Infinity, L.noise ? Infinity : -alpha, 1);
        scored.push({ m: x.m, v });
        if (v > alpha) alpha = v;
      }
    } catch (e) { if (e !== STOP) throw e; break; }
    scored.sort((a, b) => b.v - a.v);
    order = scored;
    best = scored[0].m;
    if (L.noise) { const close = scored.filter((x) => x.v >= scored[0].v - L.noise); best = pick(close).m; }
    if (Math.abs(scored[0].v) > WIN / 2) break; // gain ou perte forcés trouvés
  }
  return text(best);
}
