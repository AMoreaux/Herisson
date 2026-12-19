# Aventure · Première marche

Ce premier lot permet de partir de La Besurta, de choisir son effort et de reprendre une sortie sur le même navigateur. Il correspond aux scénarios A de la [spécification Aventure](https://github.com/AMoreaux/pyrenees-3d/blob/codex/spec-aventure-v1/docs/aventure-v1.md#découpage-et-recette). L’accès au jeu utilise le compte existant. La partie est locale et individuelle.

## Essayer la marche

1. Sur l’accueil, choisir **Aventure** puis viser le terrain sur la carte ou dans la vue Trail. Le GPS calcule un trajet sur les sentiers. S’il manque une liaison, un segment direct reste soumis aux contrôles de terrain.
2. Modifier l’intensité dans le bandeau. Observer la fréquence cardiaque, le dénivelé et la fatigue. Comparer deux pentes à intensité constante.
3. Mettre la partie en pause puis reprendre. Au clavier, utiliser Espace. Une direction au clavier ou au joystick reprend la main et annule le GPS. Échap annule la destination.
4. Retourner à l’accueil puis ouvrir **Contemplatif**. Les déplacements et les changements de vitesse dans ce mode restent indépendants. Choisir ensuite **Aventure** pour reprendre la marche.

## Ce que calcule le jeu

- Le [profil fictif](../crates/pyren3d-terrain/src/sortie/sim/aventure.rs) part à 40 de VO₂ max, sans équipement. Les valeurs de référence et l’intensité initiale de 65 % sont des réglages de jeu à tester. Le mode ignore le profil sportif et le sac enregistrés pour Course.
- Le [guidage](../crates/pyren3d-terrain/src/trail_mode/speed.rs) fournit la direction et la distance au prochain virage. Le [pilotage de Trail](../crates/pyren3d-viewer/src/app_trail.rs) applique la vitesse du simulateur, les contrôles de pente et de matériel aux deux modes de déplacement. Seuls les mètres parcourus alimentent le pas physiologique.
- Le temps d’effort avance à ×3,25. Quatre minutes actives donnent treize minutes simulées. L’heure du soleil et la météo suivent le temps réel du massif avec les données et le repli de la [météo existante](meteo.md). L’arrêt sur place laisse tourner la simulation. La pause et le passage en arrière-plan suspendent la marche. Le temps GPS affiché estime la durée réelle à l’intensité choisie, à partir des pentes du trajet.
- La [sauvegarde](../crates/pyren3d-viewer/src/app_adventure.rs) regroupe l’état du simulateur, la fraction de pas, les mètres en cours de validation, la position, les compteurs et les virages GPS restants. Elle intervient au départ, toutes les quinze secondes de jeu actif, à la sortie et lors du passage en arrière-plan. Elle utilise une clé de stockage local distincte pour chaque compte. Une ancienne copie illisible reste en place. Effacer les données du navigateur supprime la partie.

## Limites de ce lot

Le personnage conserve le modèle visuel de base. Si le simulateur constate un abandon, ce prototype replace le personnage en pause à La Besurta pour une nouvelle marche. Les boutiques, les gouttes, les services de refuge et les secours relèvent des lots suivants. Le changement d’appareil, la réouverture sans réseau, la présence d’autres joueurs et les cordées restent à développer. La [cible de dix joueurs](https://github.com/AMoreaux/pyrenees-3d/blob/codex/spec-aventure-v1/docs/aventure-livraison.md#test-de-charge) concerne le futur lot multijoueur.
