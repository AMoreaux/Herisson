# Ajuster son profil avec COROS

Sur ordinateur ou mobile, ouvrez **Athlète → Mes services → COROS**.

Pour ouvrir la même fiche avec Strava et COROS, choisissez **Associer à mon compte** sous le second service. Cette [association](supabase-auth.md) reste indépendante de l’accès aux activités.

Pour une [compétition Réaliste](competition-aneto.md#reprendre-ses-entraînements), liez le service au compte puis lancez la vérification depuis l’inscription. Les notes calculées sont confirmées ensemble pour ce dossard. La fiche athlète reste inchangée.

## Import dans la fiche athlète

Après une connexion au jeu avec COROS, le jeu peut réutiliser l’autorisation une seule fois dans le même onglet pendant 15 minutes, pour le préremplissage ou pour **Importer mes sorties**. L’import permet de vérifier les valeurs avant d’enregistrer la fiche. Une fois ce délai passé ou après rechargement, l’import ponctuel redemande une autorisation.

- Pour actualiser la fiche en un clic, connectez-vous à Pyrénées 3D, puis choisissez **Connecter et mémoriser**. Autorisez l’accès dans la fenêtre COROS. Vérifiez le brouillon et enregistrez la fiche dans votre compte avec votre accord.
- Pour une lecture ponctuelle, choisissez **Importer une fois**. Cette option ne conserve aucun jeton COROS.

Après chaque connexion via COROS ou Strava, le jeu préremplit automatiquement la première fiche **Athlète** si elle est vierge et que les accès sont déjà autorisés. COROS fournit en priorité les mesures et les aptitudes. Si la FC maximale manque, le jeu utilise l’âge importé pour en proposer une estimation. Si les activités Strava sont déjà autorisées, elles complètent les champs disponibles et le pic observé remplace cette estimation dans le brouillon. Une lecture partielle demande une vérification.

Les logos indiquent la provenance des valeurs. Le jeu garde la provenance d’un import ponctuel pendant la session. Pour les accès mémorisés, les champs choisis sont conservés avec la fiche du compte. Le préremplissage ne coche jamais la case de stockage des données de santé.

La FC maximale configurée et les bornes des zones ne figurent pas dans les données documentées de COROS MCP. Reportez la FC max depuis **Profil › Zone de FC** dans **FC maximale**. Le pic observé sur plusieurs sorties reste indicatif. Il ne remplace jamais la FC maximale, même pour les connexions qui le synchronisaient auparavant. Si un ancien import avait remplacé votre maximum, corrigez-le une fois.

## Zones de fréquence cardiaque

Dans **Athlète**, saisissez votre FC maximale et choisissez le mode de votre montre à côté de la frise **Zones cardiaques**.

- **Réserve** conserve le calcul habituel de Pyrénées 3D. Le seuil peut déplacer la limite entre Z3 et Z4.
- **% FC max** reprend les tranches de 10 % du maximum. Avec 195 bpm, la récupération se termine à 97 bpm et Z1 à Z5 commencent à 98, 118, 138, 157 et 177 bpm.
- **Personnalisées** permet de saisir les cinq débuts de zone en bpm si les limites de la montre diffèrent.

Le mode et les bornes personnalisées sont conservés dans le navigateur, séparément pour chaque compte. Ils déterminent la zone affichée en course et le temps par zone des nouvelles sorties. L’effort reste exprimé en pourcentage de la réserve cardiaque. Changer les bornes ne modifie pas le seuil physiologique du coureur.

## Actualisation

**Actualiser ma fiche** relit COROS et enregistre uniquement les changements des champs sélectionnés. Leur liste et la date de dernière lecture figurent sous le bouton COROS. Le nouveau profil est repris par le simulateur. Aucune actualisation en arrière-plan.

**Choisir les champs** ouvre le comparatif pour modifier la sélection. Une correction manuelle enregistrée retire le champ de la prochaine actualisation. Un brouillon modifié ou une réponse partielle demande une vérification avant enregistrement. Si un autre appareil a modifié la fiche, rechargez la page pour reprendre la dernière version.

**Dissocier les activités** efface les jetons détenus par Pyrénées 3D et conserve la fiche. Une nouvelle connexion propose de compléter les champs vides. Retirer le consentement au stockage de la fiche supprime aussi la connexion lors de la suppression du profil en ligne. Se déconnecter du compte Pyrénées 3D ferme la session sur cet appareil, sans supprimer la liaison COROS du compte.

## Origine des valeurs

Les données du profil et de la forme physique fournissent le poids en kg, l’âge, la VO₂max estimée et la FC au seuil en bpm si elle est renseignée, sinon l’allure au seuil en min/km. La FC de repos est la médiane arrondie des jours valides sur 14 jours.

Le simulateur demande jusqu’à 40 sorties de course en extérieur ou de trail sur les 90 derniers jours. Il écarte les doublons et les durées hors de la plage de 10 minutes à 48 heures. Six sorties au plus, en priorité les trails, servent à examiner les tours. Seul le premier groupe de tours non vide de chaque activité est utilisé.

| Proposition facultative | Calcul |
| --- | --- |
| Pic observé (informatif) | Deuxième pic le plus élevé parmi les pics par sortie, afin d’écarter un pic isolé. Peut sous-estimer la FC maximale réelle. |
| Endurance longue durée | Médiane des trois sorties les plus longues. Repères de 45, 90, 150 et 240 minutes. |
| Montée | Médiane des meilleures vitesses verticales par sortie. Repères de 400, 600, 800 et 1 050 m/h. |
| Descente | Même méthode avec des repères de 550, 850, 1 200 et 1 550 m/h. |

Chaque direction exige au moins trois sorties avec un tour de 5 à 120 minutes, un dénivelé net d’au moins 60 m dans cette direction et une vitesse verticale au plus égale à 3 000 m/h. Le relief, les pauses, les conditions et le choix d’allure influencent les résultats. Les autres aptitudes restent manuelles.

### Calcul des aptitudes sur 100

COROS et Strava utilisent le même calcul. Les quatre anciens seuils se trouvent à mi-chemin entre les cinq notes historiques, soit à 12,5, 37,5, 62,5 et 87,5 points. Le simulateur interpole entre ces repères, prolonge la première et la dernière pente jusqu’à 0 et 100 puis arrondit à l’entier le plus proche. Une montée médiane à 799 m/h donne 62/100, à 800 m/h 63/100 et à 900 m/h 73/100.

Ces scores sont des estimations de jeu. Un écart d’un point peut venir de la mesure. L’aperçu indique les vitesses ou la durée utilisées pour que vous puissiez juger le résultat. Utilisez **Actualiser ma fiche** pour recalculer les champs synchronisés. Une correction manuelle enregistrée dans **Aptitudes trail** reste prioritaire.

## Accès et conservation

Le navigateur utilise [COROS MCP](https://github.com/coroslab/COROS-MCP), OAuth avec PKCE S256 et un état aléatoire par tentative. Le retour se fait sur `coros-return.html` à la racine du site. L’identifiant public d’enregistrement est distinct pour chaque mode, origine et région.

L’import ponctuel lit directement COROS. Pour la connexion mémorisée, le navigateur demande aussi `offline_access` et transmet le code à la fonction Supabase `coros`. La fonction vérifie la session auprès de Supabase Auth et choisit le compte d’après cette session. Elle échange le code, chiffre les jetons en AES-256-GCM avec l’identifiant du compte et de la liaison comme données associées, puis renouvelle les jetons à la demande. Les navigateurs n’ont aucun accès direct à la table `coros_connections`. Un verrou temporaire protège les renouvellements simultanés.

Les deux modes utilisent les mêmes [lectures COROS](https://github.com/coroslab/COROS-MCP/blob/main/docs/en/tools.md) et les mêmes calculs. La fonction renvoie les valeurs proposées, sans les activités brutes ni les jetons. Les valeurs choisies suivent les [règles de stockage de la fiche](supabase-auth.md). La colonne `profil_physio.coros_sync` contient uniquement l’identifiant de liaison et les noms de champs. Cet import standard ne lit aucun tracé GPS.

La [calibration individuelle](calibration.md) facultative demande un accord distinct pour lire les FIT avec FC et GPS, rapprocher les portions des sentiers et demander la météo par zone arrondie. Elle peut utiliser un an d’historique.

## Mise en service sur un projet Supabase

1. Vérifier la présence de la table `profil_physio` et des migrations `20261215190000_aptitudes_trail.sql` et `20261216190000_aptitudes_precision.sql` pour enregistrer les aptitudes sur plusieurs appareils. Appliquer `supabase/migrations/20261215210000_coros.sql`.
2. Créer une seule fois le [secret de fonction Supabase](https://supabase.com/docs/guides/functions/secrets) `COROS_TOKEN_KEY` avec 32 octets aléatoires encodés en base64, par exemple avec `openssl rand -base64 32`. Ne jamais exposer cette clé dans le navigateur ou dans Git. La conserver pour les prochains déploiements. Son remplacement exige de rechiffrer les liaisons existantes ou de les déconnecter.
3. Par défaut, la fonction accepte uniquement `https://pyrenees-3d.vercel.app`. Pour un environnement de test, configurer `COROS_ORIGINS` dans le projet de test avec les origines exactes autorisées, séparées par une virgule, sans barre finale. Le serveur lit aussi `SUPABASE_URL` et `SUPABASE_SERVICE_ROLE_KEY` dans l’environnement de la fonction.
4. Déployer depuis la racine avec `supabase functions deploy coros --project-ref <référence-du-projet>`, avec la [vérification JWT](https://supabase.com/docs/guides/functions/auth) activée. Déployer ensuite le site via le processus habituel. La distribution statique contient seulement le module de calcul partagé, jamais le code de la fonction serveur.
5. Avec un compte de test, vérifier la connexion, la sauvegarde, l’actualisation après rechargement et la déconnexion. Une autorisation expirée demande une nouvelle connexion. En cas d’indisponibilité du service, l’import ponctuel reste accessible.

Tests hors ligne depuis la racine

```sh
node --test crates/pyren3d-viewer/coros*.test.mjs
deno check supabase/functions/coros/index.ts
deno lint supabase/functions
```

La fiche atténue les estimations d’endurance fondées sur la seule durée en
gardant 30 % de l’écart à 50. Pour analyser la dérive de rendement, la baisse
de FC et la charge récente, voir [Analyse approfondie et forme du jour](calibration.md#analyse-approfondie-et-forme-du-jour).
