# Aventure à plusieurs avec Cloudflare Workers Free

Le [Worker du massif](../multiplayer/worker.mjs) relie les dix places de la Maladeta au même Durable Object. Chaque joueur visible ouvre une connexion WebSocket. La présence, les tenues publiques, les annonces du refuge, les invitations et les positions des partenaires passent par cette connexion. Les invitations, découvertes et gestes ciblés vont uniquement aux destinataires indiqués.

Le [client](../crates/pyren3d-viewer/adventure-relay.js) garde le dernier point privé pendant 1,5 s au maximum pour afficher et suivre le partenaire. Ensuite il utilise la dernière position du groupe renvoyée par PostgreSQL. À l'arrêt, il espace les points identiques. Les positions publiques du massif restent espacées d'au moins deux secondes. Les préférences de visibilité et les joueurs masqués continuent de s'appliquer.

## Garanties de jeu

- [La migration](../supabase/migrations/20261224090000_adventure_relay.sql) conserve les fonctions historiques. La base vérifie le compte, le personnage et la session avant de signer un ticket de place valable 30 secondes au maximum. Le jeu renouvelle la place toutes les 12 secondes. Le navigateur transmet le ticket dans la négociation WebSocket, sans jeton de compte dans la connexion au relais.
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

## Activation et retour arrière

L'installation de la migration seule laisse Supabase Realtime actif. Aucun déploiement Cloudflare n'est lancé en CI. Réserver les opérations suivantes à un environnement dont la publication est autorisée.

1. Vérifier dans Cloudflare que le compte utilise **Workers Free**. Le [fichier Wrangler](../multiplayer/wrangler.jsonc) crée une classe SQLite compatible avec cette offre. Le forfait est déterminé par le compte. Si Cloudflare demande une montée en gamme, interrompre l'activation. Configurer `ORIGIN` avec l'origine exacte du jeu, sans chemin ni barre finale. Séparer les environnements de test et de production.
2. Appliquer la migration et distribuer le nouveau client. Déployer le Worker depuis `multiplayer` avec `npx --no-install wrangler deploy`. Un Worker sans secret refuse les connexions.
3. Générer 32 octets aléatoires sous forme de 64 caractères hexadécimaux minuscules dans un gestionnaire de secrets. Enregistrer cette valeur dédiée via l'invite de `npx --no-install wrangler secret put RELAY_SECRET`. Ne pas réutiliser le secret des records. Ne jamais journaliser les tickets, le secret ou les en-têtes de négociation.
4. Via une connexion d'administration avec paramètres liés, écrire l'URL exacte `wss://<worker>.<sous-domaine>.workers.dev/v1` et le même secret dans l'unique ligne de `adventure_private.relay` (colonnes `endpoint` et `secret`). Cette ligne active le relais pour les nouveaux clients. La table est privée, son contenu est sensible, y compris dans les sauvegardes. Les anciens clients restent sur le canal historique jusqu'au rechargement. Prévoir la bascule hors expédition.
5. Contrôler à deux comptes l'invitation, la marche, le passage en arrière-plan, le retour et le classement. Vérifier les erreurs et la consommation dans les tableaux de bord Cloudflare et Supabase. Pour revenir à Realtime, retirer seulement la ligne de configuration du relais. Les clients basculent à la prochaine admission ou au renouvellement. Maintenir le Worker pendant la transition.

## Budget

Consulter les [limites Workers](https://developers.cloudflare.com/workers/platform/limits/) et la [tarification Durable Objects](https://developers.cloudflare.com/durable-objects/platform/pricing/). Le forfait gratuit est partagé au niveau du compte. Il inclut 100 000 requêtes Durable Objects et 13 000 Go-secondes par jour. Pour le calcul des requêtes, 20 messages WebSocket entrants comptent pour une unité, hors ouvertures. Les envois sortants ne sont pas décomptés. Les métriques brutes affichent les messages avant pondération.

À dix marcheurs pendant quatre heures de marche stable, compter environ 40 200 unités pour les positions privées, les renouvellements privés, les positions publiques et les renouvellements de place. Cette estimation suppose respectivement un envoi toutes les 0,24, 1,2, 2 et 12 secondes par joueur. Ajouter les ouvertures, les actions et les contrôles plus fréquents en terrain technique. Le Worker utilise l'hibernation WebSocket, sans minuteur serveur ni écriture de position dans SQLite. Au dépassement d'un quota gratuit, le service peut refuser les connexions jusqu'au renouvellement journalier à minuit UTC. Il n'y a pas de garantie de disponibilité continue.
