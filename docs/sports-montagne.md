# Alpinisme et parapente

Depuis l’accueil, choisis **Alpinisme** (`/#alpinisme`) ou **Parapente** (`/#parapente`). En Aventure, les mêmes exercices sont disponibles dès l’Hospice de France dans **Gardien → École de montagne**. Utilise la flèche de retour pour retrouver le gardien ou l’accueil. Pendant un vol, elle ouvre d’abord la pause.

Les parcours et les conditions sont fictifs. L’école fournit le matériel pour recommencer librement. Tes records sont enregistrés par compte et par parcours dans ce navigateur. Ils ne rapportent aucune récompense en Aventure. La [grimpe prise par prise](escalade.md) sur le Rocher de la prairie et le vol libre sur le massif gardent leurs propres règles.

Au refuge, l’horloge d’Aventure conserve son fonctionnement habituel. Si ta partie tourne, le temps continue de passer pendant l’exercice. Les durées affichées sur le parcours sont propres à l’entraînement.

## Alpinisme

Touche le nom du sommet pour choisir entre **Pic des Aiguilles**, **Crête du Levant** et **Pointe des Nuages**. La cordée part à 6 h. Tu as respectivement 4 h 25, 3 h 56 et 3 h 34 pour monter 605 m et revenir. Le temps de réflexion est libre.

- Compare les passages **A** et **B** sur la carte ou dans les fiches. Le jeu affiche la durée et l’énergie nécessaires avant que tu confirmes. Au clavier, choisis avec **A** ou **B**, puis valide avec **Entrée**.
- Surveille la prochaine évolution du ciel. La météo au départ du passage s’applique jusqu’à l’étape suivante. Les rafales pénalisent les arêtes exposées et la neige ralentit la progression sur neige ou glace.
- Changer d’équipement prend 3 min. L’allure soutenue coûte 4 points d’énergie supplémentaires. Ces effets sont déjà inclus dans les fiches. Deux pauses de 15 min permettent de récupérer jusqu’à 22 points chacune.
- Garde de l’énergie pour la descente. Reprendre le passage de la montée fait gagner 2 min. **Demi-tour** permet de se replier avant le sommet. Il faut guider la cordée jusqu’au refuge, même après un repli.

Seul un aller-retour par le sommet dans le délai peut améliorer ton temps.

## Parapente

**Le grand pré** permet de travailler le posé face au vent. **Les lacets** et **La traverse** ajoutent du vent latéral, des changements de cap et des cibles plus petites. Les trois parcours utilisent le [modèle de vol d’Aventure](../crates/pyren3d-terrain/src/paraglider.rs) sur une pente d’exercice.

1. Choisis **Décoller** et laisse la voile se gonfler. La course d’élan est automatique. Freiner à ce stade interrompt le décollage.
2. Vise les trois anneaux avec **Gauche** et **Droite** ou les flèches du clavier. Relâche pour redresser la voile. Les indications de direction tiennent compte de la dérive au vent.
3. Aligne-toi avec le centre de la cible. Quand le jeu indique de freiner, vers 1,5 m de hauteur, maintiens **Freiner**, **↓** ou **Espace** jusqu’au posé. **Échap** met le vol en pause.

Chaque anneau vaut 150 points. Un posé en douceur rapporte 250 points et la précision jusqu’à 300 de plus, pour un maximum de 1 000. Seuls les posés en douceur peuvent établir un record.

## Vérifier les deux modes

Après la [préparation locale](../AGENTS.md#lancer-en-local), lance ces commandes à la racine du dépôt.

```sh
cargo test --locked -p pyren3d-viewer --bin wing-school
node --test crates/pyren3d-viewer/{alpine,wing}.test.mjs
(cd crates/pyren3d-viewer && trunk build --release)
node scripts/test-sports.mjs
```

Le dernier test utilise Chromium via Playwright. La variable `CHROMIUM_PATH` permet de choisir un exécutable local. Le test ouvre les sports depuis l’accueil sur ordinateur et téléphone, joue un repli, un aller-retour et un vol, puis vérifie le retour au gardien avec une réponse de refuge simulée. Il ne nécessite ni compte ni partie sauvegardée.
