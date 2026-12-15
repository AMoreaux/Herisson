# Ajuster son profil avec COROS

Dans **Nouvelle course**, ouvrez **Créer mon profil** ou la fiche athlète, puis **COROS** et **Connecter COROS**. Autorisez la fenêtre de connexion et identifiez-vous auprès de COROS. Pour actualiser les données, relancez cet import ponctuel.

Comparez les valeurs proposées à celles du brouillon. Une valeur déjà renseignée reste décochée, y compris si vous venez de la modifier dans un autre onglet de la fiche. La FC maximale observée et les aptitudes doivent être choisies explicitement. **Appliquer** remplit le brouillon. **Enregistrer** valide les champs et met à jour le profil utilisé par le simulateur. En cas d’import incomplet, complétez les champs manquants dans **Physiologie**. Le bouton **Estimer** permet notamment d’estimer la FC maximale à partir de l’âge.

## Origine des valeurs

Les données du profil et de la forme physique fournissent le poids en kg, l’âge, la VO₂max estimée et l’allure au seuil en min/km. Choisir cette allure remplace un éventuel seuil cardiaque. La FC de repos est la médiane arrondie des jours valides sur 14 jours.

Le simulateur demande jusqu’à 40 sorties de course en extérieur ou de trail sur les 90 derniers jours. Il écarte les doublons et les durées hors de la plage de 10 minutes à 48 heures. Six sorties au plus, en priorité les trails, servent à examiner les tours. Seul le premier groupe de tours non vide de chaque activité est utilisé.

| Proposition facultative | Calcul |
| --- | --- |
| FC maximale observée | Deuxième pic le plus élevé parmi les pics par sortie, afin d’écarter un pic isolé. Peut sous-estimer la FC maximale réelle. |
| Endurance longue durée | Médiane des trois sorties les plus longues. Les niveaux 2 à 5 commencent à 45, 90, 150 et 240 minutes. |
| Montée | Médiane des meilleures vitesses verticales par sortie. Les niveaux 2 à 5 commencent à 400, 600, 800 et 1 050 m/h. |
| Descente | Même méthode avec des seuils de 550, 850, 1 200 et 1 550 m/h. |

Chaque direction exige au moins trois sorties avec un tour de 5 à 120 minutes, un dénivelé net d’au moins 60 m dans cette direction et une vitesse verticale au plus égale à 3 000 m/h. Les notes sur 5 sont des hypothèses de jeu propres à Pyrénées 3D. Le relief, les pauses, les conditions et le choix d’allure influencent les résultats. Les autres aptitudes restent manuelles.

## Accès et conservation

Le navigateur communique directement avec [COROS MCP](https://github.com/coroslab/COROS-MCP). Le client public utilise OAuth avec PKCE S256 et un état aléatoire par tentative. Le retour se fait sur `coros-return.html` à la racine du site, sur HTTPS ou en local sur 127.0.0.1. Trunk copie cette page avec les modules JavaScript. Aucune clé privée ni migration n’est nécessaire.

Le client limite ses appels aux [cinq lectures COROS](https://github.com/coroslab/COROS-MCP/blob/main/docs/en/tools.md) `queryUserInfo`, `queryFitnessAssessmentOverview`, `queryRestingHeartRate`, `querySportRecords` et `queryActivityLapData`. Le jeton et les sorties ne sont pas sauvegardés par l’application. Seul l’identifiant public de l’application est réutilisé pour la connexion. Fermer la fiche annule les requêtes en cours et efface l’aperçu.

Les valeurs retenues suivent les [règles de stockage et de consentement de la fiche](supabase-auth.md). Lors d’un enregistrement sur le compte après import, la colonne `source` vaut `coros`. Aucun parcours GPS n’est ajouté aux traces.

Pour tester les calculs, les réponses partielles et les restrictions du client sans montre ni compte, lancer `node --test crates/pyren3d-viewer/coros.test.mjs` depuis la racine.
