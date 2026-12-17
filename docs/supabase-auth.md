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

L’application envoie `emailRedirectTo = <origine de la page>/` (par exemple
`https://pyrenees-3d.vercel.app/` ou `http://localhost:8080/`). Une adresse
absente de cette liste fait revenir le lien sur la Site URL.

## 2. Avant d’ouvrir les inscriptions

Appliquer les migrations dans l’ordre jusqu’à `20261216110000_members_only.sql` incluse.
Contrôler les droits de stockage et les canaux privés décrits plus bas.
Configurer le SMTP et les deux modèles de message avant de permettre les inscriptions.

## 3. Authentication → Sign In / Providers

Activer Email et la confirmation de l’adresse. Désactiver les connexions anonymes.
À l’ouverture des inscriptions, activer **Allow new users to sign up**. L’action
**Créer mon compte** autorise la création (`shouldCreateUser: true`). L’action
**Me connecter** demande un lien pour un compte existant. Pour un compte e-mail seul,
`access.js` vérifie la session et l’adresse confirmée avant de montrer le jeu.

### Strava Connect et COROS Connect

Ces boutons utilisent les [fournisseurs personnalisés de Supabase Auth](https://supabase.com/docs/guides/auth/custom-oauth-providers).
La première connexion peut créer un compte si les inscriptions sont ouvertes.
Pour garder un compte e-mail existant, se connecter d’abord avec ce compte,
puis choisir **Athlète → Connexion au jeu**.
Activer [l’association manuelle des identités](https://supabase.com/docs/guides/auth/auth-identity-linking)
dans Supabase pour ce parcours. Une association déjà utilisée par un autre
joueur ne doit pas être transférée.

Les connexions d’import de la fiche ne constituent aucune preuve d’identité.
Aucun import ni lecture des sorties au moment de se connecter. Les identités
de connexion et les autorisations de lecture ont des cycles de vie distincts.
Déconnecter un import ne supprime pas la méthode de connexion.

Configurer séparément les deux fournisseurs et autoriser leur rappel vers
`https://<référence>.supabase.co/auth/v1/callback`. Garder PKCE activé.
Autoriser les utilisateurs sans adresse e-mail (`email_optional`).
Les identités sociales sont validées par Supabase et rattachées à son
identifiant de compte. Ne jamais utiliser un pseudo ou des métadonnées
modifiables pour retrouver le propriétaire.

| Identifiant dans Supabase | Type | Configuration |
| --- | --- | --- |
| `custom:strava` | OAuth2 | Application [Strava](https://developers.strava.com/docs/authentication/) dédiée au login, domaine de rappel `<référence>.supabase.co`, scope `read`, autorisation `https://www.strava.com/oauth/authorize`, jetons `https://www.strava.com/oauth/token`, UserInfo `https://<référence>.supabase.co/functions/v1/strava-identity`. |
| `custom:coros` | OIDC | Client confidentiel enregistré pour le rappel Supabase auprès de l’[émetteur COROS Europe](https://mcpeu.coros.com/.well-known/openid-configuration), issuer `https://mcpeu.coros.com`, scope `openid`. Vérifier l’émission effective d’un ID token signé avec un `sub` stable. |

Stocker les secrets OAuth uniquement dans les paramètres des fournisseurs
Supabase. Le client public COROS créé pour l’import dans le navigateur
ne convient pas. Valider le client confidentiel avec COROS avant activation.
Ne pas changer d’émetteur pour un identifiant de fournisseur déjà utilisé.

Déployer la nouvelle fonction avec
`supabase functions deploy strava-identity --project-ref <référence> --no-verify-jwt`.
Cette exception concerne uniquement cet adaptateur UserInfo. Il reçoit un
jeton Strava avant que le joueur ait une session Supabase. Il consulte
[l’athlète authentifié](https://developers.strava.com/docs/reference/#api-Athletes-getLoggedInAthlete)
et renvoie uniquement son identifiant sous forme de `sub`. Les fonctions
d’import `strava` et `coros` conservent leur vérification JWT.

Avant ouverture, tester avec chaque service sur un projet de test la création,
la reconnexion, le refus, la reprise d’une invitation et l’association à un
compte e-mail. Vérifier que le même identifiant de compte est conservé après
association et que les activités restent inaccessibles sans autorisation
d’import distincte.

## 4. Authentication → Email Templates → Confirm signup et Magic Link

Configurer les deux modèles avec le même lien. Adapter le libellé selon le message.
À l’ouverture du lien, `access.js` appelle `verifyOtp` et retire les paramètres
de l’adresse. Exemple de modèle de connexion

```html
<h2>Votre lien de connexion Pyrénées 3D</h2>
<p><a href="{{ .RedirectTo }}?token_hash={{ .TokenHash }}&type=email">Se connecter</a></p>
<p>Ce lien est valable 1 heure et ne sert qu’une fois. Si vous n’êtes pas à l’origine de cette demande, ignorez ce message.</p>
```

`{{ .RedirectTo }}` est l’`emailRedirectTo` envoyé par la page (déjà terminé
par `/`). Un lien laissé au modèle par défaut (fragment
`#access_token=…&refresh_token=…`) est aussi accepté (`setSession`), mais le
modèle ci-dessus résiste mieux aux scanners de messagerie qui ouvrent les
liens : rien n’est consommé tant que la page n’a pas appelé `verifyOtp`.

## 5. Envoi des e-mails

Configurer un SMTP personnalisé dans Authentication → Emails → SMTP Settings pour
envoyer les liens aux joueurs. Vérifier les quotas, la durée de validité annoncée
et le retour vers chaque origine autorisée avec une adresse de test.

## 6. Migration à appliquer : heures des points des traces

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

## 7. Droits sur les données

La table `public.tracks` reste réservée au propriétaire de chaque trace.
La migration `20261216110000_members_only.sql` rend le bucket `photos` privé,
révoque les droits sur l’ancien album et retire ses politiques de stockage.
Elle conserve les fichiers et les lignes existants. Vérifier que les anciennes URL
publiques ne donnent plus accès aux objets.

## 8. Realtime

Désactiver **Allow public access** dans Realtime. La migration retire les deux
politiques anonymes du canal `monde-maladeta`. Tester avec deux comptes confirmés
et vérifier qu’une connexion sans session est refusée.

### Pseudo et avatar de compétition

La fiche Athlète enregistre le pseudo et l’identifiant d’avatar dans
`user_metadata.pyrenees3d_bib` du compte Supabase Auth. Ces deux valeurs
servent uniquement à l’affichage. Elles ne donnent aucun droit d’accès.
La connexion vérifiée récupère le choix du compte. En son absence, elle
reprend une identité locale existante pour le même compte. Un pseudo
effacé volontairement reste vide dans les métadonnées, même en présence
d’une ancienne copie. Sans pseudo personnalisé, le jeu calcule un nom
stable à partir de l’identifiant du compte, sans utiliser l’adresse e-mail
ni modifier le compte. En cas de doublon, le numéro du pseudo automatique
change uniquement pour le dossard de cette compétition.
Le jeu relit les métadonnées à l’ouverture de la fiche et de la compétition.
Le dossard conserve le choix fait à l’inscription.

## 9. Profil coureur (US-25) : table `profil_physio`, consentement santé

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
