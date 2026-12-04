import { AsyncLocalStorage } from 'node:async_hooks';
// Logique des niveaux : Claude joue seul, ou Claude + Stockfish, ou Stockfish à pleine puissance.
import { Chess, START_FEN } from '../public/chess.js';
import { searchBest } from './engine.js';
import { stockfish } from './stockfish.js';

const MODELS = {
  fast: process.env.CLAUDE_MODEL_FAST || 'claude-haiku-5-5',
  mid: process.env.CLAUDE_MODEL_MID || 'claude-sonnet-5-5',
  strong: process.env.CLAUDE_MODEL_STRONG || 'claude-opus-5-5',
};

export const LEVELS = {
  1: { name: 'Débutant', desc: 'L\'IA joue comme un joueur de club débutant (~800 Elo).', mode: 'claude', model: 'fast',
       persona: "Tu joues comme un débutant sympathique d'environ 800 Elo : tu développes tes pièces, mais tu rates parfois des menaces et tu fais des coups naturels plutôt que précis. Ne joue PAS le meilleur coup à chaque fois." },
  2: { name: 'Intermédiaire', desc: 'L\'IA joue sérieusement.', mode: 'claude', model: 'mid',
       persona: 'Tu es un bon joueur de club (~1500 Elo). Joue un coup solide : vérifie les pièces en prise et les menaces simples.' },
  3: { name: 'Avancé', desc: 'L\'IA réfléchit avant chaque coup.', mode: 'claude', model: 'strong', think: true,
       persona: "Tu es un joueur fort. Avant de répondre, analyse brièvement : menaces adverses, captures, échecs, pièces non protégées, puis choisis le meilleur coup." },
  4: { name: 'Maître', desc: 'Stockfish propose ses meilleurs coups, l\'IA choisit et commente (~2400+ Elo).', mode: 'hybrid', model: 'mid', multipv: 4, depth: 16 },
  5: { name: 'Grand Maître ☠', desc: 'Stockfish à pleine puissance (~3500 Elo) + commentaires de l\'IA. Quasi imbattable.', mode: 'engine', model: 'fast' },
};

export const hasKey = () => !!process.env.ANTHROPIC_API_KEY;

// Langue des phrases de l'IA : choisie par le joueur (paramètres du site), gardée pour toute la requête
const LANG_NAMES = { en: 'anglais (English)', es: 'espagnol (español)', de: 'allemand (Deutsch)' };
const langStore = new AsyncLocalStorage();
export const useLang = (lang) => langStore.enterWith(LANG_NAMES[lang] ? lang : 'fr');

export async function callClaude({ model, system, messages, maxTokens = 400 }) {
  if (!hasKey()) throw new Error('ANTHROPIC_API_KEY manquante');
  const lang = langStore.getStore();
  if (system && LANG_NAMES[lang]) system += `
IMPORTANT : le joueur lit en ${LANG_NAMES[lang]}. Écris toutes tes phrases destinées au joueur (commentaires, explications) en ${LANG_NAMES[lang]}, jamais en français. Les clés JSON et les coups restent inchangés.`;
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model: MODELS[model] || model, max_tokens: maxTokens, system, messages }),
    signal: AbortSignal.timeout(90000),
  });
  if (!r.ok) throw new Error(`API IA ${r.status} : ${(await r.text()).slice(0, 300)}`);
  const d = await r.json();
  return d.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
}

export function parseJson(text) {
  const matches = text.match(/\{[\s\S]*?\}/g) || [];
  for (let i = matches.length - 1; i >= 0; i--) {
    try { return JSON.parse(matches[i]); } catch {}
  }
  return null;
}

const sideName = (c) => (c === 'w' ? 'les Blancs' : 'les Noirs');

function describe(game) {
  return `Position (FEN) : ${game.fen()}\nPartie jusqu'ici : ${game.pgnMoves() || '(début de partie)'}\nTu joues ${sideName(game.turn())}.${game.inCheck() ? ' Tu es en ÉCHEC.' : ''}`;
}

const SYSTEM = `Tu es l'adversaire (une IA) dans une partie d'échecs en ligne. Ne donne jamais ton nom ni celui de ton créateur. Tu parles français, avec un ton joueur et un peu taquin, jamais méchant.
Réponds TOUJOURS en terminant par un objet JSON sur une seule ligne : {"move":"<coup en notation SAN, exactement tel qu'il apparaît dans la liste des coups légaux>","comment":"<une phrase courte adressée à ton adversaire>"}`;

// Claude choisit seul son coup parmi les coups légaux.
async function claudeMove(game, level) {
  const legal = game.moves().map((m) => m.san);
  const msgs = [{ role: 'user', content: `${level.persona}\n\n${describe(game)}\nCoups légaux : ${legal.join(', ')}\n\n${level.think ? 'Réfléchis en quelques lignes, puis donne le JSON.' : 'Donne uniquement le JSON.'}` }];
  for (let attempt = 0; attempt < 3; attempt++) {
    const text = await callClaude({ model: level.model, system: SYSTEM, messages: msgs, maxTokens: level.think ? 1500 : 300 });
    const j = parseJson(text);
    const m = j && game.findMove(j.move);
    if (m) return { move: m, comment: j.comment || '' };
    msgs.push({ role: 'assistant', content: text }, { role: 'user', content: `« ${j?.move ?? '?'} » n'est pas un coup légal. Choisis exactement un coup dans cette liste : ${legal.join(', ')}. Réponds avec le JSON seul.` });
  }
  throw new Error('L’IA n’a pas proposé de coup légal');
}

const fmtScore = (c) => (c.mate != null ? `mat en ${Math.abs(c.mate)} ${c.mate > 0 ? 'pour toi' : 'contre toi'}` : `${(c.cp / 100).toFixed(2)} pion(s)`);

async function engineAnalysis(moves, game, { multipv = 1, depth, movetime }) {
  if (stockfish.available()) {
    try {
      const r = await stockfish.analyse({ moves, multipv, depth, movetime, skill: 20 });
      return { engine: 'stockfish', ...r };
    } catch (e) { console.error(e.message); }
  }
  const r = searchBest(game.state, { maxDepth: 5, timeMs: movetime || 3000 });
  const ranked = r.ranked.slice(0, multipv).map((x) => ({ uci: game.moves().find((m) => m.from === x.move.from && m.to === x.move.to && m.promotion === x.move.promotion).uci, cp: x.score, mate: null }));
  return { engine: 'interne', best: ranked[0].uci, candidates: ranked };
}

async function hybridMove(game, moves, level) {
  const a = await engineAnalysis(moves, game, { multipv: level.multipv, depth: level.depth, movetime: 6000 });
  const cands = a.candidates.map((c) => ({ ...c, san: game.findMove(c.uci)?.san })).filter((c) => c.san);
  const bestSan = game.findMove(a.best).san;
  if (!hasKey()) return { move: game.findMove(a.best), comment: '', engine: a.engine };
  try {
    const list = cands.map((c, i) => `${i + 1}. ${c.san} (évaluation : ${fmtScore(c)})`).join('\n');
    const text = await callClaude({
      model: level.model, system: SYSTEM, maxTokens: 500,
      messages: [{ role: 'user', content: `${describe(game)}\nTon moteur d'analyse propose ces coups (le premier est le meilleur) :\n${list}\n\nChoisis l'un d'eux. Prends le premier sauf si un autre a une évaluation quasi identique et te semble plus piégeux pour un humain. Ne choisis jamais un coup qui perd plus de 0,3 pion par rapport au premier. Donne le JSON.` }],
    });
    const j = parseJson(text);
    const pick = j && cands.find((c) => game.findMove(j.move)?.uci === c.uci);
    const top = cands[0];
    const safe = pick && (top.mate != null ? pick.uci === top.uci : pick.mate == null && top.cp - pick.cp <= 30);
    return { move: game.findMove(safe ? pick.uci : a.best), comment: j?.comment || '', engine: a.engine };
  } catch (e) {
    console.error(e.message);
    return { move: game.findMove(bestSan), comment: '', engine: a.engine };
  }
}

async function commentOn(game, san, evalTxt) {
  if (!hasKey()) return '';
  try {
    const text = await callClaude({
      model: 'fast', maxTokens: 150,
      system: "Tu es une IA adversaire d'échecs quasi imbattable. Ne donne jamais ton nom. Une seule phrase courte en français, confiante et taquine, jamais méchante. Pas de JSON.",
      messages: [{ role: 'user', content: `${describe(game)}\nTu vas jouer ${san}. Évaluation : ${evalTxt}. Commente ton coup à ton adversaire.` }],
    });
    return text.trim().replace(/^"|"$/g, '');
  } catch { return ''; }
}

export async function aiMove({ moves = [], level = 2 }) {
  const L = LEVELS[level] || LEVELS[2];
  const game = new Chess(START_FEN);
  for (const u of moves) if (!game.move(u)) throw Object.assign(new Error(`Coup illégal dans l'historique : ${u}`), { status: 400 });
  if (game.isGameOver()) throw Object.assign(new Error('La partie est terminée'), { status: 400 });

  let res;
  if (L.mode === 'claude') {
    try {
      res = { ...(await claudeMove(game, L)), engine: 'claude' };
    } catch (e) {
      console.error('Repli moteur :', e.message);
      const r = searchBest(game.state, { maxDepth: level === 1 ? 1 : 3, timeMs: 1500 });
      res = { move: game.findMove({ from: r.move.from, to: r.move.to, promotion: r.move.promotion }), comment: '', engine: 'interne', warning: e.message };
    }
  } else if (L.mode === 'hybrid') {
    res = await hybridMove(game, moves, L);
  } else {
    const a = await engineAnalysis(moves, game, { multipv: 1, movetime: +(process.env.STOCKFISH_MOVETIME || 4000) });
    const m = game.findMove(a.best);
    res = { move: m, comment: await commentOn(game, m.san, a.candidates[0] ? fmtScore(a.candidates[0]) : '?'), engine: a.engine };
  }
  return { uci: res.move.uci, san: res.move.san, comment: res.comment, engine: res.engine, warning: res.warning };
}
