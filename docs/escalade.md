# Escalade en grande paroi et au Rocher de la prairie

Depuis l’accueil, choisis **Escalade** ou ouvre `#escalade` après connexion. Sur l’écran **Équipement**, touche le nom de la falaise pour choisir ta voie. Le jeu propose d’abord David à Zirbenwald. **Voir le relevé LiDAR** montre la roche avant le départ. L’école du Rocher de la prairie reste accessible en bas de l’écran.

## Grandes parois

| Falaise | Hauteur | Cotation du jeu |
| --- | ---: | --- |
| Zirbenwald · David | 8 m | 5c |
| Zirbenwald · Heidi | 7,4 m | 4b |
| Zirbenwald · Klupa | 4,8 m | 4a |
| El Capitan · face sud-est | 868 m | 6b |
| Éperon des Isards | 180 m | 4 |
| Dièdre de l’Ombrée | 360 m | 5a |
| Muraille du Névé | 720 m | 6a |

### Explorer les relevés

À Zirbenwald, les hauteurs indiquent les sections verticales jouables. Les relevés du [projet Rocktopo](https://zenodo.org/records/13838949) couvrent une partie des voies de la falaise autrichienne. Les noms et les cotations correspondent aux voies complètes des [secteurs 2](https://www.climbers-paradise.com/en/climbing-disciplines/sport-climbing/obergurgl-zirbenwald-sektor-2) et [3 droite](https://www.climbers-paradise.com/en/climbing-disciplines/sport-climbing/obergurgl-zirbenwald-sektor-3-rechts). Le jeu place ses appuis sur des cellules mesurées près de chaque tracé. Il estime leur forme d’après la profondeur du rocher.

À Zirbenwald, les trois sections offrent 645 possibilités de contact, dont 579 en dehors des lignes initiales. L’orientation, la profondeur relative, la saillie et la rugosité locale proviennent des points du relevé. La forme de la prise et sa capacité à porter un membre restent des estimations. Les zones vides du relevé refusent les nouveaux ancrages.

Sur El Capitan, le [relevé de l’USGS](https://www.usgs.gov/data/ground-based-lidar-data-southeast-face-el-capitan-yosemite-national-park-california-may-4-2022) donne la forme de la face. Le jeu suit une ligne fictive de 868 m. Les prises, vires et cotations sont simulées, la densité de points ne permettant pas de distinguer chaque appui.

Ouvre **Falaise** pour voir le tracé entier. Les boutons **+** et **−** ou la molette changent le grossissement. Touche une hauteur, puis fais glisser la roche pour suivre le profil. La coupe montre 3 m à Zirbenwald et 12 m sur El Capitan. Le jeu estime le dévers sur 1,6 m autour du bassin pour calculer la géométrie des appuis.

### Tourner autour du grimpeur sur David

Avec WebGL 2, fais glisser une zone libre de la paroi ou maintiens le bouton droit de la souris. **Profil** montre la distance entre le bassin et le dévers. **Yeux** rapproche la caméra des mains et **Vide** la dirige vers la vallée. Dans ces deux vues, glisse pour orienter le regard. **Dos** restaure le cadrage de départ. Avec le clavier, utilise les flèches sans membre sélectionné, **V** pour la vue subjective et **0** pour revenir derrière le grimpeur.

Garde le doigt sur une main ou un chausson pour alléger progressivement cet appui. Glisse vers une autre prise et reste dessus pour voir la charge d’essai en newtons. Relâche pour valider ou reviens au point de départ. Le corps peut déjà basculer pendant la recherche. À deux doigts, déplace le baudrier sans lâcher la prise visée. Aucun cercle ne signale la solution.

La [caméra](../crates/pyren3d-viewer/climbing/orbit.js) fait un tour complet. Quand elle entre dans le bloc, la roche devient translucide pour garder le grimpeur visible. La molette ou le pincement change d’abord la distance au personnage, puis ouvre la vue de la paroi entière. Sur les autres voies ou en l’absence de WebGL 2, le jeu conserve son cadrage de face sur la paroi.

Quand le navigateur signale un rendu WebGL logiciel, le jeu réduit la résolution de l’image et des ombres pour laisser les commandes réagir pendant le mouvement. Les prises, le relief utilisé pour les contacts et les calculs physiques restent identiques.

### Dézoomer jusqu’au massif

Depuis la vue **Paroi**, recule encore à la molette, avec **−** ou en pinçant l’écran. Sur mobile, commence le pincement sur la roche, à l’écart du corps. Quand tu tiens une main ou un pied, le second doigt reste disponible pour déplacer le bassin. Les trois boutons de vue permettent de sauter directement à l’échelle voulue.

| Vue | Ce que tu peux faire |
| --- | --- |
| **Paroi** | Suivre les traversées, repérer le sac, les points et les vires, toucher une hauteur pour examiner les appuis. |
| **Drone** | Situer la voie dans le paysage, toucher son tracé pour examiner la roche à cette hauteur. |
| **Carte** | Parcourir le relief du massif, toucher le nom du secteur pour retrouver la vue drone. Les hauteurs des sommets sont des estimations arrondies à 10 m. Le compteur « Toi » mesure la progression depuis le pied de la voie. |

Dans les vues **Drone** et **Carte**, touche le paysage pour rapprocher la caméra. Fais glisser l’image pour explorer la partie hors cadre. Le bouton de recentrage ou la touche **0** recadre la vue en cours. Les flèches déplacent la vue et les touches **+** et **−** règlent le zoom. **Revenir au grimpeur** ou **Échap** reprend la partie sur les mêmes appuis. L’heure de jeu et la fatigue restent figées pendant l’observation.

### Préparer son équipement

Le sac, le casque, le baudrier et la corde pèsent ensemble 4,5 kg. Le poids total se met à jour avant le départ. Essaie de comparer deux configurations sur la même voie en gardant les mêmes appuis.

| Choix | Effet dans le jeu |
| --- | --- |
| Chaussons | Confort favorise les bacs. Précision favorise les pinces et les réglettes. Le choix agit sur l’adhérence et la force disponible au pied. |
| 6, 12 ou 24 dégaines | Chaque fixation de la corde utilise une dégaine. Détacher la corde ou redescendre sous le point la rend disponible. Poser un point seul ne consomme rien. |
| Couchage | Sans couchage, aucun sommeil. Le duvet permet de dormir au pied et sur une vire. Le kit suspendu ajoute le bivouac en paroi près d’un point relié. |
| Frontale | À la tombée du jour, le faisceau suit le regard vers la main ou le pied déplacé. Sans lampe, la paroi reste dans la pénombre. |

Clique sur **Commencer l’ascension**. Le bouton **Sac** rappelle le matériel emporté. Déposer le sac retire sa masse et celle du couchage du dos du grimpeur. Sa position compte aussi, car le sac éloigne le centre de masse de la roche. Le poids du lot de dégaines reste constant pendant la montée.

### Grimper et lire la paroi

1. Observe les rebords dans la roche. Glisse directement la main ou le chausson vers l’un d’eux. Entre les prises, le membre en l’air ne soutient plus ton poids. Sur David, le test de la nouvelle prise remet progressivement le membre en charge. Lâche pour valider. Si tu relâches le membre dans le vide, il reste libre.
2. Glisse le baudrier pour déplacer le bassin. Sur écran tactile, garde un doigt sur la prise visée et déplace le bassin avec le deuxième avant de relâcher le premier. La part du poids sur les pieds se met à jour. Touche **G** ou **D** pour délayer un bras si les trois autres appuis le permettent.
3. Clique sur la roche à portée de bras ou active **Ancrage** pour viser. Confirme **Poser un point**. Sélectionne ensuite le mousqueton ou ouvre **Corde** et choisis **Fixer la corde**. En cas de chute, seule la dernière dégaine reliée à la corde peut te retenir. Sans point mousquetonné, le jeu te ramène au pied de la falaise.
4. Utilise **Falaise** pour [prendre du recul](#dézoomer-jusquau-massif) et anticiper la suite de la voie. Les menus suspendent aussi la fatigue.
5. Pour finir, stabilise les deux mains au sommet. Le compteur de proximité donne la hauteur du bassin, qui reste sous les mains.

**Pour lâcher volontairement un appui**, touche brièvement la main ou le pied. Le membre se balance depuis l’épaule ou la hanche. Le corps peut s’écarter de la paroi, pivoter et revenir. Un seul membre peut rester libre à la fois. Déplace le bassin pendant le ballant pour modifier la répartition des efforts.

**Pour te rattraper**, glisse le membre libre vers une prise, touche un rebord accessible ou choisis **Reprendre** pour revenir à l’appui précédent. La main ou le pied met du temps à rejoindre la roche. Les appuis doivent encore freiner le corps après la saisie. Si tu attends trop, la rotation peut t’emporter.

**Efforts** met le jeu en pause et affiche les réactions instantanées en newtons, leur composante verticale et le moment résultant. Le membre lâché est à 0 N. Quand le corps accélère ou freine, la somme des efforts verticaux peut différer du poids. Une posture peut sembler confortable sur quatre prises et devenir intenable sur trois. Essaie sur David avec le matériel par défaut. Décale le baudrier à gauche, puis tends la main gauche vers le rebord à 2 m, légèrement à droite de cette main. Recommence après avoir transféré le bassin à droite. Tiens le geste une seconde pour sentir la différence.

Le [guide sur l’équilibre](escalade-biomecanique.md) présente les études, la recherche d’équilibre, la dynamique du balancement et les limites du modèle. Le calcul à trois ou quatre appuis s’applique aux sept grandes parois. L’école et l’Aventure gardent leurs propres règles pour la direction des gestes et la fatigue.

Au clavier, **1** et **2** sélectionnent les mains gauche et droite, **3** et **4** les pieds gauche et droit. **Espace** lâche le membre sélectionné ou le ramène à sa prise. Les flèches parcourent les prises, Entrée valide la cible, ZQSD ou WASD déplace le bassin et M ouvre la vue d’ensemble. Échap quitte une observation ou ouvre la pause.

### Se balancer sous la dernière dégaine

Pour essayer sur **David**, démarre la voie puis ouvre **Corde**, **Essayer le pendule** et **Lâcher la paroi**. Tu pars à 4,4 m avec ton équipement. **Pause** puis **Terminer l’exercice** te ramène à ta tentative. Cet exercice possède sa propre progression temporaire.

Sur les sept grandes parois, tu peux aussi ouvrir **Corde** et choisir **Lâcher la paroi** après avoir fixé la corde. Comme lors d’une perte d’équilibre, tu tombes d’abord le temps de reprendre le mou. La corde s’allonge, freine la chute et peut te faire remonter. Si le point est sur le côté, tu passes sous la dégaine et repars de l’autre côté. Près du départ, tu peux toucher le sol avant que la corde se tende.

- Glisse le baudrier latéralement ou utilise **Gauche** et **Droite** pour donner de l’élan. Une impulsion à contretemps freine le balancement.
- Utilise **Ravaler** pour remonter et **Mou** pour descendre. Les quatre flèches du clavier reprennent ces commandes.
- Au changement de direction, quand tu ralentis, vise une prise en glissant la main ou le pied. Tu peux aussi toucher la roche ou appuyer sur **Saisir** ou **Espace** pour essayer une prise proche. Une fois la première prise saisie, le grimpeur cherche à replacer les trois autres membres à partir des positions déjà parcourues. Si la prise lâche, tu restes sur la corde et peux réessayer.
- **Efforts** suspend le mouvement et affiche la tension instantanée, le maximum depuis le lâcher, la distance de chute, la vitesse, le mou et l’allongement du brin.

### Sac, descente et bivouac

Le sac contient le couchage choisi au départ. Essaie de le déposer au pied, sur une vire ou près d’un point relié. Monte quelques mètres, puis choisis **Descendre** et **Redescendre au sac**. La descente reprend tes appuis en sens inverse jusqu’à retrouver le sac à portée. Sélectionne **Reprendre le sac**. Tu peux aussi reculer d’un mouvement, redescendre au pied ou interrompre la descente. La corde se détache des points dépassés. Si le sac est au-dessus de toi ou trop loin de ton trajet de retour, il faut le rejoindre en grimpant.

Avec le couchage adapté à portée, **Dormir** permet de passer quatre ou huit heures sur place. Quatre heures rendent jusqu’à la moitié de la réserve de chaque bras et huit heures la restaurent entièrement. Clique sur **Se lever** pour repartir. Le temps simulé avance par action.

Le navigateur conserve une tentative par compte et par falaise si le stockage local est disponible. Les appuis, le bassin, les points, l’équipement, le sac, la fatigue, l’heure et le chemin de retour sont enregistrés. Les menus suspendent le mouvement. Sur la paroi, la partie reprend sur les dernières prises validées, au repos. Sur la corde, elle conserve la position, la vitesse, la longueur du brin, le réglage demandé et la tension maximale. Une saisie inachevée est à refaire. Une reprise conserve le matériel du départ. Pour le changer, ouvre **Pause** puis **Modifier l’équipement et recommencer**. Seule la confirmation **Recommencer la voie** remplace la tentative. Les anciennes sauvegardes reçoivent le matériel par défaut. Ces ascensions restent indépendantes de la sauvegarde et des récompenses d’Aventure.

La [vue d’ensemble](../crates/pyren3d-viewer/climbing/panorama.js) suit le tracé projeté sur les relevés et amplifie les traversées des [trois falaises fictives](../crates/pyren3d-viewer/climbing/cliffs.js). Le [moteur des grandes parois](../crates/pyren3d-viewer/climbing/wall-engine.js) conserve les positions parcourues pour permettre un vrai retour sur les appuis choisis. Le [modèle de corde](escalade-biomecanique.md#chute-et-pendule) estime la tension du dernier brin. La résistance de la roche, le mouvement de l’assureur et la longueur totale disponible restent hors du modèle. Ces simulations ne servent ni de topo ni de guide de sécurité.

## École du Rocher de la prairie

Dans le menu des falaises, choisis **École · 5 voies de 11 m**. Touche le nom de la voie pour en changer ou consulter tes meilleurs nombres de mouvements sur cet appareil.

### Première ascension

1. Sur *Premiers pas*, maintiens le doigt ou le bouton de la souris sur un rebord au-dessus de la main gauche. La main va au contact. Tire doucement vers le bas. Le poignet tourne et le bassin suit.
2. Relâche pour charger la prise. Si le geste est précis, tu peux aussi continuer sans lever le doigt jusqu’à une prise de pied du même côté. Relâche pour monter le pied gauche dans la foulée. Chaque appui compte pour un mouvement et coûte son propre effort.
3. Choisis la main ou le pied suivant sur le personnage ou dans la barre du bas. Chaque prise accepte un seul membre. **Indice** décrit un mouvement adapté à ta position. L’œil masque les conseils écrits.
4. Glisse le bassin vers le haut pour te redresser, vers le bas pour fléchir ou de côté pour transférer le poids. Sur écran tactile, tu peux le faire avec un second doigt pendant que le premier teste une prise.
5. Monte les pieds quand les mains ne progressent plus. **Délayer** repose un bras en chargeant l’autre. À 100 % de fatigue d’un côté, tu lâches prise et la moulinette te retient. Place les deux mains à 11 m pour terminer.

Un simple toucher sur la prise ou un glissement du membre jusqu’à la prise reste possible. Tu obtiens un appui ordinaire. Le chronomètre et la fatigue locale démarrent au premier mouvement validé. La pause suspend la fatigue locale. Masquer la page met l’exercice en pause.

Cinq variantes fictives partagent ce site, chacune avec 40 prises. Les cotations de jeu vont de 3 à 6b. En entraînement, seul le meilleur nombre de mouvements de chaque voie réussie est conservé dans le navigateur, par compte si le stockage local est disponible. L’entraînement n’accorde aucune récompense d’expédition.

### Trouver le bon angle

Une main tire vers l’épaule, un pied pousse à partir du bassin. L’inclinaison de la lèvre, le type de prise, l’humidité et la posture modifient la direction ou la tolérance. Un gros bac offre plus de latitude qu’un plat.

Un geste précis demande moins d’effort au moment de la pose. Le jeu garde son orientation. Déplacer le bassin peut ensuite améliorer ou dégrader cet appui. Si le geste est trop fort ou mal orienté, corrige-le avant de relâcher. Pour renoncer, reviens au point de départ. Si le geste échoue, les quatre contacts restent en place. Le temps passé à chercher continue de compter une fois l’ascension commencée.

Le déplacement du doigt sert à estimer l’effort, sans capteur de pression. Le moteur utilise des distances, des angles et des coefficients de jeu. Le pourcentage sur les pieds et la fatigue ne sont pas des mesures biomécaniques. Le tracé continu relie une main au pied du même côté. Pour croiser, déplace les membres séparément.

### Au clavier

| Action | Commande |
| --- | --- |
| Choisir les mains puis les pieds | Touches 1 à 4 |
| Parcourir les prises et valider un appui ordinaire | Flèches puis Entrée sur la paroi |
| Tester un appui | Maintenir Espace et ajuster la force avec les flèches, puis relâcher Espace |
| Enchaîner le pied sur une main précise | Garder Espace enfoncée et parcourir les prises de pied avec F |
| Déplacer le bassin | ZQSD ou WASD |
| Mettre en pause | Échap |

## En Aventure solo

À l’Hospice de France, demande le kit gratuit au gardien. Rejoins le pied du **Rocher de la prairie**, libère tes mains et choisis **Grimper prise par prise · 3**. Seule la variante *Premiers pas* est reliée à la longueur existante. **Grimper la longueur 1** reste disponible, y compris en cordée. Les [conditions d’accès et règles d’équipement](aventure-conditions.md#voies-équipées-et-rappel) continuent à s’appliquer.

La hauteur indiquée en gros plan est celle de la main la plus haute. Chaque gain de hauteur autorise le moteur d’Aventure à avancer sur sa propre longueur, à l’allure du personnage. Le moteur peut donc être en retard sur le geste. Il attend au plus tard vers 95 % du trajet jusqu’à la validation finale. La pause de l’exercice n’empêche pas le personnage de finir un mouvement déjà autorisé. L’effort de l’expédition, les incidents, les succès et les temps restent calculés par la simulation habituelle.

### Choisir ses prises selon la météo

L’état du rocher est indiqué au pied de la voie, puis au-dessus du nom de la voie pendant la montée. Après une averse, la pluie peut cesser alors que le rocher reste humide. La neige fraîche peut aussi rester sur les prises. Le jeu suit les [conditions de l’Aventure](aventure-conditions.md#voies-équipées-et-rappel) à l’altitude du personnage.

Sur *Premiers pas*, les pinces glissent davantage sous la pluie. Pour économiser tes avant-bras, vise les gros bacs, rapproche tes pieds et limite les grands gestes. Un pied qui adhère moins oblige les deux bras à compenser. Une prise de main glissante fatigue surtout le bras qui la tient, même quand tu délayes l’autre.

**Indice** privilégie les prises qui accrochent le mieux quand un détour reste possible. Si le temps change, tu gardes tes appuis et ta fatigue. Sur roche mouillée, le geste demande plus de précision. Demande un nouvel indice pour adapter la suite. Les prises restent accessibles aux mêmes distances. L’entraînement conserve les conditions sèches.

Ce [réglage de jeu](../crates/pyren3d-viewer/climbing/grip.js) agit sur l’effort local. Les fermetures, les incidents de glissade et la fatigue commune restent gérés par l’Aventure. La grimpe manuelle n’ajoute aucun tirage au hasard.

### Lire la fatigue des bras

Au pied de la voie, la fiche indique la fatigue accumulée en Aventure. Si la jauge **Bras** de l’expédition indique 65 % de réserve, les deux avant-bras commencent à 35 % de fatigue. En entraînement, ils démarrent à zéro à chaque essai.

Sur la paroi, la partie bleue des deux jauges suit la fatigue commune de l’expédition. Les prises, la position du bassin et le temps passé en appui peuvent charger davantage un côté. **Délayer** soulage ce bras jusqu’au niveau bleu et reporte une partie de l’effort sur l’autre bras. Pour réduire le niveau bleu, accorde-toi du [repos en Aventure](aventure-marche.md) avant de repartir.

Le jeu évite de compter deux fois la même montée. Si un avant-bras est déjà à 50 % et que la fatigue commune passe de 35 à 40 %, il reste à 50 %. L’Aventure conserve la fatigue qu’elle calcule pendant la longueur, le rappel et le repos. Le surplus propre à chaque main reste limité à l’essai en cours.

### Revenir à l’expédition

- Après la réussite, confirme la fin de la longueur et laisse le personnage rejoindre le sommet. La descente reste à faire.
- Après une chute, le jeu demande une désescalade si la montée a commencé. Si elle est impossible, le personnage se met en pause.
- Quitter en cours de montée remet les commandes classiques en pause. Un incident ou un changement de cordée rend la main à l’Aventure. Une sauvegarde conserve la position simulée et reprend la longueur classique, sans restaurer les quatre appuis.

## Paroi et Blender

### Régénérer les relevés

Le [catalogue](../crates/pyren3d-viewer/climbing/sites.js) charge les données compactes et les rendus, sans les nuages bruts. Chaque cellule conserve une seule profondeur. Sur David, le [maillage](../crates/pyren3d-viewer/climbing/wall-mesh.js) suit ces mesures et porte la texture éclairée dans Blender. Les cavités cachées derrière une première surface restent inconnues. Le [décor](../crates/pyren3d-viewer/climbing/approach.js) complète les bords, le sol et le dos du bloc sans ajouter de prise. Les autres voies utilisent la projection de face. Les [crédits et licences](../crates/pyren3d-viewer/assets/CREDITS.md) figurent aussi dans l’aide du jeu.

Pour Zirbenwald, depuis [Rocktopo v1](https://zenodo.org/records/13838949), extrais `OnlyRock_bottompart_final_norm.las` de `ICP.rar` dans `target/esc-check/zirben/original/` et les fichiers `.poly` de `route_points.rar` dans `target/esc-check/zirben/routes/`. Le [générateur](../tools/cliff-zirben.py) vérifie le CRC du LAS. Il projette les points sur une grille au centimètre. Autour des positions accessibles, il privilégie les ruptures de profondeur et conserve les cellules observées. Le [rendu](../tools/cliff-zirben-blender.py) reprend les couleurs du nuage, éclaire le maillage et ajoute un grain décoratif. Les petits trous sont comblés pour l’image seulement.

```sh
python3 -m venv target/esc-check/zirben/.venv
target/esc-check/zirben/.venv/bin/python -m pip install numpy scipy laspy
target/esc-check/zirben/.venv/bin/python tools/cliff-zirben.py
blender -b --factory-startup -t 3 --python-exit-code 1 -P tools/cliff-zirben-blender.py
```

Pour El Capitan, télécharge `ElCapitan_20220504_1800_las.zip` depuis [l’USGS](https://doi.org/10.5066/P1YT5RK3) sous le nom `target/esc-check/elcap/scan.zip`. Le [script Blender](../tools/cliff-elcap.py) contient aussi la commande de téléchargement. Les 869 échantillons de la voie suivent des cellules mesurées de 1 m de côté. Le rendu interpole certaines zones masquées et utilise des couleurs de synthèse. Une bande de 24 m centrée sur la voie donne l’ombrage en gros plan. Le jeu ajoute la texture de granite.

```sh
blender -b --factory-startup -t 4 --python-exit-code 1 -P tools/cliff-elcap.py
```

Après la génération des deux sites, lance le [calcul des contacts](../tools/cliff-contact.py) avec Node 24 dans le chemin de recherche. Il prépare les [échantillons](../crates/pyren3d-viewer/climbing/contact-data.js) lus par le [moteur de contact](../crates/pyren3d-viewer/climbing/contact.js). À Zirbenwald, les surfaces locales proviennent de la grille centimétrique. Le masque des zones mesurées utilise des cellules de 5 cm.

```sh
target/esc-check/zirben/.venv/bin/python tools/cliff-contact.py
target/esc-check/zirben/.venv/bin/python tools/cliff-mesh.py
```

Ces commandes écrivent les scènes dans `target/esc-check/`, les images dans `crates/pyren3d-viewer/assets/climbing/` et les données de parcours dans `crates/pyren3d-viewer/climbing/`.

### Vues aériennes et cartes

La [caméra](../crates/pyren3d-viewer/climbing/aerial.js) utilise trois panoramas obliques de 2 400 × 1 500 pixels. Le zoom et le déplacement recadrent chaque rendu. L’angle de vue reste fixe. À [Zirbenwald](../tools/cliff-drone-zirben.py) et sur [El Capitan](../tools/cliff-drone-elcap.py), le tracé est reprojeté avec les paramètres de la caméra Blender et la profondeur des points du profil. Le relief de la paroi provient du relevé. Les arbres, le terrain alentour et les arrière-plans sont modélisés. Les lacunes du scan peuvent laisser apparaître ce décor, notamment sur David. Les trois voies fictives des [Pyrénées](../tools/cliff-drone-pyrenees.py) partagent un paysage synthétique.

Les [cartes](../tools/cliff-maps.py) couvrent chacune 24 × 15 km, nord en haut. Le générateur télécharge quatre tuiles [Copernicus GLO-30](https://registry.opendata.aws/copernicus-dem/), vérifie leurs empreintes, interpole les altitudes sur une grille locale et génère un relief ombré avec des courbes tous les 100 m. La résolution des mesures reste de l’ordre de 30 m. Les repères situent approximativement les secteurs de [Zirbenwald](https://www.freytagberndt.com/media/pcs-share/pdfia/9783946613008.pdf#page=7) et d’[El Capitan](https://en.wikipedia.org/wiki/The_Nose_%28El_Capitan%29). Dans la Maladeta, le relief est réel et le secteur est fictif. Ces cartes servent à situer la partie, sans itinéraire d’approche utilisable sur le terrain.

Après la préparation des relevés ci-dessus, utilise Blender 5.3 et `uv` depuis la racine du dépôt. Les quatre scripts écrivent les six fonds dans `crates/pyren3d-viewer/assets/climbing/` et les cotes dans [map-data.js](../crates/pyren3d-viewer/climbing/map-data.js). Le jeu fonctionne ensuite hors ligne.

```sh
blender -b --factory-startup -t 3 --python-exit-code 1 -P tools/cliff-drone-zirben.py
blender -b --factory-startup -t 3 --python-exit-code 1 -P tools/cliff-drone-elcap.py
blender -b --factory-startup -t 3 --python-exit-code 1 -P tools/cliff-drone-pyrenees.py
uv run tools/cliff-maps.py
```

### Personnage articulé de David

Le [générateur Blender](../tools/cliff-rig.py) assemble le [visage](../tools/cliff-face.py), le corps, le casque et le matériel. Dans la [scène WebGL](../crates/pyren3d-viewer/climbing/crag.js), les [os du grimpeur](../crates/pyren3d-viewer/climbing/rig.js) déforment le maillage des membres selon le poids attribué à chaque sommet. Les quatre doigts se ferment ensemble. Le pouce reste en opposition. Le textile et les sangles suivent le corps. Le grimpeur projette une ombre dynamique sur les triangles de la voie. Le panorama à 360° et le sol sont des illustrations.

Depuis la racine, avec Node 24, les dépendances npm et Blender 5.3, prépare les scènes du matériel et du grimpeur de la section suivante. Le ciel utilise aussi la scène aérienne de Zirbenwald. Régénère les ressources en exécutant ces commandes.

```sh
blender -b --factory-startup -t 3 --python-exit-code 1 -P tools/cliff-sky.py
blender -b --factory-startup -t 3 --python-exit-code 1 -P tools/cliff-scree.py
node tools/cliff-motion.mjs
blender -b --factory-startup -t 3 --python-exit-code 1 -P tools/cliff-rig.py
```

Le [script de mouvement](../tools/cliff-motion.mjs) échantillonne les quatre premiers gestes du trajet de référence à 24 images par seconde. Pour examiner le ballant, exécute `node tools/cliff-motion.mjs --swing` à la place de la commande Node ci-dessus. Cette variante enregistre deux lâchers de main, un lâcher de pied et une correction du bassin. Chaque image correspond à cinq pas du moteur dynamique.

Sur David en 3D, observe le premier déplacement du pied gauche entre les images 68 et 81. Le [genou](../crates/pyren3d-viewer/climbing/anatomy.js) commence à se plier dès que le chausson quitte la roche. La jambe évite ainsi de se tendre à fond puis de se replier brusquement. En désescalade, la pointe s’abaisse pour chercher le rebord inférieur. À mesure que le chausson se pose, le bassin s’ajuste à la portée de la jambe. Ces gestes ne changent ni les prises choisies ni les efforts calculés. La réduction des animations les désactive.

Le dernier export produit le [modèle du jeu](../crates/pyren3d-viewer/climbing/rig-data.js) et la scène animée `target/esc-check/rig/climber.blend`. Le jeu calcule la pose à chaque image à partir des gestes du joueur. Three.js est livré localement avec la version compilée par Trunk.

Pour examiner les gestes sur le relevé détaillé, [assemble la scène](../tools/cliff-ascension.py) avec le maillage de David et le sol illustré. La caméra suit la progression verticale pour que le décalage latéral du bassin reste lisible. Le fichier `target/esc-check/rig/david.blend` contient les 196 images clés, le modèle, la texture du sol et les crédits. Ajoute `-a` à la commande pour calculer la séquence complète.

```sh
blender -b --factory-startup --python-exit-code 1 -P tools/cliff-ascension.py
```

### Rendus du jeu

Les scènes de la [vallée](../tools/cliff-valley.py), du [granite](../tools/cliff-granite.py) et du [matériel](../tools/cliff-kit.py) sont modélisées et éclairées avec Blender. Le navigateur charge les [rendus WebP](../crates/pyren3d-viewer/assets/climbing/) pour garder la manipulation des membres fluide sur téléphone. Le sac avec ou sans couchage suit le torse ou reste posé sur la paroi. Le granite se répète verticalement sur 12 m. La vallée est un paysage fictif inspiré des Pyrénées.

Le [grimpeur](../tools/cliff-climber.py) possède une animation 3D dans la scène Blender. En dehors de la scène WebGL de David, le navigateur réutilise les éléments du corps rendus par Cycles et treize vues de la tête. Le rendu de la [dégaine](../tools/cliff-quickdraw.py) comprend la plaquette, les deux mousquetons et la sangle. Le trait de corde traverse le mousqueton inférieur après fixation.

L’[animation en jeu](../crates/pyren3d-viewer/climbing/motion.js) suit la main ou le pied déplacé plus vite que le bassin. Les appuis restés sur la roche servent de points fixes pour la cinématique inverse. Le regard accompagne le geste, les épaules roulent sous le cou et le sac suit la rotation du dos. Le chausson se soulève avant de reprendre appui. L’amortissement est visuel, le calcul des efforts tient compte du lâcher immédiatement. Le réglage système de réduction des animations supprime les transitions et la respiration.

La [lumière](../crates/pyren3d-viewer/climbing/lighting.js) évolue avec l’heure de l’ascension. La lumière rasante du matin et du soir allonge l’ombre portée du corps. Les ombres sous les doigts et les chaussons s’estompent quand ils quittent la roche. Les ombres du relief de Zirbenwald sont précalculées dans Blender et conservent leur orientation. Dans le rendu 2D, le navigateur projette l’ombre du grimpeur sur un plan local, ce qui simplifie les creux et surplombs.

Pour atténuer les reflets sur les mains et les bras, le matériau de peau dans Blender utilise une rugosité de 0,81, une intensité spéculaire de 0,14 et une légère variation de pigmentation. La nuque dessinée dans le navigateur reprend ces tons. Ces choix visuels préservent les reflets du casque et du métal et n’interviennent pas dans l’adhérence. Après une modification de la peau, régénère le corps et les treize orientations de la tête.

Pour régénérer les images avec Blender 5.3.1 et Cycles, lance ces commandes à la racine du dépôt. Elles remplacent les rendus du jeu et enregistrent les scènes modifiables dans `target/esc-check/`. Aucun fichier Blender n’est chargé par le navigateur.

```sh
blender -b --factory-startup -t 4 --python-exit-code 1 -P tools/cliff-kit.py
blender -b --factory-startup -t 4 --python-exit-code 1 -P tools/cliff-climber.py
blender -b --factory-startup -t 1 --python-exit-code 1 -P tools/cliff-climber.py -- --heads
blender -b --factory-startup -t 4 --python-exit-code 1 -P tools/cliff-quickdraw.py
blender -b --factory-startup -t 5 --python-exit-code 1 -P tools/cliff-granite.py
blender -b --factory-startup -t 4 --python-exit-code 1 -P tools/cliff-valley.py
```

Pour exporter une démonstration animée sur David, régénère d’abord le relevé de Zirbenwald et installe FFmpeg. Les deux scènes et la séquence de six secondes à 24 images par seconde sont écrites dans `target/esc-check/grace/`. Ce mouvement a été créé pour illustrer le transfert entre appuis.

```sh
blender -b --factory-startup -t 4 --python-exit-code 1 -P tools/cliff-climber.py -- --david
```

### Export des voies de l’école

Le [moteur des gestes](../crates/pyren3d-viewer/climbing/engine.js) et la [scène](../crates/pyren3d-viewer/climbing/scene.js) sont communs aux deux entrées. Le gros plan projette une géométrie locale sur un canvas 2D. Le [grimpeur articulé](../crates/pyren3d-viewer/climbing/climber.js) adapte ses poignets et ses chaussons aux [prises du granite](../crates/pyren3d-viewer/climbing/rock.js). La paroi est une création pour le jeu. Le tracé d’Aventure reste celui de `prairie` dans le [catalogue](../crates/pyren3d-terrain/voies.v1.json). Les deux ancres du massif correspondent au départ et à l’arrivée en jeu, pas à une mesure de la paroi réelle.

L’export concerne les cinq voies de l’école. Depuis la racine, avec Node et Blender disponibles, crée un nouvel export dans un dossier vide.

```sh
node tools/prairie-blender.mjs /tmp/rocher-prairie
```

Le script produit `prairie.json` et `prairie.blend`, puis rouvre le fichier Blender pour vérifier les dimensions et les origines. Les variantes occupent le même espace. Affiche une seule collection de prises à la fois. Seule *Premiers pas* est visible au départ.

- L’unité est le mètre. L’origine est au centre du pied de la paroi. X va vers la droite, Y vers l’intérieur de la roche et Z vers le haut.
- Chaque objet porte le nom `voie.prise.type`. L’origine de la prise est le point de contact. Conserve les propriétés `route`, `hold_id` et `kind`. Les identifiants p0 à p39 sont propres à chaque variante.
- Les sommets du granite sont en coordonnées locales de paroi. Les sommets des prises sont relatifs à leur point de contact. L’anneau de moulinette est commun aux cinq variantes.
- L’export va du jeu vers Blender. Les retouches du fichier Blender ne sont pas encore relues par le navigateur.

## Vérification

```sh
npm ci --ignore-scripts
node --test crates/pyren3d-viewer/{climbing-engine,climbing-contact,climbing-balance,climbing-transfer,climbing-anatomy,climbing-motion,climbing-grip,climbing-cliffs,climbing-wall,climbing-zirben,climbing-elcap,climbing-aerial,home,adventure,adventure-cache}.test.mjs
cargo test --locked -p pyren3d-terrain prairie_ascent
# Avec les tuiles générées
cargo test --locked -p pyren3d-terrain --bin adventure rock_replay -- --ignored
```

Pour tester la liaison avec la simulation Rust dans Chromium, installer les dépendances npm et les tuiles de la Maladeta, puis lancer depuis la racine du dépôt les commandes suivantes.

```sh
npx playwright install chromium
(cd crates/pyren3d-viewer && trunk build --release)
node scripts/test-sports.mjs
node scripts/test-escalade-aventure.mjs
```

Le premier script vérifie la chute sur corde, le balancement, la pause, la reprise des appuis et le retour à la tentative sur ordinateur et écran tactile simulé. Il contrôle aussi l’accès depuis l’accueil, l’aperçu de David, les quatre cadrages WebGL 2, la caméra libre, le tableau des efforts et le premier appui après un transfert à gauche puis à droite. Il dézoome à la molette et au pincement, déplace la carte, recentre le secteur et vérifie le retour à la même hauteur. Il contrôle ensuite le poids du matériel, l’annulation d’un départ, les deux étapes de l’ancrage, le déplacement du bassin et d’une main, le retour au sac, le sommeil et le dézoom sur 720 m. Sur El Capitan, il sélectionne une hauteur depuis la vue drone, fait défiler le profil puis retrouve le grimpeur. Il rejoint enfin l’école pour vérifier le geste continu, le clavier, l’annulation tactile, le transfert à deux doigts et le changement de voie. Les deux scripts acceptent le chemin du répertoire compilé en argument et la variable `CHROMIUM_PATH` pour utiliser un navigateur déjà installé.

Le second crée une sauvegarde locale isolée avec le kit au pied du rocher, sans contacter de compte ou de serveur. Chromium doit pouvoir initialiser WebGPU. Le test désactive le rendu du paysage 3D et conserve la simulation, la paroi et les commandes du jeu.

- Sur ordinateur, il joue la voie au sec puis sous la pluie. Il vérifie le signalement des pinces au clavier, les arrêts entre les gestes, la confirmation du sommet, le rappel, la fatigue au départ suivant et une deuxième ascension classique.
- Sur téléphone émulé, il démarre sous la pluie avec 35 % de fatigue. Il vérifie le délayage, le premier geste tactile, le passage à un rocher encore humide après l’averse et la conservation de la position et de la fatigue à la reprise.

Sur téléphone et ordinateur, vérifier l’accès depuis l’accueil, la sélection d’une voie, la pause, les quatre appuis et le retour. Au pied du rocher en Aventure, comparer la présence de l’option en solo équipé et son absence en cordée. Vérifier la reprise en cours de longueur, le demi-tour et l’arrivée avant de lancer un rappel.
