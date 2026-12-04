// Paramètres du joueur (mémorisés dans le navigateur) et fenêtre « Paramètres ».
// prefs.lang, sound, volume, noel, snow, pieces ('maison' | 'symboles'), board ('auto' | 'bleu' | 'bois' | 'vert' | 'marbre'),
// reduce (moins d'animations), view3d (mode 3D).
import { LANGS, setLang } from '/i18n.js';
import { setSound, play } from '/sound.js';

const KEY = 'arena-prefs';
const DEFAULTS = { lang: 'fr', sound: true, volume: 0.7, noel: true, snow: true, pieces: 'maison', board: 'auto', reduce: false, view3d: false };
export const prefs = { ...DEFAULTS };
try {
  Object.assign(prefs, JSON.parse(localStorage.getItem(KEY) || '{}'));
  const s = localStorage.getItem('noel-snow'); if (s !== null && !localStorage.getItem(KEY)) prefs.snow = s === '1'; // ancien réglage de la neige
} catch {}
if (!LANGS[prefs.lang]) prefs.lang = 'fr';

const listeners = new Set();
export const onPref = (fn) => listeners.add(fn);
export function setPref(k, v) {
  if (prefs[k] === v) return;
  prefs[k] = v;
  try { localStorage.setItem(KEY, JSON.stringify(prefs)); } catch {}
  apply(k);
  renderSettings();
  listeners.forEach((fn) => fn(k, v));
}

function apply(k) {
  const b = document.body;
  if (!k || k === 'noel') b.classList.toggle('noel', prefs.noel);
  if (!k || k === 'snow') b.classList.toggle('no-snow', !prefs.snow);
  if (!k || k === 'reduce') b.classList.toggle('reduce-motion', prefs.reduce);
  if (!k || k === 'board') b.dataset.board = prefs.board;
  if (!k || k === 'sound' || k === 'volume') setSound(prefs.sound, prefs.volume);
  if (!k || k === 'lang') setLang(prefs.lang);
  if (k === 'noel' || k === 'snow') window.dispatchEvent(new CustomEvent('noel-change'));
}

// ---------- fenêtre ----------
const $ = (id) => document.getElementById(id);
const BOARDS = [['auto', 'Auto'], ['bleu', 'Bleu'], ['bois', 'Bois'], ['vert', 'Vert'], ['marbre', 'Marbre']];
const toggle = (k, label, desc = '') => `<label class="set-row switch"><span><b>${label}</b>${desc ? `<small>${desc}</small>` : ''}</span><input type="checkbox" data-pref="${k}"><i></i></label>`;

function build() {
  const box = $('settingsBody');
  box.innerHTML = `
    <section><h3>Langue</h3>
      <div class="seg set-lang">${Object.entries(LANGS).map(([k, v]) => `<button data-lang="${k}" translate="no">${v}</button>`).join('')}</div>
    </section>
    <section><h3>Affichage</h3>
      ${toggle('view3d', 'Mode 3D', 'Plateaux et pièces en 3D. Fais glisser pour tourner, pince ou molette pour zoomer.')}
      <div class="set-sub">Style des pièces</div>
      <div class="seg set-pieces"><button data-pieces="maison">Maison</button><button data-pieces="symboles">Symboles</button></div>
      <div class="set-sub">Couleurs du plateau</div>
      <div class="seg set-board">${BOARDS.map(([k, v]) => `<button data-board="${k}"><i class="sw sw-${k}"></i>${v}</button>`).join('')}</div>
    </section>
    <section><h3>Thème de Noël</h3>
      ${toggle('noel', 'Thème de Noël', 'Guirlande, neige et décorations de fête.')}
      ${toggle('snow', 'Neige')}
    </section>
    <section><h3>Son</h3>
      ${toggle('sound', 'Sons des coups')}
      <label class="set-row"><span><b>Volume</b></span><input type="range" min="0" max="1" step="0.05" id="setVolume"></label>
    </section>
    <section><h3>Animations</h3>
      ${toggle('reduce', 'Réduire les animations', 'Utile sur les téléphones plus anciens.')}
    </section>
    <section id="setProfileWrap"><h3>Profil</h3><div id="setProfile"></div></section>`;
  box.addEventListener('change', (e) => {
    const k = e.target.dataset.pref;
    if (k) setPref(k, e.target.checked);
    if (k === 'sound' && e.target.checked) play('move');
  });
  $('setVolume').addEventListener('input', (e) => setPref('volume', +e.target.value));
  $('setVolume').addEventListener('change', () => play('move'));
  box.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.lang) setPref('lang', b.dataset.lang);
    if (b.dataset.pieces) setPref('pieces', b.dataset.pieces);
    if (b.dataset.board) setPref('board', b.dataset.board);
  });
}

export function renderSettings() {
  const box = $('settingsBody');
  if (!box) return;
  box.querySelectorAll('[data-pref]').forEach((i) => { i.checked = !!prefs[i.dataset.pref]; });
  box.querySelectorAll('[data-lang]').forEach((b) => b.classList.toggle('on', b.dataset.lang === prefs.lang));
  box.querySelectorAll('[data-pieces]').forEach((b) => b.classList.toggle('on', b.dataset.pieces === prefs.pieces));
  box.querySelectorAll('[data-board]').forEach((b) => b.classList.toggle('on', b.dataset.board === prefs.board));
  const vol = $('setVolume'); if (vol) { vol.value = prefs.volume; vol.disabled = !prefs.sound; }
  const snow = box.querySelector('[data-pref="snow"]'); if (snow) snow.disabled = !prefs.noel;
}

export function openSettings() {
  renderSettings();
  $('settingsModal').classList.remove('hidden');
}

export function initSettings() {
  build();
  apply();
  renderSettings();
  $('settingsBtn')?.addEventListener('click', openSettings);
  $('settingsModal').addEventListener('click', (e) => { if (e.target.id === 'settingsModal') e.target.classList.add('hidden'); });
}
