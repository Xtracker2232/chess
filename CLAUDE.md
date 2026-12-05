# ChessArena — contexte du projet

Site de jeux de plateau en ligne (échecs, Puissance 4, Dames), en **français**, déployé sur **Railway** depuis le dépôt GitHub `Xtracker2232/chess`. Le propriétaire débute en programmation : explique simplement ce que tu fais et donne-lui les commandes exactes à lancer.

## Règles à respecter
- **Tout le texte visible est en français.**
- **Ne jamais afficher le nom « Claude » ni « Anthropic » sur le site.** On parle de « l'IA » ou de « l'ordinateur ». Les prompts envoyés à l'IA lui demandent de ne jamais donner son nom.
- **Aucune dépendance côté navigateur** : JavaScript « vanilla » en modules ES, pas de framework, pas de bundler. Côté serveur, Node 22 en ESM, une seule dépendance npm : `pg`. N'ajoute une dépendance que si c'est vraiment nécessaire.
- **Ne jamais mettre de secret dans le code** (clé API, adresse de la base) : tout passe par les variables Railway.
- **Ne rien casser** : les modes existants (contre l'IA, à deux, en ligne, classé, apprendre, regarder, chat) doivent continuer de marcher. Après chaque étape, vérifie-les.
- Le site doit être **utilisable sur téléphone** (le propriétaire teste beaucoup sur mobile).

## Lancer et tester
```bash
npm start                 # http://localhost:3000 (sans DATABASE_URL : comptes en mémoire)
npm test                  # tests des règles (perft des échecs) + registre des jeux + Elo par jeu + Puissance 4 et Dames (règles, perft, IA)
DATABASE_URL=postgres://… npm start   # avec PostgreSQL
```
- Sans `ANTHROPIC_API_KEY`, l'IA utilise des textes / un moteur de secours : le site marche quand même.
- Sans Stockfish installé, un moteur interne (`server/engine.js`) prend le relais. En local sous Linux : `apt install stockfish`.
- Pour les tests d'interface, Playwright fonctionne bien (plusieurs navigateurs en parallèle pour simuler deux joueurs + un spectateur). Teste aussi en 390×844 (téléphone) : sur mobile, la navigation est dans la barre du bas `#bottomNav` (IA, À deux, En ligne, Regarder, « Plus » = sidebar) et dans la sidebar qu'on ouvre avec le bouton `#navToggle`. Pour tester les invitations : deux onglets du même navigateur suffisent (chacun a son jeton).

## Déploiement (Railway)
- `Dockerfile` : Node 22 + Stockfish (`/usr/games/stockfish`) + `npm install`. `railway.json` : healthcheck sur `/api/health`.
- Variables du service du jeu : `ANTHROPIC_API_KEY`, `DATABASE_URL` (référence vers le service PostgreSQL). Facultatives : `CLAUDE_MODEL_FAST/MID/STRONG`, `STOCKFISH_MOVETIME`, `STOCKFISH_THREADS`, `STOCKFISH_HASH`.
- `/api/health` renvoie `base: "postgresql"` ou `"mémoire"` : si c'est « mémoire » en production, `DATABASE_URL` est mal réglée.
- Le propriétaire publie avec `git add . && git commit -m "…" && git push` ; Railway redéploie tout seul.

## Architecture

### Serveur (`server/`)
Un seul serveur HTTP Node (`index.js`), sans framework. Chaque module expose `handleX(req, res, url, readBody, send)` qui renvoie `true` s'il a traité la route.
| Fichier | Rôle |
|---|---|
| `index.js` | Routage, fichiers statiques de `public/`, `/api/health`, `/api/levels`, `/api/move` (coup de l'IA aux échecs). Initialise la base avant d'écouter. |
| `ai.js` | Niveaux 1-5 contre l'IA (1-3 : l'API de l'IA choisit parmi les coups légaux ; 4 : Stockfish propose, l'IA choisit ; 5 : Stockfish pleine puissance). Exporte `callClaude`, `hasKey`, `LEVELS`. |
| `stockfish.js` | Pilote UCI (classe `Stockfish`, file d'attente, `analyse({ moves, movetime, depth, multipv, skill })`). |
| `engine.js` | Moteur alpha-bêta interne de secours (`searchBest`). |
| `online.js` | Présence + mode « En ligne » : **tout visiteur du site est présent** (compte, sinon pseudo auto `JoueurNNNN`, `join` avec `auto`), jeton en `sessionStorage`. `/api/online/game` = jeu, onglet (`mode`) et `busy` (classé). **Invitations** à n'importe quel jeu (`challenge {to, game}`, `respond`), reçues dans tous les onglets ; **lien d'invitation** (`link` → `/?invite=CODE`, `GET invite/CODE`, `accept-link`). `rename` (invités). Événement `replaced` = même compte ouvert ailleurs. Tout en mémoire. SSE `/api/online/stream` + POST. |
| `auth.js` | Comptes : inscription / connexion / déconnexion, mots de passe en scrypt, session en cookie HttpOnly `sid` (hachée en base). `currentUser(req)`, `requireUser(req)`. |
| `db.js` | `store` : PostgreSQL si `DATABASE_URL`, sinon mémoire. Crée les tables au démarrage (`CREATE TABLE IF NOT EXISTS`). Tables : `users` (Elo des échecs), `sessions`, `ranked_games` (colonne `game`), `ratings` (Elo des autres jeux, une ligne par joueur et par jeu). `leaderboard(n, jeu)`, `recentGames(id, n, jeu)`, `ratings(id)`. Calcul Elo (`eloUpdate`). |
| `ranked.js` | Mode « Classé » : file d'attente par **jeu + cadence** (cadences dans le registre), Elo du jeu de la partie, appariement par Elo, **pendule gérée par le serveur**, nulle / abandon / temps, partie annulée si pas de premier coup en 30 s, enregistrement en base. SSE `/api/ranked/stream`. |
| `watch.js` | Mode « Regarder » : registre de toutes les parties en cours, chacune avec son `game` (`o-…` en ligne, `r-…` classées, `a-…` contre l'IA), flux SSE pour les spectateurs, **chat de partie** (`postChat`, étiquettes `[BLANC]` `[NOIR]` `[SPECTATEUR]`). Les modes y publient via `watchOnline`, `watchRanked`, `/api/watch/report`. |
| `games-ai.js` | IA des autres jeux : `POST /api/games/move { game, moves, level }` → `{ move, comment }`. Le calcul tourne dans des **workers** (`ai/worker.js`, 2 au maximum) pour ne pas bloquer le serveur. |
| `ai/connect4.js` | IA du Puissance 4 : negamax alpha-bêta, approfondissement itératif limité en temps, table de transposition, parité des menaces. Niveaux 1-4 (Facile, Moyen, Fort, Expert ~1,5 s). |
| `ai/draughts.js` | IA des Dames : negamax alpha-bêta, approfondissement itératif limité en temps, recherche prolongée tant qu'il y a des prises. Niveaux 1-4 (Expert ~3 s). |
| `learn.js` | Mode « Apprendre » : coach (juge chaque coup, explique), indice, analyse de partie (évaluations par tranches + explications). Utilise sa propre instance Stockfish. |

### Navigateur (`public/`)
| Fichier | Rôle |
|---|---|
| `index.html` | Une seule page. Sidebar (`#tabs`, boutons `data-mode`), échiquier `#board`, colonne droite avec une **carte par mode** (`#aiCard`, `#onlineCard`, `#rankedCard`, `#learnCard`, `#watchCard`), chat `#chatCard`, coups `#moves`, fenêtres modales. |
| `chess.js` | Règles des échecs, **partagées** navigateur + serveur (classe `Chess`, SAN/UCI, fin de partie, `perft`). |
| `games/index.js` | **Registre des jeux** (partagé) : `GAMES` (nom, couleurs, étiquettes du chat, cadences du classé, `ready`), `isGame(id)`, `createGame(id)`. Interface commune : `turn()`, `moves()`, `move(coup)` → texte ou `null`, `undo()`, `history` (textes), `result()`, `key()`, `canWin(c)` facultatif. Un jeu avec `ready: false` est refusé partout et affiché « bientôt ». **Mode Classé : échecs uniquement** (choix du propriétaire) : un jeu sans `timeControls` n'a pas de classé (`isRanked(id)`), l'onglet est caché (`.ranked-only`). « Apprendre » aussi est réservé aux échecs. |
| `games/connect4.js` | Règles du Puissance 4 (7 × 6, Rouge = `'w'` commence, coup = colonne `'1'`…`'7'`, `result().line` = pions gagnants). |
| `boards/connect4.js` | Affichage du Puissance 4 (grille, aperçu au survol, chute animée, liste des coups). Styles dans `games.css`. |
| `games/draughts.js` | Règles des Dames internationales (cases 1-50, Blancs = `'w'` en bas commencent, prise obligatoire + majoritaire, coup turc, dames volantes, nulles : triple répétition et 25 coups). Coups en notation officielle `32-28` / `28x19` (chemin complet seulement si ambigu). `perft` vérifié. |
| `boards/draughts.js` | Affichage des Dames : damier, halo des pièces obligées de prendre, choix de la rafle puis aperçu + barre « Valider » (`#drConfirm`), numéros des cases (`#nums`). |
| `games/chess.js` | Adaptateur des échecs vers l'interface commune (coups en UCI), sans toucher à `chess.js`. |
| `pieces.js` | Pièces d'échecs dessinées en SVG. |
| `app.js` | Toute la logique de l'interface (gros fichier). Mode « À deux » (`local`) : deux joueurs sur le même appareil, `syncLocal()` fait suivre le trait à `S.color` (plateau fixe), « face à face » tourne les pièces et le nom du joueur d'en haut ; parties gardées dans `arena-local-<jeu>`. Le dernier mode ouvert (`arena-mode`) et la partie avec le coach (`arena-coach`) sont retrouvés au rechargement. Jeu choisi : `G.current` (menu, `localStorage` `arena-game`, `setGame` / `selectGame`) ; `S.kind` = jeu de la partie affichée ; `BOARDS[jeu]` = dessin du plateau, liste des coups, matériel. États globaux : `S` (partie affichée, mode), `O` (en ligne), `R` (compte + classé), `W` (regarder), `L` (apprendre), `C` (chat). `setMode(m)` change de mode (classes `online-mode`, `ranked-mode`, `learn-mode`, `watch-mode` sur `<body>`). `render()` dessine l'échiquier et les joueurs. |
| `style.css` | Styles de base (variables CSS dans `:root`). |
| `ui.css` | **Couche de la refonte** (chargée après style/sidebar/settings, avant noel.css) : cartes, boutons, barre d'outils sous le plateau (`.board-tools`), liste des joueurs, fenêtre « Inviter un ami » (`#inviteModal`, invite toujours au jeu choisi `G.current`), choix du jeu dans l'en-tête sur téléphone (`#topGames`), boutons du plateau avec leur nom (`.bt-l`), invitations reçues (`#invites`), barre du bas sur téléphone (`#bottomNav`, < 1024 px), fenêtres en feuille sur téléphone. |
| `sidebar.css` / `sidebar.js` | Barre latérale : fixe sur ordinateur (réductible), cachée sur mobile (bouton ☰). |
| `noel.css` / `noel.js` | Thème de Noël **temporaire**, activé par `class="noel"` sur `<body>`. Fond = paysage enneigé dessiné en canvas (`#noelScene`), flocons sur 3 plans (`#snow` devant le site), cadre rouge et doré du plateau (plus de guirlande autour, à la demande du propriétaire). S'allume/s'éteint via Paramètres (classes `noel`, `no-snow`). Ne mets pas de logique de jeu dedans. |
| `settings.js` / `settings.css` | Fenêtre « Paramètres » (langue, 3D, pièces, couleurs du plateau, Noël, son, animations, profil). Réglages dans `localStorage` `arena-prefs`. Plein écran : classe `fs` sur `<body>`. |
| `i18n.js` / `i18n-dict.js` | Traduction (anglais, espagnol, allemand) : le texte français sert de clé, la page est traduite à la volée. **Tout nouveau texte visible doit être ajouté au dictionnaire.** `translate="no"` pour les noms des joueurs. |
| `sound.js` | Sons fabriqués avec Web Audio (aucun fichier). |
| `view3d.js` | Mode 3D (Three.js), chargé seulement quand on l'active. Lit les surbrillances sur le plateau 2D caché et renvoie les touchers à `app.js` (`tap3d`). |
| `vendor/three/` | Three.js r187 **copié tel quel** (exception à « aucune dépendance »), chargé par la carte d'import d'`index.html`. |
| `models/chess.glb` | Pièces d'échecs 3D modélisées dans Blender (compression meshopt). |
| `install.js` / `sw.js` / `manifest.webmanifest` / `icons/` | Site installable comme une appli : bouton « Installer l'appli » du menu (fenêtre du navigateur, explications iPhone, lien vers l'APK), service worker « réseau d'abord » (jamais `/api/`). Caché dans l'appli (user-agent `EchecsArenaApp`). |

### Applis mobiles (`mobile/`)
Projet **Capacitor** séparé (ses outils npm restent dans `mobile/`, le serveur garde seulement `pg`). L'appli ouvre le site en ligne (`server.url` dans `mobile/capacitor.config.json`), donc chaque déploiement la met à jour. `mobile/android/` et `mobile/ios/` sont générés par `npx cap add` ; icônes et écrans de démarrage redessinés. **L'APK est fabriquée par GitHub Actions** (`.github/workflows/mobile.yml`) et publiée dans la release `app-android` ; le projet iPhone se compile sur GitHub (vérification) et s'installe depuis Xcode sur un Mac. Mode d'emploi : `mobile/LISEZMOI.md`.

### Modèles à suivre
- **Règles partagées** : un module ES dans `public/` importé à la fois par le navigateur et par le serveur (comme `chess.js`). Le serveur **revalide toujours** les coups.
- **Temps réel** : SSE (`text/event-stream`) + requêtes POST, avec un ping toutes les 20 s pour le proxy Railway. Pas de WebSocket.
- **Photos de profil** : table `avatars` (image ≤ 70 Ko), adresse `/api/avatar/<id>?v=…`. En ligne, un joueur connecté joue sous le nom de son compte (pas de pseudo demandé).
- **Tout ce qui est en mémoire est perdu au redémarrage** (parties en cours, mode en ligne). Seuls les comptes, Elo et parties classées sont en base.
