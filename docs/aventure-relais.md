# Aventure à plusieurs avec Cloudflare Workers Free

## Expéditions sans appel à Supabase pendant le jeu

Avec `HERISSON_EXPEDITIONS=cloudflare` à la compilation du viewer, le [client Aventure](../crates/pyren3d-viewer/adventure-cloud.js) ouvre un canal de commandes distinct du relais de positions. Sans cette variable, le site garde le parcours historique décrit plus bas. La version du cache hors ligne tient compte de ce choix.

1. Avant d'entrer dans Aventure, [le serveur](../server/adventure-cloud.mjs) vérifie le compte Supabase. Si le [journal du massif](../multiplayer/session.mjs) ne connaît pas encore ce compte, le serveur importe sa sauvegarde courante et son dernier état vérifié éventuel. Le journal conserve la chaîne JSON de la sauvegarde, y compris les entiers de 64 bits. Une erreur de lecture bloque l'import. Un prêt en cours doit être soldé sur l'ancien service avant la bascule.
2. Le navigateur reçoit un jeton de jeu valable sept jours dans cet onglet. Le Worker vérifie l'origine et l'empreinte du jeton. L'onglet suspend le rafraîchissement Supabase. La reprise de `/#aventure` après rechargement exige le même compte local et une nouvelle validation par le Worker. Fermer l'onglet, quitter Aventure ou laisser expirer le jeton impose une nouvelle admission. La déconnexion explicite révoque le jeton du jeu si le serveur est joignable. Une révocation externe du compte ne se propage pas instantanément.
3. Le Durable Object SQLite nommé `journal` gère les sessions exclusives de 90 secondes, les sauvegardes, cinq points de restauration, les places, [les groupes](../multiplayer/teams.mjs), les transferts et les records. Les deux inventaires changent dans la même transaction. Le second objet `maladeta-v2` diffuse les positions et les messages visuels. Les places de l'ancien relais restent isolées. Les clients des deux versions ne peuvent pas jouer ensemble.
4. Le suivi vérifié envoie les commandes au journal, qui appelle le moteur Rust sur Vercel. Le navigateur ne reçoit jamais le point de reprise privé. Le journal contrôle de nouveau la session, le personnage, la révision, le sac et la cordée avant d'accepter un calcul. Un nouvel envoi de la même commande confirmée rend la même réponse. Une présence temporairement absente suspend la vérification d'une traversée encordée. Les partenaires disposent de 180 secondes pour revenir.
5. Les [résultats](../multiplayer/scores.mjs) sont privés jusqu'à l'accord de chacun. Pour une traversée collective, le journal vérifie les contrôles à moins d'une minute d'écart et la distance entre voisins pendant les périodes de mouvement. La nuit ne demande aucune position. Le retrait d'un accord retire le résultat du tableau immédiatement. Le journal sert le classement même sans D1.

Les anciens classements, les archives antérieures et les preuves de cordée en attente restent dans Supabase. Ils ne sont pas recopiés dans le nouveau tableau. Planifier la transition entre deux expéditions, après la restitution des prêts et la fin des traversées collectives. Les nouvelles sauvegardes ne sont pas répliquées dans PostgreSQL. Un retour à la version précédente après de nouvelles écritures exige de réconcilier les données sous peine de présenter une ancienne progression. Ne pas faire fonctionner les deux versions en parallèle pour un même compte.

### Reprise sur un autre appareil

Publier le Worker avant le client. Si la session est occupée, **Reprendre ici** utilise la connexion de jeu existante. Le journal transmet la demande uniquement à la session qui a refusé la réservation. Il attend jusqu’à trois secondes la confirmation de la dernière sauvegarde avant de libérer la session. Une nouvelle réservation lit la position confirmée. Un téléphone suspendu peut rester muet. Le joueur peut alors annuler ou confirmer la [reprise de la dernière copie du compte](aventure-marche.md#passer-du-téléphone-à-lordinateur).

Pour limiter les transferts, le journal peut confirmer une écriture par son empreinte et sa révision. Les conflits renvoient toujours la sauvegarde complète. Le journal garde cinq points de restauration. En plus de l’archive ordinaire espacée de cinq minutes, il conserve la nouvelle version aux arrivées en refuge et aux réussites d’expédition. Lors d’un conflit ordinaire, il archive la version écartée quel que soit le délai depuis la dernière archive.

### Préparer une activation Workers Free

- Conserver le Worker et la classe SQLite du [fichier Wrangler](../multiplayer/wrangler.jsonc). Vérifier Workers Free et l'origine HTTPS exacte du jeu dans `ORIGIN`. Conserver `RELAY_SECRET`. Aucun forfait payant ni nouvelle migration Supabase ne sont requis.
- Générer un secret dédié de 32 octets aléatoires en hexadécimal minuscule. Renseigner la même valeur dans `EDGE_SECRET` sur le Worker et `AVENTURE_EDGE_SECRET` sur Vercel. Utiliser uniquement les gestionnaires de secrets. Sur Vercel, renseigner `AVENTURE_EDGE_URL` avec `https://<worker>.<sous-domaine>.workers.dev`, sans chemin. Conserver `AVENTURE_SECRET` pour importer le suivi historique.
- Le miroir D1 est facultatif. Pour le préparer, associer une base D1 gratuite au Worker avec la liaison `BOARD` et appliquer [le schéma](../multiplayer/board.sql). Le journal y exporte les résumés publics et les retraits avec leur révision. Une erreur laisse l'export en attente de la prochaine consultation du classement. Le miroir ne doit pas être exposé directement car il peut être en retard sur un retrait.
- Après autorisation de publication, mettre à jour le Worker et le serveur avant d'activer la variable de dépôt `HERISSON_EXPEDITIONS` à `cloudflare` pour la construction du site. La CI du site ne publie pas le Worker. Vérifier l'admission sur un compte de test, bloquer Supabase dans le navigateur, contrôler la reprise avec le même onglet et consulter les journaux côté serveur sans enregistrer de jetons, d'en-têtes ni de sauvegardes.

### Reproduire les contrôles du journal

Après installation des dépendances décrites plus bas, avec les tuiles en place et Chrome installé, exécuter depuis la racine du dépôt.

```sh
cargo build --locked --release --bin adventure
(cd crates/pyren3d-viewer && HERISSON_EXPEDITIONS=cloudflare trunk build --release)
(cd multiplayer && HERISSON_NATIVE_REPLAY=1 HERISSON_VIEWER=1 npm test)
```

Le [banc du journal](../multiplayer/journal.test.mjs) utilise workerd, SQLite et D1 locaux. Chromium et WebKit mobile échangent de l'eau, se déconnectent, reprennent le suivi et contrôlent les accords de publication. Les preuves des deux étapes sont simulées dans ce scénario. Un test distinct soumet une marche au véritable moteur Rust. Le viewer compilé est essayé sur Chrome aux formats ordinateur et téléphone avec les accès Supabase bloqués et une admission de test. Ces essais ne mesurent ni la capacité du forfait en production ni la durée réelle d'une traversée.

## Relais historique avec décisions SQL

Le [Worker du massif](../multiplayer/worker.mjs) relie les dix places de la Maladeta au même Durable Object. Chaque joueur visible ouvre une connexion WebSocket. La présence, les tenues publiques, les [gestes visibles du marcheur](aventure-reseau.md#voir-un-autre-marcheur-utiliser-son-sac), les annonces du refuge, les invitations et les positions des partenaires passent par cette connexion. Les invitations, découvertes et gestes ciblés vont uniquement aux destinataires indiqués.

Le [client](../crates/pyren3d-viewer/adventure-relay.js) garde le dernier point privé pendant 1,5 s au maximum pour afficher et suivre le partenaire. Ensuite il utilise la dernière position du groupe renvoyée par PostgreSQL. À l'arrêt, il espace les points identiques. Les positions publiques des marcheurs restent espacées d'au moins deux secondes. En [parapente](aventure-reseau.md#voler-ensemble), le rythme dépend du nombre de joueurs présents. Les préférences de visibilité et les joueurs masqués continuent de s'appliquer.

### Garanties de jeu

- [La migration](../supabase/migrations/20261224110000_adventure_relay.sql) conserve les fonctions historiques. La base vérifie le compte, le personnage et la session avant de signer un ticket de place valable 30 secondes au maximum. Le jeu renouvelle la place toutes les 12 secondes. Le navigateur transmet le ticket dans la négociation WebSocket, sans jeton de compte dans la connexion au relais.
- Seule une réponse du serveur de groupe peut ouvrir le flux de positions privées. Le ticket de groupe expire en trois secondes au plus. Il est lié à la place, à la session, à la cordée et à sa composition. Un changement de membres sépare les nouveaux tickets des anciens. Les autorisations déjà accordées peuvent rester valides jusqu'à leur échéance. Le relais ne conserve aucun historique de marche.
- En marche stable, le jeu envoie les mouvements aux partenaires toutes les 240 ms et demande la confirmation SQL du groupe environ toutes les 1,2 s. Les actions, variations d'équipement, changements de refuge et contrôles techniques anticipent cette échéance. Près d'un sommet, au relais d'escalade ou quand la corde se tend, les contrôles peuvent retrouver leur cadence initiale.
- PostgreSQL et le moteur Rust gardent la décision sur les échanges, les passages, l'assurage, les sommets et les [classements](aventure-records.md). Le suivi vérifié continue de relire et d'écrire le journal. Une baisse du nombre d'appels de position ne mesure pas directement l'économie de disque.
- En cas de coupure, la session solo reste accessible. La cordée suit la [procédure de reprise](aventure-reseau.md#reprendre-une-cordée) de 180 secondes. Les échecs successifs d'ouverture du relais espacent les tentatives de 5 à 60 secondes, avec jusqu'à 2 secondes supplémentaires de décalage. Le jeu ne tente pas de publier un résultat collectif à partir de positions visuelles.

## Essai local sans compte cloud

Utiliser Node 24, Python 3, PostgreSQL avec les outils serveur et pgcrypto dans le PATH, et les navigateurs de Playwright. Depuis la racine du dépôt, avec un compte local qui peut lancer initdb, exécuter les commandes suivantes.

```sh
npm ci --ignore-scripts
npx --no-install playwright install chromium webkit
cd multiplayer
npm ci --ignore-scripts
npm test
npx --no-install wrangler deploy --dry-run
```

Le [banc](../multiplayer/worker.test.mjs) utilise workerd via Miniflare et le serveur PostgreSQL temporaire du [test de cordée](../scripts/test-adventure-party.sh). Il vérifie les refus, le renouvellement des droits, dix connexions réparties en trois groupes, puis un duo Chromium et WebKit mobile. Les personnages et le pont HTTP vers les fonctions SQL sont simulés. Les fonctions PostgreSQL, les tickets et les WebSockets sont réels. Le banc ne contacte aucun compte de jeu. Le [banc Supabase](aventure-reseau.md) reste disponible pour la configuration historique.

Le serveur HTTP du banc ne sert que les fichiers prévus par le test. Si le navigateur ne peut pas importer [la gestion de cordée](../crates/pyren3d-viewer/adventure-party.js) ou [la présence](../crates/pyren3d-viewer/adventure-presence.js), vérifier que leurs dépendances figurent dans la liste des modules servis. La cordée utilise les alertes et la présence met à jour les lignes des rencontres avec [live-panel.js](../crates/pyren3d-viewer/live-panel.js).

## Activation et retour arrière du relais historique

L'installation de la migration seule laisse Supabase Realtime actif. Aucun déploiement Cloudflare n'est lancé en CI. Réserver les opérations suivantes à un environnement dont la publication est autorisée.

1. Vérifier dans Cloudflare que le compte utilise **Workers Free**. Le [fichier Wrangler](../multiplayer/wrangler.jsonc) crée une classe SQLite compatible avec cette offre. Le forfait est déterminé par le compte. Si Cloudflare demande une montée en gamme, interrompre l'activation. Configurer `ORIGIN` avec l'origine exacte du jeu, sans chemin ni barre finale. Séparer les environnements de test et de production.
2. Appliquer la migration et distribuer le nouveau client. Déployer le Worker depuis `multiplayer` avec `npx --no-install wrangler deploy`. Un Worker sans secret refuse les connexions.
3. Générer 32 octets aléatoires sous forme de 64 caractères hexadécimaux minuscules dans un gestionnaire de secrets. Enregistrer cette valeur dédiée via l'invite de `npx --no-install wrangler secret put RELAY_SECRET`. Ne pas réutiliser le secret des records. Ne jamais journaliser les tickets, le secret ou les en-têtes de négociation.
4. Via une connexion d'administration avec paramètres liés, écrire l'URL exacte `wss://<worker>.<sous-domaine>.workers.dev/v1` et le même secret dans l'unique ligne de `adventure_private.relay` (colonnes `endpoint` et `secret`). Cette ligne active le relais pour les nouveaux clients. La table est privée, son contenu est sensible, y compris dans les sauvegardes. Les anciens clients restent sur le canal historique jusqu'au rechargement. Prévoir la bascule hors expédition.
5. Contrôler à deux comptes l'invitation, la marche, le passage en arrière-plan, le retour et le classement. Vérifier les erreurs et la consommation dans les tableaux de bord Cloudflare et Supabase. Pour revenir à Realtime, retirer seulement la ligne de configuration du relais. Les clients basculent à la prochaine admission ou au renouvellement. Maintenir le Worker pendant la transition.

## Budget

Consulter les [limites Workers](https://developers.cloudflare.com/workers/platform/limits/) et la [tarification Durable Objects](https://developers.cloudflare.com/durable-objects/platform/pricing/). Le forfait gratuit est partagé au niveau du compte. Il inclut 100 000 requêtes Durable Objects et 13 000 Go-secondes par jour. Pour le calcul des requêtes, 20 messages WebSocket entrants comptent pour une unité, hors ouvertures. Les envois sortants ne sont pas décomptés. Les métriques brutes affichent les messages avant pondération.

À dix marcheurs pendant quatre heures de marche stable, compter environ 40 200 unités pour les positions privées, les renouvellements privés, les positions publiques et les renouvellements de place. Cette estimation suppose respectivement un envoi toutes les 0,24, 1,2, 2 et 12 secondes par joueur. Ajouter les ouvertures, les actions et les contrôles plus fréquents en terrain technique. Le Worker utilise l'hibernation WebSocket, sans minuteur serveur ni écriture de position dans SQLite. Au dépassement d'un quota gratuit, le service peut refuser les connexions jusqu'au renouvellement journalier à minuit UTC. Il n'y a pas de garantie de disponibilité continue.

Le journal ajoute les connexions et les commandes de jeu à cette estimation du relais historique. Les deux objets utilisent les WebSockets avec hibernation. Le forfait gratuit inclut 100 000 lignes SQLite écrites par jour sur l'ensemble du compte. À dix joueurs répartis en cordées, avec un lot par personne toutes les 3,5 secondes pendant quatre heures, le suivi vérifié représente environ 41 150 lignes écrites au lieu de 82 300. Ce calcul exclut les sauvegardes, les renouvellements, les changements de groupe, les classements et les découpages des grands états. Surveiller les lignes lues et écrites, les requêtes et la durée. Une limite atteinte peut interrompre les confirmations en ligne. Conserver la sauvegarde locale. Le client ne bascule pas sur Supabase pour valider un score.

### Reprise du suivi en cordée

Chaque lot validé enregistre dans la même ligne SQLite le point de reprise individuel et une copie des preuves communes. La transaction qui valide le lot relit les membres et prend la copie la plus récente de la cordée selon un numéro de séquence commun. Cette séquence suit l’ordre des validations, même si les réponses réseau arrivent dans le désordre. Les preuves restent privées dans le journal. Leur enregistrement ne dépend ni d’un minuteur ni de la mémoire du Worker. Un changement de composition ou d’encordement efface les copies de la cordée précédente.

Pour les cordées déjà actives, la première validation reprend les preuves de l’ancienne ligne `proof:`. Les suivantes utilisent la copie intégrée au dernier point de reprise. Éviter de redéployer un ancien Worker pendant une traversée car il ignorerait les nouvelles preuves. Le [test du journal](../multiplayer/journal.test.mjs) compte les modifications SQLite sur 240 lots à quatre avec réouverture du journal et renvoi de chaque commande. Les très grands états restent découpés pour respecter la taille maximale des lignes.
