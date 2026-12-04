// Registre des jeux — module ES partagé entre le navigateur et le serveur.
// Chaque jeu expose la même interface :
//   new Game()            nouvelle partie
//   turn()                'w' ou 'b' (au trait)
//   moves()               coups légaux (texte)
//   move(coup)            joue le coup, renvoie le coup joué (texte) ou null s'il est illégal
//   undo()                annule le dernier coup
//   history               liste des coups joués (texte, sérialisable)
//   result()              { over, winner: 'w' | 'b' | null, reason }
//   key()                 clé de la position (répétitions)
//   canWin(c)             facultatif : le camp c peut-il encore gagner ? (fin au temps)
// Un jeu sans `timeControls` n'a pas de mode Classé (seuls les échecs en ont un).
import { ChessGame } from './chess.js';
import { Connect4 } from './connect4.js';
import { Draughts } from './draughts.js';

export const GAMES = {
  chess: {
    id: 'chess', name: 'Échecs', icon: '♞', ready: true, Game: ChessGame,
    colors: { w: 'Blancs', b: 'Noirs' }, side: { w: 'les Blancs', b: 'les Noirs' }, tags: { w: 'BLANC', b: 'NOIR' },
    timeControls: {
      '1+0': { base: 60_000, inc: 0, name: 'Bullet' },
      '2+1': { base: 120_000, inc: 1000, name: 'Bullet' },
      '3+0': { base: 180_000, inc: 0, name: 'Blitz' },
      '3+2': { base: 180_000, inc: 2000, name: 'Blitz' },
      '5+0': { base: 300_000, inc: 0, name: 'Blitz' },
      '10+0': { base: 600_000, inc: 0, name: 'Rapide' },
      '10+5': { base: 600_000, inc: 5000, name: 'Rapide' },
      '15+10': { base: 900_000, inc: 10_000, name: 'Rapide' },
    },
    defaultTc: '3+2',
  },
  connect4: {
    id: 'connect4', name: 'Puissance 4', icon: '●', ready: true, Game: Connect4,
    levels: [{ id: 1, name: 'Facile' }, { id: 2, name: 'Moyen' }, { id: 3, name: 'Fort' }, { id: 4, name: 'Expert' }], defaultLevel: 2,
    colors: { w: 'Rouge', b: 'Jaune' }, side: { w: 'les Rouges', b: 'les Jaunes' }, tags: { w: 'ROUGE', b: 'JAUNE' },
  },
  draughts: {
    id: 'draughts', name: 'Dames', icon: '⛀', ready: true, Game: Draughts,
    levels: [{ id: 1, name: 'Facile' }, { id: 2, name: 'Moyen' }, { id: 3, name: 'Fort' }, { id: 4, name: 'Expert' }], defaultLevel: 2,
    colors: { w: 'Blancs', b: 'Noirs' }, side: { w: 'les Blancs', b: 'les Noirs' }, tags: { w: 'BLANC', b: 'NOIR' },
  },
};

export const DEFAULT_GAME = 'chess';
// Jeu jouable ? (les jeux pas encore terminés sont refusés partout)
export const isGame = (id) => !!GAMES[id]?.ready;
// Nom d'un jeu valide, sinon le jeu par défaut
export const gameId = (id) => (isGame(id) ? id : DEFAULT_GAME);
// Jeu jouable en mode Classé ?
export const isRanked = (id) => isGame(id) && !!GAMES[id].timeControls;
export function createGame(id) {
  if (!isGame(id)) throw new Error(`Jeu inconnu : ${id}`);
  return new GAMES[id].Game();
}
