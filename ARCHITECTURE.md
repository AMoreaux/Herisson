# Architecture d’Hérisson

Le [workspace Cargo](Cargo.toml) contient trois crates. Le navigateur exécute du Rust compilé en WebAssembly et du JavaScript. Le serveur de compétition lance aussi du Rust en natif. Pour retrouver une fonctionnalité, partir du parcours utilisateur dans [l’index](docs/README.md), puis suivre le flux correspondant ci-dessous.

## Du relief à l’écran

1. [pyren3d-dem](crates/pyren3d-dem/src/) transforme le modèle numérique de terrain Copernicus en tuiles. Le [MDT05](docs/mdt05.md) affine les niveaux proches. Les tuiles générées résident dans `data/tiles/maladeta`.
2. [Trunk.toml](crates/pyren3d-viewer/Trunk.toml) copie les tuiles présentes dans le site compilé. En production, [le paquet de ressources publiques](docs/massif.md#ressources-publiques-du-jeu) part sur S3 et le jeu le lit directement sur CloudFront. Pour diagnostiquer un écran sans terrain, vérifier la requête `tiles/index.json` avant d’examiner le rendu.
3. [pyren3d-terrain](crates/pyren3d-terrain/src/) regroupe la projection, le découpage spatial et les niveaux de détail dans `projection.rs`, `quadtree.rs` et `lod.rs`. Pour un tracé qui flotte au-dessus du sol, examiner aussi `redrape.rs`.
4. [pyren3d-viewer](crates/pyren3d-viewer/src/) organise la scène dans `app.rs` et les modules `app_*`. Le rendu passe par `gpu.rs` et les shaders WGSL. La 3D nécessite WebGPU sur ordinateur et mobile. Le relief, les ombres et les orthophotos partagent la classification du même adaptateur. Les orthophotos [PNOA](docs/pnoa.md) et [IGN France](docs/ign-france.md) sont chargées à la demande.

### Défilement pendant les mises à jour

Le [rendu des panneaux](crates/pyren3d-viewer/live-panel.js) conserve les éléments affichés quand une donnée change dans le Carnet, la fiche du personnage, les rangements ou le classement. Remplacer le contenu entier peut effacer une sélection et ramener la liste en haut avant même de rétablir sa position. Pour une liste qui change d’ordre, `data-row-key` identifie chaque élément indépendamment de sa position, par exemple avec le dossard.

Les panneaux qui portent des gestionnaires sur chaque ligne, comme [Rencontres](crates/pyren3d-viewer/adventure-presence.js), conservent leurs contrôles et partagent la logique de déplacement des lignes. Les rangements renouvellent leurs gestionnaires avec les actions disponibles. Un changement de vue demandé par le joueur garde sa propre gestion du focus et du défilement.

## Un personnage pour le sentier et le refuge

Le [squelette](crates/pyren3d-terrain/src/trail_mode/skeleton.rs) du traileur et les [fonctions de pose et d’habillage](crates/pyren3d-viewer/src/outfit/actor.rs) sont communs au Trail, à l’Aventure et aux personnages proches. Chaque acteur conserve son horloge, ses appuis et son emplacement de rendu. Le jeu reconstruit la marche des [compagnons](crates/pyren3d-viewer/src/outfit/actor/companion.rs) depuis les positions publiques et le terrain. Les jauges du joueur et le contenu du sac restent locaux.

Dans [la boucle de rendu](crates/pyren3d-viewer/src/app_trail.rs), la pose détermine le geste visible après vérification des appuis. La caméra et le son réutilisent ce geste. Les [plans rapprochés](crates/pyren3d-viewer/src/adventure_camera/details.rs) n’écrivent ni la caméra de navigation ni le trajet. Le HUD interroge les mêmes conditions d’accès que les commandes du jeu.

Dans **Personnage**, **Équipement** et les essayages, le navigateur compose une [illustration 2D](crates/pyren3d-viewer/runner-portrait.js) à partir des vêtements et accessoires visibles. Les fiches montrent une [image fixe de chaque article](crates/pyren3d-viewer/adventure-avatar.js). Les [rangements](crates/pyren3d-viewer/adventure-storage.js) utilisent directement les emplacements du simulateur.

Le [refuge](crates/pyren3d-viewer/refuge-actors.js) place les objets, les mains et les chevilles dans la salle. Le [moteur du personnage](crates/pyren3d-viewer/src/outfit/adventure/room.rs) résout ces contacts et fournit à WebGL un maillage indexé en millimètres. La salle conserve la géométrie des objets déposés et un modèle de secours indépendant du chargement WebGPU.

Les manipulations du sac visent les objets avec les mains et gardent les chaussures ancrées. Le [décodage des gestes de repos](crates/pyren3d-viewer/src/adventure_habits.rs) sert uniquement à afficher les marcheurs qui les émettent encore depuis une ancienne version. Les [appuis](crates/pyren3d-viewer/src/adventure_ground.rs) viennent des instances dessinées. Le relief de navigation et le calcul des parcours restent indépendants de la qualité graphique. Le sac et le planificateur utilisent la [même recherche de bivouac](crates/pyren3d-terrain/src/sortie/sim/aventure/pack/planning.rs).

Les matériaux du personnage et des abris lisent le vent et l’horloge du terrain. Les bruits de manipulation et les pas partagent la perspective du marcheur. Les [caméras](crates/pyren3d-viewer/src/adventure_camera/studio/lens.rs) lisent les matrices du squelette. Les prises de groupe et le montage appartiennent à la session Aventure locale et sont effacés au changement de cordée.

## Du profil au bilan

| Pour modifier… | Commencer ici | Vérifier aussi |
| --- | --- | --- |
| Les aptitudes et l’allure | [physio](crates/pyren3d-terrain/src/physio/) avec `calibration.rs`, `downhill.rs` et `estimate.rs` | [Validation](docs/validation-trail.md) et [bancs Python](scripts/validation/) |
| Le déroulement d’une sortie | [sortie](crates/pyren3d-terrain/src/sortie/) et [pilotage dans le navigateur](crates/pyren3d-viewer/src/app_sortie.rs) | [Fantôme](crates/pyren3d-terrain/src/fantome/) et bilan |
| Un incident de course | [race_events](crates/pyren3d-terrain/src/race_events/) | [Règles et déclenchement](docs/evenements-course.md) |
| Les interactions mobiles | [mobile.js](crates/pyren3d-viewer/mobile.js) et [app_mobile.rs](crates/pyren3d-viewer/src/app_mobile.rs) | [Interface de compétition](crates/pyren3d-viewer/race-phone.js) et tests voisins |

Pour expliquer un écart entre prévision et simulation, fixer le parcours, le profil, le sac, la météo et la consigne. Comparer ensuite les temps de passage. En solo, l’accélération de la lecture conserve le pas de simulation décrit dans [Sortie](docs/sortie.md).

## Du navigateur au serveur de compétition

Le [journal de compétition sur Cloudflare](docs/competition.md) prend en charge les échéances et le direct après bascule. Le moteur Rust reste sur Vercel.

Le client [competition.js](crates/pyren3d-viewer/competition.js) présente les courses. En local, [serve.mjs](server/serve.mjs) sert le site et l’API. Suivre [api.mjs](server/api.mjs) pour les requêtes et [races.mjs](server/races.mjs) pour l’ordre des opérations. Ce dernier maintient une file par course, contrôle les révisions et coordonne les publications. Voir [le traitement d’une commande](docs/competition-aneto.md#traitement-dune-commande) pour suivre une requête jusqu’à la sauvegarde et à la réponse.

Le [sélecteur de simulation](server/simulation.mjs) associe chaque course à un moteur, aux règles et aux données attendues. Pour chaque version, [aneto](crates/pyren3d-terrain/src/bin/aneto.rs), [aneto-171](scripts/build-aneto-171.sh) ou [aneto-140](scripts/build-aneto-140.sh), le serveur réserve [une file au direct et une à la préparation](server/simulation-queue.mjs). Chaque file démarre son [processus Rust](server/competition-worker.mjs) à la première demande. Après une éviction ou un redémarrage, le direct peut repartir du [dernier point de reprise privé](crates/pyren3d-terrain/src/bin/aneto/checkpoint.rs) validé avec le journal du dossard. Voir [la procédure de reprise et de compilation](docs/competition-aneto.md#version-de-simulation-et-reprise-des-décisions) avant de modifier le moteur.

Le [contrat Node.js](server/worker-contract.mjs) construit les requêtes et contrôle les réponses du [protocole Rust](crates/pyren3d-terrain/src/bin/aneto/protocol.rs). Voir [les règles de compatibilité et le déroulement d’une seconde](docs/competition-aneto.md#échanges-entre-nodejs-et-rust) pour modifier une décision, un champ du direct ou une prévision.

Le [cache des profils](crates/pyren3d-terrain/src/bin/aneto/profiles.rs) évite de transférer le même relief à chaque changement de parcours. Le [journal de course](server/commentary.mjs) reprend le classement au dernier échantillon vérifié. À ×60, les [lectures rapprochées](server/live-reads.mjs) peuvent partager un calcul après vérification des droits et de la révision. Ces optimisations restent locales. Voir [les limites et les mesures](docs/competition-aneto.md#mesurer-les-calculs-répétés).

Les [diagnostics du direct](docs/competition-aneto.md#diagnostiquer-les-performances-du-direct) séparent l’attente par course, la file du moteur, les calculs Rust, le journal et la publication. Ils sont activables par processus avec `ANETO_DIAGNOSTICS=1`.

Le serveur convertit le temps écoulé selon la vitesse commune de la compétition. Si deux appareils divergent, comparer la session, l’identité du coureur et le temps de course avant de modifier le moteur. Voir [le protocole de jeu et la configuration locale](docs/competition-aneto.md).

## Réseau en Aventure

Avec `HERISSON_EXPEDITIONS=cloudflare`, [l'admission](server/adventure-cloud.mjs) vérifie le compte avant l'entrée en jeu et importe la sauvegarde courante au premier accès. Le [journal SQLite](multiplayer/session.mjs) centralise ensuite les écritures, la cordée et le classement. [La session du navigateur](crates/pyren3d-viewer/adventure-cloud.js) peut se reconnecter directement au Worker. Le moteur Rust reste sur Vercel. Voir [les conditions de bascule et les limites](docs/aventure-relais.md).

Dans le mode historique, le [relais Cloudflare](docs/aventure-relais.md) est optionnel. [La présence](crates/pyren3d-viewer/adventure-presence.js) sélectionne le transport à partir de la réservation de place, puis [la cordée](crates/pyren3d-viewer/adventure-party.js) distingue les positions à afficher des confirmations SQL. Une migration sans configuration conserve le canal Supabase Realtime.

## Suivi vérifié en Aventure

Le [service Aventure](server/adventure.mjs) reçoit le point de reprise privé du Worker pour chaque lot ou le lit dans PostgreSQL en mode historique. Une [file locale](server/adventure-worker.mjs) alimente au plus deux processus [Rust](crates/pyren3d-terrain/src/bin/adventure/main.rs) par instance Node. Chacun charge le relief et les données géographiques une fois. Le personnage, les décisions et le sac sont reconstruits à chaque commande. Un joueur peut donc changer de processus entre deux envois.

Avec `--worker`, le binaire numérote les réponses à partir de 1, refus compris. Le serveur n’envoie qu’une commande à la fois par processus. Il vérifie le numéro puis le [contenu de la réponse](server/adventure-protocol.mjs) avant de libérer le processus. Un refus de jeu laisse le moteur disponible. Une rupture du canal, une réponse inattendue ou un dépassement de délai interrompt le calcul sans renvoyer automatiquement la commande. Le lot suivant peut lancer un nouveau processus. Sans cette option, le binaire conserve son format initial.

La file accepte jusqu’à 16 lots en attente et 32 Mo de commandes sérialisées au total. Les 10 secondes de délai couvrent l’attente et le calcul. Une réponse est limitée à 16 Mo. En cas de saturation, le service répond HTTP 503 sans enregistrer le lot. Un processus est arrêté après 30 secondes d’inactivité. Ces limites s’appliquent séparément à chaque instance. Voir [le banc de mesure](docs/aventure-recette.md#mesurer-la-réutilisation-du-moteur) et [la compatibilité des sauvegardes](docs/aventure-records.md#compatibilité-des-sauvegardes-vérifiées).

## Comptes et données

Le pont [auth.js](crates/pyren3d-viewer/auth.js) relie le navigateur à Supabase. Pour une anomalie de synchronisation, examiner [le compte côté Rust](crates/pyren3d-terrain/src/account.rs), les [fonctions](supabase/functions/) et les [migrations](supabase/migrations/). Distinguer les préférences locales, les données du compte et les autorisations d’import sportif. Les procédures propres à chaque fournisseur figurent dans [l’index](docs/README.md).
