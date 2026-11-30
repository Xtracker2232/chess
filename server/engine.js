// Moteur interne alpha-bêta (secours si Stockfish est absent, et pour les petits niveaux).
import { legalMoves, makeMove, inCheck, colorOf } from '../public/chess.js';

const VAL = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 0 };
// Tables de position (point de vue des blancs, index 0 = a8)
const PST = {
  p: [0,0,0,0,0,0,0,0, 50,50,50,50,50,50,50,50, 10,10,20,30,30,20,10,10, 5,5,10,25,25,10,5,5, 0,0,0,20,20,0,0,0, 5,-5,-10,0,0,-10,-5,5, 5,10,10,-20,-20,10,10,5, 0,0,0,0,0,0,0,0],
  n: [-50,-40,-30,-30,-30,-30,-40,-50, -40,-20,0,0,0,0,-20,-40, -30,0,10,15,15,10,0,-30, -30,5,15,20,20,15,5,-30, -30,0,15,20,20,15,0,-30, -30,5,10,15,15,10,5,-30, -40,-20,0,5,5,0,-20,-40, -50,-40,-30,-30,-30,-30,-40,-50],
  b: [-20,-10,-10,-10,-10,-10,-10,-20, -10,0,0,0,0,0,0,-10, -10,0,5,10,10,5,0,-10, -10,5,5,10,10,5,5,-10, -10,0,10,10,10,10,0,-10, -10,10,10,10,10,10,10,-10, -10,5,0,0,0,0,5,-10, -20,-10,-10,-10,-10,-10,-10,-20],
  r: [0,0,0,0,0,0,0,0, 5,10,10,10,10,10,10,5, -5,0,0,0,0,0,0,-5, -5,0,0,0,0,0,0,-5, -5,0,0,0,0,0,0,-5, -5,0,0,0,0,0,0,-5, -5,0,0,0,0,0,0,-5, 0,0,0,5,5,0,0,0],
  q: [-20,-10,-10,-5,-5,-10,-10,-20, -10,0,0,0,0,0,0,-10, -10,0,5,5,5,5,0,-10, -5,0,5,5,5,5,0,-5, 0,0,5,5,5,5,0,-5, -10,5,5,5,5,5,0,-10, -10,0,5,0,0,0,0,-10, -20,-10,-10,-5,-5,-10,-10,-20],
  k: [-30,-40,-40,-50,-50,-40,-40,-30, -30,-40,-40,-50,-50,-40,-40,-30, -30,-40,-40,-50,-50,-40,-40,-30, -30,-40,-40,-50,-50,-40,-40,-30, -20,-30,-30,-40,-40,-30,-30,-20, -10,-20,-20,-20,-20,-20,-20,-10, 20,20,0,0,0,0,20,20, 20,30,10,0,0,10,30,20],
};

function evaluate(s) {
  let score = 0;
  for (let i = 0; i < 64; i++) {
    const p = s.board[i];
    if (!p) continue;
    const t = p.toLowerCase();
    const w = colorOf(p) === 'w';
    const v = VAL[t] + PST[t][w ? i : (7 - (i >> 3)) * 8 + (i & 7)];
    score += w ? v : -v;
  }
  return s.turn === 'w' ? score : -score;
}

const order = (ms) => ms.sort((a, b) => (b.captured ? 10 * VAL[b.captured.toLowerCase()] - VAL[b.piece.toLowerCase()] : 0) + (b.promotion ? 800 : 0)
  - ((a.captured ? 10 * VAL[a.captured.toLowerCase()] - VAL[a.piece.toLowerCase()] : 0) + (a.promotion ? 800 : 0)));

class Timeout extends Error {}

export function searchBest(state, { maxDepth = 4, timeMs = 2000 } = {}) {
  const deadline = Date.now() + timeMs;
  let nodes = 0;
  const tick = () => { if ((++nodes & 1023) === 0 && Date.now() > deadline) throw new Timeout(); };

  function quiesce(s, alpha, beta, ply) {
    tick();
    const stand = evaluate(s);
    if (stand >= beta || ply > 6) return stand;
    if (stand > alpha) alpha = stand;
    for (const m of order(legalMoves(s).filter((m) => m.captured || m.promotion))) {
      const sc = -quiesce(makeMove(s, m), -beta, -alpha, ply + 1);
      if (sc >= beta) return sc;
      if (sc > alpha) alpha = sc;
    }
    return alpha;
  }

  function negamax(s, depth, alpha, beta, ply) {
    tick();
    const ms = legalMoves(s);
    if (!ms.length) return inCheck(s) ? -100000 + ply : 0;
    if (depth === 0) return quiesce(s, alpha, beta, 0);
    let best = -Infinity;
    for (const m of order(ms)) {
      const sc = -negamax(makeMove(s, m), depth - 1, -beta, -alpha, ply + 1);
      if (sc > best) best = sc;
      if (sc > alpha) alpha = sc;
      if (alpha >= beta) break;
    }
    return best;
  }

  let root = order(legalMoves(state));
  if (!root.length) return null;
  let bestMove = root[0], bestScore = 0, scored = root.map((m) => ({ move: m, score: 0 }));
  for (let d = 1; d <= maxDepth; d++) {
    try {
      const res = [];
      let alpha = -Infinity;
      for (const m of root) {
        const sc = -negamax(makeMove(state, m), d - 1, -Infinity, -alpha === Infinity ? Infinity : -alpha + 1, 1);
        res.push({ move: m, score: sc });
        if (sc > alpha) alpha = sc;
      }
      res.sort((a, b) => b.score - a.score);
      scored = res; bestMove = res[0].move; bestScore = res[0].score;
      root = res.map((r) => r.move);
    } catch (e) {
      if (e instanceof Timeout) break;
      throw e;
    }
  }
  return { move: bestMove, score: bestScore, ranked: scored };
}
