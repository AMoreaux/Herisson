# Aventure · Records et fantômes

Le [journal Cloudflare](aventure-relais.md) permet de vérifier et publier les résultats sans accès à Supabase pendant la partie. Les procédures PostgreSQL décrites ici concernent le mode historique. Le calcul du suivi reste assuré par le même moteur Rust.

Dans **Carnet > Records et fantômes > Chronos**, choisir un parcours pour comparer les départs, les chronos et les conditions. La durée inclut les arrêts pendant la marche simulée. La pause du jeu suspend le chrono. Le premier mouvement lance le compteur de l’expédition. Les arrivées validées par le passeport marquent les tronçons suivants. Une interruption de trace ou un déplacement instantané invalide le tronçon.

**Endurance** réunit les records privés et les tableaux d’exploration. Choisir le tableau à comparer, par exemple le dénivelé maximal ou les ascensions du sommet sélectionné dans **Chronos**. Quand le classement en ligne est disponible, **Mes partages** regroupe les commandes de publication. Changer de rubrique conserve les filtres du classement et ne publie rien.

Le record personnel et la dernière tentative restent disponibles sur l’appareil, même hors connexion. **Courir avec ce fantôme** suit une seule référence depuis le départ correspondant. La silhouette et l’écart sont locaux. La comparaison se suspend quand les voies divergent. **Masquer le fantôme** laisse la sortie en cours. Les fantômes partagés restent en mémoire, avec un contrôle périodique du consentement. Une reprise sans accès à la trace se poursuit sans silhouette.

## Records des expéditions

Depuis un refuge gardé, ouvre **Expéditions**, choisis une [traversée](aventure-marche.md#traversées-de-deux-à-cinq-jours), un sommet, un col ou un refuge, puis **Records**.

- Pour une traversée, le carnet conserve les cinq meilleurs temps personnels pour le même départ et la même suite de refuges. Le chrono additionne les secondes de déplacement simulé, y compris les détours et la marche pendant une pause de l’enregistrement. Le sommeil et les arrêts du personnage sont exclus. Un secours ou un décès écarte la tentative du tableau. Tu peux quand même achever le parcours.
- Pour chaque étape, le tableau compare ton meilleur tronçon au meilleur temps solo publié entre les deux refuges. Un col ou un sommet validé en chemin peut découper le trajet en plusieurs tronçons. Un point indique qu’aucun chrono correspondant n’est disponible. Ces tronçons ont leur propre classement.
- La fiche d’un sommet distingue les ascensions solo et en cordée depuis le même départ. Les fiches de cols et de refuges comparent les tronçons directs. Le tableau montre les cinq premiers ainsi que ton rang si tu es plus loin. Les chronos en ligne suivent les règles de vérification et de partage du carnet. La consultation ne publie rien.

### Classement public des traversées complètes

Au refuge, ouvre **Expéditions > Traversées**, choisis le parcours puis **Records**. Le sélecteur sépare les temps **Solo** des **Cordées**. Tu peux comparer toutes les cordées ou seulement celles de 2, 3 ou 4 personnes.

Pour participer, chaque joueur active le **suivi vérifié** depuis le parking de l’Hospice de France avec un personnage synchronisé. En solo, démarre au refuge gardé et reste seul jusqu’à l’arrivée. En cordée, équipez vos baudriers, encordez-vous et gardez les mêmes partenaires pendant toute la traversée. Chacun doit démarrer le même parcours au même refuge. Au départ puis à chaque étape, le premier et le dernier ont une minute au maximum pour valider leur passage ensemble.

Le chrono de la cordée correspond au plus long temps de marche simulé parmi ses membres. Les nuits et les arrêts ne comptent pas. Mettre l’enregistrement de la sortie en pause ne suspend pas le chrono si tu marches. Le serveur conserve la progression entre les nuits. Un abandon, des secours, un changement de groupe ou un passage manquant empêchent la validation du résultat collectif.

Si le signal de présence d’un partenaire tarde alors que vous êtes toujours encordés, le serveur garde le dernier point vérifié et réessaie une fois après une seconde. Si le suivi s’interrompt, arrêtez-vous ensemble, attendez le retour de la connexion puis choisissez **Reprendre le suivi** dans le carnet. Rejoignez le dernier point indiqué si nécessaire. Les contrôles de distance et d’équipement restent actifs. Un désencordement réel invalide la tentative, même si vous vous encordez à nouveau.

Quand un joueur reste arrêté, le serveur peut vérifier les pas du partenaire qui le rejoint. Il compare la dernière position validée du joueur immobile aux positions vérifiées du partenaire encore disponibles. À la reprise, le serveur vérifie aussi le premier pas à partir du point où le joueur s’était arrêté, même si ce pas est suivi d’un nouvel arrêt. Si un voisin tarde à se reconnecter, le serveur garde les positions nécessaires au contrôle au-delà des vingt secondes habituelles, dans la limite de trois minutes. Au prochain envoi après la reprise ou l’expiration de ce délai, il revient à la fenêtre habituelle. Si les données manquent ou si la corde est trop courte, le serveur ne peut pas valider le passage.

Après la dernière arrivée vérifiée, ouvre **Carnet > Records et fantômes > Mes partages**, puis **Publier le chrono**. Le résultat reste privé jusqu’à l’accord de chaque membre. Un seul retrait suffit à masquer le chrono à la prochaine consultation. La trace reste privée et aucun fantôme de traversée ne peut être partagé.

Le tableau retient le meilleur temps publié de chaque aventurier ou de chaque cordée pour le même départ, les mêmes étapes dans le même ordre et la même arrivée. L’ordre des partenaires ne change pas l’identité de la cordée. Les temps identiques partagent le même rang. Le tableau affiche les cinq premières lignes et ton rang. En solo, tes temps personnels et les records par étape figurent aussi sous le classement. Rouvre la fiche pour actualiser le classement.

## Vérifier et partager une expédition

Avec un compte connecté et un personnage synchronisé, les commandes de **Vérifier cette expédition** sont visibles en haut de l’écran **Records et fantômes**. Consulter cet écran ne lance aucun suivi et ne publie aucun résultat. Active le suivi avant le premier pas. Sur une installation équipée du service de vérification, **Activer le suivi** démarre sur le parking de l’Hospice de France (`start:hospice-france`) avec 300 gouttes. Les deux montées historiques de La Rencluse restent disponibles en contre-la-montre privé. Le serveur recalcule le [climat du jeu](aventure-conditions.md#calendrier-et-climat-du-jeu) à partir de sa propre horloge et vérifie chaque retrait avec les succès de l’expédition. **Reprendre le suivi** exige de rejoindre la dernière position enregistrée par le serveur. L’écart affiché permet de contrôler ce point. Fermer le carnet laisse le suivi actif.

Le [client de suivi](../crates/pyren3d-viewer/adventure-verified.js) transmet les commandes de marche, les actions et les repos. Le [service](../server/adventure.mjs) borne leur durée et reconstruit l’expédition avec le [moteur Rust](../crates/pyren3d-terrain/src/bin/adventure/main.rs). Le carnet personnel continue de fonctionner en cas de perte du suivi. Une copie hors ligne, même synchronisée ensuite, ne crée aucun résultat public.

Pendant la marche, le navigateur envoie les nouvelles commandes toutes les 3,5 secondes environ. Le serveur borne l’avancée à la durée écoulée et refuse les données en retard au-delà du budget de 15 secondes par envoi. Un envoi rejoué après perte de la réponse reste sans effet supplémentaire. Le bouton de suivi dans le bandeau permet de revenir au carnet. La reprise est possible à 35 m au plus de la position vérifiée.

Quand le suivi est actif, chaque réponse met à jour la dernière position confirmée du personnage. Au-delà de 18 m d’avance, le jeu ralentit progressivement les pas qui augmentent cet écart. La limite de 36 m laisse une marge avant le contrôle de cordée à 45 m. Les pas de retour restent libres. L’horloge, les besoins et le guidage continuent. Sans confirmation, le personnage peut finir par ne plus avancer. Cette régulation ne concerne pas les sorties sans suivi vérifié.

Si la présence de la cordée est temporairement en attente ou si l’encordement change pendant le calcul avant validation, le client renvoie le même lot après 0,8 s, puis 1,6 s et enfin 2,4 s si nécessaire. Chaque tentative garde le même identifiant et la même révision. Le serveur contrôle à nouveau le groupe. Un refus persistant interrompt le suivi.

Dans un lacet, la ligne droite entre deux positions peut couper une pente trop raide. Si la cible avance, le serveur essaie alors un pas oblique qui réduit l’écart. Chaque pas reste soumis aux contrôles de terrain, de vitesse et de matériel. Sans appui possible, le suivi conserve la dernière position valide et le temps continue de compter. Les murs, les sorties du massif et les cibles à plus de 100 m de la position vérifiée restent refusés.

À l’entrée d’un refuge, le jeu fait confirmer les derniers pas avant de transmettre l’entrée. Si le serveur est encore à plus de 1,65 m de la porte, les secondes de marche enregistrées sur place servent à terminer l’approche. En cas de sortie immédiate, le suivi utilise un pas du départ à la fois et revérifie la distance. Les actions au refuge restent en attente dans l’ordre. Le serveur vérifie lui-même la distance à la porte. Le client espace les lots selon leur durée de marche et de repos avec une horloge monotone commune aux envois périodiques et aux fractions d’un même envoi. Il conserve au plus 750 ms de crédit sur la seconde tolérée par le serveur. Lors d’un imprévu, le serveur reporte le temps des pas non consommés. Le client le reporte aussi et remet la décision en tête. Si un envoi est encore en cours au prochain passage du minuteur, le client reprend la file dès la réponse. Il découpe les commandes dans leur ordre pour respecter les limites de 15 secondes et de 96 commandes par envoi. Cela évite de dépenser deux fois le même intervalle serveur.

Si le lot devance l’horloge du serveur d’une seconde au maximum, le serveur peut attendre une fois le temps manquant. Si un transfert ou la validation d’un sommet modifie le sac ou le résultat de la cordée pendant le calcul, il peut aussi recalculer une fois le lot de marche. Ces deux reprises peuvent se succéder dans les deux ordres. Chacune relit l’heure, la progression, la cordée et le sac vérifiés. La même commande ne compte qu’une fois.

Une ration déjà donnée ne peut plus être consommée. Si une autre session a progressé, si le conflit se répète ou si un transfert survient pendant un nouveau départ sans matériel, le suivi refuse l’écriture. Actualise le suivi dans le carnet avant de reprendre.

Le suivi garde son propre inventaire, ses gouttes et sa progression depuis un départ sans matériel. Les observations visuelles de faune et leurs primes restent personnelles. Pendant le suivi, la boutique attend que le succès soit acquis dans le carnet et confirmé par le serveur. Elle se met à jour à la réception de cette confirmation. Pour retirer le GPS de randonnée ou les jumelles ×8, il faut alors « Premier col ». Les jumelles ×12 demandent « 3 sommets ». Quand le suivi prend fin, les succès liés aux animaux permettent à nouveau ces retraits. Le matériel déjà possédé reste dans le sac ou le coffre. Le relief de référence, la météo et la marche anticipée par le navigateur pendant un envoi peuvent créer un écart de position. La marche locale continue si le serveur refuse une action, par exemple un achat sans solde vérifié suffisant. Les secours arrêtent le suivi.

Pendant le suivi vérifié, seul le serveur déclenche les imprévus. Il suspend la marche à la seconde de l’incident et transmet la question en cours au carnet, sans révéler les prochains tirages. Le navigateur conserve les commandes suivantes tant que la session reste ouverte. Ta décision passe avant elles. Une réponse liée à un autre épisode est refusée. Le soin doit être disponible dans les deux inventaires.

À la reprise, le serveur calcule la [récupération pendant une absence](aventure-marche.md#récupérer-pendant-une-absence) entre sa dernière écriture et le début du nouveau lot de commandes. Il retire la durée du lot pour éviter de compter deux fois la marche ou le repos. Changer l’heure de l’appareil ne donne aucun crédit au suivi vérifié. Même si la nausée est passée, une question déjà enregistrée par le serveur attend toujours une réponse. Un arrêt choisi lors d’un imprévu vérifié se termine en jeu, y compris si la réponse doit être retransmise.

En cas de chute ou de blessure, le carnet affiche aussi la cause quand le moteur a pu la déterminer. Le suivi accepte les anciens incidents sans cette précision. Une fois la décision prise, la même tentative peut continuer.

Une fois le début de la nuit ou de la sieste enregistré, le [moteur de repos](../crates/pyren3d-terrain/src/sortie/sim/aventure/rest_time.rs) décompte l’absence jusqu’au réveil au refuge et au bivouac. Le serveur utilise ses propres horodatages à la prochaine commande. Une lecture seule laisse le journal intact. Le client signale la fin prévue avec `rest-finished` ou l’interruption avec `wake`. Le serveur refuse une fin prématurée. Un réveil anticipé conserve la sortie ouverte et les effets déjà acquis. Une nuit complète clôt la sortie une seule fois. Si le serveur n’a pas reçu le début du repos, celui-ci reste personnel. Le joueur peut reprendre le suivi après le réveil.

Une ancienne sauvegarde en cours de repos conserve les secondes déjà jouées. Le moteur recalcule le temps restant une seule fois au nouveau rythme. Les anciens lots de repos actif restent acceptés et leur durée est déduite du temps d’absence.

En cas de coupure, la reprise retrouve la question encore ouverte sur le serveur. Si la réponse est déjà enregistrée dans le carnet de ce personnage, le client la retransmet sans appliquer deux fois le soin local. Les pas hors ligne et les commandes en mémoire perdues à la fermeture de l’onglet ne sont pas rejoués. Sans suivi vérifié, le carnet gère lui-même les imprévus.

Dans **Mes partages**, chaque résultat accepté est privé à l’origine. **Publier le chrono** rend visibles le pseudonyme et la fiche. Pour une ascension en cordée, chaque membre choisit **Donner mon accord**. Le compteur indique combien de partenaires ont accepté. Un seul retrait masque le résultat collectif et ses contributions publiques.

Le poids affiché sur demande correspond à la charge au départ du tronçon, équipement porté et eau compris. **Partager le fantôme** est une autorisation distincte, limitée aux segments et ascensions solo. **Retirer le fantôme** conserve le chrono. **Retirer le chrono** masque aussi le poids et la trace. Les traces d’expédition complète et de cordée restent privées.

### Réduire les transferts Supabase

La [migration des réponses compactes](../supabase/migrations/20261224155823_adventure_egress.sql) ajoute deux fonctions au mode historique. Elles appellent les procédures existantes avec les droits de l’appelant. Les anciennes versions du jeu gardent leurs réponses complètes. Si PostgREST ne connaît pas encore la nouvelle fonction, le client reprend le protocole précédent uniquement pour une erreur de fonction absente.

- Après une écriture, `adventure_save` confirme la révision, le personnage, l’identifiant d’écriture et l’empreinte SHA-256 du texte enregistré. [Le navigateur](../crates/pyren3d-viewer/adventure-sync.js) vérifie les octets envoyés sans réencoder le JSON. En cas de conflit, le serveur conserve la réponse complète. Si la réponse se perd, la prochaine lecture compare l’identifiant et l’empreinte à ceux de l’écriture en attente.
- Pour chaque lot vérifié, [le serveur](../server/adventure.mjs) relit le journal privé. Une instance garde au plus 32 points de reprise compressés de 512 Kio chacun, séparés par compte et personnage. Seule une empreinte confirmée par `adventure_verified_read` permet de réutiliser ces octets. L’heure, le sac, les échanges, la cordée et les droits sont relus même si la révision est identique. Un redémarrage ou un changement d’instance entraîne une lecture complète.

Le [mode Cloudflare](aventure-relais.md) importe les sauvegardes complètes à la première admission. Ces optimisations ne changent ni son journal ni la gestion des coupures. Pour vérifier le mode Supabase sur une base temporaire, exécuter `bash scripts/test-adventure-verified.sh`. Le test compare les tailles des réponses JSON avant compression HTTP. Avec Docker, `node scripts/test-adventure-online.mjs --ten` vérifie les appels PostgREST de dix comptes locaux.

### Compatibilité des sauvegardes vérifiées

Au départ, le [moteur](../crates/pyren3d-terrain/src/bin/adventure/version.rs) enregistre dans la sauvegarde privée les versions du format, du moteur et des règles, ainsi que les références du terrain et du catalogue. Le sommeil renouvelle l’identifiant de la sortie et conserve ces références. Les sommes de contrôle CRC32 couvrent les tuiles des niveaux 0 à 4, la [grille fine](mdt05.md#permanent-ridge-detail), les paramètres de projection, les données géographiques utilisées et le catalogue embarqué. Elles détectent les changements de contenu, y compris une modification de mise en forme. Elles ne servent pas à authentifier la sauvegarde.

Les [barrages et passerelles](massif.md#barrages-et-passerelles) puis la [correction des rives](massif.md#sentiers-en-bord-de-lac) changent le CRC du terrain. Le serveur peut reprendre une partie commencée avant les ouvrages ou sur la carte qui les a introduits. Il conserve la référence d’origine de la partie. Les sauvegardes de la grille régionale, des premières arêtes fines et du massif complet compressé en zlib restent reconnues. Le passage au format rANS conserve toutes les hauteurs et la révision des altitudes des sauvegardes du massif complet. La révision 3 des altitudes applique le [profil des sentiers T1 à T4](massif.md). À la première reprise, le serveur et le jeu local recalculent la dernière altitude sans ajouter la correction au dénivelé. Sur une voie ou sur le câble, ils conservent la progression en cours. Les contrôles des règles et du catalogue restent actifs. Toute autre empreinte de terrain inconnue reste refusée.

L’aperçu de placement 3D est local et temporaire. Le secteur sélectionné et la caméra de retour restent en mémoire pendant la consultation. Ni le sac, ni la sauvegarde, ni les commandes de rejeu ne reçoivent de camp à cette étape. Confirmer appelle la commande habituelle de montage avec l’identifiant et le secteur affichés. Le serveur recalcule son verdict.

Les commandes privées `pitch` et `fold` identifient l’abri. Le nouveau client transmet avec `pitch` un secteur `site` de 0 à 7, du nord au nord-ouest par pas de 45° dans le sens horaire. Le serveur vérifie le contenu du sac et recalcule l’emprise depuis la position vérifiée, le relief de niveau 4 et les obstacles cartographiés. Un secteur explicite invalide est refusé. Pour une ancienne commande sans secteur, il prend le premier secteur valide dans le sens horaire. Le secteur persiste dans `camp.site` jusqu’au repli. Le serveur enregistre aussi la pente arrondie et le couvert forestier dans `camp.terrain`. Un transfert ne peut modifier ni le secteur ni le terrain. Les anciens bivouacs sans relevé de terrain conservent le calcul précédent jusqu’au prochain montage. Les anciens camps sans secteur restent valides.

Pour chaque demande de montage, [le relevé du décor](../crates/pyren3d-terrain/src/sortie/sim/aventure/pack/scenery.rs) lit les [couronnes de la Maladeta](vegetation.md#arbres-de-la-maladeta) et reproduit les blocs du générateur Hérisson dans une fenêtre de 22 m de côté autour du marcheur. L’aperçu utilise un seul relevé pour les huit secteurs et les abris portés. Le serveur recalcule ce relevé sans utiliser les réglages graphiques, les photos, les traces personnelles ni une éventuelle liste d’obstacles fournie par le client. Le test tient compte de l’orientation, des piquets et du coin cuisine. Un changement de niveau de détail ne déplace jamais un camp déjà installé. La mise à jour des arbres conserve les sauvegardes existantes. Une commande de montage non encore validée peut être refusée si une nouvelle couronne occupe le secteur. Le client et le serveur doivent utiliser la même version de l’index.

Le serveur décompte les secondes de simulation sur place. La durée vient du catalogue. Le montage et l’abri installé bloquent la marche jusqu’au repli. Les sauvegardes sans champ `camp` restent valides.

Les commandes privées `lantern-on` et `lantern-off` désignent une lanterne emportée et exigent un abri monté. Le serveur déduit le temps consommé à chaque pas, y compris au repos. La charge et la lampe active restent privées. Les anciennes lanternes sans compteur sont pleines. Seule la commande `lantern-charge` au refuge gardé remet le compteur à zéro.

La commande privée `cook` désigne la ration. Le moteur déduit du sac et du catalogue le réchaud, le coût, la durée et les glucides. La sauvegarde privée conserve la ration, les secondes restantes et la consommation partielle de chaque référence. Un transfert ne peut pas modifier la cuisson. Le dernier pas de simulation débite les provisions et lance la digestion.

Les commandes privées `camp-sleep` et `camp-nap` désignent l’abri monté. Le [moteur de repos](../crates/pyren3d-terrain/src/sortie/sim/aventure/journey/rest.rs) vérifie les secondes de marche de la sortie sur le client et au rejeu. La première nuit est libre. Les suivantes en bivouac demandent 1 800 secondes de marche simulée et la sieste en demande 300. La sieste utilise les observations de l’abri et réduit la fatigue mentale de la moitié du taux de récupération. Elle ne clôture aucun parcours et ne remet pas à zéro le temps de marche.

La sauvegarde indique si la sieste a été prise pendant la sortie. Les anciennes sauvegardes sans cet indicateur conservent leurs sorties terminées et leur marche. Une nuit déjà commencée peut se terminer. Seules les demandes de nouveau repos appliquent les seuils.

Les deux commandes partagent les mêmes contrôles de matériel. Le serveur vérifie le couchage à partir de l’inventaire et refuse une reprise avec un autre équipement de nuit. Les lots de repos gardent le format du sommeil au refuge. Le compte à rebours expose uniquement le type de repos et sa durée restante.

Le [calcul de la nuit](../crates/pyren3d-terrain/src/sortie/sim/aventure/pack/night.rs) conserve une note par seconde simulée dans une somme cumulée. La qualité affichée correspond à la moyenne arrondie, entre 10 et 95 %. La récupération évolue au fil du sommeil. En cas de météo absente, les secondes concernées utilisent une hypothèse de jeu de 8 °C sans vent ni pluie et une note plafonnée à 70 %. Le bilan signale les données manquantes. La météo de remplacement ne figure pas dans les extrema observés.

Le moteur mémorise le secteur et le terrain avec le couchage au début de la nuit. Chaque seconde, l’exposition de l’entrée et la forêt modulent le vent transmis au modèle thermique, dans la limite du vent extérieur. Le maximum de vent du bilan reste celui de la météo extérieure. La pente coûte 0,8 point par point de pente au-delà de 5 %, après le plafond météo et avant l’arrondi. Une seconde somme conserve la récupération de référence sur terrain plat et dégagé par vent de côté. Seule la différence des deux moyennes arrondies est présentée comme effet du site. La référence ne modifie jamais la fatigue.

La ration Café et tartines utilise la même commande `cook` que la soupe et le risotto. Elle complète les 128 références précédentes de la révision `2026-12-17`. Le moteur accepte les anciens CRC32 de catalogue `81188179`, `2376007184`, `2767199934`, `50715976`, `2783549145`, `1441142267`, `1942784595`, `2339274905`, `2842208545` et `477099144` vers `867281449` si toutes les autres références sont identiques. Le menu montagnard complet est consommé sur place. Seules les nouvelles commandes reçoivent la double portion. Les huit objets d’escalade s’ajoutent sans modifier les emplacements existants. La longueur de 30 m des trois cordes de marche devient explicite. Les six références alpines s’ajoutent aux 137 précédentes sans en modifier les identifiants. Le [parapente de montagne](catalogue.md#parapente-en-aventure) ajoute une référence sans modifier les emplacements ou les caractéristiques des 143 précédentes. La sauvegarde conserve son empreinte d’origine. Toute autre modification du catalogue demande une nouvelle vérification de compatibilité.

En dehors de ces transitions, si une référence diffère, le serveur refuse de poursuivre la vérification et conserve le dernier enregistrement. Le carnet personnel reste accessible. Le serveur ne charge pas automatiquement un ancien moteur. Pour une sauvegarde antérieure au versionnement, les références du départ sont inconnues. Seule la première version compatible du moteur peut adopter cette sauvegarde. Elle inscrit ses propres références au premier envoi accepté. Une simple lecture ne modifie rien.

Le [protocole privé](../server/adventure-protocol.mjs) entre le service et le binaire a sa propre version. Avant d’écrire, le service contrôle notamment la cohérence de la position, du temps, du sac, des choix proposés et des références des résultats. Une réponse incomplète ou d’une autre version interrompt la vérification sans écraser la sauvegarde. Lors d’une évolution incompatible, mettre à jour les deux côtés du protocole et prévoir explicitement le traitement des anciennes sauvegardes.

### Vérification collective

Le groupe doit conserver les mêmes membres et suivre le même parcours. Le serveur compare les positions qu’il a recalculées pour chaque paire de voisins. Il conserve une fenêtre glissante de 20 secondes et vérifie que les intervalles communs couvrent l’ascension. La distance admise dépend des cordes disponibles. Un écart trop grand, un changement de groupe, des données insuffisantes ou des arrivées espacées de plus de 60 secondes excluent le chrono collectif. Le temps va du premier départ à la dernière arrivée. Les conditions agrègent les relevés des partenaires. La distance retenue est celle du dernier arrivé.

## Lire le livre d’or

Choisir un sommet connu, puis le départ et la catégorie. Le total d’ascensions du sommet inclut les revisites vérifiées et publiées, tous départs confondus. Chaque aventurier n’est compté qu’une fois dans le nombre de personnes distinctes, même après une montée en solo et une autre en cordée.

| Tableau | Lecture |
| --- | --- |
| Solo | Un rang par aventurier pour un même départ et une même arrivée. Un segment conserve aussi le sens et l’ordre des points de passage. |
| Cordée | Un rang par groupe stable. Le temps réel du premier départ à la dernière arrivée est multiplié par 3,25. Le temps individuel de chaque membre reste une information personnelle. |
| Endurance | Distance maximale et D+ maximal sur deux tableaux. Une expédition close sans secours peut établir l’un ou les deux records. Les siestes comptent dans le temps de l’expédition. |
| Exploration | Nombre d’ascensions du sommet choisi, nombre de sommets distincts et meilleur pourcentage de passeport vérifié sur une même version du catalogue. Les montées collectives publiées contribuent au bilan de chaque participant. |

Sélectionner un chrono pour ouvrir sa fiche et consulter le tracé nommé et les conditions du départ. Fermer la fiche avec la croix ou la touche Échap pour revenir au classement avec les mêmes filtres. Les heures de référence suivent le fuseau du massif. La section **Filtres** combine la période, la météo, la lumière, la part de neige ou de névé, la voie et l’effectif. Une montée en partie pluvieuse reste sélectionnable avec **Pluie**. Une mesure absente empêche uniquement les filtres qui en dépendent. Les filtres s’appliquent avant la sélection du meilleur chrono de chaque concurrent. Les critères sont directement accessibles au-dessus des chronos. Dès le premier choix, le titre indique le nombre de filtres actifs et **Effacer les filtres** apparaît à côté. Ce bouton rétablit le classement général du parcours sélectionné, même si les critères ne donnent aucun résultat.

## Essayer la référence en local

Prévoir les tuiles Maladeta avec `data/tiles/maladeta/index.json` et les niveaux 0 à 4, comme pour le [viewer](../README.md#run-the-viewer). Depuis la racine du dépôt, ouvrir un premier terminal.

```sh
cargo build -p pyren3d-terrain --example adventure_verify
python3 scripts/adventure-replay-server.py
```

Dans un deuxième terminal, lancer le viewer avec Trunk.

```sh
cd crates/pyren3d-viewer
trunk serve
```

Ouvrir l’URL locale HTTP de Trunk avec `127.0.0.1` ou `localhost`. En début d’Aventure, ouvrir **Carnet > Records et fantômes > Essais locaux > Parcours de référence > Rejeu local du serveur**. Choisir l’intensité, **Calculer un fantôme** puis **Courir avec ce fantôme**. Le GPS conduit vers La Rencluse. Le trajet reste soumis aux conditions de la partie. Le GPS simple reste disponible sans serveur de rejeu.

Le [serveur local](../scripts/adventure-replay-server.py) écoute uniquement sur `127.0.0.1:4897`. Il accepte un départ et une intensité de 45 à 100 % sans compte, données physiologiques, chrono, positions ou accès à Supabase. Arrêter le processus avec Ctrl+C. Pour vérifier le service directement, lancer la requête suivante.

```sh
curl --fail --silent --show-error http://127.0.0.1:4897/replay \
  -H 'Origin: http://localhost:8080' -H 'Content-Type: application/json' \
  -d '{"from":"start:besurta-sentier","intensity":65}'
```

Ce rejeu local historique V1 garde sa référence d’origine. Le [calcul Rust](../crates/pyren3d-terrain/examples/adventure_verify.rs) reconstruit un personnage neuf sans matériel, utilise les sentiers OSM, le relief Maladeta au niveau 4 et le scénario Chaud au 1er juillet 2026 à 12 h UTC. Le GPS avance avec le moteur de performance, les contrôles de passage et un pas d’une seconde simulée. Les imprévus suivent une réponse prédéfinie sans achat. La trace fournie au fantôme contient seulement les coordonnées locales en décimètres et les secondes relatives. Les deux départs du tableau correspondent à des classements différents.

| Départ à 65 % constant | Distance jusqu’au rayon du refuge | D+ | Secondes simulées | Temps à ×3,25 |
| --- | ---: | ---: | ---: | ---: |
| La Besurta, `parking:way/1530149422` | 2 386 m | 276 m | 2 241 | 11 min 30 s |
| Sentier de La Rencluse, `start:besurta-sentier` | 1 550 m | 232 m | 1 575 | 8 min 05 s |

Ces valeurs sont des mesures du rejeu local avec une météo fixe. La marche dans le navigateur utilise le climat du jeu et des sous-pas de mouvement différents. L’arrivée de référence est `refuge:way/220270171`. Un trajet joué autrement peut donner un autre chrono.

## Jouer le contre-la-montre privé

Avec les deux serveurs locaux ci-dessus, ouvrir **Carnet > Records et fantômes > Essais locaux > Contre-la-montre privé**. Choisir le parking de La Besurta ou le sentier de La Rencluse et l’intensité de départ. **Lancer le chrono** met la partie normale en pause. Le serveur pilote un personnage neuf au GPS dans les conditions fixes du tableau. La position sur le tracé et les mètres affichés pendant la montée sont interpolés.

1. Utiliser **+5 %** et **−5 %** pour ajuster l’effort entre 45 et 100 %. Le chrono affiche le temps simulé.
2. Choisir **S’arrêter** pour récupérer sur place. L’horloge continue à ×3,25. **Repartir** reprend l’intensité précédente.
3. Rester dans les records jusqu’au message **Arrivée vérifiée en local**. Quitter les records ou abandonner interrompt la tentative. La simulation est bornée à deux heures de jeu.
4. Si le départ correspond à celui de la partie, **Suivre ce fantôme au GPS** reprend la marche normale avec cette trace. Sinon, fermer le carnet et choisir **Reprendre**. L’épreuve privée ne rapporte ni gouttes ni visite et n’attribue aucun record public.

Le navigateur envoie à `/trial` le départ et l’intensité, puis uniquement des commandes liées à une clé temporaire et à l’origine du navigateur. Le serveur horodate les changements sur son horloge monotone. Il recalcule la trajectoire à chaque changement d’effort et attend que le temps de jeu atteigne effectivement le refuge. À l’arrivée, il rejoue le journal en entier et vérifie que le résultat est identique. Un arrêt appartient au journal. Le calcul instantané de référence via `/replay` reste distinct et ne crée aucun fichier.

Le serveur écrit un fichier `trial-*.json` par arrivée dans le répertoire temporaire privé annoncé au démarrage. Il contient le journal et le résultat Rust, avec la trace de ce tronçon et sans identité. Les fichiers restent disponibles après l’arrêt du service, dans la limite de conservation du répertoire temporaire. Pour contrôler un fichier depuis la racine du dépôt, remplacer le chemin de la première ligne.

```sh
python3 - /chemin/vers/trial-xxxxxxxx.json <<'PY'
import json, os, pathlib, subprocess, sys
data = json.loads(pathlib.Path(sys.argv[1]).read_text())
worker = pathlib.Path(os.environ.get("CARGO_TARGET_DIR", "target")) / "debug/examples/adventure_verify"
proof = json.loads(subprocess.check_output([worker], input=json.dumps(data["journal"]), text=True))
if proof != data["proof"]:
    raise SystemExit("Le rejeu diffère du résultat enregistré.")
print(proof["result"]["from"], proof["ticks"], "secondes")
PY
```

## Vérifier les résultats et les retraits

```sh
cargo test -p pyren3d-terrain --lib aventure_atlas::records
node --test crates/pyren3d-viewer/adventure-records.test.mjs crates/pyren3d-viewer/adventure-traverses.test.mjs
bash scripts/test-adventure-records.sh
```

Le [test d’intégration](../scripts/test-adventure-records.sh) demande Python 3 et un PostgreSQL local complet avec `initdb`, `pg_ctl`, `postgres` et `psql` sur le PATH. Le [scénario HTTP](../scripts/test-adventure-trial.py) ouvre un port local temporaire et pilote les deux départs avec une horloge de test côté serveur. Les deux personnages partent à 65 %, s’arrêtent entre les secondes 90 et 105, puis repartent à 70 %. Le test refuse les commandes forgées et vérifie qu’un abandon ne produit aucun fichier.

Le script rejoue indépendamment les deux journaux produits, compare leur résultat à celui du serveur et appelle `adventure_accept_replay` dans un cluster PostgreSQL temporaire sans écoute réseau, supprimé à la fin. Seuls les comptes fictifs de cette base participent au test de la [migration](../supabase/migrations/20261219123000_adventure_records.sql). Il couvre un départ sans preuve, un contrôle manquant, une tentative dupliquée, les consentements séparés, le retrait du seul fantôme, une révocation de publication et une écriture périmée depuis un autre appareil. La cordée utilise un reçu de test avec deux membres et une durée serveur de 120 secondes, soit 390 secondes classées.

Le reçu de sommet contient les couples compte et avatar figés à l’arrivée. Le serveur compare chaque paire au journal de départ, même si les listes n’ont pas le même ordre. Les tests rejettent les avatars dupliqués, inversés entre deux comptes, absents ou inconnus. Ils vérifient aussi le comptage d’un même aventurier en solo et en cordée, le retrait du poids et la confidentialité de la trace d’endurance.

Le [test du suivi authentifié](../scripts/test-adventure-verified.sh) utilise ses propres comptes locaux et une base éphémère. Depuis la racine du dépôt, lancer `bash scripts/test-adventure-verified.sh` avec le répertoire de compilation Cargo par défaut. Il couvre le passage au refuge, l’achat d’une flasque, le sommeil et le résultat d’endurance, sans publier de performance.

Appliquer la [migration des traversées](../supabase/migrations/20261223153000_adventure_traverses.sql) puis la [migration des cordées](../supabase/migrations/20261223160000_adventure_rope_traverses.sql) avant de mettre à jour le [moteur de vérification](../crates/pyren3d-terrain/src/bin/adventure/traverse.rs), puis le client. Le moteur retrouve les étapes dans le catalogue et enregistre chaque validation du passeport. La base compare les passages et vérifie que les liens de cordée couvrent les périodes de marche. Le résultat publié ne contient aucune position. Les tests PostgreSQL couvrent le [partage solo](../scripts/test-adventure-traverses.sql) et la [validation collective](../scripts/test-adventure-rope-traverses.sql).

Le panneau **Records et fantômes** ouvert relit le classement toutes les 12 secondes quand l’onglet est visible. Pour limiter la charge en cas de panne, après un échec il attend au moins 24 secondes avant la prochaine lecture automatique, puis double ce délai jusqu’à deux minutes. Une réponse valide rétablit la cadence habituelle. Le fantôme partagé fait aussi l’objet d’un contrôle indépendant toutes les 12 secondes, même après fermeture du carnet. Un refus ou une erreur du contrôle retire la silhouette de la partie. Une réponse tardive liée à une ancienne sélection ne peut pas retirer la suivante.

## Limites de vérification

- Le serveur HTTP local fournit une référence de jeu et pilote les épreuves privées. Il n’authentifie personne. Le propriétaire de la machine contrôle le processus et les fichiers. Même un rejeu identique ne suffit donc pas à établir l’identité ou à autoriser une publication.
- Seul le service de confiance peut faire accepter ses résultats via la [migration du suivi](../supabase/migrations/20261219130000_adventure_verified.sql). Son activation dépend de la configuration du serveur et de la base. Les essais locaux n’activent rien en production.
- Le suivi repart de son propre état vérifié. Le climat suit le calendrier du jeu. Le temps de jeu affiché localement à la réception de l’imprévu peut différer de la seconde vérifiée. Les fiches conservent les conditions effectivement validées. En cordée, chaque partenaire doit participer au suivi et conserver sa place sur le parcours. Le reçu collectif seul ne suffit pas.
