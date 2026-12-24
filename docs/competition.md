# Compétition sur Cloudflare

Le [Worker de compétition](../multiplayer/competition.mjs) conserve les courses, les replays, les autorisations temporaires et les abonnements Web Push dans un Durable Object SQLite. Le navigateur suit le direct par WebSocket avec un ticket signé valable de cinq à dix minutes. Il reprend par HTTP si le flux tombe. Les téléphones associés utilisent les contrôles HTTP à chaque lecture.

Une alarme attend la première échéance de simulation, de notification ou d’expiration. Une course future peut donc déclencher un rappel avant le départ. Un journal vide ne programme aucune alarme. En cas d’échec de l’appel à Vercel, une reprise est programmée. Une interruption entre l’envoi Web Push et son enregistrement peut encore produire un doublon.

Vercel conserve le moteur Rust, la validation des commandes et l’envoi Web Push. Supabase assure toujours l’authentification. Un seul objet coordonne toutes les courses. Sa capacité en charge reste à mesurer. La migration retire les tâches de compétition de PostgreSQL sans garantir le budget disque des autres usages.

## Développement

Voir le [guide des courses](competition-aneto.md) pour les moteurs et le jeu local avec `npm run competition`. Les anciens clients peuvent encore utiliser `/api/aneto`. Les binaires historiques, les données locales et les références au véritable parcours de l’Aneto conservent leurs noms.

Après compilation des moteurs, exécuter depuis la racine avec Node 24 et l’image Docker de test déjà disponible.

```sh
npm ci --prefix multiplayer --ignore-scripts
(cd multiplayer && node --test competition.test.mjs)
node scripts/test-aneto-postgres.mjs
(cd multiplayer && npx --no-install wrangler deploy --config wrangler.competition.jsonc --dry-run)
```

## Bascule après autorisation de production

1. Vérifier le domaine du jeu dans [la configuration](../multiplayer/wrangler.competition.jsonc). Déployer séparément le Worker herisson-competition avec un nouveau secret aléatoire de 64 caractères hexadécimaux minuscules dans COMPETITION_SECRET. Conserver les secrets du Worker Aventure. Préparer le paquet avec COMPETITION_CLOUD=1. Tant que seule ANETO_CONFIG est définie, le serveur utilise encore PostgreSQL.
2. Choisir une fenêtre sans course active, départ dans les 30 minutes ou notification dans les 20 minutes. Suspendre les commandes des deux routes de compétition et laisser finir les requêtes. Relever les états des trois tâches et les droits des fonctions pour permettre un retour arrière. Vérifier que le journal à transférer tient dans 16 Mio et que les abonnements pourront conserver la même paire VAPID.
3. Configurer la connexion psql sécurisée avec les variables PG* dont PGHOST. Exécuter `psql -X -v ON_ERROR_STOP=1 -f scripts/competition-freeze.sql`. Le [gel](../scripts/competition-freeze.sql) désactive les trois tâches et retire les droits RPC du rôle anon dans une transaction. Vérifier que les anciens appels sont arrêtés. Ne pas appliquer ensuite une migration qui réactive ces tâches.
4. Fournir COMPETITION_ENDPOINT (origine HTTPS workers.dev sans barre finale) et COMPETITION_SECRET au [transfert](../scripts/competition-transfer.mjs). Lancer `node scripts/competition-transfer.mjs --import-frozen`. Le script lit [l’export](../scripts/competition-export.sql) en mémoire, importe en une transaction et compare les courses et leurs versions. Ne jamais afficher le contenu brut. Un nouvel import identique est sans effet. Un export différent est refusé, y compris si un ticket a expiré entre les deux essais.
5. Définir COMPETITION_CONFIG sur Vercel en JSON avec endpoint et secret. Conserver ANETO_CONFIG pour reprendre uniquement sa paire vapid sans exporter les clés. Si la paire est fournie directement dans COMPETITION_CONFIG, elle est prioritaire. Publier avant la première échéance. Contrôler le calendrier, le rejeu, la reprise mobile et le refus des accès anonymes. Rouvrir les entrées, tester le départ à deux et une notification sur appareil autorisé. Vérifier que les trois tâches PostgreSQL restent inactives.

En cas d’échec avant toute écriture ou notification côté Cloudflare, arrêter le Worker et ses rappels, restaurer les droits et états relevés, puis remettre en service la configuration précédente. Après une première écriture ou un envoi, maintenir les entrées fermées et réconcilier les deux journaux avant tout retour. Aucun transfert inverse automatique n’est fourni. Prévoir séparément la suppression autorisée des anciennes données privées selon leur durée de conservation.
