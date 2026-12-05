// Affichage des Dames : damier 10 × 10, pions / dames en SVG, halo des pièces obligées de prendre,
// choix d'une rafle (pièce, case d'arrivée, cases d'étape si besoin) et aperçu avant validation.
import { squareAt, rowOf, colOf } from '/games/draughts.js';

// Sélection en cours : pièce choisie, coups possibles restants, case d'arrivée choisie, coup en attente de validation
export const D = { sel: null, cands: [], dest: null, pending: null, game: null, ply: -1 };
export function reset() { D.sel = null; D.cands = []; D.dest = null; D.pending = null; D.game = null; D.ply = -1; }

const svg = (body) => `<svg class="drp" viewBox="0 0 100 100" aria-hidden="true">${body}</svg>`;
const CROWN = '<path d="M30 58 L26 38 L38 48 L50 32 L62 48 L74 38 L70 58 Z" fill="#e9b949" stroke="#8a6410" stroke-width="2.5" stroke-linejoin="round"/><rect x="30" y="58" width="40" height="7" rx="2" fill="#e9b949" stroke="#8a6410" stroke-width="2.5"/>';
export function pieceSVG(p) {
  const white = p > 0;
  const [base, edge, ring] = white ? ['#f7f3ea', '#b9ad94', '#d8cfbb'] : ['#2b2b30', '#0c0c0f', '#4a4a52'];
  return svg(`<ellipse cx="50" cy="56" rx="40" ry="38" fill="rgba(0,0,0,.35)"/><circle cx="50" cy="50" r="40" fill="${base}" stroke="${edge}" stroke-width="3"/>`
    + `<circle cx="50" cy="50" r="29" fill="none" stroke="${ring}" stroke-width="3"/><circle cx="50" cy="50" r="18" fill="none" stroke="${ring}" stroke-width="2"/>`
    + (Math.abs(p) === 2 ? CROWN : ''));
}

export function draw(boardEl, game, { canPlay, color, flipped, numbers }) {
  boardEl.className = 'board dr' + (numbers ? ' nums' : '');
  const bottomWhite = (color === 'w') !== flipped;
  const legal = canPlay ? game.legal() : [];
  const must = canPlay && game.mustCapture() ? new Set(legal.map((m) => m.from)) : new Set();
  const last = game.last; // dernier coup joué (chemin + pièces prises)
  const lastPath = new Set(last?.path || []);
  // cases à proposer : arrivées possibles, ou cases d'étape quand plusieurs chemins mènent à la même case
  const targets = new Set(), steps = new Set();
  if (D.sel != null && !D.pending) {
    if (D.dest == null) D.cands.forEach((m) => targets.add(m.to));
    else for (const m of D.cands) m.path.slice(1, -1).forEach((p) => { if (!D.cands.every((x) => x.path.includes(p))) steps.add(p); });
  }
  const pend = D.pending;
  const pendPath = new Set(pend?.path || []), pendCaps = new Set(pend?.caps || []);
  const frag = document.createDocumentFragment();
  for (let v = 0; v < 100; v++) {
    const r = bottomWhite ? (v / 10) | 0 : 9 - ((v / 10) | 0), c = bottomWhite ? v % 10 : 9 - (v % 10);
    const i = squareAt(r, c);
    const d = document.createElement('div');
    if (i < 0) { d.className = 'drs l'; frag.appendChild(d); continue; }
    const cls = ['drs', 'd'];
    if (lastPath.has(i) && !pend) cls.push('last');
    if (D.sel === i) cls.push('sel');
    if (targets.has(i)) cls.push('target');
    if (steps.has(i)) cls.push('step');
    if (pendPath.has(i)) cls.push('path');
    if (pend && i === pend.to) cls.push('dest');
    d.className = cls.join(' ');
    d.dataset.sq = i;
    const p = game.cells[i];
    if (p && !(pend && i === pend.from && pend.from !== pend.to)) {
      const pc = ['drpc', p > 0 ? 'dw' : 'db'];
      if (must.has(i) && D.sel == null) pc.push('must');
      if (pendCaps.has(i) || last?.caps?.includes(i)) pc.push('taken');
      d.innerHTML = `<span class="${pc.join(' ')}">${pieceSVG(p)}</span>`;
    }
    if (pend && i === pend.to) d.insertAdjacentHTML('beforeend', `<span class="drpc ghost">${pieceSVG(game.cells[pend.from])}</span>`);
    d.insertAdjacentHTML('beforeend', `<span class="drn">${i + 1}</span>`);
    frag.appendChild(d);
  }
  boardEl.replaceChildren(frag);
}

// Clic / toucher sur la case i. Renvoie { play: coup } pour jouer, sinon l'affichage est à refaire.
export function tap(i, game, color) {
  const side = color === 'w' ? 1 : -1;
  const legal = game.legal();
  if (D.pending) { // en attente de validation : retoucher l'arrivée valide, ailleurs on annule
    const m = D.pending;
    if (i === m.to) { reset(); return { play: m }; }
    reset();
    if (i == null) return {};
  }
  if (i == null) { reset(); return {}; }
  const own = game.cells[i] * side > 0 && legal.some((m) => m.from === i);
  if (D.sel != null && D.dest == null) {
    const matching = D.cands.filter((m) => m.to === i);
    if (matching.length === 1) return choose(matching[0]);
    if (matching.length > 1) { D.dest = i; D.cands = matching; return {}; }
  } else if (D.sel != null && D.dest != null) {
    const via = D.cands.filter((m) => m.path.slice(1, -1).includes(i));
    if (via.length === 1) return choose(via[0]);
    if (via.length > 1) { D.cands = via; return {}; }
  }
  if (own) { // la sélection ne vaut que pour cette position
    reset(); D.game = game; D.ply = game.history.length; D.sel = i; D.cands = legal.filter((m) => m.from === i); return {};
  }
  if (game.cells[i] * side > 0 && game.mustCapture()) return { hint: 'La prise est obligatoire : choisis une pièce entourée.' };
  reset();
  return {};
}
// Un coup simple est joué tout de suite ; une prise est d'abord montrée (chemin + pièces prises)
function choose(m) {
  if (!m.caps.length) { reset(); return { play: m }; }
  const { game, ply } = D;
  D.pending = m; D.sel = m.from; D.game = game; D.ply = ply;
  return { preview: m };
}

export function movesHTML(game) {
  const h = game.history;
  let out = '';
  for (let i = 0; i < h.length; i += 2) {
    const cell = (k) => (h[k] ? `<span class="m ${k === h.length - 1 ? 'cur' : ''}">${h[k]}</span>` : '<span class="m"></span>');
    out += `<li><span class="n">${i / 2 + 1}</span>${cell(i)}${cell(i + 1)}</li>`;
  }
  return out;
}

// Pièces prises par chaque camp
export function captured(game) {
  const left = { w: 0, b: 0 };
  for (const p of game.cells) if (p > 0) left.w++; else if (p < 0) left.b++;
  return { w: 20 - left.b, b: 20 - left.w }; // w = pièces noires prises par les Blancs
}

export const notation = (game) => game.history.map((m, i) => (i % 2 ? m : `${i / 2 + 1}. ${m}`)).join(' ');
export const moveLabel = (m) => m;
export { rowOf, colOf };
