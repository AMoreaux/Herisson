# Aventure, conditions et cordées

Ces règles décrivent un jeu. Elles ne permettent pas de choisir un itinéraire réel, d’évaluer un glacier sur le terrain ni d’interpréter un symptôme.

## Comment lire une voie

Le panneau des voies présente les derniers tronçons de quatre approches. La distance glaciaire indique la longueur du tracé dans le contour conservé. Le jeu applique séparément les contraintes du matériel, de la lumière et de la cordée.

| Approche | Tronçon analysé | Dans le contour glaciaire | Pente maximale du versant | Axe OSM au-dessus de 50° |
| --- | ---: | ---: | ---: | ---: |
| Portillón Superior, Aneto | 2 612 m | 717 m | 34,4° | 0 m |
| Ibón del Salterillo, Aneto | 1 711 m | 675 m | 35,1° | 0 m |
| Coronas, Aneto | 771 m | 0 m | 44,0° | 10 m |
| Rimaya, Maladeta | 1 030 m | 453 m | 52,6° | 3 m |

[Montaña Segura](https://montanasegura.com/subir-al-aneto-con-seguridad/) distingue les trois approches de l’Aneto et le franchissement final du Puente de Mahoma. La [fiche du versant sud](https://visor.montanasegura.com/ruta/ficha/308) décrit une rampe de glace. La ligne de Coronas manque le polygone archivé. Le jeu conserve donc une zone technique distincte de 52 m de rayon autour du col. La voie de la Maladeta reprend le [couloir de la Rimaya et la crête](https://www.rutaspirineos.org/rutas/pico-maladeta-oriental-y-pico-abadias).

### Recalcul des données

Les lignes et les polygones proviennent de [trails.geojson](../crates/pyren3d-viewer/assets/trails.geojson) et [osm-areas.geojson](../crates/pyren3d-viewer/assets/osm-areas.geojson), © les contributeurs [OpenStreetMap](https://www.openstreetmap.org/copyright). La référence du 15 décembre 2026 correspond à leur version dans le dépôt, commit `84b4581`. La date de mesure des limites de glace reste inconnue.

À la racine du dépôt, après génération de `data/tiles/maladeta`, lancer la commande suivante.

```sh
python3 -B crates/pyren3d-terrain/src/sortie/sim/aventure/journey/conditions/extract.py
```

Le [script](../crates/pyren3d-terrain/src/sortie/sim/aventure/journey/conditions/extract.py) raccorde les voies à leurs nœuds OSM communs. Il conserve les coordonnées projetées au centimètre, l’altitude interpolée sur les tuiles fines, la pente du versant sur 25 m et la longueur des tronçons difficiles selon la sonde de Trail à ±1 m dans le sens de marche. Les deux dernières valeurs répondent à des questions différentes. Une pente élevée dans le sens de la plus grande pente peut laisser un chemin praticable de biais. Le GPS peut s’arrêter à Coronas ou Rimaya. Il faut alors chercher un lacet en commande manuelle. Le calcul ne garantit pas une traversée intégrale avec chaque niveau de détail.

Le [chargeur commun](../crates/pyren3d-terrain/src/sortie/sim/aventure/journey/conditions/terrain.rs) coupe chaque tracé à intervalles d’un mètre dans les polygones 49571192 et 231864676. Le test de deux contours synthétiques de même surface vérifie qu’un retrait peut supprimer une traversée ou laisser de la glace sur le chemin. Les appareils partagent le même fichier embarqué. Aucun retrait annuel automatique n’est extrapolé.

### Règles des passages

- La [matrice de matériel](../crates/pyren3d-terrain/src/physio/materiel.rs) détermine le besoin de crampons et de piolet. Le modèle porté doit couvrir le terrain rencontré. Un névé peut exiger ces objets en solo.
- Sur les traversées glaciaires retenues, il faut au moins deux personnes. Il en faut trois au-delà de 350 m si la glace est enneigée ou la météo indisponible. Le jeu estime l’enneigement par mois civil du massif, altitude, exposition et neige récente. L’état connu demeure en mémoire si la météo manque.
- Les zones finales de 80 m à l’Aneto et 105 m à la Maladeta nécessitent deux personnes toute l’année. Elles recouvrent entièrement le rayon du tampon. Le col de Coronas demande du matériel même quand la traversée de glace cartographiée est nulle. Un orage ou des rafales à partir de 90 km/h ferment les passages contrôlés.
- L’éclairement combine le soleil du moteur, une approximation astronomique de la lune, la nébulosité et la réflexion de la neige. Sous 55 % de lumière ambiante, les passages techniques exigent la frontale éco. Sous 20 %, le réglage standard est requis. À découvert, la vitesse reste plafonnée en faible lumière. Le trajet initial vers La Rencluse n’exige aucune frontale.
- La [même évaluation](../crates/pyren3d-terrain/src/sortie/sim/aventure/journey/conditions.rs) contrôle les segments GPS et les déplacements manuels, même hors sentier. Les règles locales de pente et de terrain du simulateur s’appliquent en plus aux pas réels. Chaque joueur doit toujours disposer de son propre matériel.

## Imprévus et reprise

Le [journal des imprévus](../crates/pyren3d-terrain/src/sortie/sim/aventure/journey/events.rs) utilise la graine du départ, la seconde simulée et le type d’incident. Le moteur Course fournit les probabilités de base. Aventure ne sélectionne pas son ancien multiplicateur de difficulté. Un arrêt ne produit ni chute, ni ampoule, ni crampe.

La vitesse et la technicité modulent la chute. La visibilité intervient une fois. Le port de chaussures modifie le risque d’ampoule. La crampe utilise l’effort, les jambes, l’endurance et le dénivelé. Les troubles digestifs suivent le modèle nutritionnel. Le froid et la chaleur nécessitent 600 secondes d’exposition simulée. L’alerte d’altitude compare la montée récente et l’exposition prolongée, indépendamment de l’aptitude permanente.

Une décision en attente suspend la progression. Sa réponse identifiée active une limite de vitesse ou un arrêt chronométré. Un objet emporté peut réduire cet arrêt à dix secondes. Les réponses sans achat restent disponibles. La sauvegarde inclut les compteurs d’exposition, la question, sa réponse, la durée et les consommations. Le bilan conserve les épisodes après le sommeil ou le secours.

## Fonctionnement d’une cordée

L’invitation publique transporte un identifiant temporaire. Chaque utilisateur connecté accepte sur place puis confirme son encordement. Le serveur vérifie la place dans le massif et le personnage du compte, les baudriers, la présence de corde et la proximité. L’accès collectif exige deux à quatre personnes. Chaque corde apporte 30 m, répartis entre les membres voisins. Le moteur ralentit le joueur qui s’éloigne dans le dernier cinquième du brin et autorise son rapprochement. Le premier peut proposer sa place à un autre membre à l’arrêt.

Le canal privé appelle la [fonction de groupe](../supabase/migrations/20261219122000_adventure_party.sql) toutes les 400 ms lorsqu’un groupe est actif. Une coupure suspend les déplacements. La reconnexion avant 180 secondes réelles conserve la place. À expiration, le serveur réévalue les membres et le portage. La trace locale de repli remonte jusqu’au dernier point solo. Une impossibilité de repli peut ouvrir un secours gratuit, toujours sur confirmation.

Le serveur conserve les 428 positions de référence, le franchissement des deux zones finales et les heures d’arrivée. La même cordée doit atteindre le même sommet en 60 secondes réelles au plus. Une interruption ou un changement d’effectif remet la fenêtre à zéro. Un nouvel arrivant doit avoir lui-même franchi le contrôle. Le reçu collectif autorise le tampon. La première ascension encordée de chaque sommet rapporte 100 gouttes par personnage, en plus de la prime individuelle éventuelle.

Les dons concernent une ration ou 150 ml d’eau. Le porteur peut aussi recevoir temporairement la corde. Les partenaires doivent être à l’arrêt à moins de 5 m. Le serveur verrouille les deux sauvegardes dans le même ordre, contrôle les révisions et le stock, puis écrit le débit et le crédit dans une transaction. Une seconde livraison du même identifiant reste sans effet. La ration ou la corde arrive dans une main libre. L’eau exige une capacité disponible dans le contenant choisi. Le transfert laisse chaque flasque à son propriétaire. Une corde prêtée est indisponible chez son propriétaire et sa masse compte uniquement chez le porteur. Sa restitution la replace en réserve. Si un compte disparaît pendant le portage, la sauvegarde restante récupère sa corde ou retire celle qui ne lui appartient pas.

Le serveur contrôle chaque segment avec les deux polygones archivés, la zone de Coronas, les crêtes finales, la saison à Madrid et les articles de la dernière sauvegarde. Il vérifie un éclairage minimal au cœur de la nuit. Les clients fournissent les positions, le contrôle du relief, la météo locale et la luminosité précise. Ils n’établissent pas de preuve indépendante d’une performance sportive. Les essais locaux ne mesurent ni la charge d’un massif public ni la latence de la connexion sur le terrain.

## Contrôles locaux

```sh
cargo test --lib -p pyren3d-terrain aventure
cargo test --lib -p pyren3d-terrain race_events
node --test crates/pyren3d-viewer/adventure-party.test.mjs
bash scripts/test-adventure-party.sh
```

Le [scénario PostgreSQL](../scripts/test-adventure-party.sh) requiert les exécutables locaux de PostgreSQL. Il lance une base temporaire isolée, sans écoute TCP, et y applique les migrations de sauvegarde, d’admission et de cordée. Les tests contrôlent notamment les accès de compte, les changements d’effectif, les seuils de 60 et 180 secondes, la dernière ration, le prêt d’une corde et la reprise depuis un ancien appareil.

### Mesurer dix sessions SQL

Le [banc de charge](../scripts/bench-adventure-party.py) utilise Python 3, la bibliothèque partagée `libpq` et les exécutables PostgreSQL `initdb` et `pg_ctl` dans le `PATH`. Si le système ne trouve pas la bibliothèque, rendre aussi `pg_config` accessible. Lancer sous un compte non privilégié sur un système disposant de sockets Unix.

```sh
python3 scripts/bench-adventure-party.py --short
python3 scripts/bench-adventure-party.py
```

Le script crée une base temporaire privée, désactive l’écoute TCP et applique les quatre migrations Aventure. Il ouvre dix connexions SQL indépendantes, vérifie le refus d’une onzième place et contrôle les droits de lecture. Les cordées de quatre, quatre et deux joueurs transmettent chacune une position par membre toutes les 400 ms. La période initiale dure 8 secondes en mode court ou 60 secondes par défaut. Le premier joueur perd ensuite sa connexion pendant 6 secondes. Le test vérifie l’arrêt de sa seule cordée, la récupération de sa place et une nouvelle confirmation commune au sommet.

Les percentiles et le maximum mesurent la durée des appels locaux à PostgreSQL via `libpq`, en millisecondes. Les comptes, positions et sauvegardes sont synthétiques. Le parcours court accélère les déplacements pour atteindre les zones de contrôle. Les mesures excluent le réseau, l’authentification distante, la diffusion Realtime et le rendu 3D. Une erreur de requête ou un contrôle non satisfait interrompt le test.
