# Hérisson, explorer et simuler le trail dans la Maladeta

Hérisson est le nom visible du jeu. Le hérisson sur fond orange permet de reconnaître le jeu dans les menus et sur l’écran d’accueil du téléphone. Le logo complet apparaît pendant la vérification de session, sur le site et dans l’application installée. Le dépôt, le nom du client COROS et les marqueurs des fichiers GPX simulés conservent le nom Pyrénées 3D. Cette synthèse décrit l’expérience implémentée. Elle permet de discuter d’une évolution à partir de ce qu’un joueur peut déjà faire.

## Quatre façons de jouer

- **Explorer librement.** Depuis l’accueil, « Contemplatif » place le joueur à La Besurta, face à l’Aneto. Il peut découvrir le relief sans choisir de parcours ni remplir de fiche athlète. Le rendu Illustré est proposé au premier accès. Le mode Photo permet de retrouver les orthophotos. Voir [Découverte](docs/decouverte.md) et [l’accueil](docs/preparation-course.md).
- **Commencer une aventure.** Le joueur part sans équipement sur le parking de l’Hospice de France, débloque son matériel par des succès et achète ses consommables en gouttes de sueur. Il remplit son passeport, progresse au fil des expéditions et peut rejoindre une cordée avec un compte connecté. Voir [le premier achat et les conditions du jeu](docs/aventure-marche.md).
- **Préparer et comprendre une course.** Le joueur choisit un itinéraire, règle les conditions, adapte son profil et prépare son sac. Il compare des prévisions, lance la simulation puis examine son bilan. L’intérêt est de comprendre comment ses décisions influencent l’effort au fil du parcours. Voir [la préparation](docs/preparation-course.md) et [la sortie](docs/sortie.md).
- **Courir ensemble.** Un joueur connecté peut rejoindre une compétition, prendre des décisions en course, retrouver son dossard sur un autre appareil et consulter le classement. Les spectateurs peuvent suivre la course. Le replay dépend des traces disponibles. Voir [les compétitions](docs/competition-aneto.md).

## Repères pour concevoir une évolution

| Question à se poser | Exemple observable |
| --- | --- |
| Le joueur peut-il comprendre les conséquences de son choix ? | Comparer un départ prudent et un [départ rapide](docs/depart-rapide.md) sur le même tracé, puis expliquer l’écart au bilan. |
| Que se passe-t-il sans données personnelles ? | Conserver l’accès libre à la vallée. Distinguer une [importation COROS ponctuelle](docs/coros.md) de l’autorisation de synchroniser les données. |
| Le résultat reste-t-il interprétable ? | Indiquer ce qui vient du terrain, du profil ou d’une hypothèse. Documenter les limites avec les [résultats de validation](docs/validation-trail.md). |
| Le jeu reste-t-il cohérent entre appareils ? | En compétition, vérifier la reprise du même coureur et le temps de course commun après reconnexion. |

## Ce qu’on peut promettre

Le périmètre géographique actuel se concentre sur le massif de la Maladeta. Le relief provient de mesures, tandis que certains éléments visuels comme les arbres sont placés de façon procédurale. Les temps, la fatigue et les incidents sont simulés. Le parcours du jour et les prévisions du jeu ne permettent pas d’évaluer la sécurité d’une vraie sortie. L’[export GPX du fantôme](docs/fantome.md) doit rester identifiable comme simulation.

Pour évaluer une nouvelle idée, décrire le joueur concerné, la décision qu’il pourra prendre et le résultat qu’il pourra vérifier. Consulter ensuite les [limites et questions ouvertes](ROADMAP.md).
