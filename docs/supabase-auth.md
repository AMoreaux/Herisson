# Compte Supabase (US-13) : réglages à faire à la main

Projet : `https://qhqeihwpukhviwmrvhll.supabase.co`.

Le code ne change **aucun** réglage Supabase, n’applique aucune migration et
ne touche à aucune donnée. Ce qui suit est à faire par le propriétaire du
projet, dans le tableau de bord Supabase. La seule clé présente dans le dépôt
est la clé publiable `sb_publishable_e84iAz6fItzq06JNIUw2ag_Nu2gGsxl` ; ne
jamais ajouter de clé `service_role`, de clé secrète ni l’ancienne clé « anon »
au format JWT.

Pour activer la connexion COROS persistante et l’actualisation de la fiche, suivre la [procédure COROS](coros.md).

Pour associer Strava au même compte, suivre la [procédure Strava](strava.md).

## 1. Authentication → URL Configuration

- **Site URL** : `https://pyrenees-3d.vercel.app`
- **Redirect URLs** (une par ligne) :
  - `https://pyrenees-3d.vercel.app`
  - `https://pyrenees-3d.vercel.app/**`
  - `http://localhost:8080/**` (`trunk serve`)
  - `http://127.0.0.1:8080/**`
  - `http://127.0.0.1:4823/` (serveur de course local)

L’application envoie `redirectTo = <origine de la page>/` (par exemple
`https://pyrenees-3d.vercel.app/` ou `http://localhost:8080/`). Une adresse
absente de cette liste fait revenir le lien sur la Site URL.

## 2. Avant d’ouvrir les inscriptions

Appliquer les migrations dans l’ordre jusqu’à `20261216110000_members_only.sql` incluse.
Contrôler les droits de stockage et les canaux privés décrits plus bas.

## 3. Authentication → Sign In / Providers

Activer **Email**, **Confirm email** et **Allow new users to sign up**.
Garder les connexions anonymes désactivées. Utiliser le lien Supabase par
défaut `{{ .ConfirmationURL }}` dans **Confirm signup** pour le retour PKCE.
Le joueur peut aussi se connecter par mot de passe après confirmation dans
un autre navigateur. Strava et COROS restent facultatifs.

Ces boutons utilisent les [fournisseurs personnalisés de Supabase Auth](https://supabase.com/docs/guides/auth/custom-oauth-providers).
Les deux identités sportives doivent appartenir au même utilisateur Supabase
pour partager la fiche et les dossards. Strava fournit uniquement un identifiant
`sub`. Une adresse commune vérifiée n’est donc pas disponible pour les rapprocher.
Activer [l’association manuelle des identités](https://supabase.com/docs/guides/auth/auth-identity-linking)
dans Supabase Auth.

- Depuis **Athlète → Mes services**, choisir **Associer à mon compte** sous le
  second service. L’autorisation de lire les activités reste indépendante.
- Pour se déconnecter, sélectionner l’icône de porte avec une flèche en haut
  à droite de l’en-tête commun, puis confirmer.
- **Continuer avec Strava** et **Continuer avec COROS** ouvrent directement
  le service choisi. Sur un nouvel appareil, utiliser le service habituel
  pour retrouver sa progression. Un service non associé peut créer un autre
  profil. Pour ajouter un service, passer par **Athlète → Mes services**.
- Si le navigateur reconnaît un seul service et que le joueur sélectionne
  l’autre, **Associer** demande de confirmer le compte habituel avant de
  lier le second service. **Utiliser un autre compte** permet une connexion
  séparée sur un appareil partagé. Deux profils existants restent distincts.
- Le navigateur garde les noms des services et une empreinte de l’identifiant
  du dernier joueur. Ces indications ne donnent aucun accès au compte.
  Les identités associées dans Supabase fonctionnent sur les autres appareils.

La connexion COROS autorise un import ponctuel dans la fiche Athlète.
Après chaque connexion réussie via Strava ou COROS, le jeu préremplit
automatiquement la fiche **Athlète** à sa première ouverture si elle est
vierge. Seuls les accès déjà autorisés sont utilisés. Le joueur vérifie
le brouillon et décide de l’enregistrer. Le jeton COROS reste utilisable une
fois dans le même onglet pendant 15 minutes au maximum. Le jeu filtre les
jetons des fournisseurs avant d’enregistrer la session Supabase dans le
navigateur. La mémorisation des accès aux activités nécessite toujours un
accord distinct. La connexion Strava demande uniquement `read`.

### Configuration des deux fournisseurs

Dans ces réglages, `AUTH` désigne `https://<référence>.supabase.co/auth/v1`
et `FN` désigne `https://<référence>.supabase.co/functions/v1`.
Activer PKCE et `email_optional` pour chaque fournisseur OAuth2.
Conserver uniquement les identités attestées par Supabase.

- **Strava** (`custom:strava`). Utiliser l’identifiant interne
  `pyrenees-strava`, le scope `read`, l’autorisation `FN/sport-login/authorize`,
  les jetons `FN/sport-login/strava` et UserInfo `FN/strava-identity`.
  [L’application Strava](https://developers.strava.com/docs/authentication/)
  conserve son domaine de rappel `pyrenees-3d.vercel.app`. La page
  `strava-login.html` renvoie le code ou le refus et le paramètre `state` vers
  `AUTH/callback`. La page `strava-return.html` reste réservée aux imports.
- **COROS** (`custom:coros`). Enregistrer un client public PKCE distinct
  auprès de [COROS Europe](https://mcpeu.coros.com/.well-known/openid-configuration)
  pour `AUTH/callback` avec le flux `authorization_code`. Utiliser son
  identifiant, les scopes `openid` et `mcp.tools`, l’autorisation
  `https://mcpeu.coros.com/oauth2/authorize` avec le paramètre
  `resource=https://mcpeu.coros.com/mcp`, les jetons `FN/sport-login/coros`
  et UserInfo `https://mcpeu.coros.com/userinfo`.

Définir deux secrets internes distincts de 32 octets aléatoires en
hexadécimal minuscule. Enregistrer chacun comme secret client du fournisseur
dans Supabase Auth et comme secret de fonction correspondant
(`STRAVA_LOGIN_KEY` ou `COROS_LOGIN_KEY`). Renseigner `COROS_LOGIN_ID` avec
l’identifiant du client COROS et configurer les secrets de [Strava](strava.md).
Ne jamais placer de secret dans Git ou dans le navigateur.

Déployer `sport-login` et `strava-identity` avec
`supabase functions deploy <nom> --project-ref <référence> --no-verify-jwt`.
Ces deux fonctions interviennent avant la création de la session.
`sport-login` vérifie le secret interne avant tout échange et transmet le
code et le vérificateur PKCE au fournisseur. `strava-identity` interroge
[l’athlète authentifié](https://developers.strava.com/docs/reference/#api-Athletes-getLoggedInAthlete)
avec le jeton Strava et renvoie uniquement son identifiant sous forme de
`sub`. Les fonctions d’import `strava` et `coros` gardent leur vérification JWT.

Tester la création, la reconnexion, le refus, la reprise d’une invitation et
l’association du second service avec des comptes de test. Vérifier que le
compte reste le même après association et que la lecture des activités
commence uniquement après une action du joueur.

## 4. Migration à appliquer : heures des points des traces

Fichier : `supabase/migrations/20261201020000_track_point_times.sql`, à
exécuter dans **SQL Editor** (ou `supabase db push`), après les deux
migrations déjà appliquées. Elle ajoute seulement la colonne nullable
`public.tracks.point_times jsonb` (heure de chaque point, tableau parallèle à
`geometry.coordinates`, secondes depuis le 1er janvier 1970 UTC, `null` pour un
point sans `<time>`, colonne entière `null` pour une trace sans heures).
Aucune donnée ni politique n’est modifiée ; elle peut être rejouée.

**Le client tolère son absence** : si PostgREST refuse l’envoi d’une trace
avec l’erreur `PGRST204` sur `point_times`, l’application renvoie la même
ligne sans ce champ (et l’omet pour le reste de la session). La
synchronisation fonctionne donc avant comme après la migration ; les heures
des points ne sont simplement pas conservées côté serveur tant qu’elle n’est
pas appliquée (elles restent dans la copie IndexedDB).

## 5. Droits sur les données

La table `public.tracks` reste réservée au propriétaire de chaque trace.
La migration `20261216110000_members_only.sql` rend le bucket `photos` privé,
révoque les droits sur l’ancien album et retire ses politiques de stockage.
Elle conserve les fichiers et les lignes existants. Vérifier que les anciennes URL
publiques ne donnent plus accès aux objets.

## 6. Realtime

Désactiver **Allow public access** dans Realtime. La migration retire les deux
politiques anonymes du canal `monde-maladeta`. Tester avec deux comptes sportifs distincts
et vérifier qu’une connexion sans session est refusée.

### Pseudo et avatar de compétition

La fiche Athlète enregistre le pseudo et l’identifiant d’avatar dans
`user_metadata.pyrenees3d_bib` du compte Supabase Auth. Ces deux valeurs
servent uniquement à l’affichage. Elles ne donnent aucun droit d’accès.
Le serveur vérifie le pseudo du compte à chaque nouvelle inscription.
Les dossards déjà attribués conservent le nom choisi à l’inscription.

Appliquer `20261218150000_unique_bib_names.sql` avant de publier le serveur.
La migration réserve les pseudos existants, puis attribue aux comptes sans
pseudo un nom disponible à partir de leur identifiant. En cas de doublon
entre deux pseudos existants, la transaction échoue sans renommer de joueur.

Un déclencheur sur `auth.users` maintient la clé unique dans `bib_private.names`.
La comparaison ignore la casse et les espaces superflus, avec normalisation
Unicode NFC. Les accents restent distinctifs. Effacer son pseudo attribue
un nouveau nom automatique disponible. Changer de pseudo ou supprimer le
compte libère le nom précédent. Après un refus d’écriture, la fonction
`bib_name_taken` indique si un autre compte a réservé ce nom.

## 7. Profil coureur (US-25) : table `profil_physio`, consentement santé

Le profil physiologique (masse, VO2max, FC max, FC de repos, âge, seuil,
glucides) sert au sous-mode Trail **Réaliste** et, plus tard, aux temps
estimés. La FC et le VO2max peuvent être des **données de santé** (RGPD,
art. 9) : rien n’est envoyé sans consentement explicite.

- À la création de la fiche **Athlète**, une case décochée sous l’identité
  demande l’accord pour enregistrer les données de santé dans le compte.
  Sans accord, **Enregistrer** conserve les mesures sur l’appareil. L’utilisateur peut
  cocher la case plus tard et enregistrer sans ressaisir ses mesures.
- Les migrations `20261216210000_athlete_appearance.sql` et
  `20261217150000_heart_rate_zones.sql` ajoutent les champs privés `appearance`
  et `hr_zones` à la fiche. Une colonne NULL permet de reprendre le réglage
  local du même compte à la lecture de la fiche existante. Cette reprise
  vérifie la version `updated_at` et ne recrée jamais une fiche supprimée.
- Après accord, le jeu écrit une ligne privée dans `public.profil_physio`.
  **Synchronisé avec ton compte** apparaît après confirmation de la ligne
  du compte actif avec sa date de consentement et sa date de mise à jour.
  Le message disparaît dès que la fiche est modifiée. Une réponse vide ou
  une erreur laisse le brouillon disponible sans confirmer la sauvegarde.
- À la connexion, la fiche du compte est prioritaire. Si seule une fiche
  locale existe, le jeu propose de la synchroniser. « Plus tard » masque
  cette invitation sur l’appareil.
- **Retirer mon accord** demande confirmation avant de supprimer la ligne
  du compte. Une copie reste dans le navigateur.
- Rien de ce profil ne passe par Realtime (US-24).

À faire une fois, par le propriétaire : **appliquer la migration**
`supabase/migrations/20261205110000_profil_physio.sql`, dans **SQL Editor**
(coller le fichier, Run) ou avec `supabase db push`. Elle crée :

- la table `public.profil_physio`, une ligne par utilisateur
  (`user_id uuid primary key default auth.uid()`, supprimée avec le compte),
  les champs du profil avec des contraintes de plages plausibles (les mêmes
  que le formulaire), les drapeaux `vo2max_estimated` / `hr_max_estimated`,
  `source` (`manuel` ou `coros`, pour l’import Coros US-12b), `consent_at`
  **obligatoire** (une ligne n’existe qu’avec consentement), `params_version`
  (version de `modele-physio.v1.json`), `created_at`, `updated_at` (tenu à
  jour par un déclencheur) ;
- RLS activée, quatre politiques propriétaire pour `authenticated`
  (`select`, `insert`, `update`, `delete`, `(select auth.uid()) = user_id`).
  Rien pour `anon`.

Elle peut être rejouée (`create table if not exists`, `drop policy if
exists` avant chaque `create policy`). Tant qu’elle n’est pas appliquée,
l’enregistrement dans le compte échoue avec un message dans le formulaire ;
le profil local reste utilisable.

**Développement uniquement** : `?profil=dev-compte` dans l’adresse émule un
compte connecté (identifiant `dev-compte`) dont la « ligne serveur » vit en
mémoire dans l’onglet (`profil.js`), pour capturer le parcours de
consentement sans vraie connexion. Jamais actif sans ce paramètre ; ne
contacte pas Supabase.

## 8. Sauvegarde privée d’Aventure

La [migration Aventure](../supabase/migrations/20261219120000_adventure_saves.sql)
ajoute une ligne privée par compte et la fonction `adventure_sync`. La fonction
vérifie l’identité sportive ou l’adresse e-mail confirmée et compare l’identifiant du compte demandé à
`auth.uid()`. Les rôles du navigateur n’ont aucun droit direct sur la table.
La sauvegarde passe par les fonctions SQL. Le jeu exige un compte.
Après connexion, le joueur peut encore rattacher une ancienne sauvegarde
visiteur à son compte.

Le navigateur conserve la chaîne JSON produite par Rust, sans convertir les
graines numériques, sous `pyren3d.aventure.v1.<identifiant>`. Un reçu local
mémorise la dernière révision confirmée et l’envoi en cours. Un verrou Web
Locks empêche deux onglets de piloter la même copie. La révision serveur
détermine si une écriture est acceptée. Une réponse perdue peut être vérifiée
par son identifiant d’envoi. En cas de divergence, le joueur compare les
deux versions dans le carnet. Recommencer exige deux confirmations et un
nouvel identifiant d’aventure confirmé par le serveur pour un compte connecté.
Une ancienne copie ne peut plus publier le personnage précédent.

Appliquer la [migration des sessions](../supabase/migrations/20261222120000_adventure_sessions.sql)
avant de servir le nouveau client. À l’ouverture en ligne, le jeu réserve la session
et lit la sauvegarde dans la même requête. Une progression locale seule est envoyée
avant la reprise. Les échanges renouvellent la session. En leur absence, le jeu la renouvelle toutes les 30 secondes. Un autre appareil peut reprendre après 90 secondes sans renouvellement. Un retour dans le même navigateur réutilise la preuve locale sous verrou Web Locks.

Lors d’un [changement d’appareil](aventure-marche.md#passer-du-téléphone-à-lordinateur), **Reprendre ici** demande au premier appareil de se mettre en pause. Il attend tout envoi en cours, synchronise la dernière position et libère la session après confirmation. Le second appareil la réserve à son tour et lit la sauvegarde. Sans confirmation sous trois secondes, le joueur peut annuler ou reprendre la dernière version du compte. Une reprise forcée invalide les anciennes écritures. L’ancien jeu se met en pause au prochain contrôle. Deux copies hors ligne peuvent diverger.

Appliquer la [migration de reprise](../supabase/migrations/20261226115847_adventure_handoff.sql) après les migrations existantes. Le [canal Realtime privé](../crates/pyren3d-viewer/adventure-handoff.js) du compte transporte seulement un identifiant aléatoire de demande et sa confirmation. Un canal indisponible laisse la reprise forcée accessible. La variante [Cloudflare](aventure-relais.md) utilise sa connexion existante.

Le [client](../crates/pyren3d-viewer/adventure-sync.js) réutilise les écritures locales toutes les quinze secondes en mouvement pour les parties allant jusqu’à 65 536 caractères. À l’arrêt et pour les parties plus volumineuses, les envois ordinaires restent espacés d’environ une minute. Une étape importante, le passage en arrière-plan, une sortie ou une demande de reprise déclenchent un envoi anticipé. Une simple réécriture de la date ne déclenche ni nouvel envoi ni conflit. Le navigateur peut suspendre le jeu avant la confirmation.

Dans le carnet, toucher le statut puis **Historique des sauvegardes**.
Le compte garde cinq points de restauration, y compris la copie écartée lors d’un conflit ordinaire. PostgreSQL archive la version précédente à chaque écriture et réserve jusqu’à deux places aux dernières arrivées en refuge et réussites d’expédition. Restaurer demande confirmation, conserve la
version courante et crée un nouvel identifiant d’aventure. Une corde prêtée
ou une différence de compteur de transferts empêche la restauration.
Les tests locaux sont `bash scripts/test-adventure-sync.sh` (PostgreSQL)
et `node scripts/test-adventure-session.mjs` (Chromium, services simulés).

Seule une partie Aventure existante peut être reprise hors ligne.
Les anciennes versions du cache qui autorisaient le jeu sans compte sont
ignorées. Les sauvegardes locales sont conservées.
Pour reprendre la copie locale d’un compte, la session sportive enregistrée
doit toujours correspondre au dernier compte vérifié sur l’appareil.
La déconnexion retire cette possibilité et interrompt les envois. Au retour
du réseau après réouverture, le jeu vérifie à nouveau la session avant de
synchroniser. Sans accès au serveur, une copie connue reste jouable. Si
aucune partie locale n’existe, le jeu attend de pouvoir vérifier le compte.

Les versions de distribution contenant le terrain produisent
`adventure-cache.json`. Le carnet indique si le service worker a pu conserver
les fichiers publics vérifiés, dont le moteur et le terrain de base. Le
catalogue hors connexion propose la reprise si un compte a été vérifié sur
cet appareil et si tous ces fichiers sont encore présents. Le navigateur peut les évincer. Les détails fins du relief,
les réponses d’API et les identifiants de connexion sont exclus de ce cache.

La sauvegarde solo reste modifiable en local. Elle ne sert pas de preuve
pour les classements ou les échanges entre joueurs. Pour tester la migration
sans compte ni service externe, exécuter `bash scripts/test-adventure-sync.sh`
avec `initdb`, `pg_ctl`, `postgres` et `psql` disponibles. Le script crée un
cluster temporaire, utilise uniquement un socket local et le supprime à la fin.

## 9. Rencontres dans Aventure

La [migration de présence](../supabase/migrations/20261219121000_adventure_presence.sql)
s’applique après celle des sauvegardes. Elle autorise le canal privé
`aventure-maladeta` pour les comptes ayant une place active. Dix places sont
disponibles. Un compte occupe une seule place, renouvelée toutes les 12 secondes
et libérée après 32 secondes sans renouvellement. Le mode invisible ferme
l’abonnement. Un autre appareil du même joueur ou un onzième compte peut
continuer en solo. Les autres modes gardent leur canal et leurs réglages.

Chaque joueur visible en mouvement envoie au plus une position toutes les
deux secondes en régime normal. Les phases d’envoi sont décalées entre joueurs.
Les positions stables ne sont renvoyées qu’en cas de changement, par exemple
l’arrivée d’un autre joueur. La présence diffuse le personnage et sa tenue
extérieure. Le rang de montée et le nombre de sommets sont facultatifs.
La touche **G** ouvre les gestes prédéfinis. Une annonce au tableau ou une
proposition de repère est distincte du suivi de position. Une invitation ou
un geste ne valide aucun transfert.

Le test `node --test crates/pyren3d-viewer/adventure-presence.test.mjs`
simule le trafic de dix joueurs, les croisements et le regroupement. Le script
PostgreSQL de la section précédente vérifie aussi les politiques d’admission
sur un schéma Realtime minimal. Pour dimensionner un déploiement, mesurer
séparément les messages facturés, les délais de transit et le rendu sur
les appareils visés, y compris les échanges privés des cordées.

Pour reproduire une mesure avec dix connexions TCP sur la boucle locale,
lancer `node scripts/bench-adventure-presence.mjs 72`. L’argument indique
la durée en secondes. Le banc connecte ensemble les deux derniers clients,
interrompt puis rétablit une connexion, rapproche les dix marcheurs et
simule la diffusion privée de trois cordées de quatre, quatre et deux joueurs.
Il vérifie le nombre de contacts et la réception des invitations. Les mesures
de délai utilisent l’horloge d’un seul processus. Cet essai ne valide ni le
réseau entre appareils, ni les coûts du fournisseur, ni le serveur de cordées.

## 10. Suivi vérifié d’Aventure

Le suivi est facultatif. Pour un essai isolé, le [test HTTP](../scripts/test-adventure-online.mjs) crée ses propres services sur la boucle locale. Il demande Docker, Node 24, le terrain Maladeta et le binaire `cargo build --release --bin adventure`. Le [banc réseau](aventure-reseau.md) vérifie séparément les rencontres et les cordées.

### Préparer une instance de test

Utiliser le même projet de test pour [la configuration publique](../crates/pyren3d-viewer/project.js), Auth, PostgREST et Realtime. Après les prérequis d’authentification ci-dessus, appliquer dans cet ordre les migrations du dossier [supabase/migrations](../supabase/migrations).

1. [Sauvegardes](../supabase/migrations/20261219120000_adventure_saves.sql)
2. [Présence](../supabase/migrations/20261219121000_adventure_presence.sql)
3. [Cordées](../supabase/migrations/20261219122000_adventure_party.sql)
4. [Records et consentements](../supabase/migrations/20261219123000_adventure_records.sql)
5. [Passages](../supabase/migrations/20261219125500_adventure_passages.sql)
6. [Journal vérifié](../supabase/migrations/20261219130000_adventure_verified.sql)
7. [Variantes de matériel en cordée](../supabase/migrations/20261219140000_adventure_equipment.sql)

8. [Comptes par e-mail](../supabase/migrations/20261220120000_email_members.sql)
9. [Calendrier des passages en cordée](../supabase/migrations/20261221123000_adventure_calendar.sql)

La septième migration utilise PostgreSQL 17 ou plus récent et recalcule les indicateurs de cordée des sauvegardes existantes. Prévoir le verrouillage de la table pendant ce recalcul. Les objets possédés et les soldes restent inchangés.

Générer 32 octets aléatoires propres à cette installation et conserver leur représentation hexadécimale minuscule dans le gestionnaire de secrets du serveur, sous le nom `AVENTURE_SECRET`. Ne jamais l’inclure dans le site, le dépôt ou les journaux. Calculer localement l’empreinte des 64 caractères sans saut de ligne.

```sh
printf '%s' "$AVENTURE_SECRET" | openssl dgst -sha256 -r | cut -d' ' -f1
```

Dans une session `psql` administrateur de test, affecter à la variable `digest` cette seule empreinte. La table privée contient une ligne. Pour faire tourner la clé, remplacer l’empreinte et la valeur serveur ensemble.

```sql
insert into adventure_private.config(digest) values (:'digest')
on conflict (singleton) do update set digest = excluded.digest;
```

### Relier le moteur

Le serveur de test local utilise `npm run competition` après compilation du moteur Aventure et du [site](aventure-recette.md). Le paquet Linux ARM construit avec `COMPETITION_CLOUD=1` ajoute le binaire et les tuiles d’altitude de niveaux 0 à 4 à la fonction existante. Il conserve la configuration `ANETO_CONFIG` du [serveur de compétition](competition-aneto.md). `AVENTURE_SECRET` est une variable distincte.

Pour un déploiement de test sans compétition, construire le même site avec `AVENTURE_CLOUD=1 node scripts/pack-vercel.mjs` et laisser `COMPETITION_CLOUD` désactivé. Ce paquet requiert uniquement le moteur Linux ARM `adventure` et le secret `AVENTURE_SECRET`. Utiliser un déploiement Preview dédié, vérifier que l’adresse appartient au projet et autoriser son URL de retour exacte avec le `/` final dans la configuration Auth. Conserver l’URL principale et les retours existants. Éviter les domaines génériques. La progression suit le même compte Supabase sur les deux origines. Le cache hors ligne reste propre à chaque origine.

Pour vérifier cette variante sur les services locaux, lancer `node scripts/test-adventure-online.mjs --standalone --ten`. L’appel sans session au point d’entrée Aventure doit retourner 401. Lorsque le secret manque, le serveur autonome renvoie 503.

Le [service Aventure](../server/adventure.mjs) reçoit `POST /api/aneto` avec `x-aventure: 1` et le jeton du joueur. Lui seul ajoute `x-adventure-secret` lors de l’appel à PostgREST. Vérifier la transmission de cet en-tête sans en enregistrer la valeur. Le serveur vérifie l’identité sportive ou l’adresse e-mail confirmée et la base contrôle le propriétaire et l’avatar de la dernière sauvegarde. L’identifiant de la partie peut différer de celui du personnage. Un échec laisse la progression personnelle disponible.

Avec un compte de test connecté, synchroniser le personnage puis ouvrir **Carnet > Records et fantômes > Vérifier cette expédition** au départ. Vérifier la marche, l’arrêt, la reprise et la confidentialité par défaut des [résultats](aventure-records.md). En cordée, retirer l’accord d’un seul membre doit masquer le résultat pour tous les lecteurs.
