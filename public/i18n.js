// Traduction de l'interface (français par défaut ; anglais, espagnol, allemand).
// Le site est écrit en français : quand une autre langue est choisie, chaque texte affiché est
// remplacé par sa traduction (dictionnaire i18n-dict.js), y compris les textes ajoutés plus tard
// (MutationObserver). En français, rien n'est modifié.
//   - textes exacts : « Nouvelle partie » ; modèles avec {0}, {1}… : « Partie contre {0}. »
//     (les morceaux capturés sont eux-mêmes traduits s'ils sont connus : raisons, niveaux…)
//   - un élément avec translate="no" (pseudos, messages du chat) n'est jamais traduit
//   - data-i18n="clé" : le texte de l'élément vient de la clé (lettres V / N / D…)
import ENTRIES from '/i18n-dict.js';

export const LANGS = { fr: 'Français', en: 'English', es: 'Español', de: 'Deutsch' };
const COL = { en: 1, es: 2, de: 3 };
let cur = 'fr';

const exact = new Map();
const patterns = [];
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
for (const row of ENTRIES) {
  const fr = row[0];
  if (/\{\d\}/.test(fr)) patterns.push({ re: new RegExp('^' + escapeRe(fr).replace(/\\\{(\d)\\\}/g, '(.+?)') + '$', 's'), row });
  else exact.set(fr, row);
}
patterns.sort((a, b) => b.row[0].length - a.row[0].length); // les modèles les plus précis d'abord

const LETTERS = /[A-Za-zÀ-ÿ]/;
// Traduit une chaîne française (sans les espaces autour) ; renvoie la chaîne telle quelle si inconnue.
function tr(s, depth = 0) {
  if (cur === 'fr' || !s || !LETTERS.test(s)) return s;
  const e = exact.get(s);
  if (e) return e[COL[cur]] ?? s;
  if (depth > 3) return s;
  for (const p of patterns) {
    const m = p.re.exec(s);
    if (m) return (p.row[COL[cur]] ?? p.row[0]).replace(/\{(\d)\}/g, (_, i) => tr(m[+i + 1], depth + 1));
  }
  return s;
}

// t('Texte {0}', x) : pour les textes qui ne passent pas par la page (confirm, presse-papiers…)
export function t(fr, ...vars) {
  const s = vars.length ? fr.replace(/\{(\d)\}/g, (_, i) => vars[+i]) : fr;
  return tr(s);
}
export const lang = () => cur;

// ---------- page ----------
const textRec = new WeakMap(); // nœud texte -> { fr, out }
const attrRec = new WeakMap(); // élément -> { attr: { fr, out } }
const ATTRS = ['title', 'placeholder', 'aria-label'];
const SKIP = 'script,style,[translate="no"],textarea';

function doText(n) {
  const p = n.parentElement;
  if (!p || p.closest(SKIP)) return;
  const v = n.nodeValue, rec = textRec.get(n);
  const fr = rec && v === rec.out ? rec.fr : v;
  const core = fr.trim();
  if (core.length < 2) return;
  const out = cur === 'fr' ? fr : fr.replace(core, tr(core));
  if (out === fr && !rec) return;
  textRec.set(n, { fr, out });
  if (v !== out) n.nodeValue = out;
}
function doAttrs(el) {
  if (el.hasAttribute('data-i18n')) {
    const k = el.getAttribute('data-i18n'), row = exact.get(k);
    const out = cur === 'fr' || !row ? (row ? row[0].replace(/^.*:/, '') : el.textContent) : row[COL[cur]];
    if (el.textContent !== out) el.textContent = out;
  }
  if (el.closest('[translate="no"]')) return;
  for (const a of ATTRS) {
    if (!el.hasAttribute(a)) continue;
    const v = el.getAttribute(a);
    const recs = attrRec.get(el) || {};
    const rec = recs[a];
    const fr = rec && v === rec.out ? rec.fr : v;
    const out = cur === 'fr' ? fr : tr(fr.trim());
    if (out === fr && !rec) continue;
    recs[a] = { fr, out }; attrRec.set(el, recs);
    if (v !== out) el.setAttribute(a, out);
  }
}
function walk(root) {
  if (root.nodeType === 3) return doText(root);
  if (root.nodeType !== 1) return;
  doAttrs(root);
  const it = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  for (let n = it.nextNode(); n; n = it.nextNode()) n.nodeType === 3 ? doText(n) : doAttrs(n);
}

let busy = false;
const observer = new MutationObserver((list) => {
  if (busy) return;
  busy = true;
  try {
    for (const m of list) {
      if (m.type === 'characterData') doText(m.target);
      else if (m.type === 'attributes') doAttrs(m.target);
      else m.addedNodes.forEach(walk);
    }
  } finally { observer.takeRecords(); busy = false; }
});

const listeners = new Set();
export const onLangChange = (fn) => listeners.add(fn);

export function setLang(l) {
  if (!LANGS[l]) l = 'fr';
  cur = l;
  document.documentElement.lang = l;
  observer.disconnect();
  busy = true;
  walk(document.body);
  document.title = l === 'fr' ? 'Échecs Arena' : tr('Échecs Arena');
  observer.takeRecords(); busy = false;
  if (l !== 'fr') observer.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: [...ATTRS, 'data-i18n'] });
  listeners.forEach((fn) => fn(l));
}
