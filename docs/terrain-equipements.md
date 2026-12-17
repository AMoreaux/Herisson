# Terrain, équipement et performance en compétition

Le [catalogue](../crates/pyren3d-viewer/donnees/catalogue-equipements.v1.json) du 17 décembre 2026 contient 69 références. Chaque fiche indique sa source et sa variante. Les masses, dimensions et valeurs nutritionnelles viennent des fiches produit. Les coefficients ci-dessous sont des hypothèses de simulation. Les études motivent le choix des variables sans valider le classement des marques. Deux produits de caractéristiques équivalentes peuvent donner le même temps.

## Du tracé au pas de simulation

Le serveur échantillonne les coordonnées du parcours au mètre, conserve les altitudes et cotations historiques de l'Aneto et de Paderna et envoie le profil au moteur Rust. Le moteur consulte une grille de 5 m précalculée à partir des tuiles de relief du massif et des zones OpenStreetMap. Les mêmes règles qu'en solo déterminent le rocher, les éboulis, les glaciers et les névés. L'angle local du terrain est distinct de la pente dans l'axe du sentier. La résolution des données d'origine limite la précision de la grille.

Le contrôle au départ utilise la météo initiale. En course, le moteur réévalue le passage avec les conditions simulées. Les crampons modifient la marche selon leur masse, la surface et l'angle. Le piolet peut être indispensable et occupe les mains. Les limites de franchissement restent prioritaires sur l'adhérence des chaussures. Un blocage interrompt la compétition et indique le motif au coureur. Un ancien plan dépourvu de sélecteur de matériel reçoit sur parcours hivernal le kit standard avec sa masse et ses temps de manipulation. Un sac explicitement choisi reste tel quel.

Les deux fixations [Makalu 12](https://support.decathlon.fr/crampons-makalu-semi-automatiques-automatiques) reçoivent l'usage de simulation « pente raide » en raison de la mention d'alpinisme technique. Le [piolet Ocelot](https://support.decathlon.fr/piolet-ocelot-hyperlight) est prévu pour une faible inclinaison. Le test serveur vérifie les deux variantes Makalu avec un Gully, puis le refus avec un Ocelot sur l'Aneto froid. Ce classement ne vérifie pas la compatibilité physique des fixations et des chaussures. Les anciennes copies du sac conservent leurs usages jusqu'à nouvelle sélection dans le catalogue.

Pour reconstruire la grille avec les tuiles officielles présentes, exécuter `cargo run --example race_ground` à la racine après modification de l'atlas, des zones ou du relief. Le fichier `server/race-ground.bin` est intégré au binaire à la compilation. Le modèle ne connaît ni l'enneigement réel du jour ni la sécurité d'un itinéraire.

## Quels effets produit le matériel ?

| Famille | Donnée exploitée et effet | Limite |
|---|---|---|
| Bâtons | Masse, longueur et taille facultative du coureur modulent le transfert de charge vers les bras. La pente et la fatigue des bras modifient l'aide. | Longueur cible en cm égale à 0,68 fois la taille, corrigée de ±5 cm selon la pente. Réduction de l'aide limitée à 25 %, nulle si la taille est inconnue. [Étude en forte montée](https://pubmed.ncbi.nlm.nih.gov/31020400/) |
| Chaussures | La masse de la paire intervient dans le coût de course, avec une référence implicite de 280 g par pied. Relief de semelle et protection interviennent selon le sol. La hauteur à l'avant-pied module la fatigue excentrique en descente. | Le relief ne mesure pas la friction et la hauteur ne mesure pas l'amortissement. [Masse](https://pubmed.ncbi.nlm.nih.gov/33071828/), [construction](https://pubmed.ncbi.nlm.nih.gov/32132824/) |
| Gilet | Masse vide sans compter les flasques une seconde fois. Au-delà de 80 % du volume, le coût de ballottement augmente surtout en descente technique. | Volume du contenu estimé à 1,6 L/kg. Aucune exclusion fondée sur cette approximation. [Course chargée](https://pubmed.ncbi.nlm.nih.gov/29722253/) |
| Vêtements | La masse est transportée même au sac. Seules les couches portées contribuent au bilan thermique. Vent, pluie, séchage et propriétés textiles modifient l'isolation effective. | Isolation indicative par type, sans mesure individuelle en laboratoire. [Vent et mouvement](https://pubmed.ncbi.nlm.nih.gov/25597033/), [textiles humides](https://pubmed.ncbi.nlm.nih.gov/37960939/) |
| Contenants | Masse à vide, capacité, eau restante et temps de remplissage. Pour les filtres BeFree, le débit maximal de [2 L/min](https://www.katadyngroup.com/Downloads/katadyn/factsheets/filters/8019946_BeFree%200.6L_en.pdf) s'ajoute à la manipulation lors du filtrage. | Le débit nominal peut varier en réalité. Le jeu ne teste pas la potabilité. |

Exemples de valeurs fabricant pour une chaussure ou un gilet vide, selon la variante retenue dans le catalogue. La [Pulsar 4](https://www.salomon.com/fr-fr/product/s-lab-pulsar-4-li8091) pèse 250 g pour 3,5 mm de relief et la [Speedcross 6](https://www.salomon.com/fr-fr/product/speedcross-6-lg9212/L49225100) 298 g pour 5 mm. Les [ADV Skin 5](https://www.salomon.com/fr-fr/product/adv-skin-5-lc13270/LC2464900) et [ADV Skin 12](https://www.salomon.com/fr-fr/product/adv-skin-12-lc13267/LC2854400) pèsent respectivement 203 et 247 g hors accessoires.

### Thermique

Un coupe-vent réduit de 35 % la part de vitesse d'air au-dessus de 0,4 m/s pour l'isolation. La traînée aérodynamique conserve le vent initial. La couche humide sèche progressivement. Le seuil chaud dépend de l'isolation neutre requise avec un plancher de 0,20 à 0,15 clo entre 10 et 20 °C. Après stabilisation, la charge de chaleur vestimentaire varie avec l'excédent d'isolation divisé par 0,35 clo, pondéré par la résistance de la couche et borné entre 0 et 1. Le froid prolongé peut réduire la foulée jusqu'à 5 % en plus de la réponse immédiate. Voir [thermique.rs](../crates/pyren3d-terrain/src/physio/thermique.rs) et [performance.rs](../crates/pyren3d-terrain/src/physio/performance.rs).

### Aliments, boissons et caféine

Une poudre réserve son volume de dilution dans l'eau disponible. Les gorgées apportent la fraction correspondante de glucides et d'électrolytes. Le stock est commun aux flasques. Le gobelet du ravitaillement reste indépendant. Si la composition est connue, les plafonds simulés de glucose et fructose se partagent le plafond total de 90 g/h, avec au plus 60 g/h pour le glucose et 40,5 g/h pour le fructose. Sans ratio connu, le plafond de la famille reste applicable. [Revue des mélanges](https://pubmed.ncbi.nlm.nih.gov/26373645/)

Le sodium est crédité quand la quantité est documentée. La conversion du sel en sodium divise sa masse par 2,5, soit 124 mg pour 0,31 g de sel sur la [barre CLIF](https://eu.clifbar.com/en/products/clif-bar-chocolate-chip/) et 4 mg pour 0,01 g sur le [gel SiS](https://www.scienceinsport.com/catalog/product/view/id/479/category/174/). Une valeur inconnue reste sans crédit. Le bilan ne mesure pas la natrémie.

Le [Gel 100 Caf 100](https://www.maurten.com/products/ca/gel-100-caf-100-box) contient 25 g de glucides et 100 mg de caféine. L'automatisme ne le sélectionne pas spontanément. Le moteur fait entrer la caféine au rythme de l'absorption des glucides puis applique une [demi-vie indicative](https://pubmed.ncbi.nlm.nih.gov/3741730/) de 5 h. La contribution à la foulée plafonne à 1,2 % et retombe à zéro aux fortes doses. Cette simplification inspirée des [essais d'endurance](https://pubmed.ncbi.nlm.nih.gov/30170953/) ne modélise ni la tolérance individuelle ni la toxicité et ne constitue aucune recommandation de consommation.

## Vérification et limites

Sur l'Aneto simulé par temps froid, profil par défaut de 70 kg, VO₂max 50, intensité de 65 %, une flasque de 500 ml et une prise d'eau au km 1, sans alimentation ni remplissage, le sac sans crampons bloque à 1 808 m de distance. Avec Irvis et Gully, le temps simulé est de 15 086 s. Avec en plus la veste Kiprun Run 900 dans le sac, il passe à 15 122 s et à 15 236 s si elle est enfilée au mètre 100. L'écart de 114 s inclut le geste. Il ne prédit pas un effet universel de cette veste.

Le [banc public](validation-trail.md) rejoué par `python3 -B scripts/validation/score.py` donne les erreurs d'arrivée brutes suivantes, avant et après le changement par rapport à `9391e85`. Les seuils de contrôle sont inchangés.

| Épreuve | Avant | Après |
|---|---:|---:|
| Western States 2024 | 5,55 % | 5,56 % |
| Western States 2025 | 8,12 % | 8,11 % |
| Western States 2026 | 8,37 % | 8,62 % |
| Hardrock 2026 | 2,00 % | 1,97 % |
| Western States 2021, contrôle | 4,76 % | 4,75 % |

Les écarts sont mixtes. Les courses qui ont servi aux réglages ne constituent pas une validation indépendante. Ces relectures ne disposent pas du sac détaillé de chaque concurrent et ne permettent pas d'attribuer un gain chronométrique réel à une référence.
