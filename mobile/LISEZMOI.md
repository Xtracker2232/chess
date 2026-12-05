# Applis Android et iPhone d'Échecs Arena

L'appli est une « coque » (Capacitor) qui ouvre le site en ligne
`https://chess-production-e1bbe0f1.up.railway.app`. Chaque `git push` du site met donc l'appli à jour
toute seule, sans republier. L'adresse se change dans `capacitor.config.json` (`server.url`) et dans
`www/index.html` (page « Pas de connexion »).

## Android (APK)
GitHub la fabrique tout seul quand un push touche `mobile/` (ou à la main : onglet **Actions** du dépôt →
**Applis mobiles** → **Run workflow**). Elle est ensuite téléchargeable ici (c'est aussi le lien du bouton
« Installer l'appli » du site) :
https://github.com/Xtracker2232/chess/releases/download/app-android/echecs-arena.apk

Sur le téléphone : ouvrir le fichier, autoriser « sources inconnues », installer.
Pour l'instant l'APK est signée avec une clé de test : pour installer une nouvelle version, il peut
falloir désinstaller l'ancienne d'abord. (Pour le Play Store, on créera une vraie clé de signature.)

## iPhone (avec un Mac)
1. Sur le Mac, installer **Xcode** (App Store du Mac, gratuit) et **Node.js 24** (https://nodejs.org).
2. Récupérer le dépôt puis, dans un terminal :
   ```bash
   cd chess/mobile
   npm install
   npx cap sync ios
   npx cap open ios
   ```
3. Dans Xcode : cliquer sur **App** (à gauche) → onglet **Signing & Capabilities** → **Team** : choisir
   son identifiant Apple (« Add an Account… » si besoin). Un compte Apple gratuit suffit pour son iPhone.
4. Brancher l'iPhone, le choisir en haut de Xcode, appuyer sur ▶.
   Sur l'iPhone : Réglages → Général → VPN et gestion de l'appareil → faire confiance au développeur.
   Avec un compte gratuit, l'appli marche 7 jours, puis il faut la relancer depuis Xcode.
   Pour l'App Store : compte développeur Apple (99 $/an), puis Product → Archive dans Xcode.

## Après avoir changé capacitor.config.json ou les icônes
```bash
cd mobile
npx cap sync
```
