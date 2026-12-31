# Aventure · Recette de la branche

Le [parcours de prise en main](aventure-marche.md) décrit les commandes. Le [plan de livraison](aventure-livraison.md) décrit les scénarios initiaux A à I et distingue les mesures locales des critères d’ouverture. Les essais suivants utilisent uniquement des profils fictifs, des fichiers locaux et des bases jetables.

## Reproduire l’arrivée au refuge

Construire le terrain comme indiqué dans le [README](../README.md#generate-the-maladeta-tiles), puis exécuter ces commandes depuis la racine du dépôt. Les versions des outils et les dépendances figurent dans le [guide du dépôt](../AGENTS.md).

```sh
(cd crates/pyren3d-viewer && trunk build --release)
python3 -m http.server 8080 --bind 127.0.0.1 --directory crates/pyren3d-viewer/dist
```

1. Dans un profil de navigateur neuf, ouvrir [le jeu](http://127.0.0.1:8080/), se connecter avec un compte de test et choisir **Aventure**. Vérifier le départ unique près du van sur le parking de l’**Hospice de France**, le solde initial de 300 gouttes et la consultation du catalogue sans possibilité d’achat.
2. Choisir **Explorer librement** puis **Rejoindre · Hospice de France**. Vérifier que le personnage suit la voie d’accès, contourne les véhicules et rejoint les marches de la façade en bois. Vérifier que le premier tampon rapporte 30 gouttes avant la porte, en plus des gains de marche et des éventuelles observations d’animaux. Vérifier que les retraits, les achats, les kits et l’eau gratuite restent verrouillés à l’extérieur. Relever le solde puis choisir **Entrer au refuge**.
3. Vérifier la mention **Kit de départ équipé** et un solde inchangé. Dans **Équipement**, vérifier la tenue, la frontale, les deux mains libres, la ceinture de 2 L, la flasque pleine de 500 ml et la barre. Boire 150 ml puis sortir et entrer à nouveau. Vérifier que le kit reste unique, que le tampon ne rapporte plus de gouttes et que la flasque contient 350 ml.
4. Lancer une sieste de 20 min. Toucher la carte, fermer le jeu et recharger après quatre secondes. Vérifier la déduction de ces quatre secondes, puis choisir **Se réveiller**. La sortie reste ouverte sans reprise automatique du guidage. Comparer le personnage, le solde et l’eau. Refaire le test en fermant l’onglet pendant un imprévu.
5. Pour vérifier le repli hors ligne, laisser le jeu enregistrer son cache, puis couper le réseau. Depuis le catalogue local, choisir **Reprendre Aventure sur le terrain de base**. Faire un achat au refuge, fermer et reprendre. Dans un profil de test distinct, retirer une tuile essentielle du cache. La reprise doit disparaître et la partie locale rester intacte.

### Glisser du matériel

Lancer `node scripts/bench-adventure-mobile.cjs` depuis la racine. Le scénario du sac utilise des inventaires générés par le moteur, le toucher sous Chromium et la souris sous WebKit. Il contrôle la sélection simple, le refus sur un porte-flasque, l’annulation, le dépôt unique d’une barre dans la poche de veste et la prise en main d’une purée parmi trois.

Le même test vérifie les deux silhouettes pour chaque article visible et chaque emplacement autorisé. Il contrôle que le jeu dessine le bon calque de vêtement, que chaque découpe a un fond transparent et que ses pixels diffèrent des autres.

Sur ordinateur et téléphone, tester **Coureur** puis **Coureuse**. Dans **Personnage** et **Équipement > Sur moi**, vérifier la vue 2D en pied. Dans **Sur moi**, vérifier que la silhouette reste centrée entre les emplacements, avec la même marge au-dessus de la tête et sous les chaussures. Vérifier l’absence de commande de rotation et de changement de vue avant et après un essayage. Ouvrir la fiche d’un article, agrandir son image puis la réduire. Essayer une polaire sous une veste. Vérifier le col, les poignets et les chevilles en vue agrandie. Avec un sac compatible, essayer les bâtons en alternant **En main** et **Au sac**. Fermer la fiche et vérifier que la tenue et le rangement d’origine restent intacts.

Ouvrir **Équipement** sans sac puis avec une ceinture. Vérifier la vue d’ensemble et les deux mains. Au refuge, ouvrir puis fermer le coffre et la boutique avec **Échap**. Sur un 12 L, placer une barre en poche latérale. Essayer un 5 L et vérifier que le conflit est expliqué avant le remplacement. Tester aussi le passage au 5 L après avoir déplacé la barre.

Au refuge gardé, avec un déficit hydrique de 13 ml et 45 g de glucides emportés, vérifier que **Sur moi** affiche les glucides et un seul trait avant **Vestiaire**. Le déficit reste visible dans la préparation du trajet. Vider la réserve d’eau et vérifier que le sac le signale.

Avec deux flasques, garder l’eau à gauche et préparer une boisson à droite. Vérifier le nom, les glucides et le volume sur la bonne bretelle. Refaire le test en choisissant la flasque avant la poudre, puis par glisser-déposer dans les deux sens. Sélectionner une poudre et une flasque compatible, puis une flasque contenant déjà une boisson. Vérifier que la confirmation disparaît et qu’aucune dose ne part dans la première flasque. Les bâtons dans les mains en marche, vérifier que le tuyau permet de boire et que la préparation réclame une main libre.

Au refuge sur grand écran, ouvrir un kit enregistré et chercher une barre dans la liste. Effacer la recherche et filtrer sur l’eau. Sélectionner une pastille puis une flasque vide. Vérifier que seule cette flasque attend une pastille et que le kit reste ouvert.

Avec une purée en main et deux dans le sac, ouvrir **Fiche** depuis le sac. Déplacer une portion vers la ceinture avant. Vérifier le délai du sac et la présence d’une purée à chaque endroit. Avec deux purées identiques en main, sélectionner la main droite puis ouvrir les rangements du sac et y ranger la portion. La main gauche doit rester occupée.

1. Sur le gilet 5 L, sélectionner la barre puis saisir la flasque sans la sélectionner. Vérifier que les destinations correspondent à la flasque. Viser la case de la bretelle libre puis sa ligne dans la liste. Vérifier que les deux mettent en évidence le même raccourci.
2. Vérifier que la poche arrière est accessible en même temps que les bretelles. Saisir une ration dans une poche du sac, viser une poche du short depuis le plateau et relâcher. Vérifier l’emplacement, le délai et la quantité restante. Refaire le geste en relâchant hors cible. Le contenu doit rester inchangé.
3. Dans **Équipement**, sous **Sur moi**, glisser la barre vers une main, changer de côté puis remettre la barre dans le sac. Vérifier aussi le déplacement par les boutons de la fiche. Au refuge, déposer et reprendre un objet déjà possédé via le coffre.
4. Hors refuge, glisser une pile de trois purées Baouw du compartiment principal du sac de 5 L vers la main droite. Après les 12 secondes de jeu annoncées, vérifier que la main gauche est libre et que deux purées restent dans le sac. Manger celle de droite doit libérer la main sans nouvel accès au sac.
5. Avec trois purées, en placer une dans la ceinture avant du sac de 5 L, une en main et garder la dernière dans le compartiment principal. Vérifier **Manger ×1** en main et **×1** dans la barre. Manger les deux portions accessibles et vérifier que le raccourci disparaît. Les bâtons sur les fixations du 5 L doivent rester visibles.
6. Avec la ceinture de 2 L, vérifier que la barre de départ et la flasque apparaissent ensemble. Ajouter des objets différents dans le compartiment de la ceinture, y compris une poudre. Toucher la poudre doit afficher ses options sans la consommer. Avec dix objets, vérifier le retour à la ligne sur ordinateur et toucher le dernier objet après un balayage sur téléphone. Le [test des commandes](../scripts/viewer-controls.test.mjs) couvre aussi ce dernier bouton sans raccourci clavier.
7. Depuis la barre de la ceinture de 2 L, glisser deux fois la pile de trois Baouw, une fois vers chaque main. Vérifier **Manger ×1** de chaque côté, **×1** dans la barre et une charge inchangée. Relâcher une flasque sur une main occupée puis en dehors des mains. Aucune gorgée ne doit être bue. Libérer une main et y glisser la flasque. Refaire le parcours sur téléphone en vérifiant que le balayage horizontal fait défiler la barre et que l’appui long ouvre les options.
8. Avec une Baouw dans chaque main, glisser celle de gauche vers la barre, puis celle de droite. Vérifier que seule la main choisie se libère à chaque geste et que le compteur revient à **×3**. Refaire dans l’ordre inverse. Avec une flasque comme seul objet accessible, la prendre, puis la déposer sur **Ranger ici**. Vérifier que le volume reste identique. Remplir toutes les poches compatibles puis tenter de ranger une ration. Elle doit rester en main, même si le fond du sac est vide.

### Vérifier le tutoriel

Depuis la racine, après installation des dépendances et des navigateurs Playwright, lancer `node scripts/test-adventure-tutorial.mjs`. Le test utilise des états de jeu simulés dans Chromium et WebKit. Il contrôle la suspension, la disparition des conseils devenus inutiles, la reprise par personnage et les choix de fin aux formats ordinateur, téléphone et paysage. Lancer aussi `node scripts/test-adventure-session.mjs` pour vérifier le rechargement du personnage depuis l’historique.

Pour vérifier les commandes avec le relief, refaire le [parcours guidé](aventure-marche.md#mes-premiers-pas-dans-les-pyrénées) sur un personnage neuf. Sur téléphone, vérifier que les premières étapes dégagent le terrain, puis que le volet affiche le guidage et la consigne au bon moment. Suspendre et recharger, puis reprendre via **Carnet > Guide**. À l’étape 5, boire une gorgée, suspendre, remplir la flasque puis reprendre. Vérifier que le choix de la boucle apparaît à l’étape 6 et reste proposé après rechargement. Démarrer une sortie, dépasser 1 km et consulter les exploits. Au retour, terminer la sortie, entrer au refuge et ouvrir le journal. Choisir la boucle des prairies doit afficher sa fiche sans lancer la marche.

Vérifier également ces variantes du parcours.

- À l’étape 3, toucher le sol assez loin pour avoir encore une marche **À vue** après trois mètres. **Rejoindre** doit remplacer la marche en un geste.
- À l’étape 6, comparer une boucle de jour, une boucle de nuit avec frontale éteinte et une flasque insuffisamment remplie. Vérifier la cible du guide après chaque changement. Le guide ne doit jamais encadrer **Partir quand même**.
- Comparer **Suivre seulement** et **Suivre et enregistrer**. Seul le second choix démarre un nouveau chrono. Une annulation du remplacement d’itinéraire doit laisser le chrono et le trajet intacts.
- À l’étape 9, suspendre l’enregistrement. Vérifier la cible **Reprendre l’enregistrement** et le maintien de la progression vers le kilomètre.
- Rentrer avec une sortie en cours, en pause puis sans sortie. Dans les deux premiers cas, vérifier que fermer le Journal laisse la sortie ouverte. **Terminer et voir le bilan** doit sélectionner le nouveau bilan, conserver l’expédition et débloquer les choix du gardien. Sans sortie, le guide peut conclure dès l’ouverture du Journal.

### Fil d’événements

Sur mobile et ordinateur, vérifier que l’arrivée affiche **Hospice de France** avec +30 et le succès **Premier refuge**. Continuer jusqu’à la porte et vérifier que le tampon ne se répète pas. Vérifier qu’un achat, un essai et une reprise ne répètent pas la récompense. Lors d’une observation, la prime apparaît seulement pour la première rencontre de l’espèce. Contrôler que trois lignes au maximum restent visibles et que les suivantes prennent le relais.

### Succès et climat

1. Dans la boutique, vérifier que le short double reste verrouillé avant **Premier lac**. Retirer gratuitement la montre GPS, acheter un gel et vérifier que seul le prix du gel a été débité. Recharger la partie et contrôler les deux objets ainsi que le solde.
2. Au refuge et au bivouac, tester 8 h de sommeil à partir de 22 h. Hors changement d’heure, vérifier le réveil prévu à 6 h et le décompte réel de 2 h 27 min 42 s environ. Reprendre après 20 min réelles puis choisir **Se réveiller**. Vérifier les 65 min de jeu écoulées, l’absence de bilan de fin d’étape et la conservation des progrès en cours. Refaire le test en revenant après l’échéance. Deux rechargements doivent donner une seule clôture, sans déplacement ni deuxième petit-déjeuner.
   Contrôler que dix minutes réelles font avancer l’horloge du massif de 32 min 30 s hors changement d’heure. Comparer les saisons et la météo au même endroit sur deux appareils à l’heure. Vérifier le fonctionnement sans accès aux prévisions en ligne. Les tests du [climat](../crates/pyren3d-terrain/src/sortie/sim/aventure/climate.rs) couvrent les fréquences et les transitions.

### Distinguer une sortie de l’expédition

1. Sur ordinateur, vérifier que les trois panneaux restent visibles, y compris après un déplacement et une réinitialisation. Sur téléphone, passer des jauges aux mains puis à l’activité avec deux balayages rapprochés vers la droite à la même hauteur. Contrôler que la caméra reste fixe, que **Sentiers** apparaît sans le raccourci I et que le premier refuge annonce les expéditions. En 320 × 568, toucher deux fois **Terrain** puis **Activité** avec puis sans réduction des animations. Ni la carte ni l’historique ne doivent s’ouvrir. Vérifier la présence de l’altitude et du terrain sans sortie en cours.
2. Démarrer une sortie et suivre le GPS jusqu’à l’Hospice. Mettre l’enregistrement en pause pendant la marche. Le profil et les compteurs restent fixes, le trajet et les besoins évoluent. Vérifier qu’aucune expédition ne peut démarrer devant la porte. Au clavier, activer successivement le démarrage, la pause et la reprise avec Entrée. Le focus reste sur la commande qui remplace la précédente.
3. Entrer, choisir un objectif et démarrer l’expédition. Vérifier que le drapeau **Expédition** et la mention **Sortie en pause** apparaissent ensemble. Ouvrir la fiche dans le volet. Vérifier la récompense et la consigne sans masquer le terrain. Laisser la fiche ouverte dix secondes à l’arrêt, consulter la faune, les aptitudes ou le trajet puis revenir. Toucher **Abandonner** puis **Annuler** et **‹ Activité**. Sur téléphone, changer de volet puis revenir avec un balayage. Reprendre, marcher et toucher **Terminer**. Le bilan doit confirmer que l’expédition continue. Recharger et retrouver la sortie dans l’historique et l’objectif sur le terrain. L’abandonner sans perdre le bilan.
4. Démarrer une autre expédition à l’intérieur sans sortie active. Vérifier le départ automatique de la sortie. Une sieste la conserve, une nuit complète la clôt et garde l’objectif. Sur une partie distincte, vérifier que les secours interrompent la sortie et annulent une quête de lieu.
5. Depuis un refuge, démarrer une expédition vers un sommet et lancer le guidage. Vérifier que le nom figure uniquement dans le bandeau de guidage dans la vue **Activité**. Ouvrir la fiche puis revenir avec **‹ Activité**. La fiche précise la distance à vol d’oiseau. Le résumé affiche uniquement la distance du trajet et une seule altitude cible. Vérifier le retour du libellé sous la boussole en passant aux jauges. Interrompre le guidage en marchant librement. Le sommet reste nommé une seule fois tant que le trajet peut être repris. La distance à vol d’oiseau reste dans la fiche. Vérifier le bandeau **Guidage en pause** sur ordinateur, puis sur téléphone en portrait et paysage. Mettre aussi la sortie en pause. Vérifier les deux libellés **Reprendre le guidage** et **Reprendre la sortie**. Choisir **Terrain** et vérifier que les deux barres remplacent le point orange. Relancer uniquement la sortie. Les boutons **Reprendre le guidage** et **×** mesurent 28 px de haut à l’écran. Toucher juste au-dessus ou au-dessous de leur fond doit aussi fonctionner dans les 44 px de la zone tactile. Reprendre le guidage, l’interrompre à nouveau puis l’annuler. La sortie doit continuer.
6. À trois, valider le départ au refuge. La fiche de l’objectif doit afficher **Objectif commun · 3 participants**. Après un abandon, contrôler le passage à deux participants chez les autres, même si le groupe reste à trois. Sur téléphone, vérifier le repère de groupe depuis les jauges puis rejoindre l’activité par deux balayages. Sur les deux formats, ouvrir **Voir le groupe**, puis une fiche partenaire. Vérifier les écarts, les échanges selon le sac et le passage de tête réservé au chef. Interrompre la marche depuis la fiche. Revenir avec **‹ Groupe** puis **‹ Activité** ou deux appuis sur Échap. Vérifier que **Reprendre le guidage** apparaît et que le chrono continue.

### Reprendre le guidage après un détour

1. Sur ordinateur, lancer le guidage vers l’Hospice puis avancer au clavier le long du chemin. Choisir **Reprendre le guidage**. Vérifier que le personnage continue vers la porte sans revenir au point d’interruption.
2. Sur téléphone, toucher la carte pour avancer à quelques mètres de la trace, entre deux virages. Recharger la partie puis reprendre le guidage. Vérifier que le personnage rejoint la trace au plus près, sans saut de position, puis suit les virages suivants jusqu’à la même destination.

### Garder le cap du drone sur ordinateur et téléphone

1. Sur le parking de l’Hospice, en vue **Drone**, tourner et incliner la caméra puis zoomer avec la molette ou en pinçant l’écran.
2. Cliquer ou toucher le sol à droite du personnage puis à gauche. Vérifier que le personnage change de direction, que le nord reste au même endroit sur la boussole et que les réglages de zoom et d’inclinaison sont conservés.
3. Tourner de nouveau la caméra puis utiliser **Recentrer sur le coureur**. Vérifier que la vue reste en **Drone** et que le cadrage automatique reprend sans interrompre la marche.

### Naviguer en fenêtre flottante

1. Sur ordinateur dans un navigateur compatible, ouvrir **Fenêtre flottante** en vue Drone et passer sur un autre onglet.
2. Glisser sur le relief. Vérifier que la caméra tourne et que le personnage reste sur place. Cliquer sur le sol à côté du personnage. Vérifier que la marche démarre et que la distance restante diminue.
3. En pause, cliquer ailleurs et vérifier que la distance reste fixe. Reprendre, redimensionner la fenêtre et cliquer de l’autre côté du personnage. Vérifier le changement de direction.
4. Fermer la fenêtre, revenir dans l’onglet du jeu et vérifier que les clics sur le terrain fonctionnent toujours après la reprise.

### Rejouer l’approche du Pic Penjat

1. Sur téléphone, démarrer un balayage par un léger décalage vertical puis poursuivre horizontalement. Passer des jauges aux mains et à l’activité puis revenir, en portrait et en paysage. Chaque geste doit changer d’une seule page. Vérifier aussi le défilement vertical des jauges et le transfert d’un objet entre les mains.
2. Depuis l’Hospice de France, choisir le Pic Penjat et lancer le guidage. Au passage raide vers 1 749 m, contrôler que le tracé ajoute un lacet, conserve la destination et ne remet pas la distance parcourue à zéro. Le test `cargo test -p pyren3d-viewer --lib adventure_route -- --include-ignored` rejoue cette approche et six lacets où le suivi s’interrompait entre 1 777 et 2 004 m avec les tuiles locales de la Maladeta.
3. En groupe, suivre un partenaire au moment où le guidage est actif. Contrôler **Suivi du partenaire**, puis **Guidage en pause** si tu arrêtes de le suivre avant le sommet. Reprendre le guidage puis suivre de nouveau le partenaire. Attendre la validation collective à l’arrêt dans le périmètre du sommet. Vérifier que le bandeau de reprise disparaît, y compris après rechargement. Refaire le test avec un trajet suspendu vers un autre lieu et vérifier qu’il reste disponible.
4. Dans les lacets, vérifier que le suivi continue sans retoucher **Suivre**. Si aucun passage ne respecte la limite de pente, contrôler que **Suivi interrompu · pente trop raide** reste lisible à côté de la boussole. Tester en portrait et en paysage, avec et sans montre. Le test `node scripts/bench-adventure-mobile.cjs` contrôle ce placement dans Chromium et WebKit.

### Passer le col de Pinata vers le refuge de Maupas

Sur ordinateur et téléphone, suivre le sentier au sud du col vers 2 116 m
(0,58452° E, 42,71409° N). Traverser les lacets en qualité **Détaillé** puis
**Haute**. Vérifier que le sol reste continu et que le guidage franchit la
jonction sans s’interrompre. Le seuil de marche reste fixé à 50°.

Après [régénération des tuiles fines](mdt05.md#rebuild), lancer
`cargo test -p pyren3d-viewer --lib col_de_pinata -- --ignored`.
Le test reprend les lacets du chemin OSM 121016642 sur les niveaux 4, 5 et 6
et contrôle les altitudes et la pente dans le sens de marche.

### Traverser les Crabioules et un raccord en cours de chargement

Après [régénération du relief](mdt05.md#rebuild), lancer les contrôles du [maillage des arêtes](mdt05.md#permanent-ridge-detail) et du guidage, puis rejouer les cas sur ordinateur et téléphone.

```sh
cargo test -p pyren3d-terrain --lib ridges:: -- --include-ignored
cargo test -p pyren3d-viewer --lib adventure_route -- --include-ignored
```

- Depuis (−6858,14, 4676,91), cap 292,27053°, vérifier la coupe à 6,8 m et à 12 m sur le cap initial, indépendamment de la trajectoire effectivement autorisée. Le maillage et la simulation passent de 3 032,70 à 3 027,08 m. La pente au premier point est négative. Comparer les altitudes dans `pyren3dTrailInfo()` avec `runner.alt` pour la simulation, `ground.alt` pour la surface et `ground.support` pour l’appui. À l’arrêt, parcourir les cinq qualités du relief et revenir en Économe. Vérifier la stabilité de l’altitude, du D+ et du D−.
- À proximité du Maupas, partir de (−5455,3154, 4498,4995) vers 225°. Sans matériel, la montée à 64° doit être refusée dès le départ, sans D+ ni D−. Aux Tempestades, depuis (3937,7551, −3806,4275) vers 357,8865°, la marche monte d’environ 10,76 m sur les 11,13 premiers mètres. Contrôler aussi le nord à (3387,79, 6620,73) en Économe et en Haute. Le pied du Rocher de la prairie se trouve vers 1 388,45 m sur la grille fine.
- Avec le seul index de base (niveau maximal 4), bloquer les requêtes des niveaux 5 et 6. Refaire le cycle des cinq qualités au pic de la Mine sur ordinateur et au Cap des Hounts Secs sur téléphone. Vérifier que `ground.level` reste à 6 sous les pieds et que les altitudes restent respectivement à 2 704,19 et 2 695,47 m, sans dénivelé ajouté.
- En reprise d’une ancienne partie sur la crête, conserver les dénivelés acquis sans facturer le décalage entre les deux grilles. Le test du serveur vérifie aussi la conservation de la descente en attente à la reprise suivante.

- Sur le sentier T5 des Crabioules, suivre les points 175 à 177 du chemin
  OSM 793538869 dans les deux sens, près de 0,53116° E et 42,70216° N.
  En qualité **Détaillé** et **Haute**, le guidage peut ajouter des lacets
  mais doit rejoindre le dernier point. La cuvette qui coupait le sentier
  a été corrigée dans le modèle de relief.
- Sur le Tour de l’Aneto, suivre les points 4 et 5 du chemin OSM 188485326
  en **Détaillé**. Retarder la tuile `5/28/19.u16` en laissant arriver
  `5/28/20.u16`, puis inverser. La marche doit franchir la jonction sans
  pause ni faux mur, même avant la réception de la tuile manquante.
  Les deux altitudes qui servent à mesurer la pente doivent provenir du
  même niveau de détail. À réception, vérifier que les détails lointains se
  mettent à jour et que le relief sous les pieds reste au niveau 6.

### Préparer une sortie depuis l’Hospice

1. Choisir l’Aneto dans **Mon sommet**, suivre un défi et recharger. Les deux objectifs restent distincts. L’Aneto reste visible sur la carte sans gagner de tampon.
2. Comparer les trois boucles chez le gardien. Vérifier leurs distances approximatives de 1,14, 2,05 et 4,03 km, puis les durées, la fatigue finale, le risque thermique et les provisions. La consultation laisse les jauges et les succès intacts.
3. Déposer la flasque au coffre. Sur la grande boucle, ouvrir **Optimiser mon équipement**, fermer sans appliquer et vérifier le coffre. Appliquer ensuite, contrôler le solde et le nouveau bilan, puis comparer un sommet sous 3 000 m en aller-retour à un refuge en aller simple.
4. Franchir 1 km et contrôler le déblocage dans le fil. Au retour, activer **Nouveautés**, retirer la polaire et vérifier qu’elle quitte la liste. Confirmer que les boucles de 2 et 4 km restent disponibles.

### Progression depuis l’Hospice

1. Partir du van sur une nouvelle partie. Entrer à l’Hospice et garder uniquement le kit offert. Vérifier que la polaire et les crampons sont verrouillés.
2. Choisir la **Boucle de l’Hospice** chez le gardien. Lancer la marche sans GPS. Au retour, franchir la porte et vérifier que la boucle a disparu. Retirer gratuitement la polaire, le short thermique et le sac 5 L. Les crampons restent verrouillés.
3. Repartir vers le refuge de Vénasque. Vérifier le franchissement du virage et les succès **3 km**, **5 km** et **500 m D+** en cumulant les deux sorties. Au refuge, retirer les premiers crampons et le sac 12 L sans débit. Vérifier que le GPS de randonnée attend le premier col.
4. Reprendre une ancienne sauvegarde de 4 km avec les premiers crampons encore en boutique. Vérifier que leur retrait reste possible, que **3 km** est acquis et que **5 km** reste à atteindre. Sauvegarder et recharger pour contrôler que les anciens droits restent inchangés.

### De Vénasque à l’Aneto

1. Vérifier à Vénasque que le gardien propose le pic de Sauvegarde comme premier sommet quand la voie est ouverte. Une destination choisie explicitement reste prioritaire.
2. Comparer deux départs du même point avec le sac 12 L et les crampons. Pour le second, prendre aussi un petit-déjeuner froid, six barres et la poche de 2 L remplie. Passer par le port de Vénasque et le pic de Sauvegarde. À la Rencluse, vérifier le retrait gratuit de la corde, du baudrier et du piolet Ride.
3. En dehors du service chaud, vérifier que le menu complet reste indisponible. Reprendre à l’ouverture, remplir les contenants, acheter neuf barres, prendre un menu montagnard complet et dormir une fois. Vérifier le débit de 40 gouttes pour le menu, la digestion et la compensation du déficit hydrique sans remplissage automatique des gourdes.
4. Comparer le niveau de glucides au sommet à intensité identique. Contrôler le refus en solo sur le glacier quand la cordée est obligatoire. Confirmer l’arrivée collective une seconde fois et vérifier que les récompenses ne sont créditées qu’une fois.

### Reprise après un repas

1. Sur ordinateur puis sur téléphone, manger plusieurs barres et boire une gorgée jusqu’à provoquer **Troubles digestifs**. Noter la distance, le chrono, les gouttes, les réserves du sac et les quantités en digestion. Fermer puis rouvrir dans la minute. Vérifier que la question et les apports en attente sont conservés.
2. Repartir de cette sauvegarde après dix minutes puis après plusieurs heures. Comparer les quantités encore en digestion. Après une longue absence, vérifier que le personnage se sent bien et peut remanger. Contrôler que la question locale a disparu et que les autres compteurs sont inchangés. Recharger aussitôt et vérifier que les apports absorbés ne sont crédités qu’une fois.
3. Refaire le test en laissant la question ouverte pendant une mise en veille, puis avec la pause du jeu. Pendant une sieste, fermer le jeu pendant une minute. Au retour, le décompte doit avoir diminué d’une minute réelle. En suivi vérifié, reprendre une question en attente sur le serveur et vérifier que la réponse est toujours demandée.

### Cartographie progressive

1. Vérifier sur ordinateur et mobile qu’au départ la boussole indique le refuge, que la vue Carte est absente et que le carnet ne propose aucune carte. Marcher plus de 10 m et ouvrir le carnet. Les secteurs inexplorés restent masqués aux trois échelles.
2. Noter le pourcentage parcouru et les tampons. Après 3 km cumulés, retirer gratuitement la carte locale et vérifier que le relief et les sentiers apparaissent sans progression supplémentaire. La déposer au coffre et vérifier que la trace et les lieux identifiés subsistent après rechargement.
3. Équiper la montre. Vérifier la mini-carte, passer à la carte 3D puis revenir. Reprendre la trace en sens inverse. Le calcul vers un autre repère reste indisponible jusqu’à ce que le GPS de randonnée soit porté. Vérifier les conseils du gardien sans appareil.

### Sommets sur la carte et dans le passeport

1. Ouvrir la carte d’une partie neuve sur ordinateur et téléphone. À l’échelle de 500 m, cadrer la crête entre le Pico del Alba et la Maladeta. Vérifier que le Pico Cordier et le Pico Sayó sont sélectionnables même dans la brume. La fiche donne l’altitude et la distance sans proposer de trajet.
2. Zoomer sous 500 m puis sous 200 m. Vérifier l’apparition des autres sommets nommés puis des pointes sans nom. Dézoomer pour vérifier leur disparition. Désactiver puis réactiver **Explorer > Calques et traces > Sommets**. Sur téléphone, choisir **Terrain** et ouvrir **Outils de la carte** pour accéder à ces commandes. Refaire le contrôle en carte 2D.
3. Dans **Carnet > Collections > Passeport > Sommets**, vérifier les deux listes **À voir**. Compter 85 sommets de 3 000 m ou plus, dont le Pequeño Pico Portillón à exactement 3 000 m, et 343 autres, en incluant les sommets déjà repérés ou visités. Vérifier que la consultation ne change ni les tampons, ni les gouttes, ni le défi **Les quinze géants**.
4. À l’échelle de 20 m, cadrer le Pico Perdiguero. Garder le focus sur son icône pendant une actualisation du journal. Vérifier que l’icône et son nom restent visibles tant que la place suffit. Le banc mobile simule aussi une première visite entre deux images de la carte. Le bouton doit conserver sa position et le focus quand son contour change.

### Matériel et secours

1. Sur une descente glissante, vérifier que les crampons sont conseillés avec la distance approximative. Partir sans eux, en manuel puis au GPS. Vérifier séparément qu’une cordée trop petite reste bloquée sur un passage obligatoire.
2. En partie locale, provoquer une défaillance avec une flasque pleine. Mettre le jeu en pause au cours du décompte, quitter et reprendre. Vérifier que le temps restant est conservé. Appeler et contrôler le coût, le retour au dernier refuge et les 500 ml toujours présents.
3. Rejouer une chute avec une trousse. Vérifier que la trousse est conservée et que le départ est immédiat. Sur une autre sortie, laisser expirer le décompte. Vérifier le vol de 10 secondes, le départ sans attente, le décès dans le bilan, le solde nul, les contenants vides, le matériel et les découvertes. Recharger la partie au refuge, remplir la flasque et repartir.

Les temps ci-dessous datent d’avant l’ajout du dernier virage. Pour les reproduire sur la révision historique, sélectionner **Sentier de La Rencluse**. La référence utilise le moteur de `main` à la révision [c58bd09](https://github.com/AMoreaux/Herisson/commit/c58bd09e46874feac821250b14454acca0f61f7c), les règles Aventure 1, le catalogue du 17 décembre 2026 et le terrain Maladeta GLO-30 niveau 4 pour les contrôles de visite. L’activation des détails fins dépend du navigateur. Les deux témoins Chromium utilisent un écran de 1 240 × 780 et une émulation tactile de 390 × 844. Les graines d’imprévu sont respectivement `2412183166` et `1608172851`. Les marches utilisent le scénario de repli Beau froid. La date civile du second témoin est fixée au 14 juillet à 9 h UTC. Un contrôle complémentaire avec Safari 17.0 sur iPhone 15 simulé couvre la création de l’avatar, le départ GPS et l’ouverture des records et des voies. Un téléphone physique reste à tester.

| Témoin après mise à jour du modèle thermique | Distance relevée à l’entrée | D+ | Solde avant et après achat | Temps réel jusqu’à l’achat |
| --- | ---: | ---: | --- | ---: |
| Chromium sur ordinateur | 1 549 m | 238 m | 131 puis 81 gouttes | 9 min 20 s |
| Chromium avec écran tactile émulé | 1 550 m | 238 m | 131 puis 81 gouttes | 9 min 20 s |

Ces temps historiques incluent les anciennes décisions de froid et la confirmation de la commande. Depuis, le [froid progressif](aventure-conditions.md#exposition-au-froid) a remplacé ces décisions. Le test relève la position toutes les six secondes environ. Le GPS s’arrête dans la zone du refuge. Sur les deux formats, le test hors ligne séparé a aussi retrouvé la flasque avec 350 ml après réouverture. Si le catalogue s’ouvre pendant l’écriture du cache, il vérifie à nouveau la disponibilité une fois l’écriture terminée. Une ressource manquante empêche la reprise sans toucher à la sauvegarde.

Un autre essai avec l’écran tactile émulé et le suivi des commandes a pris 9 min 39 s jusqu’à l’achat. Le personnage a atteint le refuge après 1 550 m et 238 m de montée. Le solde personnel est passé de 131 à 81. Le moteur de vérification a pu rejouer les commandes enregistrées, valider le même refuge et débiter la flasque une fois. Sa trajectoire et ses conditions propres donnent 1 454 m à la validation, puis un solde de 118 après l’achat. Le classement retient les valeurs du moteur de vérification. Cette mesure distingue le rejeu hors réseau du test HTTP avec compte.

Le [rejeu à conditions fixes](aventure-records.md) mesure séparément le temps de marche du personnage neuf avec le scénario Chaud. Depuis le parking, le trajet simulé prend 11 min 30 s à 65 %, contre 8 min 05 s depuis le sentier. Les deux départs restent distincts dans les records. L’avance au départ ne vaut ni entraînement, ni tampon, ni gain de monnaie.

## Vérifier les paysages en Aventure

1. Sur ordinateur puis sur téléphone, rejoindre les abords de l’Ibón de Villamuerta en Aventure. En vue 3D, chercher une vue dégagée à plus de 100 m de la rive. Vérifier que le lac reste visible même quand le marcheur est loin de l’eau.
2. S’approcher de la rive nord, regarder vers le sud et comparer un vent faible puis fort avec [l’injection météo locale](meteo.md). Le relief se reflète dans l’eau calme et le vent trouble le reflet. Vérifier que les arbres tout près de la caméra s’effacent sans masquer le marcheur.
3. Basculer sur la carte puis revenir en vue Orbitale ou Drone. Les lacs sont bleus sur la carte et retrouvent leurs reflets en 3D. Contrôler que le guidage reste disponible et que le passage sur la carte ne fait pas disparaître la neige accumulée.
4. Vérifier que la météo et l’heure restent celles d’Aventure et que les commandes des Parenthèses restent absentes.

### Vérifier le paysage sonore

1. Après une interaction, marcher en vue Poursuite puis en Drone sur téléphone. Comparer les pas en forêt et sur les éboulis, puis près d’un lac. Vérifier que les pas s’arrêtent à l’arrêt, sur la carte et en nage.
2. Près d’une rive, attendre la disparition des commandes. Le vent doit s’adoucir sans couper le clapot. Reprendre la marche puis entrer dans un refuge. Écouter le foyer, puis ressortir et retrouver les sons du sentier.
3. Mettre **Ambiance de la vallée** à zéro. Vérifier que les pas cessent et que les volumes des cours d’eau et de la faune restent indépendants. Rétablir le son, mettre en pause puis reprendre. Vérifier aussi le passage en arrière-plan.
4. Rester immobile sur la rive. Vérifier que la musique entre après la disparition des commandes, que les sons de la rive restent audibles et qu’un geste fait disparaître la musique. Attendre une nouvelle halte et écouter deux phrases séparées de douze secondes de paysage seul.
5. Régler **Options > Réglages > Musique des haltes** à zéro. Refermer les réglages, attendre une halte et vérifier que le clapot reste audible. Quitter Aventure pour une Parenthèse puis revenir. Le récit doit garder sa musique. Aucun extrait ni bruit de pas du récit ne doit continuer au retour.

6. Traverser un ruisseau avec des bâtons. Comparer les contacts à ceux de la berge. Couper **Pas** doit laisser le courant audible. Sur la paroi, vérifier les frottements à chaque transfert puis le silence à l’arrêt. À Sacs, une reprise au milieu du câble ne doit pas produire un nouveau clic.
7. Comparer une montée et la récupération, avec puis sans **Respiration**. Vérifier la concordance avec la buée par temps froid. Au refuge, écouter le loquet, le battant, les couverts et les braises. Refaire une partie du trajet en bloquant le fichier `assets/sons/massif.mp3` pour vérifier le repli sur le paysage de base.
8. Sur un même chemin rocheux, écouter la poussée de la semelle en montée puis le raclement en descente. Au petit matin en forêt calme, vérifier la réponse des oiseaux en stéréo. Couper la piste des oiseaux pendant le premier appel doit aussi couper la réponse.
9. En Réaliste avec le niveau Cinématique sur ordinateur, observer le bord d’un sentier boisé aux Gorgas de Alba, puis une montée rocheuse au Portillón Superior. Vérifier que les racines restent en forêt, que les marches suivent la pente et que le passage au loin atténue les deux motifs sans les faire glisser.
10. À l’Hospice de France, avancer depuis le tapis vers les tables et comparer les pas à ceux du parquet de Vénasque. S’approcher du poêle et se retourner pour vérifier le côté du feu en stéréo. Sous la pluie, longer les fenêtres et comparer les gouttes sur le verre au son des impacts. Contrôler le silence en pause et à volume nul.
11. Masquer les repères et toucher Maïa pour la rejoindre dans le restaurant à l’Hospice ou dans le réfectoire à la Renclusa. Vérifier que la conversation reste locale. Avec deux comptes de test au même refuge, toucher le visiteur de gauche pour ouvrir **Rencontres**, puis vérifier que son siège se libère après son départ. Refaire le trajet avec la réduction des animations.
12. Tenter les deux directions du panneau suspendu, arrêter la marche au milieu de l’escalier, puis reprendre avec le joystick. Vérifier la montée sans saut, le passage par la porte du dortoir et le retour à l’accueil. Tenter de toucher un lit à travers le mur depuis le hall, puis directement à l’étage. Seul le second geste doit proposer le sommeil.
13. À la Renclusa, toucher un casier puis le passe-plat. À l’Hospice, rejoindre le buffet en passant entre les poteaux. Vérifier que les services restent accessibles sur un écran étroit avec le tutoriel et sans WebGL.

### Vérifier les pauses contemplatives

1. En Poursuite sur ordinateur puis en Drone sur téléphone, arrêter le GPS et rester immobile. Après six secondes, vérifier la disparition des commandes et des repères. Le cadre s’ouvre progressivement pendant huit secondes et conserve le cap. Vérifier que le marcheur reste en place et que l’horloge avance.
2. Bouger la souris ou toucher le paysage. Les commandes reviennent immédiatement. Vérifier que ce premier toucher ne crée pas de destination et que le second permet de marcher.
3. Vérifier que la carte, le GPS actif, un carnet ouvert ou une pause explicite conservent leurs commandes. En Immersive et avec la réduction des animations activée, vérifier que les commandes s’effacent sans mouvement de caméra.
4. Laisser passer trois minutes sans interaction. La pause automatique doit rendre les commandes et attendre une reprise explicite.

### Vérifier l’assise

1. Sur ordinateur et téléphone, choisir **S’asseoir** en pleine montagne. Vérifier la vue basse, le son si activé et l’heure réelle.
2. Glisser pour regarder autour de soi. Après disparition des commandes, toucher le paysage puis choisir **Se relever**. Vérifier le retour à la caméra précédente. Répéter avec **Échap**.
3. Refaire le test en guidage. La distance restante et les coordonnées restent fixes pendant que le temps passe. Le trajet reprend au lever. Vérifier que **Espace** et la pause de sécurité rendent les commandes sans relancer la marche.
4. Vérifier que les alertes restent lisibles après disparition des commandes, que les décisions urgentes interrompent l’assise et que le bouton disparaît en nage, en intérieur et pendant un repos.

## Contrôler l’accès et la reprise

- Depuis l’accueil, ouvrir **Aventure** puis utiliser le bouton Retour du navigateur pendant la création du personnage. Les boutons de l’accueil doivent fonctionner immédiatement. Rouvrir **Aventure**, démarrer puis quitter pour retrouver **Reprendre**.
- Sans compte, tester l’ancien lien `/?visiteur=aventure#aventure` et la reprise depuis le cache. Aucun personnage ne doit s’ouvrir, même si une ancienne sauvegarde visiteur existe.
- Sans copie locale, simuler une indisponibilité de la synchronisation sur un compte de test. Vérifier que seuls **Réessayer** et **Retour à l’accueil** sont proposés.
- Le script de préparation du site vérifie les empreintes des fichiers du cache après l’ajout de l’indicateur de compétition dans la page. Tester la reprise hors ligne depuis ce paquet final.

### Vues de marche sur mobile

1. Lancer un itinéraire depuis le refuge. Choisir **Terrain** et vérifier que les mesures restent à jour et que le personnage continue à avancer.
2. Choisir **Actions** pour accéder aux mains, puis **État** pour consulter les dix jauges. Faire défiler les jauges et régler l’intensité. Toucher **État** une seconde fois doit conserver la vue et le défilement.
3. Depuis **Activité**, ouvrir la carte. Vérifier que **Terrain** est sélectionné et que le retour restaure la vue précédente. Depuis **État**, vérifier que la carte conserve les jauges. Tourner le téléphone et vérifier que les quatre commandes restent accessibles.
4. Vérifier l’accès au Carnet en paysage, aux actions GPS et à la pause. Sur ordinateur, les dix jauges doivent être consultables directement.

### Reprise sur mobile

1. Sur téléphone, lancer un itinéraire depuis le refuge. Relever la distance et le temps de jeu. Passer dans une autre application pendant 30 secondes, puis revenir à la partie. Le GPS doit garder la destination et reprendre sans avancer de 30 secondes réelles.
2. Mettre la marche en pause et refaire le même aller-retour. La distance et le temps restent fixes jusqu’à la reprise manuelle. Répéter avec un imprévu en attente et vérifier que le choix reste ouvert.
3. En course solo à ×5, refaire les deux essais et vérifier la conservation de la vitesse. Sur ordinateur, vérifier que le retour sur l’onglet demande toujours une reprise manuelle.

## Contrôles automatisés

```sh
cargo fmt --all -- --check
cargo clippy --workspace --all-targets -- -D warnings
cargo clippy --target wasm32-unknown-unknown -p pyren3d-viewer -- -D warnings
cargo test --workspace
cargo test -p pyren3d-terrain reference_passport -- --ignored --nocapture
node --test crates/pyren3d-viewer/*.test.mjs
cargo build --release --bin adventure
node --test server/adventure.test.mjs
npm run catalogue:verifier
python3 -B scripts/validation/test_score.py
python3 -B scripts/validation/score.py
```

| Lots | Scénario et constat local |
| --- | --- |
| A, B | À 30, 60 et 120 images/s, quatre minutes réelles actives donnent 780 secondes d’effort simulé et 13 minutes sur l’horloge du massif. Une reprise conserve la charge thermique, le pas incomplet, la digestion et la trace. Les anciens formats de partie sont couverts. |
| C | Une écriture locale refusée pendant l’achat laisse le solde et l’inventaire intacts. Un refus pendant le changement de GPS garde la cible antérieure. Les tests de synchronisation couvrent la réponse perdue, l’appareil en retard, la séparation des comptes et le remplacement du personnage. |
| D | Les tests de sac contrôlent poids, volume, mains, poches, réserve, changement de couche, autonomie et compatibilité des piles. Le catalogue contient 101 équipements durables et 36 consommables, dont la ration Café et tartines. Les 137 articles comprennent 69 références vérifiées et 68 objets du jeu, dont 19 articles de bivouac et 8 objets d’escalade réservés à l’Aventure. Vérifier le refus d’un abri en réserve, la reprise en cours de montage, l’immobilité du joueur et le départ après repli. Comparer le sommeil avec et sans couchage, reprendre une nuit sous une météo différente puis contrôler le bilan et la présence de l’abri au réveil. |
| D, feu de camp | Sur ordinateur et téléphone, vérifier que le feu apparaît à la fin du montage par temps calme, jamais pendant l’aperçu. S’asseoir, tourner la tête et écouter le crépitement. Éteindre et rallumer depuis le carnet avec une lanterne allumée. Tester la pluie, le vent, le retour au sec, le sommeil, la reprise et le repli. La lanterne et les provisions restent indépendantes. |
| D, éclairage | Installer un abri de nuit. Comparer les deux lanternes, les permuter, sortir et reprendre. Vérifier la lumière au sol, la charge pendant le sommeil et la cuisson, l’extinction au repli et à décharge complète. Essayer de recharger hors refuge puis en refuge gardé. La frontale et ses piles restent indépendantes. |
| D, cuisine | Comparer les coûts Trek et Compact. Laisser un ingrédient en réserve et vérifier le refus. Reprendre à mi-cuisson, contrôler le décompte, le réchaud en 3D, le blocage du sommeil et du repli, puis la consommation unique et la digestion. Vérifier les stocks partiels après un passage en réserve. |
| D, exposition | Comparer les estimations de deux directions avec le même abri et le même couchage. Vérifier la pente, le couvert et l’exposition après montage. Reprendre en cours de sommeil, puis vérifier dans le bilan la récupération et l’effet du site. Par temps calme ou sans météo, seule la pente joue sur cet écart. |
| D, aperçu 3D | Sur ordinateur et téléphone, ouvrir l’aperçu du tarp et de la tente. Parcourir les huit directions, y compris les directions barrées. Comparer les motifs de refus, la pente et la récupération au carnet. Vérifier la visibilité des obstacles et le bouton désactivé sur un refus. Annuler puis reprendre la partie sans camp. Confirmer sur terrain libre et vérifier que le montage démarre au même endroit, avec le décompte complet. |
| D, obstacles | À 12 m à l’ouest et 30 m au sud du départ parking, vérifier avec le tarp léger que les secteurs sud-ouest et ouest indiquent un arbre et le nord-ouest un rocher. Les cinq autres restent disponibles. Monter au sud, changer la densité de végétation et tourner autour de l’abri. Vérifier la toile, les haubans et le coin cuisine, puis la reprise au même endroit et le retour du décor au repli. |
| D, emplacement | Avec un abri dans le sac, vérifier les motifs de refus sur terrain pentu ou près d’une piste. S’éloigner, actualiser et choisir une direction disponible différente de la première. Monter, tourner la caméra puis reprendre la partie. Vérifier la direction dans le carnet et en 3D. Replier, changer de position et remonter. |
| D, bivouac 3D | Ouvrir **Voir le bivouac en 3D** depuis la carte sur téléphone et ordinateur. Vérifier la toile roulée, la structure puis les haubans. Tourner la caméra, contrôler que l’abri reste fixe et que le couchage en réserve reste absent. Vérifier la disparition de l’abri après annulation, repli ou secours. |
| E, F | Le [test du terrain](../crates/pyren3d-terrain/src/aventure_atlas/terrain_tests.rs) trouve une approche locale avec entrée distincte pour 428 sommets, 82 cols, 98 lacs, 6 refuges, 9 cabanes et 1 gîte. Il cherche une entrée au pas d’un mètre dans 32 directions. Il ne garantit pas une liaison GPS continue depuis le parking. |
| G, H | Les tests d’admission et de cordée couvrent l’expiration, les dons, la dernière ration, le prêt de corde, les suppressions de compte et les limites à 60 et 180 secondes. Une reconnexion au sommet pendant la même visite ne redonne ni tampon ni prime. |
| I | Le contre-la-montre local rejoue les deux départs historiques. Le suivi vérifié accepte aussi le dernier virage. La [recette des records](aventure-records.md#vérifier-les-résultats-et-les-retraits) contrôle l’admission des preuves dans une base de test, les consentements séparés et le retrait sur un second appareil. |

Pour la non-régression de Course, comparer le rapport de `score.py` à celui de la base avec le même outillage. Les 421 lignes concordent sur cette révision. Les contrôles de compétition reconstruisent les moteurs courants et historiques selon [les consignes du dépôt](../AGENTS.md). Les deux sondes d’orthophotos ignorées par défaut sont indépendantes de la vérification des lieux.

### Vérifier l’installation du bivouac

Avec un abri dans le sac, utiliser **Chercher un terrain plat** sur terrain libre et dans un secteur encombré. Contrôler que la recherche ne déplace pas le joueur, que la distance conseillée reste dans les 72 m et que **Monter** revérifie l’emplacement. Essayer aussi avant le chargement du relief.

Observer le déroulement du matelas puis du duvet, le repli dans l’ordre inverse et une installation sans couchage. Par vent et pluie, contrôler le mouvement entre les arceaux, les gouttes sur les deux types de toit et l’immobilité du sol et du matelas.

Sur ordinateur et téléphone, monter une tente depuis le carnet puis un tarp depuis **Aperçu 3D**. Contrôler que la scène attend la validation du site. Suivre la dépose du sac, la toile et les haubans à midi puis de nuit. Comparer position, distance, masse du sac et minuterie avant et après **Pause**. Le montage doit avancer uniquement pendant le jeu actif. Vérifier que le feu prend progressivement à zéro par temps calme, puis refaire le test sous la pluie. Vérifier que la lumière ne saute pas au crépuscule pendant le montage.

Essayer **Vue libre** et **Échap** pendant le montage. Vérifier que le décompte continue en jeu actif et que l’annulation depuis le compteur reste possible. Recharger en cours de montage puis essayer avec les animations réduites. Le montage doit rester accessible sans relancer la scène.

### Vérifier le dîner au bivouac

Sur ordinateur puis sur téléphone, choisir **Bivouac > Cuisiner** pour la soupe puis le risotto. Vérifier la cuillère, la vapeur et la continuité de la lumière du massif. Tester **Pause**, puis la reprise. À zéro, le marcheur doit quitter le réchaud, manger près du feu et laisser le ciel entrer dans le cadre. Refaire le test feu éteint et sous la pluie. Le marcheur reste alors près de l’abri.

Comparer les stocks avant et après le repas. Une seule ration, un allumage et 8 g (Compact) ou 12 g (Trek) doivent être consommés. Pendant les 18 secondes du dernier plan, contrôler que le calendrier suit son rythme habituel et que la position et la distance restent fixes. Essayer **Vue libre**, **Échap**, la reprise à mi-cuisson et les animations réduites. La cuisson doit continuer sans rejouer la scène. Vérifier que le café du réveil conserve son gros plan.

### Vérifier le départ du bivouac

Après une nuit, avec puis sans petit déjeuner, fermer le bilan et choisir **Bivouac > Replier l’abri**. Sur ordinateur et téléphone, regarder la toile s’affaisser, le sac passer du sol au dos du marcheur et les premiers pas dans la lumière du moment. Vérifier la pause, **Passer**, **Échap** et la reprise de la marche. Comparer position, distance, temps de jeu et masse du sac pendant le plan. Le repli doit être acquis dès le début, y compris après un rechargement.

Refaire le test avec un tarp en journée sans dormir, puis avec les animations réduites et lors d’une annulation du montage. Seul le premier cas montre la scène, sans modifier l’heure de la lumière.

### Vérifier le réveil au bivouac

Terminer une nuit sous le tarp puis sous la tente, avec et sans rêve. Tester un réveil à midi et un autre en pleine nuit. Vérifier que le marcheur se relève au camp sous le même ciel, sans lever de soleil ajouté. Écouter les appels d’oiseaux en stéréo de jour, vérifier leur absence en pleine nuit et vérifier le silence en pause ou avec **Ambiance de la vallée** à zéro. Laisser passer les 18 secondes puis, lors d’un autre essai, utiliser **Voir le bilan** ou **Échap**. Contrôler que le bilan s’ouvre une seule fois à la position du bivouac, sans temps d’effort ni consommation supplémentaires. Comparer l’heure du massif avant et après. Vérifier aussi le cadrage fixe avec les animations réduites et l’absence de cette scène au refuge et après une sieste.

Vérifier que **Préparer le petit déjeuner** exige la ration Café et tartines, un réchaud, du gaz et un allumage dans le sac. Passer au bilan sans cuisiner et vérifier les stocks. Lors d’un autre réveil, lancer le café. Sur ordinateur et téléphone, contrôler le cadrage, le sens de la vapeur, la pause et la reprise. Passer au bilan pendant la cuisson, puis vérifier que le repas se termine une seule fois. Avec le Trek, compter une ration, un allumage et 12 g de gaz. Avec le Compact, compter 8 g de gaz.

### Vérifier le coucher et les rêves

Lancer **Dormir 8 h** près d’un feu allumé. Vérifier la baisse des flammes, du crépitement et de la lumière pendant que le marcheur verse l’eau. Mettre en pause, puis reprendre. Observer le passage sous la toile et le plan vers le ciel. Le rêve doit reprendre après 17 secondes, avec environ 2 h 27 min de repos restantes. Refaire le test feu éteint et sous la pluie. Le marcheur rejoint directement l’abri et le rêve commence après 12 secondes. Le foyer doit rester éteint, même si le temps se dégage. Vérifier que la gourde et la position restent inchangées.

Écouter le passage sous la toile par temps sec puis sous une averse. Vérifier les rafales, les gouttes uniquement sous la pluie et les torrents assourdis. Comparer une tente dos au vent et un tarp exposé. Dans un rêve au ciel dégagé, la pluie du camp doit rester audible. Vérifier la coupure en pause, le réglage **Ambiance de la vallée** et le retour au camp sans interruption de la pluie. Pendant les trois dernières secondes, écouter le fondu de la pluie. Vérifier que le dortoir et la sieste restent sans ces sons de toile.

Sur ordinateur et téléphone, lancer **Dormir 8 h** sous la tente puis sous le tarp. Vérifier le titre du rêve selon l’étape, la disparition des commandes et le son. Mettre en pause, masquer l’onglet puis revenir. Le décompte continue pendant la pause. À la reprise, le récit se cale sur le temps déjà dormi. Choisir **Retour au bivouac**, constater que le sommeil continue puis reprendre avec **Rêver**. Vérifier le bilan au même endroit, avec le vent et la température du camp. Refaire le test avec les animations réduites et après rechargement, où seul **Rêver** lance le récit. Exclure les siestes et les nuits au refuge.

Sur ordinateur et téléphone, passer du rêve à **Sous la toile** puis revenir avec **Rêver**. Vérifier la continuité du décompte et de la météo du camp. Ouvrir aussi la vue depuis **Bivouac**. Comparer les ouvertures de la tente et du tarp et vérifier que le paysage change avec l’orientation du camp. Les filets d’eau doivent rester sur les pans de toile, disparaître à sec et sous la neige et se figer en pause ou avec les animations réduites.

Laisser le rêve se terminer. Vérifier le retour sous la toile huit secondes avant la fin du sommeil, la continuité de la lumière au réveil et le retour à la vue extérieure après sept secondes. Vérifier aussi **Voir le bilan** depuis le duvet et l’accès au café depuis la vue extérieure.

Sur les deux tentes, suivre le mouvement de la main sur la tirette puis le passage à quatre pattes. Suspendre la scène pendant l’ouverture, reprendre et vérifier que le son suit le geste. Contrôler que le sac reste au sol, que le marcheur se redresse une fois le seuil franchi et que la dernière vue montre le relief au-dessus de son épaule. Essayer aussi le tarp sans duvet, sans bruit de fermeture et avec un passage à côté du mât. Avec les animations réduites, vérifier le retour direct à la vue extérieure fixe. Essayer **Voir le bilan** et le petit déjeuner pendant la sortie. La position et le décompte de marche ne doivent pas changer.

Après une nuit, rouvrir le carnet à la même position. Vérifier le passage à l’étape suivante, le refus d’une deuxième nuit et le maintien du repli. Recharger la partie et remonter l’abri au même endroit. La marche restante doit être inchangée. Après 5 minutes de marche simulée, lancer une sieste, suspendre puis reprendre. Au réveil, la sortie et la distance sont conservées. Aucune deuxième sieste ne doit être proposée. Après 30 minutes de marche cumulées dans la sortie, le sommeil complet redevient disponible.

### Vérifier les gestes spontanés

Sur ordinateur et téléphone, en Poursuite par temps calme, marcher avec un sac de randonnée et les mains libres. Après quelques secondes, vérifier les deux tractions décalées, le léger mouvement du sac et la continuité des pas. Refaire le trajet avec la ceinture de 2 L seule, puis avec les bâtons en main. Le personnage doit garder sa prise et laisser la ceinture tranquille.

Porter une veste par vent soutenu (au moins 5,5 m/s ou rafales à 9,5 m/s). Vérifier que le col se relève une fois, redescend progressivement après une accalmie et reste inactif si la veste est rangée. Marcher assez longtemps pour transpirer et observer la main droite balayer le front. Le salut à un autre randonneur reste prioritaire.

Remonter une pente de plus de 6° pendant plusieurs secondes. Vérifier deux inspirations brèves suivies chacune d’une expiration plus longue, y compris avec les bâtons. Tester la pause, la reprise et **Ambiance de la vallée** à zéro. Vérifier que les gestes ne se superposent ni à la nage, ni aux haltes assises, ni aux scènes de bivouac.

### Mains, semelles et traces

Après une montée, rester à l’arrêt pendant quinze secondes. Vérifier la posture de repos sans animation de la montre, des lacets ou de la tenue. Contrôler que la respiration et les actions du sac restent disponibles.

Passer au-dessus d’un tronc en décor détaillé, puis traverser un petit ruisseau de face et longer sa rive. Comparer les contacts sur une pierre et dans l’eau, les traces humides sur la roche et la boue hors pierrier. Comparer un remplissage à l’arrêt et une prise de nourriture accessible avec et sans rocher bas derrière les hanches.

- Sur ordinateur et téléphone, vérifier que les commandes de caméra et le sac ne proposent plus de gestes décoratifs. Ouvrir **Photo et rejeu**, puis revenir à la marche.
- Passer de **Personnage** à **Compétences**, **Équipement** et **Exploits**. Vérifier que les onglets restent alignés quand le bouton de retour apparaît. Le trait orange doit suivre la sélection, y compris dans les rangements et les listes d’exploits. Avec plusieurs poches, vérifier que la liste défile et que **Déplacer** reste accessible.
- Pendant la marche, ouvrir **Compétences** et consulter **Spécialisations** et **Statistiques et condition physique**. À la molette puis au doigt, descendre jusqu’aux fatigues et repartir vers le haut. Quand les jauges évoluent, la carte des techniques ne doit pas revenir à l’écran toute seule. Vérifier que le terrain reste masqué derrière les quatre onglets, même en butée, et réapparaît à la fermeture. Refaire le test en carte 2D.
- Pendant l’approche d’un refuge, choisir un sujet dans **Carnet > Guide**, une catégorie dans le **Passeport**, un passage dans **Journal > Escalade** puis lire une voie dans **État des voies**. Faire défiler au moment où le refuge devient accessible. Vérifier que la sélection reste inchangée, que le panneau garde sa hauteur et que le clavier reste sur le même élément. Dans le Journal, sélectionner un ancien bilan, y compris via **Voir le bilan de secours**, et vérifier qu’une nouvelle sortie en tête de liste ne remplace pas le bilan choisi.
- Ouvrir les rangements de la ceinture pendant une action minutée. Sur téléphone, descendre dans les rangements. Sur ordinateur, faire défiler les destinations. À la fin du compte à rebours, vérifier que les destinations se réactivent sans retour en haut, puis confirmer un déplacement et vérifier que l’objet se déplace une seule fois.
- Ouvrir **Exploits** avant le premier succès et suivre le compteur du premier kilomètre pendant la marche. Après un succès, toucher son bandeau et vérifier que la bonne médaille s’ouvre. Parcourir les objets avec les flèches et vérifier que le retrait du sac de 5 L ne s’affiche que pour le sac validé au refuge.
- Mettre un exploit à l’honneur, passer par **Personnage** puis revenir depuis le titre choisi. Vérifier après rechargement dans le même navigateur et avec un autre personnage. Dans **À accomplir**, sélectionner un défi puis ouvrir **Historique des gains** et revenir. Le défi doit rester sélectionné. Avec la collection complète, vérifier le message de fin et l’onglet **À accomplir** désactivé.
- Reprendre un ancien personnage avec trois lacs, un col, un sommet et un refuge. Vérifier **Miroirs d’altitude**, **Tour d’horizon** et la jauge de **Grand tour du massif** à 6/12. Revenir au même lac et vérifier que la jauge reste stable. Après un sommet, vérifier qu’une prime encaissée compte pour un seul retour, même en franchissant la porte deux fois. Recharger sans double attribution de gouttes ni nouvelle annonce.
- Observer les doigts au niveau du zip sur un sac de 5 L et un sac de 20 L. Boire à la gourde puis à la flasque. Suivre les deux bouchées de la barre et son emballage. Comparer les stocks et les durées avec la même action sans animations.
- Sur une pente rocheuse, observer séparément le pied d’appui et le pied en l’air à l’approche d’une petite marche. Passer au ras d’un bloc avec les mains libres puis avec les bâtons. Vérifier la libération de la main au changement de direction.
- Marcher dans la terre humide puis dans la neige. Comparer le bas des jambes avant et après un passage à gué. Essayer une descente mouillée et une autre sèche sans changer la vitesse de marche.

### Arrivée, repas et nuit

Comparer la tenue sur le sentier, en essayage puis dans la salle. Essayer une couche sous la veste et une flasque droite sans rien acheter. Au refuge, changer d’équipement avant le repas puis le coucher. Observer la prise de la poignée, les semelles près du banc, le contact de la tasse avec la bouche et les yeux fermés sur le lit. Répéter sans chargement du modèle de marche pour contrôler le repli.

Entrer à l’Hospice avec chaussures, sac et bâtons, puis essayer **À table**, la cuisine, la sieste et le dortoir. Vérifier le retour au déplacement après **Passer** et le maintien du minuteur après **Voir le refuge**. Quitter par **Sortir**, puis répéter en affichage étroit avec réduction des animations. Le scénario local `node scripts/test-adventure-room.mjs` utilise Chromium sans compte et couvre six formats. En portrait, il vérifie les six lieux. Masquer les repères et toucher les livres et l’ardoise au Portillon. Rejoindre la chambre de Llauset par la passerelle, les alcôves de Vénasque par la double porte et les échelles du Maupas à droite du placard. Contrôler le retour à l’entrée sans changer d’étage dans les deux refuges de plain-pied. Les poses et les limites du tampon se vérifient avec `node --test crates/pyren3d-viewer/refuge-actors.test.mjs`.

### Photo et rejeu

1. En Drone puis en Poursuite, boire depuis une poche puis fouiller le sac à l’arrêt. Vérifier le retour au cadrage précédent et le maintien du GPS. Interrompre chaque plan par une rotation ou un zoom. Désactiver **Plans rapprochés** dans **Photo et rejeu**. Vérifier aussi le réglage en cordée. Répéter avec animations réduites.
2. En solo, ouvrir **Photo et rejeu** depuis le sentier puis avec P, changer la pose et le cadrage, enregistrer une photo puis ouvrir le PNG. Les doigts et le visage restent attachés, les pieds sont au sol. Avec un objet en main ou un geste en cours, seule la pose courante est disponible.
3. Revenir sur un geste dans le rejeu, reprendre la lecture, puis fermer. Vérifier la position, les ressources et l’état initial de pause. Une nouvelle aventure ne doit jamais reprendre un film précédent.
4. En carte 2D de secours, vérifier que les raccourcis 3D disparaissent et que les actions du sac restent utilisables. Depuis la Carte 3D ou la vue Immersive, vérifier que consulter le sac conserve la caméra choisie.
5. Depuis **Caméra**, tester Poitrine et Subjective avec une flasque, puis **Garder en marche**. Vérifier le passage des mains dans le champ et la stabilité de l’horizon. Avec casquette puis casque, aucun bord de visière ou fragment de tête ne doit flotter devant la caméra. Revoir la même prise en caméra extérieure et vérifier le retour de la coiffure et des accessoires. En **Bord du sentier**, vérifier que le décor reste fixe entre deux changements de poste. En **Drone cinéma**, vérifier la montée et le retour. Revenir à **Libre / suivi**, puis **Reprendre la vue normale**. Le cap, le GPS et les commandes de marche restent inchangés.
6. Avec deux comptes en cordée confirmée à quelques mètres, ouvrir le studio sur un seul écran. Le cadrage libre inclut les partenaires proches et le PNG est local. Le deuxième compte continue de marcher pendant la pause vidéo. Le curseur doit restituer ensemble les poses enregistrées. Quitter la cordée et vérifier que les anciennes images disparaissent. Un visiteur de passage reste exclu.
7. Marcher plus de trente secondes, boire puis prendre du dénivelé. Comparer **Moments forts** au **Rejeu**, déplacer le curseur avant et après une coupe, vérifier les durées indépendantes et enregistrer un PNG. Répéter en réduction des animations. Le montage s’ouvre à l’arrêt.
8. Mettre le rejeu en pause près d’une crête. Passer de **Drone automatique** à **Travelling de crête**, puis à **Contre-plongée**. Le curseur et la pose restent en place, la caméra s’ajuste à la pente. Comparer les plans en lecture normale et avec la réduction des animations.
9. Cocher **Du lever au coucher**. Aller du début à la fin puis revenir au milieu. Contrôler l’heure du plan, le ciel et les ombres sur une journée claire. Décocher la case puis fermer le studio. L’heure de jeu ne doit pas sauter au coucher du soleil.
10. Sur navigateur compatible, exporter une vidéo. Vérifier depuis le fichier téléchargé que la capture couvre tout le rejeu, sans menus ni son. Relancer puis annuler, masquer l’onglet ou fermer le studio en cours de capture. Aucun film incomplet ne doit être téléchargé.

### Vérifier les frontales de nuit

À caméra fixe, comparer le même sentier par nuit sans lune, par pleine lune dégagée puis sous un ciel couvert. En styles **Illustré**, **Diorama** et **Réaliste**, vérifier que les crêtes se détachent du ciel et que le sol reste sombre hors du faisceau. Allumer la frontale à cheval sur le sentier et le rocher. Le faisceau doit rester continu sur les deux surfaces, sans éclaircir le fond de la vallée. Vérifier aussi la transition à l’aube et la lisibilité de la carte.

Le [calcul de la lumière nocturne](../crates/pyren3d-viewer/src/celestial.rs) utilise la phase et la hauteur de la lune affichée ainsi que la couverture nuageuse de la scène. L’éclairage diffus utilise la couverture moyenne du ciel. Une trouée devant la lune ne suffit donc pas à éclairer toute la vallée. Les [règles de passage](aventure-conditions.md#règles-des-passages) restent indépendantes du rendu.

Sur le barrage du lac du Portillon, placer le marcheur à 42,70346° N, 0,50913° E, cap 90°. Le 19 août 2026 à 1 h 35 locale, la lune est couchée. En **Standard**, le centre du faisceau doit porter plusieurs mètres devant le personnage sur le tablier, y compris en vue **Immersive**.

Sur ordinateur et téléphone, en vue **Poursuite**, équiper une frontale chargée et passer de **Éteindre** à **Éco**, **Standard** puis **Puissant**. En local, placer le marcheur en (4510, −4540), cap 175°, avec l’horloge de test à 1800806400000 ms. Le faisceau doit éclairer la neige et les rochers. Tourner la caméra autour du personnage, puis passer en vue **Immersive** pour vérifier le changement de direction.

Placer un deuxième avatar en (4512, −4546), cap 356°, avec une frontale allumée. Masquer les commandes puis éteindre chaque lampe séparément. Vérifier la lentille sur le front du deuxième marcheur, le déplacement de sa tache de lumière quand il tourne et leur disparition quand il quitte la scène. Refaire le test sur la carte et en plein jour, sans faisceau.

Le [rendu des frontales](../crates/pyren3d-viewer/src/adventure_headlamps.rs) limite les faisceaux à quatre dans les 110 m autour de la caméra, avec priorité au joueur. Les portées visuelles maximales sont de 12, 18 et 24 m. La lumière tient compte de la pente et des normales des surfaces, sans calculer d’ombre portée par lampe. Les points lumineux plus lointains utilisent le même test de profondeur que les fenêtres des refuges. Ces choix ne changent ni la consommation de la batterie ni le calcul des conditions de marche.

### Vérifier le souffle dans le froid

Sur ordinateur et téléphone, cadrer le marcheur de profil en Poursuite en hiver. Comparer une halte, une montée soutenue et le retour au repos. Pendant les deux grandes respirations audibles, vérifier que les nuages apparaissent à l’expiration et continuent de dériver si le marcheur tourne la tête. Au col et au sommet, observer le souffle quand le personnage se penche puis se redresse.

Comparer par vent faible et fort. La température locale module la buée entre −9 °C et 9 °C. Ce réglage visuel et le retour progressif au calme laissent le calcul de l’effort inchangé. Vérifier l’absence de buée par temps doux, en pause, sur la carte, en vue immersive, à l’intérieur du refuge et avec les animations réduites. Les [tests du souffle](../crates/pyren3d-viewer/src/adventure_breath.rs) couvrent aussi le changement de position et les fréquences d’affichage.

### Vérifier les empreintes dans la neige

Sur ordinateur et téléphone, marcher quelques secondes sur une pente enneigée en Poursuite. Sur téléphone, choisir **Terrain**. S’arrêter et regarder derrière soi. Vérifier l’alternance des deux semelles, le sens des pointes, l’absence de nouveaux pas à l’arrêt et la stabilité des traces quand la caméra tourne ou change de distance. Refaire le trajet sur herbe nue puis au bord de l’eau. Les traces doivent rester sur la neige.

Comparer le même passage par temps calme, par vent fort, puis sous des chutes de neige. Les crampons et les bords doivent s’estomper avant que l’empreinte disparaisse. Ouvrir puis refermer la carte, quitter Aventure et revenir. La carte ne doit pas montrer les semelles et une nouvelle session doit repartir sans traces. Les tests de [footprints.rs](../crates/pyren3d-viewer/src/footprints.rs) couvrent aussi le dégel, les limites de la grille et l’effacement quand la couverture est déjà complète.

### Vérifier la neige soufflée

Sur ordinateur et téléphone, cadrer en Poursuite une crête enneigée face au vent. Pour reproduire la scène en local, placer le marcheur en (4510, −4540), cap 337°, avec l’horloge de test à 1800799200000 ms. Faire quelques pas puis s’arrêter. Chercher d’abord les panaches en altitude, puis les nappes sur la pente et enfin les grains au ras des pieds. La buée et le son du vent doivent réagir au passage de la rafale. Comparer les traces en amont et en aval, puis les nouveaux pas après l’accalmie.

Tourner la caméra pendant la rafale. Les panaches doivent rester ancrés au relief. Refaire le test sur terrain sec, par temps calme et avec la réduction des animations. La carte, l’intérieur du refuge et la vue sous la tente ne doivent pas montrer de neige soufflée. L’érosion ordinaire des traces continue indépendamment de cet effet.

Le [modèle visuel](../crates/pyren3d-viewer/src/adventure_spindrift.rs) cherche des maxima locaux jusqu’à 1 650 m au vent. Il utilise la couverture temporaire et une approximation de la neige permanente entre 3 000 et 3 200 m. Il ne modélise ni la cohésion de la neige ni le transport de masse. Les conditions de marche et le journal vérifié restent inchangés.

### Vérifier la neige sur les vêtements

Sur ordinateur et téléphone, équiper une veste et un sac de randonnée de 20 L. Garder les mains libres. En local, placer le marcheur en (4510, −4540), cap 175°, avec l’horloge de test à 1800612000000 ms. En vue Poursuite rapprochée, attendre une dizaine de secondes sous les flocons. Comparer les épaules, la capuche repliée et le dessus du sac au début et à la fin de l’attente.

Avancer jusqu’au resserrage des bretelles. Par grand vent, le marcheur peut d’abord remonter son col. Vérifier que la neige reste attachée au tissu pendant ce geste, puis tombe à gauche et à droite au rythme des mains. Les grains détachés dérivent derrière le personnage et disparaissent rapidement.

Changer seulement la veste et vérifier que le sac garde son dépôt. Refaire le test avec la ceinture de 2 L, sans traction, puis avec la réduction des animations, sans dépôt. Les [tests du modèle visuel](../crates/pyren3d-viewer/src/adventure_powder.rs) couvrent aussi le froid sec, le passage d’une rafale, la pluie et le dégel.

### Suivre les traces des isards

Sur ordinateur et téléphone, approcher à pied un groupe de [fauna.rs](../crates/pyren3d-terrain/src/fauna.rs) en hiver, une fois la neige installée. Par exemple, partir de la position locale (2220, 4020) vers le nord, à environ 80 m du groupe. En Poursuite, distinguer les deux pointes des sabots et les semelles du marcheur. Suivre la piste, vérifier que les traces restent fixes quand on tourne, puis observer la bifurcation des traces quand les isards s’écartent. Seule la vue du troupeau peut valider l’observation.

Le premier passage est reconstitué au plus une fois par groupe et par sortie, à moins de 125 m. Vérifier qu’il ne réapparaît pas après effacement. Les sabots sont agrandis et se comblent plus lentement que les semelles pour rendre la piste lisible. Les animaux continuent de marquer leurs déplacements réels sur la neige. Sur sol nu, aucune empreinte. Les [tests de la piste](../crates/pyren3d-viewer/src/footprints/isards.rs) vérifient aussi les obstacles et les ruptures de déplacement.

### Vérifier le regard en marche

De jour, en Poursuite, approcher un groupe d’isards de biais, marcher sous le vol de vautours fauves, puis longer un lac dégagé. Sur téléphone, choisir **Terrain** pour voir le marcheur. Sur ordinateur, faire tourner la caméra autour de lui. Vérifier que la tête suit le même animal pendant quelques secondes ou garde un point sur l’eau tandis que la marche continue. Le cadrage, le cap et la vitesse restent libres. Le squelette ne comporte pas d’articulation indépendante des yeux.

Faire demi-tour ou passer derrière une crête. Vérifier le retour progressif au chemin et l’absence de regards répétés à chaque pas. Contrôler aussi le salut, la main sur le front, la pause et la reprise. En vue immersive, vérifier que la caméra ne pivote pas seule et que le carnet exige toujours une observation dans le cadre.

### Vérifier le salut sur le sentier

De jour par temps sec, partir seul du parking de l’Hospice de France. Choisir **Rejoindre** et observer le sentier en Poursuite sur ordinateur puis en vue immersive sur téléphone. Rattraper le marcheur, vérifier la main levée du côté du joueur, la réponse de tête en vue extérieure, les pas décalés et le passage sur le côté. Le GPS et la caméra doivent conserver leur réglage. Le passant ne reçoit ni pseudo ni marqueur et ne rejoint pas la cordée.

En marche libre, suivre un long sentier, mettre en pause pendant une rencontre, puis repartir et faire demi-tour. Le passant reprend sa marche dans sa direction initiale. Vérifier le silence des deux foulées avec **Ambiance de la vallée** à zéro. Contrôler aussi l’absence de passant pendant le bivouac, la nuit et en cordée.

### Vérifier les rencontres avec la faune

Sur ordinateur et téléphone, tester de jour par temps sec. Les groupes du jeu sont placés dans `HABITATS` dans [fauna.rs](../crates/pyren3d-terrain/src/fauna.rs). En Poursuite, approcher un groupe d’isards à pied. S’arrêter à une trentaine de mètres, changer de direction puis attendre. Vérifier le regard, le demi-tour et l’arrêt à distance. En Drone, déplacer seulement la caméra ne doit pas provoquer la fuite.

Près des terriers, activer le son avant d’approcher. Écouter le sifflement au moment où les marmottes se dressent, puis contrôler le retour au terrier. Refaire le trajet avec **Son de la faune** à zéro. Vérifier aussi la mise en pause et la reprise.

Suivre un vautour fauve pendant plusieurs tours par grand soleil puis sous un ciel couvert. Comparer le gain d’altitude et l’inclinaison des ailes. La simulation simplifie les ascendances et garde une marge au-dessus du relief. Vérifier que les rencontres ne changent ni la caméra ni le trajet GPS.

### Vérifier les panoramas de crête

Sur ordinateur et téléphone, rejoindre le port de Vénasque en Poursuite et le pic de Sauvegarde en Drone. Au passage, contrôler que la rafale accompagne la validation et que la marche reste libre. Avec un trajet GPS encore actif, la caméra doit continuer à suivre le trajet.

À l’arrêt, attendre la disparition des commandes, observer la respiration, puis comparer la vallée cadrée au col et le mouvement circulaire au sommet. Vérifier la musique de halte et le retour des commandes au premier toucher sans nouvelle destination. Rester sur place pour vérifier que seule la pause ordinaire revient ensuite. Contrôler aussi les animations réduites, les alertes et la vue immersive. La scène ne doit ajouter ni distance ni récompense.

### Comparer cinq nuits en bivouac

```sh
cargo test -p pyren3d-terrain --lib multi_day -- --nocapture
```

Le test enchaîne cinq boucles synthétiques de 4,8 km horizontaux et 360 m de montée à 65 % d’effort. Le marcheur garde le même sac de 20 L, consomme une barre et trois gorgées par étape et refait le plein à la source. Le moteur calcule la vitesse avec la masse portée et la fatigue restante. Les incidents aléatoires sont désactivés. Chaque nuit se déroule sur sol plat avec vent de côté. Le test compare l’estimation au bilan à météo constante et affiche la récupération et la fatigue des jambes à chaque réveil.

| Nuits | Abri, duvet et matelas | Récupération par nuit | Fatigue des jambes après la 5e nuit |
| --- | --- | ---: | ---: |
| Douces | Tarp léger, Été, mousse | 93 % | 0,13 % |
| Douces | Tarp léger, Été, isolant | 95 % | 0,13 % |
| Froides et humides | Tarp léger, Été, mousse | 48 % | 0,54 % |
| Froides et humides | Tarp léger, Été, isolant | 60 % | 0,36 % |
| Froides et humides | Tarp léger, Montagne, isolant | 85 % | 0,15 % |
| Froides et humides | Tente Trek, Montagne, isolant | 93 % | 0,14 % |

Avec une barre et trois gorgées par étape, le marcheur sous le tarp léger avec duvet Été et matelas mousse termine les cinq nuits douces avec 21 g de glycogène et un déficit hydrique de 3,26 L. Le test vérifie que les deux bilans se dégradent malgré les nuits de repos.

Les nuits douces se déroulent à 16 °C, sans pluie et avec 3 km/h de vent. Les nuits froides se déroulent à 1 °C avec 35 km/h de vent et 4 mm/h de pluie. Une variante place une tempête la troisième nuit pour vérifier que l’étape suivante ralentit et que la fatigue se résorbe ensuite. Ces chiffres servent de repères de jeu sur ce parcours.

Après génération des tuiles de la Maladeta, la CI vérifie aussi le rejeu du montage, du sommeil et du démontage avec le sac du joueur sur le relief réel.

```sh
cargo test --locked -p pyren3d-terrain --bin adventure camp_tests:: -- --ignored
```

### Rejouer sept jours en autonomie

La commande précédente inclut aussi [l’expédition de sept jours](../crates/pyren3d-terrain/src/bin/adventure/camp_tests/expedition.rs). Pour afficher le détail de chaque étape sur les tuiles de la Maladeta, lancer la commande suivante.

```sh
cargo test --locked -p pyren3d-terrain --bin adventure camp_tests::expedition::seven_days -- --ignored --nocapture
```

Du 12 au 18 juillet 2026 dans le jeu, le marcheur part de La Besurta à 55 % d’effort. Deux configurations suivent les mêmes étapes, 30,02 km et environ 3 039 m de dénivelé positif au total. Le serveur valide chaque déplacement et chaque emplacement. Chaque soir, le test simule deux déconnexions de dix minutes, la première à mi-cuisson et la seconde après quinze secondes réelles de sommeil. Il vérifie les stocks, la position au réveil et l’ajout d’une seule étape au journal par nuit.

Le test compare aussi l’estimation de **Mon itinéraire** aux stocks à chaque réveil. Au départ, le réchaud compact et les 100 g de gaz permettent 12 cuissons, mais les sept rations limitent le bilan à sept repas. Après la septième nuit, la cartouche permet encore cinq cuissons et le sac ne contient plus de repas.

Le joueur dispose déjà du budget pour préparer son sac de 35 L. Il emporte 14 barres, sept risottos, un réchaud, 100 g de gaz, un briquet et une lanterne de poche chargée. Il consomme deux barres et un risotto par jour. Après la septième nuit, il reste 44 g de gaz. La lanterne laissée allumée dès la cuisson se vide pendant la première nuit de 8 h. Le test vérifie que le huitième repas est impossible, puis que l’achat et la recharge sont disponibles une fois entré à La Rencluse.

L’autonomie suppose un accès à l’eau. Aux 2,6 L du départ s’ajoutent 6,6 L au robinet le premier jour et aux sources avec filtration du troisième au sixième jour. Le marcheur boit 8,4 L et termine avec 0,8 L dans le sac. Pour chaque sac, le test compare deux prises de quatre gorgées à quatre prises de deux gorgées par étape, en conservant les mêmes quantités de part et d’autre des remplissages. Les deux barres sont prises aux mêmes endroits. Le premier jour, la seconde est consommée au virage le plus à l’est, vers la moitié de la distance.

La météo est fixée pour comparer les équipements. À 1 800 m, la troisième nuit passe de 14 °C et 3 km/h de vent au sec à 3 °C, 30 km/h de vent et 3 mm/h de pluie. Le moteur tient compte de l’altitude du camp.

| Sac | Prises par étape | Récupération à la 3e nuit | Fatigue des jambes au 3e réveil | Bilan hydrique au 7e réveil | Glycogène au 7e réveil |
| --- | --- | ---: | ---: | ---: | ---: |
| Tarp léger, Été, mousse · 9,74 kg | 2 × 4 | 61 % | 1,78 % | −3,848 L | 154 g |
| Tarp léger, Été, mousse · 9,74 kg | 4 × 2 | 61 % | 1,60 % | −3,095 L | 261 g |
| Tente Altitude, Montagne, isolant · 11,42 kg | 2 × 4 | 94 % | 1,17 % | −3,952 L | 138 g |
| Tente Altitude, Montagne, isolant · 11,42 kg | 4 × 2 | 94 % | 1,06 % | −3,171 L | 243 g |

Sur le tracé historique, avant la modification de la digestion, la nuit au bivouac comptait 6 min 30 s de digestion et ne permettait pas de stocker les glucides absorbés. Avec deux prises de quatre gorgées, le marcheur terminait avec 109 g de glycogène et un déficit de 1,11 L sous le tarp, contre 91 g et 1,25 L sous la tente.

Le sommeil fait désormais avancer les pertes d’eau et la digestion pendant les huit heures entières. Sur la semaine, les prises groupées entraînent des pertes digestives d’environ 0,64 L et 46 g de glucides. Les prises fractionnées évitent ces pertes sur ce parcours. Le déficit hydrique au septième réveil dépasse celui du troisième pour les deux sacs. Le test vérifie chaque matin que les quantités consommées correspondent à la somme des quantités absorbées, en attente et rejetées.

Ces mesures servent à comparer les deux sacs dans la simulation. Le parcours comporte des passages hors sentier. Il ne valide ni un itinéraire de randonnée réel ni un plan de nutrition.

### Rejouer les expéditions en conditions difficiles

Les [deux scénarios](../crates/pyren3d-terrain/src/bin/adventure/camp_tests/expedition/hardship.rs) utilisent les tuiles de la Maladeta et la sauvegarde privée du moteur. La CI les exécute avec les autres tests de bivouac. Pour les isoler en local, lancer la commande suivante.

```sh
cargo test --locked -p pyren3d-terrain --bin adventure camp_tests::expedition::hardship -- --ignored --nocapture
```

**Quatorze jours avec ravitaillement.** Après la première semaine, le marcheur reprend les étapes 2 à 7 puis l’étape 2, sans réinitialiser son sac ni sa fatigue. La météo des nuits 3 à 6 est fixée à −2 °C, 35 km/h de vent et 4 mm/h de précipitations à 1 800 m. La récupération doit être inférieure à celle des nuits 9 à 12 sur chacun des quatre mêmes emplacements par temps doux et sec.

Le marcheur emporte 14 risottos et 28 barres. Le réchaud consomme 8 g par repas. Le treizième soir, les 4 g restants ne permettent plus de cuisiner. Vérifier le refus de cuisson, le refus d’achat hors refuge, le retour à pied à La Rencluse et l’achat d’une cartouche de 100 g. Le marcheur revient au camp et termine les deux dernières étapes avec ses propres rations. Au dernier réveil, il reste 88 g de gaz et 1,4 L d’eau après 15,6 L de remplissages et 16,8 L bus.

**Deux nuits sans duvet ni matelas.** Une nuit entière de tempête sous la tente Altitude sans couchage impose maintenant les secours. Pour comparer les deux équipements au réveil, le test limite le froid initial aux 15 premières secondes réelles puis passe à une météo douce. Avec le duvet Montagne et le matelas isolant, la qualité du sommeil atteint 89 % puis 95 %. Sans les deux, elle tombe à 51 % puis 62 % et les jambes restent plus fatiguées au deuxième réveil.

En évitant le robinet de la première étape, il reste 300 ml dans la flasque après deux nuits. La dernière gorgée de la poche de 2 L ne fournit que 50 ml. Le troisième matin, après les deux dernières gorgées, le serveur refuse de boire à vide et de remplir loin d’une source. Le marcheur rejoint la source du nord. La filtration doit compter une seule fois après reconnexion et la gorgée suivante laisse 2 450 ml.

Ces situations vérifient les règles du jeu avec une météo imposée. Les quantités et les étapes simulées ne sont pas des recommandations pour la montagne.

### Vérifier la fatigue sur trois grandes étapes de montagne

Le [test des grandes étapes](../crates/pyren3d-terrain/src/sortie/sim/aventure/pack/tests/multi_day/mountain.rs) fait partie de la suite Rust ordinaire. Il fonctionne sans tuiles. Pour afficher les mesures de chaque étape, lancer la commande suivante.

```sh
cargo test --locked -p pyren3d-terrain --lib multi_day::mountain -- --nocapture
```

Le marcheur réalise deux allers-retours par jour depuis 1 800 m, sur des pentes régulières. L’effort cible reste à 65 %. Le moteur recalcule la vitesse en fonction de la pente, de la masse portée et de la fatigue. Le relief est synthétique et les incidents aléatoires sont désactivés pour isoler les effets de la chaleur et du rationnement.

Les trois scénarios commencent avec le même sac de 35 L, 24 barres et trois risottos. Le marcheur refait le plein à la base avant chaque montée. Tous les 1 250 m, il prend deux gorgées en montée ou une en descente. Le soir, il monte la tente Altitude, cuisine un risotto et dort avec le duvet Montagne et le matelas isolant. Le test recharge la sauvegarde après chaque nuit.

**Parcours de référence.** Une barre tous les 2,5 km, 16 °C le jour et 12 °C la nuit à 1 800 m. Les mesures suivantes sont relevées au réveil.

| Étape | D+ et D− | Glycogène | Bilan hydrique cumulé | Fatigue profonde des jambes | Charge de freinage restante |
| --- | ---: | ---: | ---: | ---: | ---: |
| 15 km | 1 000 m chacun | 409 g | −1,33 L | 8,07 % | 522 m |
| 20 km | 1 250 m chacun | 232 g | −2,24 L | 5,88 % | 810 m |
| 25 km | 1 500 m chacun | 138 g | −2,74 L | 6,08 % | 1 086 m |

La charge de freinage est exprimée en mètres de descente équivalents. Elle augmente d’un réveil à l’autre malgré la récupération nocturne. La fatigue profonde varie avec l’effort de chaque étape. Le test contrôle séparément la diminution partielle de ces deux charges et des dommages musculaires pendant le bivouac, puis leur conservation à la reprise.

**Variantes du parcours.** Le test vérifie la cause du secours et la distance enregistrée au moment de l’interruption. Le kilomètre précis peut évoluer avec les réglages du jeu.

- Avec une barre tous les 7,5 km, le marcheur garde les barres non consommées dans le sac. Il reste 263 g de glycogène au premier réveil. Le deuxième jour, le secours pour manque d’énergie intervient après 15,28 km.
- À 32 °C le troisième jour, avec les prises du parcours de référence, un arrêt précède le secours pour déficit hydrique après 13,91 km. Il reste environ 20 g de glycogène.

Dans les deux cas, le journal indique le secours. Les repas des étapes interrompues ou à venir restent dans le sac. Ces mesures décrivent les règles du jeu. Elles ne constituent ni une validation médicale ni un plan de ravitaillement réel.

### Contrôler l’autonomie sur plusieurs étapes

Le [calcul des réserves](../crates/pyren3d-terrain/src/sortie/sim/aventure/supplies/itinerary.rs) utilise les relevés du [trajet GPS](../crates/pyren3d-viewer/src/app_adventure_itinerary.rs). Les tests Rust du sac et les tests du carnet couvrent les pénuries, la filtration, les retours et le décompte des repas.

1. Au refuge gardé, ouvrir **Mon itinéraire** depuis une expédition. Contrôler l’arrivée proposée. Ajouter un autre repère, puis le refuge de départ. Avec deux emplacements possibles, le bilan doit prévoir deux repas. Vérifier les distances de chaque tronçon.
2. Préparer une seule ration pour trois étapes, puis modifier le sac et refaire le calcul. Vérifier que le coffre ne complète pas les réserves et que les changements de sélection effacent le résultat précédent.
3. Essayer un itinéraire qui passe près d’une source connue avec puis sans filtre. Vérifier que le manque avant un plein reste visible. Une source encore inconnue doit rester invisible.
4. Sur ordinateur et téléphone, tester le retrait d’une étape intermédiaire, la limite de sept étapes et le retour à la fiche de l’expédition. Vérifier que la position, le GPS et les provisions réelles restent inchangés.

### Vérifier les emplacements du plan

La [recherche de bivouac](../crates/pyren3d-terrain/src/sortie/sim/aventure/pack/planning.rs) utilise les [contrôles du montage](../crates/pyren3d-terrain/src/sortie/sim/aventure/pack/site.rs). Les propositions du carnet restent indicatives.

1. Sur ordinateur et téléphone, estimer puis enregistrer une étape de bivouac suivie d’une dernière arrivée. Vérifier la pente, l’abri et l’orientation conseillés après reprise. La dernière arrivée et les nuits en refuge ne doivent proposer aucun emplacement.
2. Choisir le bivouac à un refuge gardé. Si la recherche trouve une autre place, vérifier le cap depuis le repère et les besoins pour atteindre le camp. À itinéraire identique, la marche de l’étape suivante doit inclure deux fois la distance au camp. La mesure d’arrivée reste au repère.
3. Vérifier les cas sans abri, sans terrain disponible et sans place accessible. Aucun de ces cas ne doit donner de repas ou de réveil simulé. La ration reste disponible pour le prochain emplacement compatible. Modifier le sac et recalculer sans remplacer la référence enregistrée.
4. Dans le test GPS automatique des Basetas, vérifier le refus au repère. Le marcheur doit ensuite rejoindre la proposition à 12 m, y monter son tarp puis le retrouver après reconnexion.

### Prévoir les consommables du bivouac

1. Préparer un bivouac suivi d’une nuit en dortoir et d’une dernière arrivée. Les réglages de repas et de lanterne doivent apparaître uniquement pour le bivouac. Avec un réchaud Compact, un risotto et une ration Café et tartines, choisir les deux repas. Vérifier deux cuissons, 16 g de gaz et deux allumages si le sommeil et les stocks le permettent.
2. Refaire le calcul avec 12 g de gaz. Vérifier que le petit-déjeuner manque, que sa ration est conservée et que le bilan demande 4 g supplémentaires. Avec un seul allumage et 16 g, vérifier le manque d’un allumage. Passer à **Sans cuisson** pour conserver les deux rations.
3. Demander une heure d’éclairage avec seulement 30 min de charge dans le sac. Vérifier le manque de 30 min et la décharge de la lanterne prévue. Refaire le calcul avec une deuxième lanterne pleine au coffre. Elle ne doit pas compter.
4. Enregistrer et recharger. Vérifier les choix et les stocks estimés dans le plan, puis modifier la suite. Passer au dortoir ou supprimer la dernière étape. Aucun repas ou éclairage de bivouac ne doit être imputé à une nuit supprimée. Estimer le nouveau menu puis annuler. Vérifier que le bilan du brouillon disparaît et que le recalcul reprend les choix enregistrés. Le sac réel reste intact.

### Alterner dortoir et bivouac

1. Sur ordinateur et téléphone, préparer trois étapes avec un refuge gardé, un lac et le même refuge à l’arrivée. Seule la première étape propose le choix de la nuit. Choisir **Dortoir** avec au moins 50 gouttes. Avec une ration et une cuisson, vérifier que le repas reste disponible si le bivouac est possible au lac.
2. Enregistrer et reprendre la partie. Contrôler la nuit au dortoir dans le carnet, recalculer puis modifier la suite. Remplacer le premier refuge par un lieu sans gardien ou supprimer les étapes suivantes. Le choix du dortoir doit disparaître. Annuler et vérifier le retour du plan enregistré.
3. Sans matériel de bivouac, avec 50 gouttes, estimer deux étapes séparées par une nuit en dortoir. Vérifier le réveil sans alerte de couchage ni de cuisson. Revenir au bivouac et vérifier l’absence de récupération. Le plan ne déclenche ni achat ni sommeil.
4. Préparer quatre étapes avec deux passages au même refuge gardé, aux étapes 1 et 3. Avec 149 gouttes et le service chaud ouvert à la première arrivée, choisir **Demi-pension** pour 5 h puis **Dortoir** pour 8 h. Vérifier le total de 150 gouttes, le solde estimé de 49 après le premier passage et le manque de 1 au second. Seul le premier passage donne une récupération en refuge. Enregistrer et vérifier que le solde réel reste à 149.
5. Recharger et recalculer à une heure où le service chaud sera fermé à la première arrivée. Vérifier l’alerte, l’absence de repas et de récupération au premier passage, puis le dortoir possible au second. La référence enregistrée reste intacte. Modifier la suite et vérifier les deux formules et durées.
4. Comparer les relevés au réveil avec le sommeil du moteur dans le test `guarded_night_matches_sleep_without_camp_gear_or_meals`. Contrôler qu’une pénurie d’eau avant le refuge reste signalée.

### Comparer la forme prévue sur plusieurs étapes

Lancer `cargo test -p pyren3d-terrain --lib itinerary -- --nocapture`. Les [tests du sac](../crates/pyren3d-terrain/src/sortie/sim/aventure/pack/tests/itinerary.rs) simulent des montées à pente constante avec les mêmes pas de trois mètres que le GPS. Le [calcul de la forme](../crates/pyren3d-terrain/src/sortie/sim/aventure/supplies/projection.rs) ne joue aucune décision et ne génère pas d’incident.

1. Comparer deux montées identiques avec une nuit douce ou une nuit froide, humide et venteuse entre les deux. Vérifier la dégradation de la récupération et l’allongement du second trajet. Comparer aussi les réserves au réveil avec et sans dîner.
2. Préparer trois étapes avec une seule ration. Vérifier que la charge de la deuxième tient compte du repas et du gaz consommés. Contrôler que la dernière arrivée n’accorde aucune nuit supplémentaire.
3. Choisir deux arrivées proches l’une de l’autre après une première nuit. Si le temps de marche est insuffisant, le bilan doit signaler les minutes simulées manquantes et omettre le réveil. Sans abri, aucun bivouac ne donne de récupération nocturne.
4. Comparer les stocks et la position avant et après deux estimations. Les quantités du sac réel doivent rester intactes. Vérifier aussi les doses de boisson, les gorgées partielles et les remplissages en fin d’étape.
5. Franchir un seuil de progression en cours de trajet. Vérifier que les [aptitudes et la VO₂max](../crates/pyren3d-terrain/src/sortie/sim/aventure/journey/skills.rs) changent uniquement dans la copie du marcheur et après une nuit autorisée. Les secondes de montage, de cuisson et de sommeil restent exclues de la marche.

### Rejouer une arête et un pas d’escalade hors voie

Les [tests de déplacement](../crates/pyren3d-terrain/src/trail_mode/speed.rs) et de [forme du relief](../crates/pyren3d-terrain/src/trail_mode/exposed.rs) comparent la marche sur pente, les crêtes à deux versants, les vires et le pont de Mahomet. Le test du rocher hors voie dans [la recette navigateur](../scripts/test-escalade-aventure.mjs) utilise les mêmes positions que le [rejeu du serveur](../crates/pyren3d-terrain/src/bin/adventure/camp_tests.rs).

1. En été, au point local (1500, 880), cap nord, avancer sans kit sur le rocher. Le refus à 56,59° doit laisser la distance et le dénivelé à zéro. Un décalage de quelques millimètres de la cible ne doit pas faire avancer de biais.
2. Rejouer avec le kit complet et une corde de 40 m à 65 % d’effort. Vérifier la montée en qualité Éco et Haute et la descente depuis (1500, 882,5), cap sud, sur téléphone. Le bandeau doit suivre le sens de progression. Sur le serveur, en 60 secondes simulées, le gain atteint 2,85 m en montée et la perte 2,26 m en descente. Depuis (1500, 884), la pente de 66,68° doit aussi arrêter un personnage équipé.
3. Aux Crabioules, démarrer à (−6838,71, 4668,95), cap 292,27°, retarder le chargement du paysage, puis le libérer pendant un arrêt. Reprendre sur moins d’un mètre. Vérifier que le changement visuel n’ajoute aucun dénivelé et que les coordonnées restent fixes pendant l’arrêt.
4. Traverser une crête à 45° sur les deux faces avec 10, 20 puis 60 sous-pas par seconde. Un mètre après le sommet, la pente doit être négative. La vitesse horizontale de descente est plafonnée à 0,22 m/s sur cette pente. Pour le pont de Mahomet en jeu, conserver les règles de cordée.

### Confronter les prévisions au rejeu du serveur sur la Maladeta

Le [test de prévision](../crates/pyren3d-terrain/src/bin/adventure/camp_tests/expedition/forecast.rs) utilise les tuiles de référence de la Maladeta. La CI le lance avec les tests de bivouac. Pour lire les mesures de chaque étape et de chaque réveil, lancer depuis la racine du dépôt

```sh
cargo test --locked -p pyren3d-terrain --bin adventure camp_tests::expedition::forecast -- --ignored --nocapture
```

Le test calcule tout le plan avant le premier pas avec le [profil GPS du jeu](../crates/pyren3d-terrain/src/sortie/sim/aventure/supplies/profile.rs). Il recalcule aussi l’étape du jour depuis la sauvegarde du matin, sans remplacer le plan initial. Le marcheur suit les points de passage du plan initial. Les mesures vont jusqu’au dernier point de chaque tracé. Ce choix évite de confondre une erreur de prévision avec la distance entre un repère et son périmètre de validation.

Le serveur reçoit les directions et les actions, puis simule le trajet seconde par seconde à 55 % d’effort. Le marcheur prend les barres et les gorgées du plan initial. Un même arrêt peut inclure plusieurs gorgées, notamment au réveil. Il remplit les gourdes aux sources connues, cuisine et dort entre les étapes avec une reconnexion pendant la cuisson et le sommeil. Le plan fait le plein dès que la source est à portée et le marcheur au point de passage. La dernière gorgée d’une flasque peut donc différer. Le serveur détermine seul l’allure, les consommations et la récupération.

Chaque ordre du serveur vise un seul point pendant une seconde simulée. Si le marcheur atteint sa cible avant la fin de la seconde, la prévision compte la fraction restante dans l’effort et les provisions. Le [guidage dans le navigateur](../crates/pyren3d-viewer/src/app_adventure.rs) peut changer de cible à chaque sous-pas. Le GPS utilise alors une cadence de référence de 60 images par seconde. Le GPS mesure la pente au moins une fois par mètre pour repérer les traversées de [sentiers T1 à T4](massif.md). Il calcule la pente d’effort sur les dix derniers mètres parcourus, comme le marcheur. Les décisions de ravitaillement conservent leur espacement de 3 m au maximum. Seuls les points du tracé servent de cibles. Les erreurs ci-dessous mesurent le rejeu par ordres entiers.

Le D+ à chaque point du GPS vient de la [session de marche](../crates/pyren3d-terrain/src/physio/session.rs) simulée. La prévision conserve le dernier sommet ou creux et la variation en cours. À chaque point, le D+ restant correspond au total final moins le dénivelé déjà crédité.

Entre deux positions, le GPS et la marche relèvent aussi les altitudes aux [frontières des triangles traversés](../crates/pyren3d-terrain/src/sortie/sim/aventure/terrain.rs). Le filtre conserve son seuil de 5 m et ne déclenche aucun pas physiologique supplémentaire. Sur la première étape depuis La Besurta, le pas de 3 m du GPS manquait un creux juste au-delà de ce seuil. Sur le même relief fin et le même tracé, la prévision et les deux rythmes de marche donnent désormais 376 m de D+ au lieu de 371 ou 376 m selon la cadence.

Le tableau additionne les valeurs de chaque étape arrondies au mètre. La première colonne de mesures reprend le rejeu précédant la généralisation du relief fin. Les mesures incluent le nouveau profil des sentiers T1 à T4 et le sommeil à la vitesse de la marche. Elles utilisent `CARGO_PROFILE_TEST_OPT_LEVEL=1`. La durée d’une étape peut varier d’une seconde selon la compilation.

Les circuits imposés conservent leurs points d’eau et leurs étapes, avec des détours autour des ressauts qui bloquaient le marcheur. Sur sept jours, les bivouacs des jours 3, 4, 5 et 7 ont été déplacés respectivement de 3,6 m, 6,3 m, 2 m et 24 m pour trouver des emplacements praticables avec les deux abris et limiter l’exposition au vent pendant la nuit froide. Les écarts sur ces circuits incluent donc aussi les changements de tracé.

| Parcours | D+ vérifié avant | D+ prévu après | D+ vérifié après |
| --- | ---: | ---: | ---: |
| 3 jours, tracé imposé | 804 m | 879 m | 879 m |
| 7 jours, tracé imposé | 2 932 m | 3 037 m | 3 039 m |
| 3 jours, GPS des Basetas à la Basa del Onso | 551 m | 546 m | 546 m |
| 2 jours, GPS des Ibonets aux Basetas | 480 m | 473 m | 473 m |
| 7 jours, bivouacs et refuges | 1 579 m | 1 571 m | 1 571 m |

Sur les 22 étapes, le plus grand écart entre la prévision initiale et le serveur atteint 1 m de D+. La limite de 2 m s’applique à chaque arrivée, sans compensation entre étapes.

#### Tracés imposés

Les tracés imposés et les deux trajets GPS courts utilisent une température de 9 °C à 1 800 m, un vent de 4 km/h et un temps sec, sauf pendant la nuit froide. Ce choix permet de garder les gourdes de 2,6 l et les points d’eau du parcours avec huit heures de sommeil. Le marcheur emporte le GPS de randonnée sur les trois jours en tente Altitude. Les écarts de temps avec les anciennes mesures incluent ces changements.

| Parcours depuis La Besurta | Rejeu du serveur | Plan du départ | Somme des prévisions du matin | Erreur absolue départ / matin |
| --- | ---: | ---: | ---: | ---: |
| 3 jours, tente Altitude, retour vers la Rencluse par le trajet du deuxième jour, 12,32 km | 1 h 03 min 50 s | 1 h 04 min 04 s | 1 h 04 min 04 s | 0,37 % / 0,37 % |
| 7 jours, tarp léger, circuit de 30,02 km avec nuit froide et pluvieuse après la troisième étape | 3 h 18 min 03 s | 3 h 16 min 12 s | 3 h 18 min 11 s | 1,07 % / 0,61 % |

Les durées suivent la vitesse du jeu et excluent les arrêts. Le test additionne les écarts absolus de chaque journée et divise par la durée totale de marche vérifiée. Les avances et les retards ne se compensent donc pas. Sur sept jours, le plan initial prévoit 111 secondes de marche de moins que le serveur. La somme des erreurs absolues atteint 127 secondes. Les écarts maximaux à l’arrivée sur ce circuit sont de 20 g de glycogène, 98 ml de bilan hydrique et 3 points de fatigue des jambes.

Le plan conserve la météo connue au départ. Après la troisième nuit, la pluie et le froid du rejeu laissent 2 % de fatigue dans les jambes, contre 1 % prévu. La prévision du matin repart de l’état vérifié.

Les seuils suivants servent à détecter une régression sur ces deux parcours. Ils ne garantissent pas la précision d’une autre expédition.

| Prévision | Temps par étape / erreur absolue totale | Glycogène | Bilan hydrique | Fatigue des jambes |
| --- | ---: | ---: | ---: | ---: |
| Départ, 3 jours | 1 % / 0,5 % | 5 g | 30 ml | 3 points |
| Départ, 7 jours | 4 % / 1,5 % | 20 g | 150 ml | 8 points |
| Recalcul du matin, les deux parcours | 3 % / 1 % | 5 g | 150 ml | 4 points |

Les limites de forme concernent l’arrivée et, pour le plan du départ, le réveil suivant. Le seul réveil après la nuit froide garde la tolérance initiale de 16 points pour les jambes. Par étape, les écarts de distance et de D+ sont limités à 2 m chacun. Le test compare aussi les glucides restants et tolère 250 ml d’écart dans les gourdes.

Une variante à 16 °C vérifie que le GPS annonce un manque de 607 ml avant la source du troisième jour. Le rejeu impose deux barres et huit gorgées par jour. Une chute interrompt la troisième étape. Le test vérifie que la reconnexion conserve l’incident, la position et les deux nuits terminées. Seuls les trajets achevés servent à mesurer la précision. Les tracés imposés incluent des portions hors sentier.

#### Tracés calculés par le GPS

Pour isoler les deux parcours automatiques, lancer le test suivant avec les tuiles de la Maladeta.

```sh
cargo test --locked -p pyren3d-terrain --bin adventure expedition::forecast::automatic_gps_against_server -- --ignored --nocapture
```

Le marcheur part de La Besurta avec un GPS de randonnée et le tarp léger. Le test fournit uniquement les identifiants des lacs dans l’atlas. Le [calcul du GPS](../crates/pyren3d-terrain/src/discover/graph/gps.rs) construit le même réseau de sentiers OpenStreetMap que le jeu sur le relief de référence. Le GPS choisit la rive selon le point de départ de chaque étape. Il recalcule aussi le trajet depuis la sauvegarde du matin. Une liaison directe de secours ferait échouer le test.

| Lacs dans l’ordre des visites | Marche vérifiée | Plan du départ | Somme des prévisions du matin | Erreur absolue départ / matin |
| --- | ---: | ---: | ---: | ---: |
| Basetas del Portillón, Ibonets de Plan d’Estan, Basa del Onso (7 945 m) | 38 min 23 s | 38 min 42 s | 38 min 42 s | 0,83 % / 0,83 % |
| Ibonets de Plan d’Estan, Basetas del Portillón (4 200 m) | 23 min 30 s | 23 min 48 s | 23 min 48 s | 1,28 % / 1,28 % |

Les deux parcours conservent les mêmes distances qu’avant la généralisation du relief fin. Sur trois jours, le plan initial surestime la marche de 19 secondes. La descente vers les Ibonets prend 10 min 24 s contre 10 min 32 s prévues. Les écarts maximaux à l’arrivée sur ce parcours sont de 0 g de glycogène, 2 ml de bilan hydrique et 1 point de fatigue des jambes pour la prévision du départ.

Les deux parcours vérifient le passage au passeport et les réserves restantes à chaque arrivée, sans remplissage. Le dernier ordre vise la rive à un centimètre du bord côté approche pour éviter les ambiguïtés d’arrondi à la limite du polygone. L’arrivée doit rester à moins de 5 cm de la cible. Pour les deux prévisions, les seuils sont de 2 % par étape et de 1,5 % en cumul absolu, 2 m de distance, 2 m de D+, 6 g de glycogène, 75 ml de bilan hydrique et 4 points de fatigue des jambes. Les mêmes seuils de forme s’appliquent aux réveils prévus au départ.

Le premier parcours comprend deux nuits aux emplacements validés par le serveur. Dans l’autre sens, le GPS atteint les Basetas par une rive où le serveur refuse les huit orientations du tarp. Le test compare chaque refus à la prévisualisation et contrôle après reconnexion qu’aucun abri ni aucune nuit supplémentaire n’ont été enregistrés.

Ces mesures portent sur des trajets simulés. Le test natif ne couvre ni le chargement progressif du relief dans le navigateur, ni les détours autour des bâtiments en 3D, ni les conditions d’une randonnée réelle.

#### Sept étapes avec bivouacs et nuits en refuge

Sur les mêmes tuiles, lancer le [rejeu mixte](../crates/pyren3d-terrain/src/bin/adventure/camp_tests/expedition/forecast/mixed.rs).

```sh
cargo test --locked -p pyren3d-terrain --bin adventure mixed_week_against_server -- --ignored --nocapture
```

Depuis La Besurta, le GPS rejoint les Basetas, la Rencluse, les Ibonets, la Rencluse, les Ibonets, les Basetas puis la Basa del Onso. Le marcheur emporte le tarp léger et de quoi cuisiner. La température reste à 12 °C à 1 800 m et le vent à 4 km/h pendant toute l’expédition. Le serveur reçoit les ordres de marche et les actions prévues au départ. Chaque matin, une seconde estimation repart de la sauvegarde et suit la même ligne GPS sans modifier les ordres.

- Aux deux passages à la Rencluse, le marcheur entre, remplit ses contenants à 2,6 l, dort et ressort. Le test vérifie que le sommeil rétablit le bilan hydrique et laisse le sac intact.
- Aux quatre bivouacs, le serveur valide l’orientation proposée, le montage, la cuisson et le sommeil. Le test compare la qualité de récupération et les réserves prévues au stock du serveur. À chaque camp, le risotto coûte 8 g de gaz et un allumage. La cuisson consomme 240 s de batterie la première fois. Les 8 h de sommeil épuisent la charge restante. Chaque nuit comprend une reconnexion après les 15 premières secondes réelles.
- Le sixième soir, le marcheur parcourt 12 m supplémentaires pour monter le tarp. Le plan du départ attribue l’aller et le retour à la dernière étape. La prévision du matin tient compte du seul retour. Le test compare chaque estimation à la durée mesurée sur le trajet correspondant.
- À la septième arrivée, les contrôles portent sur la marche et les réserves. L’historique doit toujours compter six nuits.

Le GPS ajoute des lacets pour franchir la dernière liaison hors sentier vers la Basa del Onso. Le serveur enregistre 24 466 m et deux remplissages pour un total de 2 700 ml, dont huit gorgées de 150 ml au second passage à la Rencluse. Les masses du sac doivent correspondre au gramme près aux arrivées après remplissage éventuel et aux réveils.

| Prévision | Temps prévu | Marche vérifiée | Erreur absolue cumulée | Écarts maximaux à l’arrivée en glycogène, bilan hydrique et fatigue des jambes |
| --- | ---: | ---: | ---: | --- |
| Départ | 1 h 49 min 37 s | 1 h 48 min 41 s | 0,86 % | 3 g, 5 ml, 1 point |
| Chaque matin | 1 h 49 min 33 s | 1 h 48 min 37 s | 0,86 % | 1 g, 3 ml, 1 point |

Le plan initial surestime les deux descentes aux Ibonets de 2 et 8 secondes. Le GPS prévoit 19 m de D+ par passage et le serveur enregistre 19 puis 18 m. Sur la semaine, la somme des erreurs absolues du plan initial atteint 56 secondes.

Les seuils propres à ce parcours sont de 2 m de distance, 2 m de D+, 2 % de temps par étape et 1 % en cumul absolu. Pour le glycogène, le bilan hydrique et la fatigue des jambes, le plan initial reprend les seuils de la semaine en autonomie (20 g, 150 ml et 8 points) aux arrivées et aux réveils. La prévision du matin conserve les seuils physiologiques des parcours GPS courts (6 g, 75 ml et 4 points). Ces mesures concernent un seul refuge gardé et une météo fixe. Les détours autour des bâtiments dans le navigateur restent hors du périmètre du test natif.

### Vérifier le suivi du plan

Lancer `cargo test -p pyren3d-terrain --lib expedition` puis `node --test crates/pyren3d-viewer/adventure.test.mjs crates/pyren3d-viewer/adventure-sync.test.mjs`. Le [plan du carnet](../crates/pyren3d-terrain/src/aventure_atlas/expedition.rs) enregistre les identifiants des lieux et le nombre d’arrivées validées.

1. Reprendre une ancienne sauvegarde. Estimer trois étapes dont un retour à la première destination. Vérifier qu’aucun plan ni guidage n’est lancé. Enregistrer et rouvrir l’aventure.
2. Lancer le guidage vers la première étape et rejoindre le périmètre à pied. Vérifier un seul passage, puis recommencer après une nuit. Une étape visitée hors ordre ou une arrivée par les secours ne doit pas faire avancer le plan.
3. Recalculer depuis la position courante après consommation. Vérifier que la numérotation reprend à la prochaine étape. Modifier la fin sans perdre le début, annuler, puis enregistrer une autre suite.
4. Essayer de lancer le guidage au camp et après le repli. Vérifier sur téléphone et ordinateur qu’un plan terminé ne propose plus le guidage. Annuler puis confirmer l’effacement. Le passeport doit rester intact.
5. Avec une sauvegarde concurrente, vérifier qu’une écriture refusée laisse le plan précédent en mémoire et conserve la version de l’autre onglet.

### Comparer le plan enregistré aux arrivées

1. Enregistrer trois étapes sans estimation préalable. Ouvrir la première et relever les valeurs prévues. Marcher avec un détour et recharger en route. Recalculer la suite et vérifier que les prévisions enregistrées restent intactes.
2. À la première arrivée, comparer les différences de distance, de D+, de temps de marche, de glycogène, de bilan hydrique et de fatigue. Vérifier le signe des écarts et les points de pourcentage. Une pause ou une nuit après l’arrivée doit laisser le tableau inchangé.
3. Modifier la deuxième destination et enregistrer la suite. Vérifier la conservation du premier bilan, puis le cumul à la deuxième arrivée. Un retour par les secours doit être signalé à la prochaine validation sans ajouter la distance du transport.
4. Sur ordinateur et téléphone, contrôler le tableau en fin de parcours, puis effacer le plan. Reprendre une ancienne sauvegarde sans prévisions et vérifier qu’aucun bilan fictif n’apparaît.

## Dix joueurs et trois cordées

Les scripts PostgreSQL demandent un utilisateur local non privilégié et les exécutables PostgreSQL. Ils utilisent des clusters temporaires sans écoute TCP. Le [banc de présence](../scripts/bench-adventure-presence.mjs) ouvre des connexions TCP sur la boucle locale. Il n’envoie rien au service public.

```sh
bash scripts/test-adventure-sync.sh
bash scripts/test-adventure-party.sh
bash scripts/test-adventure-records.sh
bash scripts/test-adventure-verified.sh
python3 -B scripts/bench-adventure-party.py
node scripts/bench-adventure-presence.mjs 72
```

| Essai | Mesure locale | Portée |
| --- | --- | --- |
| [Présence](supabase-auth.md#9-rencontres-dans-aventure) | 350 positions, 3 141 livraisons publiques, 1 378 livraisons privées et 7 invitations en 72 s. Chaque client retrouve neuf partenaires. | Dix connexions TCP sur une machine. La distribution privée est simulée. Le 95e percentile vaut 416 ms entre positions privées et 0,55 ms pour le transit. |
| [Cordées](aventure-conditions.md#mesurer-dix-sessions-sql) | 1 500 positions en 60 s puis coupure et reprise, soit 1 785 appels. Pendant la minute stable, le 95e percentile vaut 3,11 ms et le maximum 7,93 ms. | Dix sessions PostgreSQL distinctes en groupes de 4, 4 et 2. La onzième place et 70 requêtes hors périmètre sont refusées. La coupure de 6 s conserve la place et la validation collective reprend. |

Le [banc réseau](aventure-reseau.md) complète ces mesures avec les services locaux d’authentification, de base de données et de diffusion. Pour vérifier le chemin complet d’une commande, compiler le moteur avec `cargo build --release --bin adventure` puis lancer `node scripts/test-adventure-online.mjs` avec Docker et Node 24. Le test utilise les sept migrations, vérifie le jeton et le personnage, refuse un client sans autorisation et rejoue une commande en double sans avancer une deuxième fois.

Pour contrôler dix suivis actifs, lancer `node scripts/test-adventure-online.mjs --ten`. Après le démarrage de dix personnages indépendants, le test envoie cinq vagues espacées de 3,5 secondes. Chaque lot contient onze pas simulés. Le test vérifie l’horloge, l’avancée et la révision de chaque personnage. Le délai inclut HTTP, les contrôles d’identité, la simulation native et la sauvegarde. Sur la machine du banc réseau, les 50 envois ont abouti avec 115 ms au 95e percentile et un maximum de 116 ms. La météo distante est coupée. Cet essai ne mesure pas le rendu des dix personnages ni le coût de l’hébergement.

## Préparer une nuit et le départ du refuge

1. Depuis **Services**, ouvrir la table avec Maïa, consulter les cinq sujets, boire et rejoindre le vestiaire depuis **Mon sac**. Refaire le trajet avec la 3D désactivée. Échap doit permettre de se lever en restant dans le refuge.
2. Après une marche sous la pluie, déposer les chaussures et la veste. Vérifier la baisse de l’humidité puis reprendre les pièces avant la fin du séchage. Contrôler les pieds sans chaussures, les conseils sur les pansements et les états de la frontale pleine, déchargée et sans pile. Une recharge consomme un seul rechange compatible.
3. Chez le gardien, choisir une boucle puis **Préparer le lendemain**. Passer de 8 à 4 h, comparer les cinq lignes, puis revenir du banc. Le trajet et la durée doivent persister sans changer le GPS ni dépenser de gouttes. Contrôler la suggestion de la cuisine avec peu de réserves, pendant la digestion et sans argent.
4. Dormir puis prendre une demi-pension au même refuge. Vérifier au réveil la tenue sèche, les repas, les mesures réelles et le retour vers le trajet choisi. La deuxième nuit laisse le dénivelé de la première étape chez le gardien et ne crée pas une sortie de plus.
5. Avec deux membres visibles au refuge de départ, préparer une expédition et proposer un créneau. Refuser, reproposer, accepter, laisser expirer. Recommencer puis se déconnecter. Le départ doit rester manuel et soumis à la préparation de chacun.

Les scripts `node scripts/test-refuge-services.mjs` et `node scripts/test-escalade-aventure.mjs` vérifient le mode dégradé et les deux nuits sur la version compilée. Les tests de présence et de cordée simulent le transport des propositions entre clients.

## Vérifier les commandes du premier refuge

- Après **Explorer librement**, ouvrir l’objectif de l’Hospice depuis le Carnet. Rejoindre la porte et vérifier que le tutoriel reste désactivé. Depuis **Voir le terrain en pause**, rouvrir **Menu de pause** au clavier et retrouver la sauvegarde sans relancer la marche.
- Avec les huit objets du kit de départ, ouvrir **Équipement** en 320 × 568 puis en 360 × 580. À l’étape 5, vérifier que la flasque surlignée est directement accessible sur au moins 44 px de haut, sans défilement manuel. Vérifier aussi l’accès à **Short**.
- Hors tutoriel, chercher « flasque », effacer le texte puis toucher un objet visible. Le premier appui doit le sélectionner. Refaire le test après avoir choisi **Hydratation** puis **Tout**.
- Au refuge avec le tutoriel, choisir **Short** puis la flasque. Suivre la cible **Fiche**, boire et refaire le plein. Vérifier les volumes de 500, 350 puis 500 ml et la mise en avant du remplissage après la gorgée.
- Sélectionner la barre, choisir la poche droite dans la liste puis la gauche sur le modèle. Avant validation la barre reste dans la ceinture. Après **Déplacer vers Short gauche**, vérifier la poche remplie, le focus et l’absence de destination présélectionnée. Répéter avec **Entrée**, puis par glisser-déposer direct.

## Contrôles de non-régression

La [CI](../.github/workflows/ci.yml) vérifie le catalogue dans le job `tests`. Avec les mêmes tuiles que le visualiseur, `camps` rejoue les bivouacs et vérifie les cordées pendant que `adventure` contrôle les expéditions vérifiées et le sac. Ces contrôles sont obligatoires pour les PR qui construisent le site et sur `main`.

Le job `browsers` exécute les contrôles SQL communs (glacier, matériel, relais et statistiques) avec le scénario multijoueur `--relay`. Le job `camps` utilise `--party-only` pour éviter de les répéter. En local, la commande sans option ci-dessous conserve ces contrôles et les scénarios de cordée.

La CI optimise les simulations de plusieurs jours en conservant les assertions du profil de test. L’option `--with-inventory` compile le moteur et le banc du sac en une commande. Sans cette option, le script ne compile que le moteur.

Pour reproduire ces contrôles, utiliser un compte non privilégié avec les tuiles de la Maladeta, PostgreSQL, ses outils serveur et `libpq` installés. Chaque scénario SQL utilise une base temporaire sur socket Unix avec des comptes fictifs.

```sh
npm run catalogue:verifier
CARGO_PROFILE_TEST_OPT_LEVEL=1 CARGO_PROFILE_TEST_DEBUG=line-tables-only \
  cargo test --locked -p pyren3d-terrain --bin adventure camp_tests:: -- --ignored
bash scripts/test-adventure-party.sh
python3 -B scripts/bench-adventure-party.py --short
bash scripts/test-adventure-verified.sh --with-inventory
target/release/examples/adventure_inventory --check
```

Le moteur Rust, le Worker et PostgreSQL partagent [32 instants de test](../scripts/adventure-daylight.csv). Pour huit dates dont deux jours consécutifs, les changements d’heure et le 29 février, les échantillons encadrent chaque franchissement de −2° au matin et au soir à une seconde réelle près. Les trois colonnes donnent les secondes Unix du jeu, les secondes Unix réelles et l’obligation de frontale. Vérifier la concordance sur glacier, au col de Coronas, en crête et l’absence d’obligation en vallée. Le banc court de dix sessions contrôle les places, les gestes de cordée, la reconnexion après six secondes et la validation collective. Les latences SQL sont indicatives. Le suivi vérifié contrôle notamment les retraits, la reprise, les doublons et les transferts concurrents.

Le mode `--check` limite les tailles JSON pour 8 et 20 références. Il compare les médianes sur la même machine. Le résumé, la cuisine et l’inventaire doivent chacun prendre moins de la moitié du temps de la vue locale complète. La boutique distante doit rester sous 1,5 fois le temps de la boutique locale. En cas de croissance du catalogue, examiner les données ajoutées avant de modifier les plafonds du banc.

## Mesurer le catalogue et les inventaires

Lancer `cargo run --release -p pyren3d-terrain --example adventure_inventory` depuis la racine. Le [banc natif](../crates/pyren3d-terrain/examples/adventure_inventory.rs) mesure la construction et la sérialisation JSON de la partie `pack` au refuge, avec 8 puis 20 références. Chaque médiane porte sur 31 mesures après 5 appels de chauffe. Le temps varie selon la machine et exclut le rendu, le reste de la réponse et les échanges réseau.

| Vue avec le sac de départ | Octets avant | Octets après | Médiane avant | Médiane après |
| --- | ---: | ---: | ---: | ---: |
| Résumé | 52 684 | 3 080 | 510 µs | 12 µs |
| Équipement et coffre | 52 684 | 4 531 | 591 µs | 30 µs |
| Cuisine | 52 684 | 4 334 | 530 µs | 18 µs |
| Boutique sur place | 57 202 | 55 751 | 544 µs | 322 µs |
| Boutique distante | 57 217 | 55 766 | 1 057 µs | 307 µs |

La référence avant optimisation est `4aa04e2`. Pour une boutique distante, elle inclut le calcul du catalogue local qui était ensuite remplacé. Seule la dernière réponse est sérialisée.

Vérifier que l’équipement et le coffre proposent les transferts et les kits, que la cuisine suit les horaires et que le catalogue du passeport reste consultable à distance sans achat. Le résumé conserve le stock pour les échanges en cordée. Le moteur indexe les références fixes et recalcule les disponibilités avec le refuge, le stock et les succès confirmés du joueur à chaque ouverture.

## Économie de batterie

Sur ordinateur ou téléphone, cocher **Économie de batterie** dans la pause d’Aventure ou sous **Réglages > Qualité graphique**. Le choix est désactivé par défaut et conservé dans ce navigateur si le stockage local est disponible.

Le moteur 3D vise au maximum 30 images/s, cadence déjà utilisée sur mobile. Après une seconde sans déplacement du personnage ni mouvement de caméra, la vue ordinaire vise 10 images/s. Le moteur continue à traiter les commandes et la simulation à la cadence active pour réagir au prochain mouvement. Sur mobile, le mode empêche aussi la hausse automatique de résolution à l’arrêt. Les courses en direct et les séquences spéciales comme les prises de vue gardent la cadence active. Les animations indépendantes du moteur 3D ont leur propre cadence.

Pour vérifier, comparer deux essais sur le même appareil à luminosité fixe. Observer la cadence pendant dix secondes en pause sur une vue fixe, puis tourner la caméra et reprendre la marche. Vérifier le retour à la cadence active et la persistance du choix après rechargement. Une baisse du nombre d’images ne suffit pas à chiffrer le gain d’autonomie.

## Vérifier le chargement du relief sur mobile

1. Préparer deux distributions Trunk en mode release sur les mêmes tuiles. Garder la même sauvegarde, le même appareil, la même météo et la même qualité. Alterner les deux versions pour limiter l’effet de l’échauffement.
2. En Économe, mesurer du début du chargement du moteur jusqu’à la première image du personnage avec `ground.level` à 6, en attendant la fin des commandes WebGPU. Distinguer une première ouverture dans un profil vierge et une seconde ouverture du même profil. Relever le débit, la latence et les octets réellement transférés. Un lien direct `#aventure` peut précharger le module pendant la lecture du catalogue après validation du compte.
3. Aux Crabioules, basculer entre Économe et Équilibré sans bouger. Contrôler que les appuis, le D+ et le D− restent identiques. Les hauteurs des 341 tuiles régionales restent disponibles en mémoire. Seuls les maillages nécessaires à la vue sont construits au premier rendu. Le total alloué aux tampons au démarrage et le pic de mémoire GPU sont deux mesures distinctes.
4. Activer la préparation hors ligne après le lancement. Le [service worker](../crates/pyren3d-viewer/race-worker.js) relit le manifeste, vérifie les empreintes des fichiers réutilisables et retente le réseau si une réponse du cache HTTP est périmée. Couper la connexion pendant une installation, reprendre puis contrôler le démarrage hors ligne. Une version incomplète doit laisser la dernière version validée disponible. Les cas de cache interrompu ou périmé se rejouent avec `node --test crates/pyren3d-viewer/adventure-cache.test.mjs`.

### Comparer la fluidité en marche et en escalade

Reprendre les deux distributions et les mêmes tuiles. En Économe, garder la caméra en Poursuite, le GPS en enregistrement et le recalage sur sentier désactivé. Fixer la date du jeu et avancer la simulation par pas de 1/30 s. Refaire au moins quatre paires en alternant la version qui passe en premier.

| Parcours | Départ local (x, y) en mètres | Cap | Contrôle en mouvement |
| --- | --- | --- | --- |
| Arête des Crabioules | −6858,14 et 4676,91 | 292,27° | Avancer 8 s, sans faire varier la caméra |
| Face des Crabioules | −6853,92652 et 4662,2 | 0° | Avec le kit d’escalade, avancer 45 s hors voie en été, sur plus de 50° |
| Dalles claires | 2576,92 et 5589,85 | 270° | Lancer la montée sur la première longueur équipée pendant 20 s |

1. Relever séparément le temps de calcul avant soumission et le temps jusqu’à la fin des commandes WebGPU. Comparer les médianes et les 95ᵉ percentiles par parcours. Distinguer les 30 premières images de la suite. Refaire un passage à 30 Hz en comptant les images terminées après l’échéance de 33,33 ms, retard de départ compris.
2. Toutes les dix images, comparer les coordonnées, le cap, l’altitude, les appuis, le D+, le D− et la fatigue des bras en escalade. Le sol doit rester au niveau 6. Sur la longueur équipée, comparer séparément la position sur la corde et le sol sous la voie. La corde droite entre deux ancrages peut s’écarter de la paroi.
3. Vérifier la continuité du dessin des sentiers en dépassant 48 m de déplacement puis en revenant sur ses pas. Tester un changement de qualité à l’arrêt et contrôler les pierres de gué au chargement du relief. Les tests de [sélection des tronçons](../crates/pyren3d-viewer/src/trail_window.rs) couvrent les traversées du rayon visible et les lacets. Les [tests de végétation](../crates/pyren3d-terrain/src/vegetation/place.rs) contrôlent les bords des exclusions et les tuiles sans arbres.

Une fenêtre tactile émulée permet de reproduire les commandes et la taille de rendu. Pour évaluer la cadence à l’écran et l’effet de la chauffe, poursuivre sur téléphone.

## Mesurer Aventure sur un téléphone physique

Le mode de mesure est facultatif. Sur une version qui l’intègre, ouvrir `/?mesures=aventure#aventure` dans le navigateur du téléphone, avec un compte de test déjà connecté. Le bouton **Mesurer** apparaît une fois dans Aventure. Une URL ordinaire ne charge pas le module de mesure. Le relevé reste en mémoire et ne contient ni compte, ni coordonnées, ni nom d’appareil. Aucun envoi automatique.

1. Noter à part le modèle, le système, le navigateur, la luminosité, la fréquence d’écran, la météo du jeu et l’état du mode économie d’énergie. Débrancher le téléphone. Garder la même orientation et le même réseau pour les comparaisons. Laisser refroidir entre essais.
2. Partir de la même sauvegarde de test à l’Hospice de France. Laisser charger le relief et attendre deux minutes. Noter le pourcentage de batterie du système, puis toucher **Mesurer**.
3. Garder le jeu au premier plan pendant 30 minutes réelles. Passer 5 minutes à l’arrêt avec le HUD, 15 minutes en marche à vitesse normale en poursuite sur le même trajet GPS, 5 minutes sur la carte avec zoom et 5 minutes entre sac et boutique. Noter les écarts de parcours, les interruptions et les éventuelles baisses de luminosité. Répéter trois fois par configuration, sur Android et iPhone.
4. Toucher **Arrêter** pour un essai court ou **Résultats** après l’arrêt automatique à 30 minutes. Noter la batterie finale. Quand la lecture automatique manque, saisir les niveaux système de début et de fin uniquement si le téléphone est resté débranché. Télécharger le JSON avant de fermer le bilan. Une sortie du mode ou un passage en arrière-plan termine l’essai. Conserver ces relevés incomplets à part.

### Lire le relevé

- `version` et `backend` identifient la version et le moteur graphique réellement sélectionné. Comparer les dimensions du tampon de rendu (`width`, `height`) à chaque relevé. Une même cadence peut masquer une réduction de résolution.
- `frames` compte les images Aventure soumises avec succès par le moteur. `fps` rapporte ce nombre au temps réel écoulé (`elapsedMs`). Chaque ligne de `samples` fournit les compteurs cumulés et la cadence de l’intervalle écoulé, environ cinq secondes. La présentation physique par l’écran et les micro-saccades individuelles échappent à ce compteur.
- `wasmBytes` mesure la capacité de la mémoire linéaire et `jsHeapBytes` l’estimation du tas JavaScript quand elle est disponible. Les pics sont échantillonnés. Ne pas additionner ces valeurs. Pour la mémoire totale du processus et la charge GPU, faire un essai distinct avec les outils système du téléphone.
- `batteryPoints` donne la baisse de charge de tout le téléphone en points de pourcentage. Une saisie manuelle est identifiée séparément dans `manualBattery`. Une valeur `null` signifie que la mesure manque ou a été invalidée. Une baisse nulle peut être inférieure à la précision de la jauge. Pour isoler la puissance et l’énergie, compléter avec une mesure système ou instrumentée.
- Comparer les médianes par scénario et par appareil, avec la même résolution et la même durée. Le banc Playwright vérifie le fonctionnement de l’enregistrement avec des données synthétiques. Il ne valide aucune performance matérielle.

## Mesurer les interactions mobiles

Le [banc mobile](../scripts/bench-adventure-mobile.cjs) charge les modules du jeu dans Chromium et WebKit avec les profils Pixel 7 et iPhone 13. Le [scénario Rust](../crates/pyren3d-terrain/examples/adventure_mobile.rs) fournit le sac et les offres du premier refuge. Le navigateur simule les commandes, les comparaisons et les mises à jour de marche. Les requêtes sont interceptées localement. Aucun compte n’est nécessaire.

Le job `browsers` de la [CI](../.github/workflows/ci.yml) exécute ce scénario sur les deux navigateurs à chaque modification du visualiseur et sur `main`. Il vérifie aussi les [actions de connexion, les noms accessibles des imports et la visibilité des réglages Cinématique](../scripts/viewer-controls.test.mjs). Pour le reproduire depuis la racine du dépôt avec la même version de Playwright, lancer les commandes suivantes.

```sh
npm ci --ignore-scripts
npx --no-install playwright install chromium webkit
node --test scripts/viewer-controls.test.mjs
node scripts/bench-adventure-mobile.cjs
```

Sous Linux, ajouter `--with-deps` à la commande d’installation des navigateurs si les bibliothèques système manquent. Les durées médianes sont indicatives. La CI exige notamment zéro modification du DOM pour les 500 états identiques et zéro miniature redessinée au retour. Elle vérifie aussi que la commande Explorer apparaît sur la carte, conserve sa visibilité sans réécriture et disparaît au retour en poursuite.

Le job `gameplay` teste sous Chromium la version compilée par le job `viewer`, avec le terrain de la Maladeta. Il contrôle les disciplines, le rechargement d’une sortie en pause, les aides en Aventure, l’escalade et le passage de WebGPU à la carte. Pour reproduire ces parcours en local depuis la racine, avec les tuiles et les navigateurs installés, exécuter les commandes suivantes. Chaque script accepte aussi le chemin du répertoire de distribution en argument.

```sh
(cd crates/pyren3d-viewer && trunk build --release)
node scripts/test-sports.mjs
node scripts/test-solo-recovery.mjs
node scripts/test-escalade-aventure.mjs
node scripts/test-webgpu.mjs
```

Le parcours Aventure sur un écran de 320 × 568 px démarre avec un compte fictif hors connexion. Vérifier que la pause sauvegarde la dernière durée enregistrée. Simuler un stockage plein au moment de quitter, vérifier que la copie précédente et la partie restent disponibles, puis rétablir les écritures. Revenir depuis l’accueil, comparer la position et la trace, annuler puis confirmer la fin de la sortie. Sur ordinateur, tester aussi **Espace**, les raccourcis du sac pendant la pause et la reprise au clavier.

Pour compléter la recette, gagner le premier refuge et ouvrir **Objectifs** sans mission active. Choisir un défi, vérifier qu’il garde la priorité et qu’il reste actif après une reprise. Comparer un changement d’équipement avant la nuit. Après un appel volontaire aux secours, vérifier le motif et ouvrir la préparation du prochain itinéraire depuis le bilan.

Le test parcourt douze fois la première fiche, alterne neuf fois sac et boutique, puis envoie 500 changements de distance et 500 états identiques sans montre GPS. Il contrôle la réutilisation des miniatures, la suppression des canevas à la fermeture, les repères visités, le filtre du magasin, la confirmation des succès et le passage entre les deux largeurs d’écran. Le radar actif doit continuer de suivre les équipiers même à l’arrêt.

| Mesure locale | Chromium avant / après | WebKit avant / après |
| --- | ---: | ---: |
| Miniatures redessinées sur douze retours | 144 / 0 | 108 / 0 |
| Retour à la grille, médiane | 13,1 / 3,1 ms | 19 / 8 ms |
| Modifications du DOM pendant les 500 mises à jour identiques | 7 000 / 0 | 9 000 / 0 |

La référence est `bbbc454`. Les médianes excluent le premier appel et mesurent le travail synchrone jusqu’au calcul de la mise en page. Les rendus différés sont comptés séparément. Ces temps varient selon la machine. Pour mesurer la mémoire, l’autonomie de la batterie et les images par seconde du massif en 3D, compléter la recette sur téléphone physique.

## Mesurer la réutilisation du moteur

Depuis la racine, avec les [tuiles de la Maladeta](../README.md#generate-the-maladeta-tiles) disponibles, lancer `cargo build --locked --release --bin adventure` puis `node scripts/bench-adventure-reuse.mjs`. Le [banc local](../scripts/bench-adventure-reuse.mjs) alterne deux points de départ pour dix personnages et compare cinq vagues de onze pas par personnage. Il intercale des commandes invalides et vérifie que les 50 réponses complètes, sauvegardes comprises, sont identiques avec un processus neuf par lot et deux processus réutilisés.

Les médianes et les 95es percentiles incluent les échanges avec le binaire et le contrôle de ses réponses. Le temps de chargement initial des deux processus est exclu des mesures à chaud. Pour inclure les échanges HTTP et la base locale, relancer `node scripts/test-adventure-online.mjs --ten`. Les temps dépendent de la machine et de la charge. Seules l’égalité des réponses et la réutilisation effective des processus sont exigées par le banc de comparaison.

## Avant ouverture

- Rejouer le [test de charge](aventure-livraison.md#test-de-charge) pendant 30 minutes avec dix comptes autorisés sur une instance de test, un réseau réel et des téléphones physiques. Mesurer aussi la fluidité, les reconnexions, la consommation Realtime et le coût. Aucun essai local ne valide la capacité à 100 joueurs.
- Examiner les [262 approches de 101 sommets](aventure-conditions.md), notamment les sept variantes dont la pente demande une vérification manuelle. Pour les 327 autres sommets, le contrôle d’arrivée est local. Il ne garantit pas de liaison depuis le départ. Les contrôles utilisent 19 contours de glaciers archivés et cinq zones finales réservées aux cordées.
- Appliquer les [sept migrations et la configuration du suivi](supabase-auth.md#10-suivi-vérifié-daventure) sur l’instance de test. Vérifier la reprise et le retrait des consentements entre deux appareils. Les essais locaux laissent toutes les instances distantes intactes.

### Équilibrage des disciplines

Depuis la racine, lancer les deux scénarios de référence avec les mêmes paramètres de jeu.

```sh
cargo test -p pyren3d-terrain --lib -- --nocapture experience_benchmark extended_wall_benchmark
```

Le premier test simule dix minutes sur le plat et extrapole les points entiers à une heure de déplacement. Le second mesure la durée de l’ascension standard de chaque voie sans compter l’approche. Ces valeurs servent à comparer les disciplines, pas à prévoir le gain exact d’une sortie.

| Référence | XP par heure avant | XP par heure après |
| --- | ---: | ---: |
| Trek à 25 % d’effort | 90 | 186 |
| Trail à 85 % | 174 | 174 |
| Via ferrata de Sacs | 101 | 152 |
| Sept voies de rocher et glace | 146 à 257 | 146 à 257 |

En dix minutes sur le plat, les personnages débutants parcourent 787 m en trek et 1 484 m en trail. Au niveau 50, ils parcourent respectivement 856 et 1 611 m. Le test vérifie un gain de distance inférieur à 12 % et une sollicitation des jambes plus faible à effort identique. Les contrôles de terrain et de matériel restent actifs.

## Parapente

### Vol depuis l’accueil ou l’école

- Exécuter les [tests du parapente sur le massif](sports-montagne.md#vérifier-les-deux-modes). Sur ordinateur et téléphone, choisir le style Diorama, puis ouvrir `/#parapente` et vérifier les trois départs. En 3D, contrôler le passage en Réaliste, le relief sans tracés et la vue depuis la sellette. En vol, toucher la boussole pour afficher la carte orientée au nord, puis revenir au paysage. Répéter avec **M** au clavier. Après le retour à l’accueil, vérifier que le jeu conserve Diorama.
- Avant le vol, ouvrir **Choisir sur la carte** ou appuyer sur **M**. Déplacer la carte et zoomer sans changer le départ. Sélectionner un repère numéroté puis toucher une autre pente. Vérifier les coordonnées du point libre et la conservation de la date. Sur la carte, contrôler le déplacement de 1 m avec une flèche et de 10 m avec **Maj + flèche**.
- Choisir un lac en journée. Vérifier le refus et son motif. Quand **Chercher une pente proche** trouve un point, vérifier que le jeu le sélectionne à 1 200 m au plus sans lancer le vol. Attendre le chargement du relief détaillé et vérifier à nouveau le cap et la disponibilité du départ. En vol depuis un point libre, vérifier que la boussole et la carte affichent la trace sans cible.
- À La Renclusa, comparer **Lever** et **Coucher**. Vérifier la lumière du ciel, l’heure locale, le vent et le cap proposé. Le relief peut masquer le soleil. Tester le curseur et la saisie à la minute, puis choisir minuit et vérifier le refus pour manque de lumière. Après un changement de pente, **Départ conseillé** doit rétablir La Renclusa le 27 juin à 11 h.
- En vue extérieure à midi puis au coucher du soleil, tourner autour du pilote. Vérifier que la bande ivoire reste distincte des panneaux orange, que la lumière traverse le dessous de la toile et que les reflets se déplacent sur le casque et les boucles. Contrôler la lisibilité de la sellette à l’ombre et regarder la voile depuis la vue pilote.
- À la mi-journée, lever les yeux en vue pilote, puis enchaîner un virage de chaque côté en gardant la voile en vue. Suivre la lumière à travers la toile, la projection des nervures et les ouvertures plus claires. Les coutures doivent suivre les caissons quand on freine. En pause, tourner la caméra et vérifier que les ombres restent fixées à la toile. Comparer avec un départ quand le soleil est masqué par le relief.
- Décoller à La Renclusa. Contrôler le bruit du tissu au gonflage, le souffle en vol et les suspentes en virage. Vérifier la dérive du point blanc par rapport au cap, la direction du pré orange, la température et le ressenti. Masquer et réafficher les instruments. Couper et réactiver le son puis vérifier que la pause suspend le vol et le son. Au posé, comparer le bilan au vol effectué.
- Sur chaque pente, vérifier que les boutons laissent voir le pilote et la voile déployée. Contrôler son contact avec le sol et l’absence de pierres ou de branches à travers la toile. Au départ, regarder les bouts d’aile se remplir après le centre, les suspentes se tendre et la voile passer au-dessus du pilote. Vérifier la transition de la caméra en portrait et en paysage.
- En poursuite, tirer une commande pendant une demi-seconde, la relâcher et comparer avec l’autre côté. Observer la main, la courbure du bord de fuite et les attaches des suspentes. L’inclinaison doit encore augmenter un instant après le relâchement. Freiner des deux côtés pendant une seconde et observer le retour amorti de la sellette. Avec les deux freins, vérifier le ralentissement puis, en maintenant la commande, la perte de pression et la hausse du taux de chute. En pause, la voile doit rester immobile.
- Ouvrir `/?rendu=2d#parapente`. Vérifier la carte orientée au nord, la trace et les pointillés vers le pré, les commandes tactiles et l’absence du sélecteur de caméra. Dans l’aide du choix de départ, ouvrir **Exercice de précision** et retrouver les trois anneaux.
- Avec une partie locale de test sans voile, ouvrir **Gardien → École de montagne → Parapente**. Changer le point et l’heure, terminer un vol puis revenir au gardien. Vérifier que le calendrier commun a suivi son cours. Comparer position, sac, passeport et carnet de vol à l’état initial.

### Vol pendant une expédition

- Lancer `cargo test --locked -p pyren3d-terrain --lib paraglid` et `cargo test --locked -p pyren3d-viewer --lib outfit::paraglider`. Lancer `node scripts/test-adventure-paraglider.mjs` avec Chromium Playwright installé ou la variable `CHROMIUM` indiquant son exécutable. Cet essai isole les commandes avec des instruments simulés sur plusieurs tailles d’écran.
- Dans une sauvegarde locale de test, porter le casque et prendre le kit parapente. Avec le détail du relief **Équilibré** (grille Copernicus de niveau 4) et l’horloge de test à 1800871200000 ms, comparer depuis (3188, 6679) les caps 90° et 270°. Le vent simulé arrive de l’est. Refaire le contrôle à 1800799200000 ms par vent fort, puis à 1800828000000 ms sous la pluie. Les coordonnées sont internes au jeu.
- Suivre [Marche et vol](aventure-marche.md#marche-et-vol-en-parapente). Interrompre le gonflage, relancer et comparer la hauteur et l’altitude pendant un virage. Passer en vue pilote, suspendre puis reprendre. Après un posé réussi, recharger et faire quelques pas. Vérifier la position, les compteurs à pied, les tampons et la coupure du chrono. Vérifier dans le carnet de vol la durée sans gonflage, la trace, le profil, le GPX et le premier défi.
- À 1798005600000 ms, partir de (2481, 6111) au cap 45° sur le relief de niveau 4. En ligne droite, vérifier la montée en thermique, les indices visuels et le bip du variomètre. Couper le son avec **V**, reprendre puis réactiver. Tester aussi le freinage maintenu et le relâchement.
- Tester **Secours** au début et en fin de chute. Vérifier la dérive, le blocage des commandes, le posé avec blessure ou le compte à rebours des secours selon le choc. Recharger la partie et vérifier le maintien de la décision, la trace et l’absence de défi attribué.
- Lancer `cargo test --locked -p pyren3d-terrain --lib aventure_atlas::flights` et les contrôles de [vol partagé](aventure-reseau.md#voler-ensemble). Tester la visibilité, les pilotes proches et le retour à pied.
