# Escalade au Rocher de la prairie

Depuis l’accueil, choisis **Escalade** ou ouvre `#escalade` après connexion. La première voie démarre au pied du rocher. Touche son nom pour changer de voie ou consulter tes meilleurs nombres de mouvements sur cet appareil.

## Première ascension

1. Touche la prise entourée d’un double cercle. Le chronomètre et la fatigue démarrent au premier mouvement valide.
2. Choisis une main ou un pied sur le personnage ou dans la barre du bas. Touche une prise dorée ou glisse directement le membre vers elle. Chaque prise ne peut accueillir qu’un membre.
3. Monte les pieds lorsque les mains ne peuvent plus progresser. **Indice** indique un mouvement possible. La séquence s’adapte à tes choix.
4. Glisse le bassin ou utilise le curseur pour modifier la répartition des efforts. Les bacs sont moins exigeants que les pinces, les plats et les réglettes. **Délayer** repose le bras choisi en chargeant l’autre.
5. Pour réussir, place les deux mains sur les deux prises à 11 m. À 100 % de fatigue sur un bras, la moulinette retient le personnage. En entraînement, tu peux recommencer immédiatement.

Au clavier, les touches 1 à 4 sélectionnent les deux mains puis les deux pieds. Avec la paroi sélectionnée, les flèches parcourent les cibles accessibles et Entrée valide la prise indiquée. Échap ouvre la pause. La pause suspend la fatigue des bras. Masquer la page met l’exercice en pause.

Cinq variantes fictives partagent ce site, chacune avec 40 prises. Les cotations de jeu vont de 3 à 6b. En entraînement, seul le meilleur nombre de mouvements de chaque voie réussie est conservé dans le navigateur, par compte si le stockage local est disponible. L’entraînement n’accorde aucune récompense d’expédition.

## En Aventure solo

À l’Hospice de France, demande le kit gratuit au gardien. Rejoins le pied du **Rocher de la prairie**, libère tes mains et choisis **Grimper prise par prise · 3**. Seule la variante *Premiers pas* est reliée à la longueur existante. **Grimper la longueur 1** reste disponible, y compris en cordée. Les [conditions d’accès et règles d’équipement](aventure-conditions.md#voies-équipées-et-rappel) continuent à s’appliquer.

La hauteur indiquée en gros plan est celle de la main la plus haute. Chaque gain de hauteur autorise le moteur d’Aventure à avancer sur sa propre longueur, à l’allure du personnage. Le moteur peut donc être en retard sur le geste. Il attend au plus tard vers 95 % du trajet jusqu’à la validation finale. La pause de l’exercice n’empêche pas le personnage de finir un mouvement déjà autorisé. L’effort de l’expédition, les incidents, les succès et les temps restent calculés par la simulation habituelle.

### Choisir ses prises selon la météo

L’état du rocher est indiqué au pied de la voie, puis au-dessus du nom de la voie pendant la montée. Après une averse, la pluie peut cesser alors que le rocher reste humide. La neige fraîche peut aussi rester sur les prises. Le jeu suit les [conditions de l’Aventure](aventure-conditions.md#voies-équipées-et-rappel) à l’altitude du personnage.

Une **goutte bleue** marque les prises accessibles les plus glissantes. Sur *Premiers pas*, ce sont les pinces. Pour économiser tes avant-bras, vise les gros bacs sans goutte, rapproche tes pieds et limite les grands gestes. Un pied qui adhère moins oblige les deux bras à compenser. Une prise de main glissante fatigue surtout le bras qui la tient, même quand tu délayes l’autre.

**Indice** privilégie les prises qui accrochent le mieux quand un détour reste possible. Si le temps change, tu gardes tes appuis et ta fatigue. Demande un nouvel indice pour adapter la suite. Les prises restent accessibles aux mêmes distances. L’entraînement conserve les conditions sèches.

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

Le [moteur des gestes](../crates/pyren3d-viewer/climbing/engine.js) et la [scène](../crates/pyren3d-viewer/climbing/scene.js) sont communs aux deux entrées. Le gros plan projette une géométrie locale sur un canvas 2D. La surface en granit et les prises sont des créations pour le jeu. Le tracé d’Aventure reste celui de `prairie` dans le [catalogue](../crates/pyren3d-terrain/voies.v1.json). Les deux ancres du massif correspondent au départ et à l’arrivée en jeu, pas à une mesure de la paroi réelle.

Depuis la racine, avec Node et Blender disponibles, crée un nouvel export dans un dossier vide.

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
node --test crates/pyren3d-viewer/{climbing-engine,climbing-grip,home,adventure,adventure-cache}.test.mjs
cargo test --locked -p pyren3d-terrain prairie_ascent
# Avec les tuiles générées
cargo test --locked -p pyren3d-terrain --bin adventure rock_replay -- --ignored
```

Pour tester la liaison avec la simulation Rust dans Chromium, installer les dépendances npm et les tuiles de la Maladeta, puis lancer depuis la racine du dépôt les commandes suivantes.

```sh
npx playwright install chromium
(cd crates/pyren3d-viewer && trunk build --release)
node scripts/test-escalade-aventure.mjs
```

Le script accepte le chemin du répertoire compilé en argument et la variable `CHROMIUM_PATH` pour utiliser un navigateur déjà installé. Il crée une sauvegarde locale isolée avec le kit au pied du rocher, sans contacter de compte ou de serveur. Chromium doit pouvoir initialiser WebGPU. Le test désactive le rendu du paysage 3D et conserve la simulation, la paroi et les commandes du jeu.

- Sur ordinateur, il joue la voie au sec puis sous la pluie. Il vérifie le signalement des pinces au clavier, les arrêts entre les gestes, la confirmation du sommet, le rappel, la fatigue au départ suivant et une deuxième ascension classique.
- Sur téléphone émulé, il démarre sous la pluie avec 35 % de fatigue. Il vérifie le délayage, le premier geste tactile, le passage à un rocher encore humide après l’averse et la conservation de la position et de la fatigue à la reprise.

Sur téléphone et ordinateur, vérifier l’accès depuis l’accueil, la sélection d’une voie, la pause, les quatre appuis et le retour. Au pied du rocher en Aventure, comparer la présence de l’option en solo équipé et son absence en cordée. Vérifier la reprise en cours de longueur, le demi-tour et l’arrivée avant de lancer un rappel.
