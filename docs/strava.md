# Relier Strava à la fiche athlète

Sur ordinateur ou mobile, ouvrez **Athlète → Mes services → Strava**. Connectez-vous avec votre compte Pyrénées 3D. Cliquez sur **Connecter Strava** et autorisez la lecture des activités dans la fenêtre Strava.

Pour ouvrir la même fiche avec COROS et Strava, choisissez **Associer à mon compte** sous le second service. Cette [association](supabase-auth.md) reste indépendante de l’accès aux activités.

Pour une [compétition Réaliste](competition-aneto.md#reprendre-ses-entraînements), liez le service au compte puis lancez la vérification depuis l’inscription. Les notes calculées sont confirmées ensemble pour ce dossard. La fiche athlète reste inchangée.

## Import dans la fiche athlète

La lecture des activités Strava demande une autorisation distincte de la connexion au jeu. Si cet accès existe déjà, le jeu préremplit automatiquement la première fiche **Athlète** encore vierge après chaque connexion via Strava ou COROS. Les mesures de COROS passent en premier. Strava complète le brouillon avec les données manquantes et peut remplacer l’estimation de FC maximale par âge avec le pic observé. La fiche reste modifiable avant enregistrement.

Le comparatif met en avant les écarts à partir de 5 points sur 100 pour les aptitudes, 3 bpm pour la fréquence cardiaque, 5 secondes par kilomètre pour l’allure, 1 kg, 1 an ou 1 unité de VO₂max. Ces seuils servent uniquement à alléger l’affichage. **Voir toutes les valeurs** permet de vérifier les autres propositions. En cas d’écart, la valeur existante reste sélectionnée par défaut. Les champs complétés portent le logo de leur source.

**Actualiser ma fiche** reprend les champs choisis sur demande. Une réponse partielle ou un brouillon modifié impose une vérification. La dernière source sélectionnée pour un champ remplace l’autre, même si les deux valeurs sont égales. Par exemple, gardez la VO₂max de COROS et utilisez Strava pour la montée. Une modification manuelle enregistrée retire le champ de l’actualisation.

## Données utilisées

La fonction lit jusqu’à trois pages de 100 activités sur les 90 derniers jours pour en retenir au plus 40. Elle garde les courses et trails extérieurs de 10 min à 48 h de temps en mouvement. Elle écarte doublons, saisies manuelles et activités privées. Chaque activité compte une seule fois par indicateur.

| Proposition | Calcul du simulateur |
| --- | --- |
| FC maximale observée | Deuxième pic le plus élevé parmi les courses avec mesure valide. Cette valeur peut sous-estimer la FC maximale réelle. |
| Endurance longue durée | Médiane des trois plus longs temps en mouvement. |
| Montée et descente | Parmi les six sorties au plus fort dénivelé positif, médiane des meilleures vitesses verticales de chaque sortie. Trois sorties exploitables au minimum par direction. |

Les fenêtres glissantes de 5, 10 et 15 min exigent 60 m de dénivelé net, au plus 3 000 m/h et aucun trou de mesure de plus de 30 secondes. Les [repères de calcul](coros.md#calcul-des-aptitudes-sur-100) sont communs aux deux imports. Poids, VO₂max et FC de repos restent manuels ou fournis par COROS.

## Accès et déconnexion

L’[autorisation Strava](https://developers.strava.com/docs/authentication/) demande uniquement `activity:read`. Le serveur traite temporairement les [résumés et séries temps et altitude](https://developers.strava.com/docs/reference/). Il ne conserve ni activité brute ni trajet. Aucune publication vers Strava. Pour la lecture standard, seuls les résultats agrégés sont renvoyés au navigateur. La [calibration individuelle](calibration.md) facultative analyse aussi la distance, le mouvement, la FC et le GPS sur un an au maximum. Avec un accord distinct, elle renvoie des résumés datés par portion, avec une position pour le terrain et la météo. Les jetons sont chiffrés en AES-256-GCM et liés au compte, au fournisseur et à l’autorisation. La sélection des champs et un identifiant de liaison sont enregistrés avec la fiche. Aucune tâche de fond.

**Dissocier les activités** demande la révocation à Strava puis supprime les jetons détenus par le simulateur. La fiche reste disponible. Si la révocation échoue, réessayez. Retirer le consentement au stockage de la fiche supprime le profil en ligne et les deux connexions en base. Dans ce dernier cas, vous pouvez aussi révoquer l’accès depuis [Mes applications Strava](https://www.strava.com/settings/apps).

## Mise en service

1. Vérifier la table `profil_physio` et les migrations des aptitudes et de [COROS](coros.md). Appliquer `supabase/migrations/20261215220000_strava.sql`.
2. Dans [les paramètres API Strava](https://www.strava.com/settings/api), utiliser le domaine de rappel `pyrenees-3d.vercel.app`. La page de retour est `https://pyrenees-3d.vercel.app/strava-return.html`.
3. Définir les secrets de fonctions Supabase `STRAVA_CLIENT_ID` et `STRAVA_CLIENT_SECRET` de l’application. Créer une seule fois `STRAVA_TOKEN_KEY` avec 32 octets aléatoires encodés en base64, distincte de `COROS_TOKEN_KEY`. Conserver cette clé pour les redéploiements. Ne jamais placer ces secrets dans Git ou le site statique. Seul l’identifiant public de l’application est transmis au navigateur.
4. Déployer la fonction avec `supabase functions deploy strava --project-ref <référence>` en gardant la vérification JWT. Par défaut, seule l’origine de production est acceptée. Réserver `STRAVA_ORIGINS` à une liste d’origines exactes séparées par une virgule sur un projet de test.
5. Contrôler le refus de permission, la comparaison, la sauvegarde, le rechargement, l’actualisation puis la déconnexion avec un compte de test autorisé par Strava.

Les tests hors ligne utilisent `node --test crates/pyren3d-viewer/*.test.mjs`, `deno check supabase/functions/strava/index.ts` et `deno lint supabase/functions`.

La fiche atténue les estimations d’endurance fondées sur la seule durée en
gardant 30 % de l’écart à 50. Pour analyser la dérive de rendement, la baisse
de FC et la charge récente, voir [Analyse approfondie et forme du jour](calibration.md#analyse-approfondie-et-forme-du-jour).
