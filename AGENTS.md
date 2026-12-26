# Reprendre Hérisson avec un assistant de développement

Ce guide se lit aussi sans outil particulier. Si ton assistant ne charge pas automatiquement ce fichier, donne-lui cette consigne avec la tâche.

> Lis AGENTS.md, vérifie la branche et les changements locaux, puis consulte dans docs/README.md les guides liés à la tâche. Explique les hypothèses que tu as dû faire et les vérifications effectuées.

## Avant de modifier le code

1. Vérifier `git status -sb`, `git worktree list` et `git log -5 --oneline`. Comparer la branche à sa base après actualisation des références si le réseau est disponible. Préserver les changements locaux. Travailler dans un worktree secondaire dont l'usage est confirmé. Pour une nouvelle tâche sur main, partir de la version à jour de `origin/main`.
2. Lire [le produit](PRODUCT.md) pour comprendre le parcours utilisateur, [l’architecture](ARCHITECTURE.md) pour localiser le code et [l’index](docs/README.md) pour les règles métier. La [feuille de route](ROADMAP.md) distingue les limites constatées des propositions.
3. Vérifier le comportement dans le code et les tests de la branche. Les anciens guides utilisent parfois « Réaliste » pour le moteur de course. En cas de divergence, chercher l’historique avec `git log -- chemin/du/fichier` et signaler toute décision produit encore ouverte.

## Lancer en local

Utiliser Rust stable avec les composants du [toolchain](rust-toolchain.toml), Node 24, npm, Python 3 et Trunk 0.22.2 comme en [CI](.github/workflows/ci.yml). Depuis la racine d’un nouveau worktree, installer les dépendances avec `npm ci --ignore-scripts`.

- Vérifier la présence de `data/tiles/maladeta/index.json`. Les fichiers générés peuvent manquer dans un nouveau worktree. Suivre [la génération du terrain](README.md#generate-the-maladeta-tiles). Sur un environnement Linux vierge, [le script CI](scripts/ci-terrain.sh) télécharge les sources et génère les tuiles. Préserver tout jeu de données local existant.
- Lancer `(cd crates/pyren3d-viewer && trunk serve)` et ouvrir l’URL affichée. Vérifier que le relief apparaît. Une compilation réussie peut masquer une erreur sur `tiles/index.json`.
- Pour jouer à plusieurs, suivre [la configuration du serveur](docs/competition-aneto.md). Trunk seul ne fournit pas l’API de course. Utiliser un environnement de test pour les comptes. Garder les secrets hors du dépôt.

## Choisir les contrôles selon la modification

Depuis la racine, reprendre les commandes des [jobs sélectionnés](scripts/ci_jobs.py) dans la [CI](.github/workflows/ci.yml). Cette sélection aide à cibler les tests locaux.

| Périmètre | Commandes |
| --- | --- |
| Rust | `cargo fmt --all -- --check`, `cargo clippy --workspace --all-targets -- -D warnings`, `cargo test --workspace` |
| Navigateur | `node --test crates/pyren3d-viewer/*.test.mjs`, `cargo clippy --target wasm32-unknown-unknown -p pyren3d-viewer -- -D warnings`, `(cd crates/pyren3d-viewer && trunk build --release)` |
| Interactions | Après installation des [navigateurs de test](docs/aventure-recette.md), `node --test scripts/viewer-controls.test.mjs` et `node scripts/bench-adventure-mobile.cjs`. |
| Modèle de course | `python3 -B scripts/validation/test_score.py` puis `python3 -B scripts/validation/score.py` |
| Compétition | Après installation npm, `cargo build --release --bin aneto`, `bash scripts/build-aneto-140.sh`, `bash scripts/build-aneto-171.sh` puis `node --test server/*.test.mjs` |
| Aventure | Avec les tuiles de la Maladeta et PostgreSQL, suivre les [contrôles de non-régression](docs/aventure-recette.md#contrôles-de-non-régression). |
| Catalogue | `npm run catalogue:verifier` |
| Documentation | Vérifier les liens relatifs, les chemins et les commandes citées. Contrôler le diff avec `git diff --check` et, après ajout à l’index, `git diff --cached --check`. |

Pour une modification visible, reproduire le parcours concerné sur ordinateur et téléphone. Pour un réglage physiologique, comparer les résultats avant et après sur les mêmes scénarios et expliquer les écarts. Le test GeoTIFF dépend de [PYREN3D_DEM](README.md#tests).

## Laisser une reprise exploitable

Mettre à jour le guide concerné avec le comportement, la raison du choix et ses limites. Ajouter tout nouveau guide à l’index. Indiquer dans le compte rendu la branche, les tests réellement lancés, les éventuels échecs et ce qui reste à vérifier. Une demande de développement ne vaut pas autorisation de déployer, de modifier la production ou de publier des données personnelles.
