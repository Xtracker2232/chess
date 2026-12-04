// Mode apprentissage : coach (évaluation de chaque coup + explication), indices, analyse de partie.
import { Chess } from '../public/chess.js';
import { Stockfish } from './stockfish.js';
import { searchBest } from './engine.js';
import { callClaude, hasKey, useLang } from './ai.js';

const fish = new Stockfish(); // instance dédiée : l'analyse ne ralentit pas les parties
const fail = (status, error) => Object.assign(new Error(error), { status });

// Adversaire du coach : Stockfish bridé (niveau de compétence 0 à 20)
const COACH_LEVELS = { 1: { skill: 0, depth: 1 }, 2: { skill: 5, depth: 2 }, 3: { skill: 10, depth: 3 }, 4: { skill: 15, depth: 4 } };

export const CLASSES = {
  best: 'Meilleur coup', excellent: 'Excellent', good: 'Bon coup', inaccuracy: 'Imprécision', mistake: 'Erreur', blunder: 'Gaffe',
};

function replay(moves) {
  if (!Array.isArray(moves) || moves.length > 500) throw fail(400, 'Partie invalide');
  const g = new Chess();
  for (const u of moves) if (!g.move(String(u))) throw fail(400, `Coup illégal : ${u}`);
  return g;
}

// Évaluation du point de vue du camp au trait : { cp | mate, best, pv } ou { terminal }
async function evalPos(moves, { depth = 12, movetime = 400, skill = 20 } = {}) {
  const game = replay(moves);
  if (game.isGameOver()) return { terminal: true, mated: game.isCheckmate(), game };
  if (fish.available()) {
    try {
      const r = await fish.analyse({ moves, depth, movetime, skill, multipv: 1 });
      const c = r.candidates[0] || {};
      return { best: r.best, cp: c.cp ?? null, mate: c.mate ?? null, pv: c.pv?.length ? c.pv : [r.best], game };
    } catch (e) { console.error('Analyse Stockfish :', e.message); }
  }
  const r = searchBest(game.state, { maxDepth: skill < 20 ? Math.max(1, Math.round(skill / 5)) : 4, timeMs: Math.min(movetime, 600) });
  const mv = game.findMove({ from: r.move.from, to: r.move.to, promotion: r.move.promotion });
  const mateLike = Math.abs(r.score) > 50000;
  return { best: mv.uci, cp: mateLike ? null : r.score, mate: mateLike ? Math.sign(r.score) : null, pv: [mv.uci], game };
}

// Score en centipions du point de vue des Blancs (mats ramenés à ±10000)
function whiteCp(e) {
  const turn = e.game.turn();
  let stm;
  if (e.terminal) stm = e.mated ? -10000 : 0;
  else if (e.mate != null) stm = Math.sign(e.mate || -1) * (10000 - Math.abs(e.mate) * 10);
  else stm = e.cp ?? 0;
  return turn === 'w' ? stm : -stm;
}
const winPct = (cp) => 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);
const fmtEval = (cp) => (Math.abs(cp) === 10000 ? (cp > 0 ? '1-0' : '0-1') : Math.abs(cp) >= 9000 ? `${cp > 0 ? '+' : '-'}M${Math.max(1, Math.round((10000 - Math.abs(cp)) / 10))}` : `${cp >= 0 ? '+' : ''}${(cp / 100).toFixed(1)}`);

function pvSan(moves, pv, max = 6) {
  const g = replay(moves);
  const out = [];
  for (const u of pv.slice(0, max)) { const m = g.move(u); if (!m) break; out.push(m.san); }
  return out.join(' ');
}

function classify(played, bestUci, loss) {
  if (played === bestUci) return 'best';
  if (loss >= 30) return 'blunder';
  if (loss >= 20) return 'mistake';
  if (loss >= 10) return 'inaccuracy';
  return loss < 2 ? 'excellent' : 'good';
}

const COACH_SYSTEM = "Tu es un coach d'échecs bienveillant qui aide un joueur débutant à progresser. Tu tutoies, tu parles français simplement, sans jargon (ou en l'expliquant), et tu restes encourageant. Ne donne jamais ton nom ni celui de ton créateur. Ne t'appuie que sur les informations fournies (lignes du moteur, coups légaux) : n'invente pas de variante.";

const fallbackText = {
  best: 'Parfait, c’est exactement le coup que je voulais voir !',
  excellent: 'Très bon coup, presque aussi fort que le meilleur.',
  good: 'Coup correct, mais il y avait un peu mieux.',
  inaccuracy: 'Petite imprécision : un autre coup gardait un meilleur avantage.',
  mistake: 'Erreur : ce coup laisse une occasion à ton adversaire.',
  blunder: 'Gaffe ! Ce coup perd beaucoup de matériel ou de position.',
};

async function coachText({ beforeMoves, played, cls, best, bestPv, after, afterPv, color, cpBefore, cpAfter }) {
  if (!hasKey()) return fallbackText[cls];
  const g = replay(beforeMoves);
  const playedSan = g.findMove(played)?.san;
  const bestSan = g.findMove(best)?.san;
  const prompt = `Position avant le coup (FEN) : ${g.fen()}
Partie : ${g.pgnMoves() || '(début)'}
Le joueur a les ${color === 'w' ? 'Blancs' : 'Noirs'} et a joué ${playedSan}.
Verdict du moteur : ${CLASSES[cls]}.
Meilleur coup selon le moteur : ${bestSan} (suite possible : ${bestPv}).
Évaluation (point de vue des Blancs) avant : ${fmtEval(cpBefore)}, après le coup joué : ${fmtEval(cpAfter)}.
${afterPv ? `Après le coup joué, la meilleure réponse de l'adversaire serait : ${afterPv}.` : ''}
Explique en 1 ou 2 phrases courtes (40 mots maximum) ${cls === 'best' || cls === 'excellent' || cls === 'good' ? "ce qui est bien dans ce coup (ou ce qui était encore mieux)" : "pourquoi ce coup est faible et ce qu'il fallait faire"}. Réponds uniquement avec l'explication.`;
  try {
    return (await callClaude({ model: 'fast', system: COACH_SYSTEM, maxTokens: 200, messages: [{ role: 'user', content: prompt }] })).trim();
  } catch (e) { console.error('Coach :', e.message); return fallbackText[cls]; }
}

async function coachReply(moves, level) {
  const L = COACH_LEVELS[level] || COACH_LEVELS[2];
  const game = replay(moves);
  if (game.isGameOver()) return null;
  if (fish.available()) {
    try {
      const r = await fish.analyse({ moves, movetime: 300, depth: 10, skill: L.skill, multipv: 1 });
      const m = game.findMove(r.best);
      if (m) return { uci: m.uci, san: m.san };
    } catch (e) { console.error(e.message); }
  }
  const r = searchBest(game.state, { maxDepth: L.depth, timeMs: 800 });
  const m = game.findMove({ from: r.move.from, to: r.move.to, promotion: r.move.promotion });
  return { uci: m.uci, san: m.san };
}

// Limite simple par adresse IP (l'analyse coûte du calcul et des appels à l'IA)
const hits = new Map();
function throttle(req) {
  const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
  const now = Date.now();
  const h = (hits.get(ip) || []).filter((t) => now - t < 60_000);
  if (h.length >= 90) throw fail(429, 'Trop de demandes, patiente une minute');
  h.push(now);
  hits.set(ip, h);
}
setInterval(() => { const t = Date.now() - 60_000; for (const [ip, h] of hits) if (h.every((x) => x < t)) hits.delete(ip); }, 60_000).unref();

export async function handleLearn(req, res, url, readBody, send) {
  if (!url.pathname.startsWith('/api/learn/')) return false;
  if (req.method !== 'POST') { send(res, 405, { error: 'Méthode non autorisée' }); return true; }
  const action = url.pathname.slice('/api/learn/'.length);
  throttle(req);
  const body = await readBody(req);
  useLang(body.lang);
  const moves = Array.isArray(body.moves) ? body.moves.map(String) : [];

  // Coach : juge le dernier coup du joueur, l'explique, puis l'adversaire répond
  if (action === 'coach') {
    const level = +body.level || 2;
    let feedback = null;
    if (body.judge && moves.length) {
      const beforeMoves = moves.slice(0, -1);
      const played = moves[moves.length - 1];
      const before = await evalPos(beforeMoves, { depth: 14, movetime: 700 });
      const after = await evalPos(moves, { depth: 14, movetime: 700 });
      const color = before.game.turn();
      const cpBefore = whiteCp(before), cpAfter = whiteCp(after);
      const sign = color === 'w' ? 1 : -1;
      const loss = Math.max(0, winPct(sign * cpBefore) - winPct(sign * cpAfter));
      const cls = classify(played, before.best, loss);
      const [text, reply] = await Promise.all([
        coachText({ beforeMoves, played, cls, best: before.best, bestPv: pvSan(beforeMoves, before.pv), afterPv: after.terminal ? '' : pvSan(moves, after.pv, 4), color, cpBefore, cpAfter }),
        coachReply(moves, level),
      ]);
      feedback = { cls, label: CLASSES[cls], san: before.game.findMove(played)?.san, bestSan: before.game.findMove(before.best)?.san, best: before.best, loss: Math.round(loss), eval: fmtEval(cpAfter), text };
      send(res, 200, { feedback, reply });
      return true;
    }
    send(res, 200, { feedback, reply: await coachReply(moves, level) });
    return true;
  }

  // Indice : le meilleur coup + une phrase qui met sur la piste sans tout dévoiler
  if (action === 'hint') {
    const e = await evalPos(moves, { depth: 14, movetime: 700 });
    if (e.terminal) throw fail(409, 'La partie est terminée');
    const m = e.game.findMove(e.best);
    let text = `Regarde ce que peut faire ta pièce en ${m.fromSq}.`;
    if (hasKey()) {
      try {
        text = (await callClaude({
          model: 'fast', system: COACH_SYSTEM, maxTokens: 150,
          messages: [{ role: 'user', content: `Position (FEN) : ${e.game.fen()}\nC'est aux ${e.game.turn() === 'w' ? 'Blancs' : 'Noirs'} de jouer. Le meilleur coup est ${m.san} (suite : ${pvSan(moves, e.pv)}).\nDonne un indice en une phrase (25 mots maximum) qui met le joueur sur la piste (idée, menace, pièce à regarder) SANS écrire le coup ni la case d'arrivée.` }],
        })).trim();
      } catch (err) { console.error('Indice :', err.message); }
    }
    send(res, 200, { uci: m.uci, san: m.san, from: m.from, to: m.to, text });
    return true;
  }

  // Analyse : évaluations d'une tranche de positions (le navigateur appelle par morceaux pour afficher la progression)
  if (action === 'evals') {
    const game = replay(moves);
    const from = Math.max(0, +body.from || 0), to = Math.min(game.history.length, +body.to);
    if (!(to >= from) || to - from > 9) throw fail(400, 'Tranche invalide');
    const out = [];
    for (let i = from; i <= to; i++) {
      const e = await evalPos(moves.slice(0, i), { depth: 12, movetime: 350 });
      const cp = whiteCp(e);
      out.push({ ply: i, cp, disp: fmtEval(cp), best: e.best || null, bestSan: e.best ? e.game.findMove(e.best)?.san : null });
    }
    send(res, 200, out);
    return true;
  }

  // Analyse : explications des moments clés (un seul appel à l'IA)
  if (action === 'explain') {
    const game = replay(moves);
    const moments = (Array.isArray(body.moments) ? body.moments : []).slice(0, 6).filter((m) => Number.isInteger(m.ply) && m.ply >= 1 && m.ply <= game.history.length);
    if (!moments.length || !hasKey()) { send(res, 200, { comments: {} }); return true; }
    const lines = moments.map((m) => {
      const g = replay(moves.slice(0, m.ply - 1));
      const played = g.findMove(moves[m.ply - 1])?.san, best = m.best ? g.findMove(String(m.best))?.san : null;
      const num = `${Math.ceil(m.ply / 2)}${m.ply % 2 ? '.' : '...'}`;
      return `- Demi-coup ${m.ply} (${num} ${played}, joué par les ${m.ply % 2 ? 'Blancs' : 'Noirs'}) : ${CLASSES[m.cls] || m.cls}. Position avant (FEN) : ${g.fen()}. Meilleur coup : ${best || '?'}. Évaluation avant ${fmtEval(+m.before || 0)}, après ${fmtEval(+m.after || 0)}.`;
    }).join('\n');
    try {
      const text = await callClaude({
        model: 'mid', system: COACH_SYSTEM, maxTokens: 1200,
        messages: [{ role: 'user', content: `Voici la partie : ${game.pgnMoves()}\n\nMoments clés repérés par le moteur :\n${lines}\n\nPour chaque moment, explique en 1 ou 2 phrases (35 mots maximum) pourquoi le coup joué est faible et ce que le meilleur coup apportait. Réponds uniquement avec ce JSON : {"comments":[{"ply":<numéro du demi-coup>,"text":"<explication>"}]}` }],
      });
      let j = {};
      try { j = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)); } catch {}
      const comments = {};
      for (const c of j.comments || []) if (Number.isInteger(c.ply) && typeof c.text === 'string') comments[c.ply] = c.text.slice(0, 400);
      send(res, 200, { comments });
    } catch (e) { console.error('Explications :', e.message); send(res, 200, { comments: {} }); }
    return true;
  }

  send(res, 404, { error: 'Action inconnue' });
  return true;
}
