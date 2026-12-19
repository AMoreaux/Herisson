# Aventure · Records et fantômes

Dans **Carnet > Records et fantômes**, choisir un parcours pour comparer les départs, les chronos et les conditions. La durée inclut les arrêts pendant la marche simulée. La pause du jeu suspend le chrono. Le premier mouvement lance le compteur de l’expédition. Les arrivées validées par le passeport marquent les tronçons suivants. Une interruption de trace ou un déplacement instantané invalide le tronçon.

Le record personnel et la dernière tentative restent disponibles sur l’appareil, même hors connexion. **Courir avec ce fantôme** suit une seule référence depuis le départ correspondant. La silhouette et l’écart sont locaux. La comparaison se suspend quand les voies divergent. **Masquer le fantôme** laisse la sortie en cours. Les fantômes partagés restent en mémoire, avec un contrôle périodique du consentement. Une reprise sans accès à la trace se poursuit sans silhouette.

## Essayer la référence en local

Prévoir les tuiles Maladeta avec `data/tiles/maladeta/index.json` et les niveaux 0 à 4, comme pour le [viewer](../README.md#run-the-viewer). Depuis la racine du dépôt, ouvrir un premier terminal.

```sh
cargo build -p pyren3d-terrain --example adventure_verify
python3 scripts/adventure-replay-server.py
```

Dans un deuxième terminal, lancer le viewer avec Trunk.

```sh
cd crates/pyren3d-viewer
trunk serve
```

Ouvrir l’URL locale HTTP de Trunk avec `127.0.0.1` ou `localhost`. En début d’Aventure, ouvrir **Carnet > Records et fantômes > Parcours de référence > Rejeu local du serveur**. Choisir l’intensité, **Calculer un fantôme** puis **Courir avec ce fantôme**. Le GPS conduit vers La Rencluse. Le trajet reste soumis aux conditions de la partie. Le GPS simple reste disponible sans serveur de rejeu.

Le [serveur local](../scripts/adventure-replay-server.py) écoute uniquement sur `127.0.0.1:4897`. Il accepte un départ et une intensité de 45 à 100 % sans compte, données physiologiques, chrono, positions ou accès à Supabase. Arrêter le processus avec Ctrl+C. Pour vérifier le service directement, lancer la requête suivante.

```sh
curl --fail --silent --show-error http://127.0.0.1:4897/replay \
  -H 'Origin: http://localhost:8080' -H 'Content-Type: application/json' \
  -d '{"from":"start:besurta-sentier","intensity":65}'
```

Le [calcul Rust](../crates/pyren3d-terrain/examples/adventure_verify.rs) reconstruit un personnage neuf sans matériel, utilise les sentiers OSM, le relief Maladeta au niveau 4 et le scénario Chaud au 1er juillet 2026 à 12 h UTC. Le GPS avance avec le moteur de performance, les contrôles de passage et un pas d’une seconde simulée. Les imprévus suivent une réponse prédéfinie sans achat. La trace fournie au fantôme contient seulement les coordonnées locales en décimètres et les secondes relatives. Les deux départs du tableau correspondent à des classements différents.

| Départ à 65 % constant | Distance jusqu’au rayon du refuge | D+ | Secondes simulées | Temps à ×3,25 |
| --- | ---: | ---: | ---: | ---: |
| La Besurta, `parking:way/1530149422` | 2 386 m | 276 m | 2 241 | 11 min 30 s |
| Sentier de La Rencluse, `start:besurta-sentier` | 1 550 m | 232 m | 1 575 | 8 min 05 s |

Ces valeurs sont des mesures du rejeu local avec une météo fixe. La marche dans le navigateur utilise les conditions du massif et des sous-pas de mouvement différents. L’arrivée de référence est `refuge:way/220270171`. Un trajet joué autrement peut donner un autre chrono.

## Jouer le contre-la-montre privé

Avec les deux serveurs locaux ci-dessus, ouvrir **Carnet > Records et fantômes > Contre-la-montre privé**. Choisir le parking de La Besurta ou le sentier de La Rencluse et l’intensité de départ. **Lancer le chrono** met la partie normale en pause. Le serveur pilote un personnage neuf au GPS dans les conditions fixes du tableau. La position sur le tracé et les mètres affichés pendant la montée sont interpolés.

1. Utiliser **+5 %** et **−5 %** pour ajuster l’effort entre 45 et 100 %. Le chrono affiche le temps simulé.
2. Choisir **S’arrêter** pour récupérer sur place. L’horloge continue à ×3,25. **Repartir** reprend l’intensité précédente.
3. Rester dans les records jusqu’au message **Arrivée vérifiée en local**. Quitter les records ou abandonner interrompt la tentative. La simulation est bornée à deux heures de jeu.
4. Si le départ correspond à celui de la partie, **Suivre ce fantôme au GPS** reprend la marche normale avec cette trace. Sinon, fermer le carnet et choisir **Reprendre**. L’épreuve privée ne rapporte ni gouttes ni visite et n’attribue aucun record public.

Le navigateur envoie à `/trial` le départ et l’intensité, puis uniquement des commandes liées à une clé temporaire et à l’origine du navigateur. Le serveur horodate les changements sur son horloge monotone. Il recalcule la trajectoire à chaque changement d’effort et attend que le temps de jeu atteigne effectivement le refuge. À l’arrivée, il rejoue le journal en entier et vérifie que le résultat est identique. Un arrêt appartient au journal. Le calcul instantané de référence via `/replay` reste distinct et ne crée aucun fichier.

Le serveur écrit un fichier `trial-*.json` par arrivée dans le répertoire temporaire privé annoncé au démarrage. Il contient le journal et le résultat Rust, avec la trace de ce tronçon et sans identité. Les fichiers restent disponibles après l’arrêt du service, dans la limite de conservation du répertoire temporaire. Pour contrôler un fichier depuis la racine du dépôt, remplacer le chemin de la première ligne.

```sh
python3 - /chemin/vers/trial-xxxxxxxx.json <<'PY'
import json, os, pathlib, subprocess, sys
data = json.loads(pathlib.Path(sys.argv[1]).read_text())
worker = pathlib.Path(os.environ.get("CARGO_TARGET_DIR", "target")) / "debug/examples/adventure_verify"
proof = json.loads(subprocess.check_output([worker], input=json.dumps(data["journal"]), text=True))
if proof != data["proof"]:
    raise SystemExit("Le rejeu diffère du résultat enregistré.")
print(proof["result"]["from"], proof["ticks"], "secondes")
PY
```

## Vérifier les résultats et les retraits

```sh
cargo test -p pyren3d-terrain --lib aventure_atlas::records
node --test crates/pyren3d-viewer/adventure-records.test.mjs
bash scripts/test-adventure-records.sh
```

Le [test d’intégration](../scripts/test-adventure-records.sh) demande Python 3 et un PostgreSQL local complet avec `initdb`, `pg_ctl`, `postgres` et `psql` sur le PATH. Le [scénario HTTP](../scripts/test-adventure-trial.py) ouvre un port local temporaire et pilote les deux départs avec une horloge de test côté serveur. Les deux personnages partent à 65 %, s’arrêtent entre les secondes 90 et 105, puis repartent à 70 %. Le test refuse les commandes forgées et vérifie qu’un abandon ne produit aucun fichier.

Le script rejoue indépendamment les deux journaux produits, compare leur résultat à celui du serveur et appelle `adventure_accept_replay` dans un cluster PostgreSQL temporaire sans écoute réseau, supprimé à la fin. Seuls les comptes fictifs de cette base participent au test de la [migration](../supabase/migrations/20261219123000_adventure_records.sql). Il couvre un départ sans preuve, un contrôle manquant, une tentative dupliquée, les consentements séparés, le retrait du seul fantôme, une révocation de publication et une écriture périmée depuis un autre appareil. La cordée utilise un reçu de test avec deux membres et une durée serveur de 120 secondes, soit 390 secondes classées.

Le reçu de sommet contient les couples compte et avatar figés à l’arrivée. Le serveur compare chaque paire au journal de départ, même si les listes n’ont pas le même ordre. Les tests rejettent les avatars dupliqués, inversés entre deux comptes, absents ou inconnus.

La publication exige l’accord de chaque membre. Le détail de la trace et le poids sont privés par défaut. Un joueur peut partager séparément la trace de son chrono solo et le poids de son sac. La suppression de son accord retire le résultat et la trace. Les filtres s’appliquent aux tentatives avant de garder le meilleur temps de chaque concurrent.

Le panneau ouvert relit le classement toutes les 12 secondes. Le fantôme partagé fait aussi l’objet d’un contrôle indépendant toutes les 12 secondes, même après fermeture du carnet. Un refus ou une erreur du contrôle retire la silhouette de la partie. Une réponse tardive liée à une ancienne sélection ne peut pas retirer la suivante.

## Limites de vérification

- Le serveur HTTP local fournit une référence de jeu et pilote les épreuves privées. Il n’authentifie personne. Le propriétaire de la machine contrôle le processus et les fichiers. Même un rejeu identique ne suffit donc pas à établir l’identité ou à autoriser une publication.
- Seul un traitement serveur de confiance peut appeler `adventure_accept_replay` après validation du journal. Le banc local exerce cette insertion avec le résultat Rust. Aucune collecte de journaux attestés en production ni validation de tous les itinéraires et équipements n’est livrée ici. Sans ce traitement, les tentatives des joueurs restent personnelles.
- Le serveur vérifie la première approche solo à partir d’un état neuf. Une partie déjà avancée exige une chaîne d’états attestés. Les contrôles de groupe dans PostgreSQL ne reconstruisent pas la marche de plusieurs appareils. Le partage de trace de cordée reste désactivé afin de préserver les positions des partenaires.
- Les classements d’endurance et d’exploration dépendent des sorties complètes et des totaux de passeport vérifiés par un serveur de confiance. La référence de départ ne fabrique pas ces données.
