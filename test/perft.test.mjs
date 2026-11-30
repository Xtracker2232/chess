import { parseFen, perft, Chess, START_FEN } from '../public/chess.js';
const cases = [
  [START_FEN, [20, 400, 8902, 197281]],
  ['r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1', [48, 2039, 97862]],
  ['8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1', [14, 191, 2812, 43238]],
  ['r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1', [6, 264, 9467]],
  ['rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8', [44, 1486, 62379]],
];
let ok = true;
for (const [fen, exp] of cases) exp.forEach((n, d) => { const got = perft(parseFen(fen), d + 1); if (got !== n) { ok = false; console.log('FAIL', fen, d + 1, got, n); } });
const g = new Chess();
for (const m of ['e4','e5','Qh5','Nc6','Bc4','Nf6','Qxf7#']) if (!g.move(m)) { ok=false; console.log('bad', m); }
console.log(g.pgnMoves(), g.result());
if (!g.isCheckmate()) ok = false;
const h = new Chess(); ['Nf3','Nf6','Ng1','Ng8','Nf3','Nf6','Ng1','Ng8'].forEach(m=>h.move(m)); if(!h.isThreefold()) {ok=false;console.log('rep');}
console.log(ok ? 'TOUS LES TESTS OK' : 'ÉCHEC'); process.exit(ok ? 0 : 1);
