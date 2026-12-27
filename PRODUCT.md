# Hérisson, explorer et simuler le trail dans la Maladeta

Hérisson est le nom visible du jeu. Le hérisson sur fond orange permet de reconnaître le jeu dans les menus et sur l’écran d’accueil du téléphone. Le logo complet apparaît pendant la vérification de session, sur le site et dans l’application installée. Les nouveaux clients COROS et les exports GPX utilisent aussi ce nom. Les anciens fichiers simulés restent reconnus. Cette synthèse décrit l’expérience implémentée. Elle permet de discuter d’une évolution à partir de ce qu’un joueur peut déjà faire.

## Sept façons de jouer

### Modes de jeu

- **Commencer une aventure.** Le joueur part sans équipement sur le parking de l’Hospice de France, débloque son matériel par des succès et achète ses consommables en gouttes de sueur. Il remplit son passeport, progresse au fil des expéditions et peut rejoindre une cordée avec un compte connecté. Voir [le premier achat et les conditions du jeu](docs/aventure-marche.md).
- **Courir ensemble.** Un joueur connecté peut rejoindre une compétition, prendre des décisions en course, retrouver son dossard sur un autre appareil et consulter le classement. Les spectateurs peuvent suivre la course. Le replay dépend des traces disponibles. Voir [les compétitions](docs/competition-aneto.md).
- **Regarder un récit.** [Parenthèses](docs/decouverte.md) propose des voyages guidés dans le massif.

### Disciplines

- **Préparer une sortie en solo.** En Trail, le joueur choisit un itinéraire, règle les conditions, adapte son profil et prépare son sac. Il compare des prévisions, lance la simulation puis examine son bilan. L’intérêt est de comprendre comment ses décisions influencent l’effort au fil du parcours. Voir [la préparation](docs/preparation-course.md) et [la sortie](docs/sortie.md).
- **Gravir une grande paroi.** Dans le [mode Escalade](docs/escalade.md), découvre trois sections scannées à Zirbenwald ou tente une voie de jeu de 868 m sur le relevé LiDAR d’El Capitan. Sur David, tourne à 360° autour du grimpeur articulé et teste la charge sur une prise avant de relâcher. Examine le profil, prépare ton sac et anticipe tes bivouacs. Dézoome jusqu’à la vue drone ou la carte du massif, puis touche le tracé pour examiner la roche. Touche une main ou un pied pour le lâcher. Le corps peut pivoter et prendre du ballant. Décale ton bassin ou saisis une prise à temps pour freiner le mouvement. Consulte les [efforts calculés](docs/escalade-biomecanique.md), pose tes points et fixe la corde. En cas de chute, la corde freine ta descente. Balance-toi sous la dernière dégaine pour retrouver une prise. Trois falaises fictives et les cinq voies de 11 m de l’école restent accessibles, dont la voie d’initiation en Aventure solo.
- **Guider une cordée.** En [Alpinisme](docs/sports-montagne.md#alpinisme), le joueur choisit ses passages et son rythme selon la météo et la fatigue. Après le sommet, il doit ramener les trois alpinistes au refuge à temps.
- **Survoler la Maladeta.** En [Parapente](docs/sports-montagne.md#parapente), le joueur choisit un point sur la carte ou l’un des trois départs conseillés. Il peut partir au lever ou au coucher du soleil si la pente, la lumière et le vent le permettent. Le vol est libre, sans score. Le variomètre aide à repérer les ascendances et la boussole indique le pré proposé sur les départs conseillés. L’aide donne aussi accès à un [exercice de précision](docs/sports-montagne.md#exercice-de-précision).

## Repères pour concevoir une évolution

| Question à se poser | Exemple observable |
| --- | --- |
| Le joueur peut-il comprendre les conséquences de son choix ? | Comparer un départ prudent et un [départ rapide](docs/depart-rapide.md) sur le même tracé, puis expliquer l’écart au bilan. |
| Que se passe-t-il sans données personnelles ? | Conserver l’accès libre à la vallée. Distinguer une [importation COROS ponctuelle](docs/coros.md) de l’autorisation de synchroniser les données. |
| Le résultat reste-t-il interprétable ? | Indiquer ce qui vient du terrain, du profil ou d’une hypothèse. Documenter les limites avec les [résultats de validation](docs/validation-trail.md). |
| Le jeu reste-t-il cohérent entre appareils ? | En compétition, vérifier la reprise du même coureur et le temps de course commun après reconnexion. |

## Ce qu’on peut promettre

Le périmètre géographique actuel se concentre sur le massif de la Maladeta. Le relief provient de mesures. Les [arbres](docs/vegetation.md) suivent les sommets de couronnes détectés par LiDAR ou estimés par satellite. Le jeu estime la largeur des couronnes à partir du LiDAR et répartit les essences selon les cartes de peuplements forestiers. L’essence de chaque arbre et sa silhouette restent des approximations. Les temps, la fatigue et les incidents sont simulés. Le parcours du jour et les prévisions du jeu ne permettent pas d’évaluer la sécurité d’une vraie sortie. L’[export GPX du fantôme](docs/fantome.md) doit rester identifiable comme simulation.

Dans Réglages, « Style visuel » permet de choisir immédiatement entre Illustré, Diorama et Réaliste, indépendamment de la qualité graphique. Le même choix est accessible dans les réglages graphiques des Parenthèses. Diorama accentue les facettes, les contrastes chauds et froids et les silhouettes lointaines. Le navigateur mémorise le style choisi. Illustré reste le style par défaut.

Réaliste affiche les [photos aériennes espagnoles](docs/pnoa.md) et [françaises](docs/ign-france.md) sur le relief du jeu. Le soleil, les ombres, la brume et la neige simulée évoluent avec la scène. Les photos ont été prises à des dates différentes et peuvent conserver des ombres. Sur les parois proches, le moteur ajoute du grain à la roche pour limiter l’étirement des images. Sans réseau, le relief reste visible. Seul Réaliste demande les photos aux services cartographiques. Le choix du style conserve la caméra, le parcours et la simulation. Près du sol, les [détails du relief](docs/massif.md#jouer-dans-le-moteur-webgpu) se règlent séparément en Standard, Ultra ou Cinématique. Avec le paquet complet, le LiDAR affine le terrain à mesure des déplacements dans tout le massif. Le téléphone charge des dalles allégées. Sans ce paquet, la couverture reste limitée au parcours de La Besurta à La Renclusa. Le relief régional prend le relais en cas de donnée manquante. Les pierres supplémentaires sont décoratives.

En Parapente et en [Marche et vol](docs/aventure-marche.md#marche-et-vol-en-parapente), la 3D passe automatiquement en style **Réaliste** pendant le vol, y compris sur téléphone. Le jeu rétablit ensuite le style choisi. La boussole ouvre une carte orientée au nord. Si la 3D est indisponible, cette carte reste affichée sous les instruments de vol. Le pilote garde la même physique et les mêmes conditions de vent.

Sur ordinateur, dans **Réglages**, choisissez **Réaliste**, puis **Cinématique** sous **Au sol**. Cochez **Vue immersive** pour masquer les lignes des sentiers, les traces importées et les repères dans le paysage. Le guidage GPS reste visible. La carte, le choix d’un itinéraire et les courses gardent leurs indications. Décochez la case pour retrouver les calques choisis. Le navigateur mémorise ce réglage. Le paramètre `immersion=1` ou `immersion=0` permet un essai à l’ouverture sans modifier la préférence enregistrée.

En descente, la caméra de suivi en Trail libre amortit les petits à-coups verticaux sans retarder les changements de direction. Cet amortissement cesse pendant la manipulation de la caméra et lorsque la réduction des animations est activée.

En Aventure solo, ouvrez le studio avec **P**, puis **Rejeu**. Le [mode réalisateur](docs/aventure-marche.md#mode-réalisateur) permet de choisir un plan, de faire défiler le soleil du lever au coucher et, sur les navigateurs compatibles, de télécharger jusqu’à 30 secondes de vidéo sans son ni menus.

De jour, au-delà de 350 m de la caméra, Diorama regroupe les triangles des pentes régulières en conservant les pics locaux et les bords des tuiles. Les prairies forment de grands aplats jaune-vert. Les conifères ont une silhouette plus large et s’espacent au-delà de 18 m pour dégager les vues sur le relief. Les zones de grimpe affinées, les collisions et les ombres gardent le relief d’origine. La transition entre maillages peut se voir en mouvement. L’effet s’atténue la nuit et en vue atlas pour préserver la lisibilité. La passe de lissage de Diorama cible les silhouettes et les détails isolés. Sur ordinateur hors récits, les qualités Haute et Ultra visent respectivement 1,5 et 2 pixels par axe et par pixel CSS, dans une limite de 4,18 millions de pixels pour le suréchantillonnage. La résolution native reste prioritaire. Le téléphone conserve sa résolution adaptative.

Diorama distingue les prairies ensoleillées des versants ombragés, adoucit les sapins lointains et souligne les rives, les torrents et les sentiers. Les refuges associent pierre ocre, ardoise bleue et métal rouge.

En vue extérieure, Diorama agrandit la tête et les chaussures du personnage local, des autres joueurs proches, des randonneurs et de la cordée. Le choix du style reste local et ne change pas la tenue transmise en multijoueur. Les silhouettes lointaines sans équipement gardent leur modèle simplifié. Le visage, les mèches sous la casquette, le col et les ourlets du coureur sont modelés en volume. La tenue de trail comprend des lunettes enveloppantes, un tour de cou et une montre. En Aventure, les accessoires restent ceux de la tenue choisie. Le sac du personnage local suit la foulée. Le motif de crête et les finitions des chaussures suivent la pose et disparaissent si les pièces sont retirées en Aventure. Le style conserve les couleurs choisies pour le maillot, les cheveux et la peau. Ces détails ne modifient ni les statistiques ni le contenu du sac.

Pour évaluer une nouvelle idée, décrire le joueur concerné, la décision qu’il pourra prendre et le résultat qu’il pourra vérifier. Consulter ensuite les [limites et questions ouvertes](ROADMAP.md).
