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

Configurer et tester **Strava** et **COROS** avant la mise en ligne.
Désactiver le fournisseur **Email** et les connexions anonymes. Garder
**Allow new users to sign up** actif pour les premières connexions sportives.
Le jeu et le serveur de compétition exigent une identité Strava ou COROS
liée au compte et vérifiée par Supabase.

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
- Après déconnexion sur le même navigateur, si seule une identité est liée,
  le bouton du second service lance **Associer**. Le jeu redemande une
  connexion avec le premier service et vérifie que le joueur est bien le même
  avant de lancer l’association. **Utiliser un autre compte** permet de se
  connecter séparément sur un appareil partagé.
- Le navigateur garde les noms des services et une empreinte de l’identifiant
  du dernier joueur. Ces indications ne donnent aucun accès au compte.
  Les identités associées dans Supabase fonctionnent sur les autres appareils.
- Sur un nouveau navigateur, choisir **Ajouter COROS à ma fiche**
  ou **Ajouter Strava à ma fiche** pour confirmer le service habituel
  et ajouter le second. **Continuer avec** peut créer un joueur
  si le service est nouveau. Une annulation ou un conflit ne lance aucune
  inscription de secours. Deux comptes déjà créés restent séparés.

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
