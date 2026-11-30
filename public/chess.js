// Règles complètes des échecs — module ES partagé entre le navigateur et le serveur.
// Indexation : 0 = a8 ... 63 = h1 (ordre FEN).

export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const FILES = 'abcdefgh';

export const sqName = (i) => FILES[i & 7] + (8 - (i >> 3));
export const sqIndex = (s) => (8 - parseInt(s[1], 10)) * 8 + FILES.indexOf(s[0]);
export const colorOf = (p) => (p ? (p === p.toUpperCase() ? 'w' : 'b') : null);

const KNIGHT = [[-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1]];
const KING = [[-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1]];
const DIAG = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
const ORTH = [[-1, 0], [1, 0], [0, -1], [0, 1]];
const onBoard = (r, f) => r >= 0 && r < 8 && f >= 0 && f < 8;

export function parseFen(fen) {
  const [pl, turn = 'w', cas = '-', ep = '-', hm = '0', fm = '1'] = fen.trim().split(/\s+/);
  const board = new Array(64).fill(null);
  let i = 0;
  for (const ch of pl) {
    if (ch === '/') continue;
    if (/\d/.test(ch)) i += +ch;
    else board[i++] = ch;
  }
  if (i !== 64) throw new Error('FEN invalide');
  return { board, turn, castling: cas === '-' ? '' : cas, ep: ep === '-' ? -1 : sqIndex(ep), half: +hm || 0, full: +fm || 1 };
}

function placement(board) {
  let out = '';
  for (let r = 0; r < 8; r++) {
    let empty = 0;
    for (let f = 0; f < 8; f++) {
      const p = board[r * 8 + f];
      if (!p) empty++;
      else { if (empty) { out += empty; empty = 0; } out += p; }
    }
    if (empty) out += empty;
    if (r < 7) out += '/';
  }
  return out;
}

export function toFen(s) {
  return `${placement(s.board)} ${s.turn} ${s.castling || '-'} ${s.ep >= 0 ? sqName(s.ep) : '-'} ${s.half} ${s.full}`;
}

export function isAttacked(board, sq, by) {
  const r = sq >> 3, f = sq & 7;
  // Pions
  const pr = by === 'w' ? r + 1 : r - 1;
  const pawn = by === 'w' ? 'P' : 'p';
  for (const df of [-1, 1]) if (onBoard(pr, f + df) && board[pr * 8 + f + df] === pawn) return true;
  const N = by === 'w' ? 'N' : 'n', K = by === 'w' ? 'K' : 'k';
  for (const [dr, df] of KNIGHT) if (onBoard(r + dr, f + df) && board[(r + dr) * 8 + f + df] === N) return true;
  for (const [dr, df] of KING) if (onBoard(r + dr, f + df) && board[(r + dr) * 8 + f + df] === K) return true;
  const slide = (dirs, pieces) => {
    for (const [dr, df] of dirs) {
      let rr = r + dr, ff = f + df;
      while (onBoard(rr, ff)) {
        const p = board[rr * 8 + ff];
        if (p) { if (colorOf(p) === by && pieces.includes(p.toLowerCase())) return true; break; }
        rr += dr; ff += df;
      }
    }
    return false;
  };
  return slide(DIAG, 'bq') || slide(ORTH, 'rq');
}

export const kingSquare = (board, c) => board.indexOf(c === 'w' ? 'K' : 'k');
export const inCheck = (s) => isAttacked(s.board, kingSquare(s.board, s.turn), s.turn === 'w' ? 'b' : 'w');

export function pseudoMoves(s) {
  const { board, turn } = s;
  const them = turn === 'w' ? 'b' : 'w';
  const moves = [];
  const add = (from, to, flag = '', promotion = null) =>
    moves.push({ from, to, piece: board[from], captured: flag === 'e' ? (turn === 'w' ? 'p' : 'P') : board[to], flag, promotion });

  for (let sq = 0; sq < 64; sq++) {
    const p = board[sq];
    if (!p || colorOf(p) !== turn) continue;
    const r = sq >> 3, f = sq & 7, t = p.toLowerCase();
    if (t === 'p') {
      const dir = turn === 'w' ? -1 : 1, startRow = turn === 'w' ? 6 : 1, promoRow = turn === 'w' ? 0 : 7;
      const pushTo = (to, flag = '') => {
        if ((to >> 3) === promoRow) for (const pr of 'qrbn') add(sq, to, flag, pr);
        else add(sq, to, flag);
      };
      const one = (r + dir) * 8 + f;
      if (onBoard(r + dir, f) && !board[one]) {
        pushTo(one);
        const two = (r + 2 * dir) * 8 + f;
        if (r === startRow && !board[two]) add(sq, two, 'b');
      }
      for (const df of [-1, 1]) {
        if (!onBoard(r + dir, f + df)) continue;
        const to = (r + dir) * 8 + f + df;
        if (board[to] && colorOf(board[to]) === them) pushTo(to);
        else if (to === s.ep) add(sq, to, 'e');
      }
    } else if (t === 'n' || t === 'k') {
      for (const [dr, df] of t === 'n' ? KNIGHT : KING) {
        if (!onBoard(r + dr, f + df)) continue;
        const to = (r + dr) * 8 + f + df;
        if (!board[to] || colorOf(board[to]) === them) add(sq, to);
      }
    } else {
      const dirs = t === 'b' ? DIAG : t === 'r' ? ORTH : DIAG.concat(ORTH);
      for (const [dr, df] of dirs) {
        let rr = r + dr, ff = f + df;
        while (onBoard(rr, ff)) {
          const to = rr * 8 + ff;
          if (board[to]) { if (colorOf(board[to]) === them) add(sq, to); break; }
          add(sq, to);
          rr += dr; ff += df;
        }
      }
    }
  }
  // Roques
  const c = s.castling;
  if (turn === 'w' && board[60] === 'K' && !isAttacked(board, 60, 'b')) {
    if (c.includes('K') && board[63] === 'R' && !board[61] && !board[62] && !isAttacked(board, 61, 'b') && !isAttacked(board, 62, 'b')) add(60, 62, 'k');
    if (c.includes('Q') && board[56] === 'R' && !board[59] && !board[58] && !board[57] && !isAttacked(board, 59, 'b') && !isAttacked(board, 58, 'b')) add(60, 58, 'q');
  }
  if (turn === 'b' && board[4] === 'k' && !isAttacked(board, 4, 'w')) {
    if (c.includes('k') && board[7] === 'r' && !board[5] && !board[6] && !isAttacked(board, 5, 'w') && !isAttacked(board, 6, 'w')) add(4, 6, 'k');
    if (c.includes('q') && board[0] === 'r' && !board[3] && !board[2] && !board[1] && !isAttacked(board, 3, 'w') && !isAttacked(board, 2, 'w')) add(4, 2, 'q');
  }
  return moves;
}

export function makeMove(s, m) {
  const board = s.board.slice();
  const white = s.turn === 'w';
  board[m.to] = m.promotion ? (white ? m.promotion.toUpperCase() : m.promotion) : board[m.from];
  board[m.from] = null;
  if (m.flag === 'e') board[m.to + (white ? 8 : -8)] = null;
  if (m.flag === 'k' || m.flag === 'q') {
    const [rf, rt] = { 62: [63, 61], 58: [56, 59], 6: [7, 5], 2: [0, 3] }[m.to];
    board[rt] = board[rf]; board[rf] = null;
  }
  let castling = s.castling;
  const p = m.piece;
  if (p === 'K') castling = castling.replace(/[KQ]/g, '');
  if (p === 'k') castling = castling.replace(/[kq]/g, '');
  for (const [sq, right] of [[63, 'K'], [56, 'Q'], [7, 'k'], [0, 'q']]) if (m.from === sq || m.to === sq) castling = castling.replace(right, '');
  return {
    board,
    turn: white ? 'b' : 'w',
    castling,
    ep: m.flag === 'b' ? (m.from + m.to) >> 1 : -1,
    half: p.toLowerCase() === 'p' || m.captured ? 0 : s.half + 1,
    full: s.full + (white ? 0 : 1),
  };
}

export function legalMoves(s) {
  return pseudoMoves(s).filter((m) => {
    const n = makeMove(s, m);
    return !isAttacked(n.board, kingSquare(n.board, s.turn), n.turn);
  });
}

export const toUci = (m) => sqName(m.from) + sqName(m.to) + (m.promotion || '');

export function toSan(s, m, legal = legalMoves(s)) {
  let san;
  if (m.flag === 'k') san = 'O-O';
  else if (m.flag === 'q') san = 'O-O-O';
  else {
    const t = m.piece.toLowerCase();
    const cap = m.captured ? 'x' : '';
    if (t === 'p') {
      san = (cap ? FILES[m.from & 7] + 'x' : '') + sqName(m.to) + (m.promotion ? '=' + m.promotion.toUpperCase() : '');
    } else {
      const rivals = legal.filter((o) => o.piece === m.piece && o.to === m.to && o.from !== m.from);
      let dis = '';
      if (rivals.length) {
        const sameFile = rivals.some((o) => (o.from & 7) === (m.from & 7));
        const sameRank = rivals.some((o) => (o.from >> 3) === (m.from >> 3));
        if (!sameFile) dis = FILES[m.from & 7];
        else if (!sameRank) dis = String(8 - (m.from >> 3));
        else dis = sqName(m.from);
      }
      san = t.toUpperCase() + dis + cap + sqName(m.to);
    }
  }
  const n = makeMove(s, m);
  if (inCheck(n)) san += legalMoves(n).length ? '+' : '#';
  return san;
}

const cleanSan = (x) => String(x).trim().replace(/[+#!?]/g, '').replace(/0/g, 'O').replace(/=?([QRBN])$/i, (_, p) => '=' + p.toUpperCase());

// Clé de position pour la triple répétition (en passant compté seulement s'il est jouable)
function positionKey(s) {
  const epReal = s.ep >= 0 && legalMoves(s).some((m) => m.flag === 'e');
  return `${placement(s.board)} ${s.turn} ${s.castling || '-'} ${epReal ? sqName(s.ep) : '-'}`;
}

export class Chess {
  constructor(fen = START_FEN) { this.reset(fen); }

  reset(fen = START_FEN) {
    this.startFen = fen;
    this.state = parseFen(fen);
    this.history = [];
    this.keys = [positionKey(this.state)];
  }

  fen() { return toFen(this.state); }
  turn() { return this.state.turn; }
  get(sq) { return this.state.board[typeof sq === 'string' ? sqIndex(sq) : sq]; }

  moves() {
    const legal = legalMoves(this.state);
    return legal.map((m) => ({ ...m, fromSq: sqName(m.from), toSq: sqName(m.to), san: toSan(this.state, m, legal), uci: toUci(m) }));
  }

  findMove(x) {
    const all = this.moves();
    if (x && typeof x === 'object') {
      const from = typeof x.from === 'string' ? sqIndex(x.from) : x.from;
      const to = typeof x.to === 'string' ? sqIndex(x.to) : x.to;
      return all.find((m) => m.from === from && m.to === to && (m.promotion || null) === (x.promotion ? x.promotion.toLowerCase() : m.promotion ? 'q' : null)) || null;
    }
    const str = String(x || '').trim();
    if (/^[a-h][1-8][a-h][1-8][qrbn]?$/i.test(str)) {
      const u = str.toLowerCase();
      return all.find((m) => m.uci === u) || all.find((m) => m.uci === u + 'q') || null;
    }
    const c = cleanSan(str);
    return all.find((m) => cleanSan(m.san) === c) || all.find((m) => cleanSan(m.san).replace(/x/g, '') === c.replace(/x/g, '').replace(/^P/, '')) || null;
  }

  move(x) {
    const m = this.findMove(x);
    if (!m) return null;
    const rec = { ...m, fenBefore: this.fen() };
    this.state = makeMove(this.state, m);
    this.history.push(rec);
    this.keys.push(positionKey(this.state));
    return rec;
  }

  undo() {
    const last = this.history.pop();
    if (!last) return null;
    this.state = parseFen(last.fenBefore);
    this.keys.pop();
    return last;
  }

  inCheck() { return inCheck(this.state); }
  isCheckmate() { return this.inCheck() && legalMoves(this.state).length === 0; }
  isStalemate() { return !this.inCheck() && legalMoves(this.state).length === 0; }
  isThreefold() { const k = this.keys[this.keys.length - 1]; return this.keys.filter((x) => x === k).length >= 3; }
  isFiftyMoves() { return this.state.half >= 100; }
  isInsufficientMaterial() {
    const pieces = [];
    this.state.board.forEach((p, i) => { if (p && p.toLowerCase() !== 'k') pieces.push([p.toLowerCase(), ((i >> 3) + (i & 7)) % 2]); });
    if (pieces.length === 0) return true;
    if (pieces.length === 1 && 'bn'.includes(pieces[0][0])) return true;
    if (pieces.every(([t]) => t === 'b') && new Set(pieces.map(([, c]) => c)).size === 1) return true;
    return false;
  }
  isDraw() { return this.isStalemate() || this.isThreefold() || this.isFiftyMoves() || this.isInsufficientMaterial(); }
  isGameOver() { return this.isCheckmate() || this.isDraw(); }

  result() {
    if (this.isCheckmate()) return { over: true, winner: this.turn() === 'w' ? 'b' : 'w', reason: 'échec et mat' };
    if (this.isStalemate()) return { over: true, winner: null, reason: 'pat' };
    if (this.isThreefold()) return { over: true, winner: null, reason: 'triple répétition' };
    if (this.isFiftyMoves()) return { over: true, winner: null, reason: 'règle des 50 coups' };
    if (this.isInsufficientMaterial()) return { over: true, winner: null, reason: 'matériel insuffisant' };
    return { over: false };
  }

  pgnMoves() {
    return this.history.map((m, i) => (i % 2 === 0 ? `${i / 2 + 1}. ` : '') + m.san).join(' ');
  }
}

export function perft(s, depth) {
  if (depth === 0) return 1;
  const ms = legalMoves(s);
  if (depth === 1) return ms.length;
  let n = 0;
  for (const m of ms) n += perft(makeMove(s, m), depth - 1);
  return n;
}
