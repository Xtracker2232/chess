// Jeu de pièces original, dessiné en SVG (aucune image externe).
// pieceSrc('wK') -> data URI d'une image SVG.

const BASE = 'M27 79h46c2.2 0 4 1.8 4 4v3.5c0 1.4-1.1 2.5-2.5 2.5h-49c-1.4 0-2.5-1.1-2.5-2.5V83c0-2.2 1.8-4 4-4z';
const COLLAR = (y, w) => `M${50 - w} ${y}h${w * 2}a3 3 0 0 1 3 3v1a3 3 0 0 1-3 3h-${w * 2}a3 3 0 0 1-3-3v-1a3 3 0 0 1 3-3z`;

// Formes : "body" = silhouette remplie, "detail" = traits décoratifs
const SHAPES = {
  p: {
    body: [
      'M50 15a12.5 12.5 0 1 1 0 25a12.5 12.5 0 1 1 0-25z',
      COLLAR(39, 13),
      'M40 46h20c0 13 5 21 12 33H28c7-12 12-20 12-33z',
      BASE,
    ],
    detail: [],
  },
  r: {
    body: [
      'M28 15h9v7h7.5v-7h11v7H63v-7h9v15l-5 5H33l-5-5z',
      'M35 37h30l3 37H32z',
      COLLAR(72, 19),
      BASE,
    ],
    detail: ['M33 31h34', 'M36 43h28'],
  },
  b: {
    body: [
      'M50 5.5a4.5 4.5 0 1 1 0 9a4.5 4.5 0 1 1 0-9z',
      'M50 14c11 9 16 19 14 28c-1 3-3 5-5 6H41c-2-1-4-3-5-6c-2-9 3-19 14-28z',
      COLLAR(48, 12),
      'M41 55h18c0 9 5 16 12 24H29c7-8 12-15 12-24z',
      BASE,
    ],
    detail: ['M54 24l-9 10', 'M45 34h10'],
  },
  n: {
    body: [
      'M31 79c-1-13 3-21 11-28c-5 0-10 1-14 4c-3 2-7 1-8-2c-1-2 0-4 1-6l11-15c2-8 8-14 16-16l3-8l6 8c13 4 21 17 20 36c0 10-3 19-4 27z',
      BASE,
    ],
    detail: ['M57 20c9 7 13 18 12 32c0 9-2 17-4 24', 'M25 47h.1'],
    eye: [43, 30, 3.2],
  },
  q: {
    body: [
      'M31 79c3-13 6-24 5-33L24 25l14 13l-1-21l10 18l3-23l3 23l10-18l-1 21l14-13l-12 21c-1 9 2 20 5 33z',
      'M24 18.5a4.5 4.5 0 1 1 0 9a4.5 4.5 0 1 1 0-9z',
      'M37 10.5a4 4 0 1 1 0 8a4 4 0 1 1 0-8z',
      'M50 6.5a4.5 4.5 0 1 1 0 9a4.5 4.5 0 1 1 0-9z',
      'M63 10.5a4 4 0 1 1 0 8a4 4 0 1 1 0-8z',
      'M76 18.5a4.5 4.5 0 1 1 0 9a4.5 4.5 0 1 1 0-9z',
      BASE,
    ],
    detail: ['M36 48c9 3 19 3 28 0', 'M34 62c11 3 21 3 32 0'],
  },
  k: {
    body: [
      'M47 4h6v7h6v6h-6v8h-6v-8h-6v-6h6z',
      'M50 26c-7 0-11 5-10 13c-9-4-18 2-17 11c1 8 8 13 13 16l-2 13h32l-2-13c5-3 12-8 13-16c1-9-8-15-17-11c1-8-3-13-10-13z',
      BASE,
    ],
    detail: ['M36 66c9 3 19 3 28 0', 'M50 31v19'],
  },
};

const THEME = {
  w: { g: ['#ffffff', '#eef1f5', '#c3cad5'], stroke: '#1b1f27', detail: '#1b1f27', eye: '#1b1f27', shine: 0.55 },
  b: { g: ['#5b6271', '#2a2f39', '#0d0f14'], stroke: '#07080b', detail: '#c9d0dc', eye: '#e9edf3', shine: 0.18 },
};

const cache = new Map();

export function pieceSvg(code) {
  const color = code[0], type = code[1].toLowerCase();
  const s = SHAPES[type], t = THEME[color];
  const id = 'g' + code;
  const body = s.body.map((d) => `<path d="${d}"/>`).join('');
  const detail = s.detail.map((d) => `<path d="${d}"/>`).join('');
  const eye = s.eye ? `<circle cx="${s.eye[0]}" cy="${s.eye[1]}" r="${s.eye[2]}" fill="${t.eye}"/>` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
<defs>
<linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${t.g[0]}"/><stop offset=".5" stop-color="${t.g[1]}"/><stop offset="1" stop-color="${t.g[2]}"/></linearGradient>
<linearGradient id="${id}s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity="${t.shine}"/><stop offset=".45" stop-color="#fff" stop-opacity="0"/></linearGradient>
</defs>
<g fill="url(#${id})" stroke="${t.stroke}" stroke-width="3" stroke-linejoin="round">${body}</g>
<g fill="url(#${id}s)" stroke="none">${body}</g>
<g fill="none" stroke="${t.detail}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" opacity=".9">${detail}</g>
${eye}
</svg>`;
}

export function pieceSrc(code) {
  if (!cache.has(code)) cache.set(code, 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(pieceSvg(code)));
  return cache.get(code);
}
