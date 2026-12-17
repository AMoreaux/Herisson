# Moteur d’événements de course

Le moteur observe la compétition à chaque seconde simulée. La première règle
consigne les précipitations du scénario météo existant. Cette observation ne
change ni l’allure, ni le matériel, ni les consignes, ni le classement.

## Configuration

À la création d’une compétition, le champ facultatif `eventMode` est indépendant
du mode de jeu `mode`. Il se règle encore uniquement dans l’API.

| Valeur | Comportement |
| --- | --- |
| `off` ou champ absent | Simulation historique, sans journal d’événements |
| `realiste` | Journal actif et seuils de risque du mode réaliste |
| `aventure` | Journal actif et seuils de risque du mode aventure |

Les précipitations suivent la météo dans les deux modes actifs. Les prochaines
règles pourront fournir des probabilités différentes selon le mode. Aucun
incident aléatoire ni choix de réaction n’est activé à ce stade.

Exemple de requête de création, avec `start` exprimé en millisecondes Unix.

```js
const course = {
  op: "create",
  start: Date.now() + 600_000,
  mode: "strategie",
  route: "aneto",
  weather: "storm",
  eventMode: "realiste",
};
```

Le serveur renvoie le mode actif dans `eventMode`. Il génère une graine une
seule fois et la conserve dans le journal privé de la compétition. Une
inscription ou un changement de stratégie ne peut pas la remplacer.

## Journal du dossard

Chaque participant retrouve ses propres épisodes dans `me.state.raceEvents`.
Une liste vide signifie qu’aucun épisode n’a encore eu lieu. Le champ est
absent lorsque le moteur est désactivé. Les spectateurs ne reçoivent ni cette
liste ni la graine.

| Champ | Sens |
| --- | --- |
| `id` | Numéro de l’épisode dans le journal du dossard, à partir de 1 |
| `kind` | Type de l’épisode, actuellement `precipitation` |
| `start.at`, `start.m` | Seconde depuis le départ et distance en mètres au début |
| `end.at`, `end.m` | Fin de l’exposition ou de la course, absente tant que l’épisode est actif |

La pluie peut commencer en même temps pour deux dossards à des distances
différentes. Les actions planifiées par kilomètre restent dans `plan.timeline.events`.
Le journal personnel est reconstruit avec les commandes lors d’une reprise,
puis conservé dans l’état final quand le serveur retire les commandes.

## Ajouter une règle

Dans [race_events](../crates/pyren3d-terrain/src/race_events/mod.rs), garder
les identifiants numériques des types stables. Appeler `observe` avec l’état
de la condition à chaque seconde, y compris lorsqu’elle disparaît. Le délai
avant un nouvel épisode du même type commence à sa clôture.

Utiliser `check_risk` seulement pour les incidents qui nécessitent un tirage.
Les probabilités sont données par seconde pour chacun des deux modes. Le
tirage dépend de la graine de course, du type et de la seconde simulée. Une
règle individuelle inclut aussi le numéro de dossard. Ni la fréquence de
lecture, ni l’ajout d’un tirage pour une autre règle ne décalent la séquence.

## Vérification locale

```sh
cargo test -p pyren3d-terrain --lib race_events
cargo build --release --bin aneto
node --test server/races.test.mjs
```
