# Mission : ajouter Puissance 4 et les Dames à Échecs Arena

Lis d'abord `CLAUDE.md` (contexte et règles du projet). Ce document décrit ce qu'il faut construire. Travaille **par phases**, dans l'ordre. À la fin de chaque phase : tests au vert, tous les anciens modes vérifiés, un commit, puis un résumé court pour le propriétaire avec la commande `git push` à lancer. Si un choix important n'est pas couvert ici, pose la question avant de coder.

## Objectif
Le site devient « Arena » multi-jeux : **Échecs** (existant), **Puissance 4** et **Dames internationales**. Pour chaque nouveau jeu, les mêmes modes que pour les échecs :
- **Contre l'IA** avec plusieurs niveaux (moteur écrit par nous : Stockfish ne connaît que les échecs) ;
- **En ligne** entre joueurs (pseudo temporaire, défis), **chat de partie** compris ;
- **Classé** avec pendule, **Elo séparé par jeu**, classement et historique par jeu ;
- **Regarder** les parties en cours (avec le chat `[BLANC]` / `[NOIR]` / `[SPECTATEUR]`, adapté aux couleurs du jeu, voir plus bas).

Le mode **Apprendre** reste réservé aux échecs pour l'instant.

## Phase 0 — Préparer le terrain (sans rien changer pour l'utilisateur)
1. **Registre des jeux** partagé navigateur + serveur (ex. `public/games/index.js`). Chaque jeu expose la même interface, par exemple :
   `new Game()`, `turn()` → `'w' | 'b'`, `moves()` (coups légaux), `move(coup)` → coup joué ou `null`, `undo()`, `history` (coups sérialisables en texte), `result()` → `{ over, winner, reason }`, `fen()`/`key()` (clé de position pour la répétition).
   Les échecs s'y branchent via un petit adaptateur autour de `public/chess.js`, **sans modifier** son comportement (`npm test` doit rester vert).
2. **Sélecteur de jeu** en haut de la sidebar (Échecs / Puissance 4 / Dames), mémorisé dans `localStorage`. Changer de jeu change le plateau affiché et les options des cartes. On ne peut pas changer de jeu pendant une partie en ligne ou classée en cours (même logique que `setMode`).
3. **Rendu du plateau par jeu** : isole le dessin de l'échiquier actuel (`render()` dans `app.js`) derrière une fonction par jeu, pour pouvoir brancher les nouveaux plateaux.
4. **Serveur générique** :
   - `online.js` : le défi précise le jeu (`game`) ; la partie utilise le registre. Deux joueurs ne peuvent se défier qu'au même jeu.
   - `watch.js` : chaque partie diffusée porte son `game` ; la liste « Regarder » affiche le jeu (étiquette) et le spectateur voit le bon plateau.
   - `ranked.js` : file d'attente par **jeu + cadence**, appariement seulement entre joueurs du même jeu.
5. **Base de données** (migrations au démarrage, sans casser l'existant) :
   - `ALTER TABLE ranked_games ADD COLUMN IF NOT EXISTS game TEXT NOT NULL DEFAULT 'chess'` ;
   - nouvelle table `ratings (user_id INTEGER REFERENCES users(id) ON DELETE CASCADE, game TEXT, rating INTEGER DEFAULT 1200, peak, games, wins, draws, losses, PRIMARY KEY (user_id, game))` pour les nouveaux jeux. L'Elo des échecs reste dans `users` (pas de migration risquée).
   - Classement et historique filtrés par jeu.
6. Vérifie que **rien n'a changé pour les échecs** (tous les modes, ordinateur + téléphone).

## Phase 1 — Puissance 4
### Règles
- Grille de **7 colonnes × 6 rangées**, posée à la verticale. Les pions tombent en bas de la colonne choisie (gravité).
- Deux couleurs : **Rouge** (commence) et **Jaune**. Dans le code, Rouge = `'w'` et Jaune = `'b'` pour réutiliser le reste du site.
- On gagne en alignant **4 pions** horizontalement, verticalement ou en diagonale. Grille pleine sans alignement : **nulle**.
- Un coup = un numéro de colonne (1 à 7). Colonne pleine = coup illégal.
### Interface
- Cliquer / toucher une colonne pour jouer, avec un aperçu du pion au survol (ordinateur) et une **animation de chute**.
- Mettre en valeur les **4 pions gagnants** à la fin.
- Liste des coups lisible (ex. « 1. d  2. d  3. c »), retourner le plateau inutile (on peut masquer ce bouton pour ce jeu).
- Chat : étiquettes **[ROUGE]**, **[JAUNE]**, **[SPECTATEUR]**.
### IA (serveur, sans dépendance)
- Negamax avec élagage alpha-bêta, approfondissement itératif avec limite de temps, **ordre des coups centre d'abord**, table de transposition (bitboards recommandés, c'est rapide en JS avec `BigInt` ou deux entiers 32 bits).
- Niveaux : **Facile** (profondeur 2 + une part de hasard), **Moyen** (profondeur ~5), **Fort** (~9), **Expert** (le plus loin possible en ~1,5 s ; le jeu est résolu, l'Expert doit être très difficile à battre).
- Facultatif : une phrase de commentaire de l'IA (modèle rapide, persona taquine, jamais de nom), comme aux échecs.
### Classé
- Cadences adaptées (parties courtes) : par exemple `1+2`, `2+3`, `5+5` (minutes + secondes ajoutées par coup). Même pendule serveur que les échecs.
### Tests
- Tests unitaires des règles : victoires horizontale, verticale, deux diagonales, nulle, colonne pleine, coups après la fin refusés.
- Test de l'IA : elle gagne une position « victoire en 1 » et bloque une menace de victoire en 1.
- Test d'interface (Playwright) : partie contre l'IA, partie en ligne à deux + un spectateur avec le chat, partie classée jusqu'à la fin avec mise à jour de l'Elo **du Puissance 4** (celui des échecs ne bouge pas). Ordinateur + téléphone (390×844).

## Phase 2 — Dames internationales (règles françaises, 10×10)
### Règles (Fédération Mondiale du Jeu de Dames)
- Damier de **10×10** ; on joue uniquement sur les **cases foncées**. La case en bas à gauche de chaque joueur est foncée.
- **20 pions** chacun sur les 4 rangées les plus proches de soi. **Les Blancs commencent.**
- **Notation officielle** : les 50 cases foncées sont numérotées de **1 à 50**, de gauche à droite et de haut en bas, la case 1 étant en haut à gauche du côté des Noirs. Les Noirs démarrent sur 1-20, les Blancs sur 31-50. Déplacement : `32-28` ; prise : `28x19` (case de départ × case d'arrivée).
- **Pion** : avance d'une case en diagonale **vers l'avant**. Il prend en sautant par-dessus une pièce adverse voisine en diagonale (**vers l'avant ou vers l'arrière**) jusqu'à la case vide juste derrière.
- **Dame** (pion arrivé sur la dernière rangée) : se déplace d'autant de cases libres qu'elle veut sur une diagonale (**dame volante**). Elle prend à distance : une pièce adverse sur la diagonale, avec des cases libres avant elle, et elle atterrit sur **n'importe quelle case libre derrière**.
- **La prise est obligatoire.** Une **rafle** enchaîne plusieurs prises dans le même coup.
- **Règle de la majorité** : on doit jouer la rafle qui prend **le plus grand nombre de pièces** (une dame compte comme un pion). À égalité, le joueur choisit.
- Les pièces prises ne sont retirées **qu'à la fin de la rafle**. On ne peut pas sauter deux fois la même pièce (**coup turc**) : une pièce déjà prise mais encore sur le damier bloque le passage.
- **Promotion** : seulement si le pion **termine** son coup sur la dernière rangée. S'il y passe pendant une rafle et continue de prendre, il reste pion.
- **Fin** : un joueur qui n'a plus de pièces ou ne peut plus jouer a **perdu**.
- **Nulles** : même position 3 fois avec le même joueur au trait ; **25 coups** de chaque côté avec uniquement des déplacements de dames, sans prise ni mouvement de pion ; nulle par accord (comme aux échecs). Les règles de finale (16 coups / 5 coups) sont un bonus facultatif.
### Interface
- Damier 10×10 aux couleurs du thème (variables `--light` / `--dark`), pions ronds en SVG faits main (blancs / noirs) et **dame avec une couronne**.
- **Montrer les pièces obligées de prendre** (halo) quand une prise est obligatoire.
- Pour une rafle : l'utilisateur clique la pièce puis la **case d'arrivée finale** ; si plusieurs chemins mènent à la même case, il clique les cases d'étape. Montrer le chemin et les pièces prises avant de valider.
- Numéros des cases (1-50) en petit, désactivables.
- Doit rester jouable sur téléphone (cases d'environ 36 px sur un écran de 390 px).
- Chat : étiquettes **[BLANC]**, **[NOIR]**, **[SPECTATEUR]**.
### IA
- Alpha-bêta avec approfondissement itératif et limite de temps ; les prises étant obligatoires, prolonger la recherche tant qu'il y a des prises (recherche de quiescence).
- Évaluation : matériel (pion 100, dame ~300), avancement des pions, contrôle du centre, rangée du fond protégée, pièces menacées.
- Niveaux : **Facile**, **Moyen**, **Fort**, **Expert** (temps de réflexion et profondeur croissants).
### Classé
- Cadences : par exemple `3+2`, `5+5`, `10+5`.
### Tests
- **Perft** depuis la position de départ (nombre de coups légaux par profondeur). Valeurs couramment citées : 9, 81, 658, 4265, 27117. **Vérifie-les avec une source de référence** avant de t'y fier.
- Positions de test à écrire à la main : prise maximale obligatoire (choisir la rafle de 3 plutôt que celle de 2), coup turc, promotion seulement en fin de rafle, prise à distance d'une dame avec plusieurs cases d'arrivée, pion qui prend en arrière, victoire par blocage, nulle des 25 coups.
- Mêmes tests d'interface que pour le Puissance 4 (IA, en ligne + spectateur + chat, classé avec Elo des dames, téléphone).

## Critères de fin (pour chaque jeu)
- [ ] Partie complète contre l'IA à chaque niveau, sans erreur dans la console.
- [ ] Partie en ligne entre deux joueurs, visible dans « Regarder », chat fonctionnel avec les bonnes étiquettes.
- [ ] Partie classée avec pendule, fin au temps / abandon / nulle, Elo du bon jeu mis à jour et enregistré en base.
- [ ] Classement et historique séparés par jeu.
- [ ] Tout marche sur téléphone.
- [ ] Les échecs fonctionnent exactement comme avant (`npm test` + vérification de tous les modes).
- [ ] Aucun nom « Claude » / « Anthropic » visible, tout le texte en français.
- [ ] `README.md` mis à jour (nouveaux jeux, cadences).
