// Affichage du Puissance 4 : grille 7 × 6, aperçu du pion au survol, animation de chute, pions gagnants.
import { COLS, ROWS, LETTERS } from '/games/connect4.js';

let animated = -1; // nombre de coups déjà animés (on n'anime que le dernier coup reçu)

export function draw(boardEl, game, { canPlay }) {
  boardEl.className = 'board c4' + (canPlay ? ' can-play' : '');
  const res = game.result();
  const win = new Set(res.line || []);
  const n = game.history.length;
  const lastCol = n ? +game.history[n - 1] - 1 : -1;
  const lastCell = lastCol >= 0 ? (game.heights[lastCol] - 1) * COLS + lastCol : -1;
  const animate = n > animated && n - animated <= 1 && lastCell >= 0;
  animated = n;
  const frag = document.createDocumentFragment();
  for (let r = ROWS - 1; r >= 0; r--) {
    for (let c = 0; c < COLS; c++) {
      const i = r * COLS + c;
      const d = document.createElement('div');
      d.className = 'c4c';
      d.dataset.col = c;
      d.dataset.cell = i;
      const p = game.cells[i];
      if (p) {
        const cls = ['disc', p];
        if (win.has(i)) cls.push('win');
        if (i === lastCell) cls.push('last');
        if (i === lastCell && animate) cls.push('drop');
        d.innerHTML = `<i class="${cls.join(' ')}" style="--fall:${ROWS - r}"></i>`;
      }
      if (r === 0) d.insertAdjacentHTML('beforeend', `<span class="coord f">${LETTERS[c]}</span>`);
      frag.appendChild(d);
    }
  }
  boardEl.replaceChildren(frag);
  if (res.over && win.size) boardEl.classList.add('won');
}

// Oublie l'animation (nouvelle partie affichée : on ne fait pas tomber le dernier pion)
export function resetAnimation(game) { animated = game ? game.history.length : -1; }

// Colonne (0 à 6) visée par un clic / toucher, ou -1
export function columnAt(e) {
  const el = e.target.closest?.('[data-col]') || document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-col]');
  return el ? +el.dataset.col : -1;
}

// Aperçu du pion au survol (souris uniquement) : un pion transparent là où il tomberait
export function preview(boardEl, game, col, color) {
  boardEl.querySelector('.ghost-disc')?.remove();
  if (col < 0) return;
  const i = game.dropCell(col);
  if (i < 0) return;
  boardEl.querySelector(`[data-cell="${i}"]`)?.insertAdjacentHTML('afterbegin', `<i class="disc ${color} ghost-disc"></i>`);
}

export function movesHTML(game) {
  const h = game.history;
  let out = '';
  for (let i = 0; i < h.length; i += 2) {
    const cell = (k) => (h[k] ? `<span class="m ${k === h.length - 1 ? 'cur' : ''}"><i class="c4dot ${k % 2 ? 'b' : 'w'}"></i>${LETTERS[+h[k] - 1]}</span>` : '<span class="m"></span>');
    out += `<li><span class="n">${i / 2 + 1}</span>${cell(i)}${cell(i + 1)}</li>`;
  }
  return out;
}

export const notation = (game) => game.history.map((m, i) => `${i + 1}. ${LETTERS[+m - 1]}`).join('  ');
export const moveLabel = (m) => `colonne ${LETTERS[+m - 1]}`;
