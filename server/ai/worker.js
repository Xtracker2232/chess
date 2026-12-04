// Fil de calcul séparé pour les IA des jeux (hors échecs) : la recherche ne bloque pas le serveur.
import { parentPort } from 'node:worker_threads';
import * as connect4 from './connect4.js';
import * as draughts from './draughts.js';

const AIS = { connect4, draughts };

parentPort.on('message', ({ id, game, moves, level }) => {
  try {
    const t = Date.now();
    const move = AIS[game].bestMove(moves, level);
    parentPort.postMessage({ id, move, ms: Date.now() - t });
  } catch (e) {
    parentPort.postMessage({ id, error: e.message });
  }
});
