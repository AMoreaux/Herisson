# Équilibre et effort en escalade

Dans une position immobile, que se passe-t-il si le grimpeur libère le pied droit ? Sur un mur vertical instrumenté, **la main droite peut s’alléger en même temps que le pied droit**. La main et le pied gauches reprennent alors davantage de charge. Comprendre cette redistribution demande de tenir compte des forces qui font tourner le corps autant que de celles qui le soutiennent.

Ce guide rassemble les résultats expérimentaux utiles à l’analyse des [gestes d’escalade](escalade.md). Les mesures portent sur des postures et des prises précises. Elles donnent des points de comparaison pour une simulation, sans prescrire une technique ou un seuil de sécurité.

## Passer de quatre à trois appuis

[Noé, Quaine et Martin (2001)](https://doi.org/10.1016/S0966-6362(00)00098-9) ont mesuré les forces en trois dimensions chez sept grimpeurs de niveau international. Les quatre prises formaient un rectangle. Les participants devaient décoller légèrement le pied droit en limitant le mouvement du corps. Le tableau reprend les composantes **verticales** moyennes en newtons sur le mur vertical, avant et après le transfert (article, tableau 1).

| État stabilisé | Pied droit | Pied gauche | Main droite | Main gauche |
| --- | ---: | ---: | ---: | ---: |
| Quatre appuis | 194 N | 201 N | 144 N | 151 N |
| Pied droit libre | 0 N | 331 N | 83 N | 266 N |

Les sommes mesurées diffèrent légèrement (690 et 680 N). Ces moyennes expérimentales ne ferment donc pas exactement le bilan des forces. La main droite soutient encore une partie du poids, mais sa force **horizontale** moyenne tombe de 85 à 6 N (tableau 2). Les deux appuis gauches assurent alors l’essentiel de l’opposition horizontale. Les auteurs ne détectent pas de déplacement significatif du centre de masse entre les deux états. Une même position apparente du corps peut donc cacher des efforts très différents.

Le transfert peut commencer **avant** que le pied quitte sa prise. [Quaine, Martin et Blanchi (1997)](https://doi.org/10.1016/S0167-9457(96)00060-7) l’ont observé chez six experts sur une paroi verticale. [Noé (2006)](https://doi.org/10.1016/j.jelekin.2005.08.002) n’a pas observé cette anticipation dans la posture en dévers testée. L’ordre et l’ampleur des ajustements dépendent donc de la configuration.

## Centre de masse et moments de force

Le centre de masse G dépend de la position de chaque segment du corps, pondérée par sa masse. Tout équipement porté entre dans ce même calcul. Le bassin donne un repère visible, mais étendre la jambe libre déplace aussi G, même à bassin fixe. Les masses et positions segmentaires de [de Leva (1996)](https://doi.org/10.1016/0021-9290(95)00178-6) sont des moyennes anthropométriques. Chez six grimpeurs libérant le pied droit, [Quaine et al. (1997)](https://doi.org/10.1076/apab.105.2.136.12921) attribuent notamment à la hanche et à la cheville gauches un rôle dans le maintien de l’équilibre, à partir de moments articulaires estimés.

Pour une posture quasi statique, on néglige les accélérations. Si seuls le poids et les contacts ponctuels agissent sur le grimpeur, chaque prise située en Pᵢ exerce une réaction Fᵢ. En prenant les moments autour de G, le poids ne crée aucun moment et deux égalités vectorielles s’appliquent.

| Bilan dans les trois directions | Équation | Unité |
| --- | --- | --- |
| Forces | Σ Fᵢ + m g = 0 | N |
| Moments | Σ (Pᵢ − G) × Fᵢ = 0 | N·m |

Ici, m est la masse totale et g le vecteur de pesanteur. Le signe × indique un produit vectoriel. Un membre libre exerce une force de contact nulle. Si une corde tendue soutient le grimpeur, sa force et son moment s’ajoutent aux deux bilans.

Pour calculer la **part du poids portée par les pieds**, on additionne les composantes verticales des réactions des deux pieds, orientées positivement vers le haut, puis on divise par le poids total. La verticale suit la pesanteur même quand le mur s’incline. Les normes des forces 3D incluent aussi les efforts horizontaux et leur somme peut dépasser le poids.

**Exemple calculé.** Dans une vue de profil, un poids de 700 N dont la ligne d’action passe à 10 cm des pieds crée un moment de 70 N·m autour des pieds. Si mains et pieds sont dans un même plan vertical et séparés de 1,40 m en hauteur, deux forces horizontales opposées de 50 N suffisent à compenser ce moment. Doubler l’écart à la paroi double les forces nécessaires dans cette géométrie.

Les six équations scalaires portent sur neuf composantes à trois appuis, douze à quatre. Plusieurs répartitions peuvent satisfaire les bilans, ou aucune si les contacts imposent des limites incompatibles. Réduire l’effort d’un bras parmi les solutions possibles est un critère supplémentaire. La projection du bassin entre les pieds ne suffit pas à démontrer l’équilibre. [Bretl et Lall (2008)](https://doi.org/10.1109/TRO.2008.2001360) formalisent ce problème de mécanique des contacts en robotique.

## Adhérence sur la prise

Au point de contact, on décompose la réaction selon la normale locale à la surface et son plan tangent. Pour un contact simple en compression, le modèle de Coulomb impose une force normale N ≥ 0 et une force tangentielle de norme ‖T‖ ≤ μₛ N. La marge avant glissement vaut alors μₛ N − ‖T‖ en newtons. À effort tangentiel égal, alléger l’appui peut réduire cette marge. Une pince ou un bac engage plusieurs surfaces dont les normales diffèrent de celle de la paroi.

Sur quatorze revêtements et chez vingt-deux grimpeurs, [Fuss et al. (2020)](https://doi.org/10.3389/fpsyg.2020.00252) ont observé des rapports moyens entre force tangentielle et force normale allant de 0,53 à 0,84. Ces rapports décrivent le frottement mobilisé pendant le geste. Seul un essai à la limite du glissement renseigne directement sur μₛ. Pour les pieds, [Elkington et al. (2024)](https://doi.org/10.1007/s12283-024-00474-4) montrent sur granite que la dureté d’une gomme de chausson explique seulement une partie de son adhérence.

## Dévers, appui des pieds et fatigue des bras

- **Part du poids.** À quatre appuis, [Noé et al. (2001)](https://doi.org/10.1016/S0966-6362(00)00098-9) mesurent 57 ± 12 % du poids sur les deux pieds au vertical et 62 ± 9 % sur les deux mains en dévers de 10°. Ces valeurs concernent la composante verticale. Les forces horizontales diminuent pourtant dans ce dévers. Une posture peut exiger plus des bras tout en demandant moins d’effort pour contrer le basculement.
- **Posture.** Avec deux pieds et la main droite en appui, [Bonelli et al. (2026)](https://doi.org/10.1007/s00421-025-06047-y) comparent quatorze grimpeurs en dalle de 5°, au vertical et en dévers de 5°. En position basse, jambes fléchies et bras tendu, la norme de la force à la main augmente et certains fléchisseurs de l’avant-bras sont davantage sollicités. Au vertical et en dévers, le biceps et le grand dorsal sont davantage activés dans la position haute, bras fléchi.
- **Coût global.** Chez onze grimpeuses, [Baláš et al. (2014)](https://doi.org/10.2478/hukin-2014-0112) observent une corrélation négative entre la force verticale sous les pieds intégrée dans le temps et la consommation d’oxygène (r = −0,72). Ce résultat sur une ascension entière ne donne pas le coût instantané d’un geste.
- **Récupération.** Lors de contractions intermittentes à 60 % du maximum volontaire, les vingt-deux participants de [Baláš et al. (2016)](https://doi.org/10.1080/17461391.2015.1119198) tiennent 22 % plus longtemps en secouant l’avant-bras le long du corps pendant les pauses qu’en gardant la main au-dessus de la prise. Ce gain porte sur la durée totale du test. Il ne chiffre pas la récupération à chaque pause.

Un bilan quasi statique caractérise les appuis nécessaires pour tenir une posture. Estimer la fatigue de chaque muscle demande aussi sa capacité, son niveau d’activation et l’historique des contractions. Les jetés, les balancements et les chutes exigent en outre de tenir compte des accélérations.

## Ce que le jeu calcule

Sur les sept grandes parois, le [solveur](../crates/pyren3d-viewer/climbing/balance.js) utilise les mètres, les kilogrammes et les secondes. Le modèle représente un adulte de 70 kg, avec quatorze segments répartis selon les fractions de masse masculines de [de Leva](https://holmeslab.ca/csb-scb/Archives/Zatsiorsky-deLeva.pdf). Les longueurs et les positions articulaires correspondent au personnage du jeu. La masse de l’équipement se répartit entre le baudrier et le dos. Un bras libre déplace le centre de masse mais sa réaction au contact est nulle.

1. Le [relevé local](../crates/pyren3d-viewer/climbing/contact.js) donne l’orientation et le relief de la roche. Le moteur combine la pente moyenne sur 1,6 m et l’écart local à ce plan. Il limite la pente à ±0,65 et l’écart de profondeur à ±14 cm. Le jeu suppose une orientation utile différente pour le pied posé sur le rebord et les doigts passés derrière la lèvre. Les valeurs d’adhérence et de force maximale dépendent notamment du type de prise, des chaussons et de la fatigue.
2. À chaque geste, le solveur recherche une répartition des forces compatible avec les six équations d’équilibre. Il alterne la projection sur ces équations et sur les cônes de frottement bornés par les capacités de chaque membre. La méthode des directions alternées de multiplicateurs (ADMM) favorise les répartitions de faible effort pondéré. Les coûts font notamment varier l’appui sur les jambes avec la pente. La résolution itérative est bornée à 960 tours. Un échec numérique peut donc aussi être interprété comme une perte d’équilibre.
3. Le solveur compare la force résiduelle et le moment résiduel divisé par 0,65 m. Il rapporte leur somme quadratique au poids. Au-delà de 2,6 %, la posture est signalée comme instable. Ce diagnostic concerne le maintien immobile. Pendant le geste, les forces et les couples effectifs déterminent le sens et l’amplitude du mouvement.
4. Les déplacements rapides et le clavier imposent une durée minimale sans appui de 0,12 s plus 0,14 s par mètre parcouru. Le moteur déduit uniquement le temps de déplacement délibéré sans réaction sur le membre. Le temps passé à alléger l’appui ou à laisser pendre le membre ne raccourcit pas le geste suivant. Le coût du geste associe 70 % de la charge en transfert et 30 % de la charge à la réception. Le [calcul de la fatigue](../crates/pyren3d-viewer/climbing/engine.js) tient aussi compte du temps passé dans la posture.

Ces coefficients et les capacités sont des réglages de jeu. Le LiDAR ne mesure ni le frottement ni la solidité de la roche. Le jeu estime la tension de la corde pendant une chute. Les forces internes aux articulations restent hors du modèle. L’école en moulinette et la voie d’Aventure conservent le modèle d’effort de l’expédition.

### Du lâcher au rattrapage

Le [moteur dynamique](../crates/pyren3d-viewer/climbing/dynamics.js) intègre trois translations et trois rotations autour du centre de masse. Les axes pointent vers la droite, dans la roche et vers le haut. Les vitesses sont mises à jour avant les positions, par pas de 1/120 s. Le jeu conserve les fractions de pas entre les images. Il borne le rattrapage à une seconde par mise à jour dans le navigateur et suspend le calcul dans les menus.

Dès le lâcher, la réaction de l’appui disparaît. Sa main ou son pied suit un pendule amorti dont le pivot se déplace avec le buste. La nouvelle position du membre contribue au centre de masse. La réaction visée sur les autres appuis rejoint progressivement la solution d’équilibre, avec une constante de temps de 85 ms. Un ressort et un amortisseur par appui corrigent l’écart à la posture volontaire et la vitesse locale. Le moteur limite chaque réaction par l’adhérence et la force disponible.

Pour le calcul de la rotation, chaque appui possède aussi une petite surface de contact. Son rayon effectif vaut 19 mm aux doigts et 27 mm au chausson. Déplacer le centre de pression sur cette surface fournit un couple de rappel limité par le rayon multiplié par la force normale. La résistance au pivotement autour de la normale dépend du frottement encore disponible après l’effort tangentiel. Ces valeurs sont des hypothèses du jeu.

La translation dépend du poids et de la somme des réactions. La rotation dépend de leurs moments par rapport au centre de masse et des couples de contact. Les inerties principales valent la masse équipée multipliée par 0,22, 0,23 et 0,078 m². La simulation utilise de petites rotations et une inertie constante. Elle déclenche la chute si le déplacement dépasse 21 cm au centre de masse, 25 cm au niveau du bassin ou des épaules, ou si la norme du vecteur de rotation dépasse 0,39 rad. Ces limites de jeu ne sont pas des seuils physiologiques mesurés.

La commande **Reprendre** ramène le membre vers la prise de départ. Le contact ne transmet aucun effort pendant le retour. Le moteur conserve la vitesse et la rotation à la saisie. Le corps peut donc poursuivre sa course, inverser le mouvement, puis se stabiliser ou chuter malgré la nouvelle prise.

Les [tests de dynamique](../crates/pyren3d-viewer/climbing-dynamics.test.mjs) recomposent les accélérations à partir des réactions, vérifient les limites des couples et rejouent un lâcher avec rattrapage à 30, 60 et 120 images par seconde. Les [tests du personnage](../crates/pyren3d-viewer/climbing-swing-pose.test.mjs) vérifient la position des trois appuis restants, les longueurs des segments et la reprise de la main pendant le balancement.

### Chute et pendule

Le [calcul de la corde](../crates/pyren3d-viewer/climbing/rope.js) démarre à la position du bassin avec sa vitesse, y compris la contribution de la rotation du tronc. La masse de jeu est de 70 kg plus le matériel porté. Une fois les appuis perdus, cette masse se déplace en trois dimensions sous la gravité, la traction de la corde et une faible résistance au mouvement. Le pas fixe de 1/240 s permet de suivre le freinage même entre deux images.

Le brin relie le mousqueton inférieur de la dernière dégaine au point d’encordement. Sa longueur au repos L vaut initialement la distance entre les deux points plus 14 cm de mou, avec un minimum de 31 cm. Tant que la distance reste inférieure ou égale à L, la tension est nulle. Au-delà, pour un allongement e en mètres et sa vitesse v en m/s, la tension vaut `max(0, k × e + c × v)` en newtons. La raideur vaut `k = 18 500 / (1 + 0,24 × L)`. L’amortissement `c = 0,68 × √(masse × k) × min(1, e / 0,065)` augmente sur les premiers centimètres. Il freine l’allongement tout en laissant au corps sa vitesse tangentielle. Ravaler ou donner du mou change progressivement L.

Pour la reprise, le [moteur de la paroi](../crates/pyren3d-viewer/climbing/wall-engine.js) vérifie la portée dans le relief et refuse une première saisie au-dessus de 2,45 m/s. Il recherche une posture stable près du bassin parmi les positions déjà parcourues, avec la possibilité de remplacer un appui par la prise choisie. Chaque membre limite l’effort de rappel selon la prise. Les appuis suivants entrent en jeu à au moins 0,16 s d’intervalle quand le bassin est assez proche. La corde porte encore une partie du poids pendant le transfert. Une perte de portée relance le pendule.

Dans les [tests de chute](../crates/pyren3d-viewer/climbing-rope.test.mjs) sur David, avec le matériel par défaut, le bassin passe de 4,42 à 2,52 m. Le maximum atteint environ 5,1 kN dans le jeu. Les trajectoires échantillonnées concordent à 30, 60 et 120 images par seconde. Les [tests du corps suspendu](../crates/pyren3d-viewer/climbing-rope-pose.test.mjs) et les [tests du tracé de la corde](../crates/pyren3d-viewer/climbing-rope-render.test.mjs) complètent ces contrôles.

Ces valeurs servent à régler le jeu. Le modèle simplifie le contact avec le sol et la paroi. Il ignore les frottements de la corde sur le relief, les autres brins et le déplacement de l’assureur. Il ne permet pas de prédire une chute réelle ni de dimensionner un équipement.

### Alléger une prise et en tester une autre

Pendant le [transfert](../crates/pyren3d-viewer/climbing/transfer.js), le jeu calcule d’abord la force que le membre exercerait à quatre appuis dans la posture choisie. Pour alléger cet appui de moitié, il limite la norme de sa réaction à la moitié de cette valeur. Le solveur recalcule alors les forces sur les quatre prises, puis leur bilan et celui des moments. La capacité du membre reste inchangée. Un bras qui se décharge volontairement ne travaille donc pas automatiquement à sa limite.

Au décollage, la réaction devient nulle et la position du membre libre continue d’influencer le centre de masse. Dès que la main ou le pied touche une autre prise, la charge de référence est celle de la **nouvelle posture**. Le jeu peut ainsi évaluer une saisie partielle avant de valider le déplacement. Une prise peut déjà rétablir l’équilibre alors que le membre ne porte encore qu’une fraction de sa charge finale.

Pour assurer la continuité au décollage, le solveur augmente la pénalité ADMM de l’appui en proportion inverse de la fraction de charge autorisée. Ainsi, quand cette fraction tend vers zéro, l’appui cesse progressivement de contribuer à la projection sur les équations d’équilibre. À zéro, le solveur n’utilise plus que les trois autres contacts. Cette précaution compte aussi lorsque la posture est instable, car la répartition des efforts résiduels dépend alors de la méthode de résolution.

Le déplacement volontaire visé vers les appuis qui reprennent de la charge se limite à 9 cm. Le corps peut dépasser cette distance par inertie. Le rendu applique une seule fois le déplacement et la rotation intégrés. En 3D, si l’amplitude du mouvement ferait perdre un contact ou changer la longueur d’un os, le solveur de pose en réduit la partie visible.

### Articulations et contacts de David

La [cinématique inverse](../crates/pyren3d-viewer/climbing/anatomy.js) utilise les longueurs du modèle adulte créé pour le jeu. Du bassin à la base du cou, le segment mesure 54 cm. Le bras et l’avant-bras mesurent 32 et 27 cm, la cuisse et la jambe 44 et 43 cm. L’épaule monte sur une prise haute. Le poignet accompagne l’avant-bras. En tournant le coude ou le genou autour de l’axe du membre, le jeu cherche une flexion qui évite les bosses du scan tout en conservant la longueur des os.

Les [tests anatomiques](../crates/pyren3d-viewer/climbing-anatomy.test.mjs) comparent les profondeurs des 192 appuis au maillage. Ils contrôlent les longueurs, la marge au rocher de plusieurs articulations et les points théoriques de contact des doigts et des chaussons dans les 40 poses du parcours de référence. Pour chaque pose, ils essaient le bassin centré et huit directions de déplacement en butée. Sur David en 3D, si une commande du bassin seul décollerait un appui ou enfoncerait une articulation dans la paroi, le jeu réduit le déplacement dans la direction demandée. Ce contrôle géométrique laisse le joueur choisir une posture instable. Avec un membre libre, le deuxième doigt garde toute latitude pour rééquilibrer le corps.

La tolérance de 1 mm sur ces contacts porte sur les coordonnées du jeu. Elle ne représente ni la précision du relevé ni la position de chaque sommet de la peau. Les croisements libres et les combinaisons extrêmes peuvent encore provoquer des intersections ou un écart à la prise lorsque le membre arrive en bout de course.

Le calcul des efforts représente la paroi par son inclinaison locale et le relief de chaque appui. Il utilise un centre de masse segmentaire simplifié. La pose affichée tient en plus compte du détail des triangles et de l’amortissement du geste. Le modèle ne prédit pas les contraintes musculaires ni les lésions. Le délai de 600 ms avant la mise en charge d’essai et le plafond de 55 % de la réaction du membre sont des réglages de jouabilité.

### Comparer le même geste

Dans le [test d’inclinaison](../crates/pyren3d-viewer/climbing-balance.test.mjs), les prises initiales de l’Éperon, le bassin centré et les 11,1 kg de matériel restent identiques. Seule l’inclinaison du profil synthétique change. Les colonnes indiquent la fraction du poids soutenue verticalement par les pieds.

| Profil | Estimation initiale fondée sur le bassin | Bilan des forces |
| --- | ---: | ---: |
| Dalle à 10° | 58 % | 76,7 % |
| Mur vertical | 58 % | 61,6 % |
| Dévers à 10° | 58 % | 43,2 % |

Le report vers les bras suit la tendance observée par Noé et ses collègues. La géométrie des prises, le sac et les grimpeurs diffèrent de leur protocole. Cette comparaison ne valide donc pas les valeurs individuelles en newtons.

### Exemple sur David

Sur roche sèche, avec le matériel par défaut et les bras reposés, déplace la main gauche de 1,31 m vers le plat `p6` à 1,98 m. Le [générateur de contacts](../tools/cliff-contact.py) ajuste un plan aux points mesurés dans un carré de 6 cm de côté. À cet endroit, le score de rebord est nul. Le jeu suppose néanmoins que la main peut exercer une traction sur ce plat. Cette hypothèse ne prouve pas qu’un grimpeur pourrait utiliser cette prise sur place.

| Décalage du bassin | Main en l’air au-dessus de la prise | Force sur la main gauche après stabilisation |
| --- | --- | ---: |
| 18 cm à gauche | Déséquilibre de 22,53 %, chute en environ 0,59 s | 364 N |
| 18 cm à droite | Déséquilibre inférieur à 0,01 %, posture stable | 310 N |

Avec le bassin à gauche, le modèle précédent de dérive scalaire déclenchait une chute après 0,32 s. Pour comparer à conditions égales, on part au repos dans la même posture, la main à hauteur du rebord et encore sans appui. Avec la nouvelle intégration, une saisie à 0,40 s laisse le corps pivoter jusqu’à environ 18° puis revenir. À 0,55 s, la même prise arrive trop tard pour freiner la rotation. La chute intervient vers 0,59 s. Ces durées dépendent de la posture et des vitesses initiales. Elles ne constituent pas une minuterie.

Un lâcher simple au départ suit une trajectoire différente, car le bras redescend. Lors de ce test, le grimpeur perd l’équilibre en 0,57 s avec le bassin décalé à gauche. Avec le bassin centré, il tient environ 1,13 s. À droite, il tient encore après les trois secondes du test.

Après stabilisation sur le plat `p6`, les efforts se rapprochent des valeurs du tableau. À droite, sur la direction de contact supposée par le jeu, la composante normale vaut environ 282 N. Le coefficient de frottement estimé de 0,72 autorise donc environ 203 N tangentiels. Les 129 N tangentiels calculés restent en dessous de cette limite. La force totale de 310 N reste aussi sous la capacité estimée de 448 N.

Quelle répartition des forces permettrait de rester immobile pendant une saisie partielle ? Les [tests du transfert](../crates/pyren3d-viewer/climbing-transfer.test.mjs) reprennent la posture à gauche, avec le bassin fixe et la main au niveau de `p6`. Les forces indiquées sont les normes des réactions en trois dimensions.

| Charge autorisée sur la main gauche | Main gauche | Main droite | Déséquilibre | Posture |
| ---: | ---: | ---: | ---: | --- |
| 0 % | 0 N | 329 N | 22,53 % | Instable |
| 10 % | 36 N | 264 N | 10,88 % | Instable |
| 20 % | 73 N | 217 N | 2,72 % | Instable |
| 25 % | 91 N | 198 N | < 0,01 % | Stable |
| 50 % | 182 N | 306 N | < 0,01 % | Stable |
| 100 % | 364 N | 163 N | < 0,01 % | Stable |

Entre 25 et 50 %, les deux mains se chargent en même temps. Les pieds passent alors de 82 à 48 % du poids porté verticalement. Un simple partage des forces entre les deux mains manquerait ce report.

Le solveur borne les efforts de chaque membre et évalue le déséquilibre de l’ensemble. Il ne désigne pas un doigt ou un pied précis qui aurait glissé. Les [tests d’équilibre](../crates/pyren3d-viewer/climbing-balance.test.mjs) recomposent les forces et les moments à partir de chaque contact et vérifient les limites de frottement. Les [tests du relief](../crates/pyren3d-viewer/climbing-contact.test.mjs) contrôlent séparément le rattachement au relevé.
