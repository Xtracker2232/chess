# ♞ Échecs Arena

Site de jeux de plateau en ligne, en français : **échecs**, **Puissance 4** et **Dames internationales** (10 × 10).

| Jeu | Contre l'IA | En ligne | Classé (Elo) | Apprendre | Regarder + chat |
|---|---|---|---|---|---|
| Échecs | 5 niveaux | ✔ | ✔ (1+0 à 15+10) | ✔ | ✔ |
| Puissance 4 | 4 niveaux (Facile → Expert) | ✔ | — | — | ✔ |
| Dames | 4 niveaux (Facile → Expert) | ✔ | — | — | ✔ |

**Dames** : règles internationales (FMJD) — prise obligatoire, prise majoritaire, coup turc, dames volantes, promotion seulement en fin de rafle, nulle par triple répétition ou après 25 coups de dames sans prise. Notation officielle `32-28`, `28x19`. Le générateur de coups est vérifié par perft (9, 81, 658, 4265, 27117, 167140, 1049442).

**Puissance 4** et **Dames** : l'IA est un moteur alpha-bêta qui tourne dans des *workers* (le serveur reste réactif pendant qu'elle réfléchit).

## Échecs contre l'IA

Aux échecs, 5 niveaux de difficulté, le dernier étant quasi imbattable.

| Niveau | Nom | Qui joue | Force approximative |
|---|---|---|---|
| 1 | Débutant | Claude Haiku joue en « débutant » | ~800 Elo |
| 2 | Intermédiaire | Claude Sonnet | ~1200-1500 |
| 3 | Avancé | Claude Opus, qui réfléchit avant chaque coup | ~1500-1800 |
| 4 | Maître | Stockfish propose ses 4 meilleurs coups, Claude choisit et commente | ~2400+ |
| 5 | **Grand Maître ☠** | Stockfish à pleine puissance (4 s par coup), Claude commente | ~3500 (plus fort que tout humain) |

> Les modèles de langage jouent aux échecs comme des humains moyens. Pour que le niveau 5 soit vraiment extrêmement dur, c'est le moteur Stockfish qui calcule les coups et Claude qui parle.

## Fonctionnalités
- Toutes les règles : roque, prise en passant, promotion, échec et mat, pat, triple répétition, règle des 50 coups, matériel insuffisant
- Jouer par clic ou par glisser-déposer (souris et tactile)
- Choix de couleur (Blancs / Noirs / hasard), retourner l'échiquier, annuler, abandonner, copier le PGN
- Commentaires de Claude en français à chaque coup
- Partie sauvegardée dans le navigateur
- Aucune dépendance npm : Node 20+ uniquement

## Déploiement sur Railway
1. Sur Railway : **New Project → Deploy from GitHub repo**, puis choisissez ce dépôt.
2. Railway détecte le `Dockerfile` (qui installe Stockfish) automatiquement.
3. Dans **Variables**, ajoutez :
   - `ANTHROPIC_API_KEY` = votre clé Claude (obligatoire)
4. Dans **Settings → Networking**, cliquez sur **Generate Domain**. C'est en ligne.

Vérification : `https://<votre-domaine>/api/health` doit renvoyer `"claude": true, "stockfish": true`.

### Variables facultatives
| Variable | Défaut | Rôle |
|---|---|---|
| `CLAUDE_MODEL_FAST` | `claude-haiku-5-5` | Modèle du niveau 1 et des commentaires du niveau 5 |
| `CLAUDE_MODEL_MID` | `claude-sonnet-5-5` | Modèle des niveaux 2 et 4 |
| `CLAUDE_MODEL_STRONG` | `claude-opus-5-5` | Modèle du niveau 3 |
| `STOCKFISH_MOVETIME` | `4000` | Temps de réflexion du niveau 5 en ms (plus = encore plus fort) |
| `STOCKFISH_THREADS` | `2` | Nombre de cœurs pour Stockfish |
| `STOCKFISH_HASH` | `128` | Mémoire de Stockfish (Mo) |

Sans Stockfish (par exemple en local sans Docker), un moteur interne prend le relais, mais il est beaucoup moins fort.

## En local
```bash
ANTHROPIC_API_KEY=sk-ant-... npm start      # http://localhost:3000
npm test                                     # tests des règles (échecs, Puissance 4, Dames) et des IA
# ou avec Stockfish :
docker build -t claude-chess . && docker run -p 3000:3000 -e ANTHROPIC_API_KEY=sk-ant-... claude-chess
```

## Structure
```
public/chess.js      règles des échecs (partagées navigateur + serveur)
public/app.js        interface (tous les jeux)
public/games/        règles de chaque jeu + registre (index.js), partagés navigateur + serveur
public/boards/       affichage du Puissance 4 et des Dames
server/index.js      serveur HTTP + API (/api/move, /api/levels, /api/health)
server/ai.js         niveaux et appels à l'API Claude
server/stockfish.js  pilote UCI de Stockfish
server/engine.js     moteur alpha-bêta de secours
server/games-ai.js   IA du Puissance 4 et des Dames (POST /api/games/move), dans server/ai/
```

## Comptes et mode classé
- Inscription / connexion avec nom d'utilisateur et mot de passe (haché avec scrypt, session dans un cookie sécurisé, valable 30 jours).
- Mode **Classé** (échecs uniquement) : file d'attente par cadence (1+0 à 15+10), pendule gérée par le serveur, classement Elo, nulle, abandon, historique et classement général.
- Les données sont dans **PostgreSQL** : sur Railway, ajoutez la variable `DATABASE_URL` au service du jeu avec la valeur `${{Postgres.DATABASE_URL}}` (référence vers la base Railway). Les tables sont créées automatiquement au démarrage.
- Sans `DATABASE_URL` (en local), les comptes sont gardés en mémoire et effacés au redémarrage.
