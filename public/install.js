// Bouton « Installer l'appli » (menu) : installe le site comme une appli sur le téléphone ou l'ordinateur.
// - Android / Chrome / Edge : la vraie fenêtre d'installation du navigateur.
// - iPhone / iPad (Safari) : explications « Partager → Sur l'écran d'accueil ».
// - Sinon : explications + lien vers l'APK Android.
// Caché quand on est déjà dans l'appli (installée, ou appli Android / iPhone).
import { t } from '/i18n.js';

const APK_URL = 'https://github.com/Xtracker2232/chess/releases/download/app-android/echecs-arena.apk';
const $ = (id) => document.getElementById(id);
const ua = navigator.userAgent;
const isIOS = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isAndroid = /Android/.test(ua);
export const inApp = () => /EchecsArenaApp/.test(ua) || matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

let deferred = null;
const btn = $('installBtn');

function refresh() { btn?.classList.toggle('hidden', inApp()); }

window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferred = e; refresh(); });
window.addEventListener('appinstalled', () => { deferred = null; refresh(); });
matchMedia('(display-mode: standalone)').addEventListener?.('change', refresh);

function showHelp() {
  const steps = isIOS
    ? `<ol class="inst-steps"><li>${t('Touche le bouton Partager')} <b class="inst-ico">⬆︎</b> ${t('en bas de Safari')}</li><li>${t('Choisis « Sur l\'écran d\'accueil »')}</li><li>${t('Touche « Ajouter » : l\'icône Échecs Arena apparaît sur ton téléphone')}</li></ol>`
    : `<ol class="inst-steps"><li>${t('Ouvre le menu du navigateur')} <b class="inst-ico">⋮</b></li><li>${t('Choisis « Installer l\'application » ou « Ajouter à l\'écran d\'accueil »')}</li></ol>`;
  const apk = isIOS ? '' : `<a class="primary inst-apk" href="${APK_URL}" rel="noopener">${t('Télécharger l\'appli Android (APK)')}</a><small class="muted">${t('Après le téléchargement, ouvre le fichier et autorise l\'installation.')}</small>`;
  $('installBody').innerHTML = steps + apk;
  $('installModal').classList.remove('hidden');
}

btn?.addEventListener('click', async () => {
  if (deferred) {
    deferred.prompt();
    const { outcome } = await deferred.userChoice.catch(() => ({}));
    deferred = null;
    if (outcome !== 'accepted' && isAndroid) showHelp();
    refresh();
    return;
  }
  showHelp();
});
$('installModal')?.addEventListener('click', (e) => { if (e.target.id === 'installModal' || e.target.dataset.close === 'installModal') e.target.closest('.modal').classList.add('hidden'); });

if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  navigator.serviceWorker?.register('/sw.js').catch(() => {});
}
refresh();
