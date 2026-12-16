# La boucle de l’Aneto entre amis

## Essayer la course à deux

1. Ouvrir [Créer une compétition](http://127.0.0.1:4823/#competition) sur le serveur de jeu. Le même écran est disponible depuis **Courses** et **Amis**.
2. Choisir le mode de toute la course, un pseudo et une heure locale. Prévoir quelques minutes pour les inscriptions. Le serveur accepte un départ dans 15 secondes à 30 jours.
3. Choisir le nombre de flasques, les gels, la veste et les bâtons. Régler l’effort en montée et après le sommet, la nutrition et le remplissage au km 3,5. Créer la course puis copier le lien.
4. Ouvrir le lien avec un deuxième compte dans un autre navigateur ou une fenêtre privée. Chaque compte reçoit un seul dossard par course.
5. Le départ est automatique si 2 à 10 dossards sont inscrits. Avec un seul inscrit, la course est annulée. La date de l’objectif solo reste indépendante de cette compétition.
6. Modifier l’effort, boire, prendre un gel, changer de couche ou modifier la consigne au ravito. Le repère R désigne le ravitaillement virtuel. Les cercles numérotés suivent les dossards. Le classement indique l’écart en distance puis en temps à l’arrivée. Les temps de passage sont comptés depuis le départ.

**Changer d’appareil.** Ouvrir le lien d’invitation et se connecter avec le même compte pour reprendre son dossard. Les anciens dossards anonymes ne sont pas attribués automatiquement.

**Stratégie.** Le serveur attribue le même potentiel à tout le monde et ignore les paramètres personnels. Chaque joueur choisit sa préparation.

**Réaliste.** Le serveur vérifie les sorties récentes de chaque participant avant de créer ou de rejoindre la course. Une fiche saisie à la main ne débloque pas de dossard. Les notes retenues sont figées à l’inscription puis retirées du dossier de course au calcul de l’arrivée ou de l’annulation. Le serveur conserve la course au maximum 30 jours après le départ et nettoie les enregistrements expirés lors des requêtes.

## Reprendre ses entraînements

Depuis **Athlète → Mes activités**, lier [Strava](strava.md) ou [COROS](coros.md). Un import ponctuel COROS ne crée pas de liaison durable. Dans **Réaliste**, choisir **Vérifier Strava** ou **Vérifier COROS**. La lecture se fait uniquement sur demande. Le service choisi doit fournir au moins trois courses exploitables sur 90 jours et permettre d’estimer séparément la montée, la descente et l’endurance. Trois sorties sur le plat peuvent donc être insuffisantes.

La technique reste commune à 50/100. La VO₂max est celle de COROS lorsqu’elle est fournie, ou une base commune de 50. Vérifier les notes et accepter leur utilisation pour cette course. Le serveur crée une autorisation à usage unique, liée au compte et à la connexion sportive. Elle expire après 15 minutes. Un redémarrage du serveur local annule les vérifications en attente. L’inscription vérifie de nouveau la liaison. Les notes proviennent des fonctions sportives, jamais du formulaire. La fiche athlète reste intacte.

## Suivre la course

Sur ordinateur, **Auto** alterne les angles, **Immersion** suit un coureur, **Drone** prend de la hauteur et **Tactique** affiche la carte. Le son est facultatif. Sur mobile, **Course** regroupe les réserves et les commandes, **Carte** la position de chacun et le profil, **Classement** les écarts et les duels. Cliquer sur un pseudo change le dossard suivi. Les commandes restent liées à son propre dossard.

Les comptes qui ont le lien peuvent suivre la compétition et encourager un participant toutes les 30 secondes. Les autres joueurs ne voient ni les notes du profil ni les constantes simulées. Les consignes pour l’eau, les gels, la veste, le ravitaillement, le sommet et le dernier kilomètre restent actives après fermeture du jeu. Une décision manuelle nécessite une connexion et une confirmation du serveur.

Les **Alertes de course** sont facultatives et propres à chaque appareil. Choisir les passages clés ou y ajouter météo, fatigue et dépassements. Le serveur vérifie les alertes toutes les 30 secondes. La livraison dépend du navigateur et du réseau. Les adresses de notification sont retirées à la désactivation, à la fin de course ou à expiration. Le navigateur doit prendre en charge Web Push et autoriser les notifications.

Après le dernier coureur, le bilan partage le podium, les meilleurs secteurs, les consignes d’effort, les consommations et les arrêts. Le rejeu interpole la distance toutes les 15 secondes. Il ne restitue pas les changements de tenue intermédiaires. Le record est local, par compte et par mode. Une revanche reprend le pseudo et la préparation et demande une nouvelle vérification en Réaliste.

## Lancer le serveur

Depuis la racine, avec Node 24, la chaîne Rust et Trunk du projet, et les tuiles pour le monde 3D, lancer les commandes suivantes.

```sh
npm ci --ignore-scripts
(cd crates/pyren3d-viewer && trunk build --release)
npm run aneto
```

Le serveur sert le site et son API sur la même origine. Préparer [Supabase](supabase-auth.md) et autoriser `http://127.0.0.1:4823/` pour les tests locaux. Sur téléphone, utiliser une origine HTTPS autorisée, avec une seule instance persistante du serveur et des limites de requêtes. Le site statique seul garde les fonctions solo. Le serveur ajoute le marqueur `aneto-server` pour activer les compétitions et vérifie la session Supabase de chaque joueur.

Régler `RACE_ORIGIN` sur l’origine du jeu (par défaut `http://127.0.0.1:4823`) et l’autoriser dans les fonctions Supabase Strava et COROS. Pour les notifications, le serveur génère une paire VAPID locale au premier démarrage et la conserve dans la base SQLite. Protéger ce fichier, renseigner `WEB_PUSH_CONTACT` avec une URL de contact ou un lien `mailto:` et utiliser HTTPS sur téléphone.

## Production sur Vercel et Supabase

Le paquet de production (`ANETO_CLOUD=1`) ajoute la fonction Node `/api/aneto`, le moteur Rust statique Linux ARM64 et le marqueur d’activation dans l’index. Ne pas copier le répertoire de la fonction dans les fichiers publics. Une compilation Trunk seule fournit le simulateur solo.

La migration `20261216150000_aneto.sql` isole le journal dans `aneto_private`. La fonction Vercel utilise une capacité limitée à ce journal, sans clé administrateur Supabase. Configurer `ANETO_CONFIG` comme secret Vercel de production au format JSON avec `secret` (32 octets aléatoires encodés en hexadécimal) et `vapid` (paire de clés Web Push). La ligne unique de `aneto_private.config` contient le SHA-256 du texte hexadécimal dans `digest` et le HMAC-SHA256 de `schedule` avec ce texte comme clé dans `tick`, tous deux en hexadécimal. Les clés privées ne doivent pas apparaître dans Git, le site statique ou les journaux.

Le serveur vérifie chaque session. Un ticket privé à usage unique lie les notes au compte pendant 15 minutes. Une écriture concurrente impose de relire la version enregistrée avant de réévaluer les règles. Le nettoyage programmé retire les enregistrements expirés. Une requête de notification est déclenchée uniquement en présence d’abonnements actifs, à partir de dix minutes avant le départ.

## Fonctionnement et tests

Le serveur conserve les inscriptions, les préparations et les décisions horodatées dans `data/aneto.sqlite` (variable `RACE_DB`). Utiliser une seule instance par base. À chaque requête, le moteur Rust avance à la seconde du serveur. En l’absence de clients, le rattrapage est effectué à la prochaine consultation. La simulation ne nécessite aucun onglet ouvert. Les résultats sont conservés une fois calculés. Éviter de changer la version du moteur en pleine course.

Les nouvelles compétitions utilisent la boucle de 10 702 m, un scénario météo évolutif identique pour tous avec une averse simulée, un plein optionnel au km 3,5 et une limite de 12 h. Les anciennes courses conservent leur météo fixe. Le jeu suit le temps du serveur. Seul le rejeu peut être accéléré.

```sh
cargo build --release --bin aneto
node --test server/*.test.mjs crates/pyren3d-viewer/*.test.mjs
```

Les tests pilotent une horloge interne pour couvrir les arrivées, la concurrence au dernier dossard, le partage entre appareils et le redémarrage du moteur. L’API ne prend aucune heure de simulation fournie par le client.

Pour régénérer le profil figé après une mise à jour des sentiers ou du relief, utiliser les mêmes [tuiles détaillées](mdt05.md) que pour les aperçus. Les échantillons encodent l’altitude en centimètres, la pente lissée en millièmes et la difficulté SAC. Vérifier également la distance, le sommet et la position du ravitaillement dans le moteur et l’interface.

```sh
cargo run -p pyren3d-terrain --example home_routes -- --race > server/aneto.json
```
