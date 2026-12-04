// Adaptateur : branche les règles des échecs (../chess.js, inchangé) sur l'interface commune des jeux.
import { Chess } from '../chess.js';

export class ChessGame {
  constructor() { this.chess = new Chess(); }
  get id() { return 'chess'; }
  turn() { return this.chess.turn(); }
  moves() { return this.chess.moves().map((m) => m.uci); }
  // Accepte un coup UCI (e2e4), SAN (Nf3) ou { from, to, promotion }. Renvoie le coup joué en UCI, ou null.
  move(x) { return this.chess.move(x)?.uci ?? null; }
  undo() { return this.chess.undo()?.uci ?? null; }
  get history() { return this.chess.history.map((m) => m.uci); }
  result() { return this.chess.result(); }
  fen() { return this.chess.fen(); }
  key() { return this.chess.keys[this.chess.keys.length - 1]; }

  // Le camp `c` a-t-il encore assez de matériel pour gagner ? (fin au temps du mode classé)
  canWin(c) {
    let minors = 0;
    for (const p of this.chess.state.board) {
      if (!p || (p === p.toUpperCase() ? 'w' : 'b') !== c) continue;
      const t = p.toLowerCase();
      if (t === 'p' || t === 'r' || t === 'q') return true;
      if (t === 'n' || t === 'b') minors++;
    }
    return minors >= 2;
  }
}
