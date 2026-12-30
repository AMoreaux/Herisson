# Sortie enregistrée, autoplay accéléré, bilan de fin de sortie (US-32)

US-32 gives a run in Trail · Réaliste a start, an end and a result, lets it
run on its own along a route at ×1 to ×50 with exactly the same figures,
summarises it in a bilan screen and exports it as a ghost GPX
([`fantome.md`](fantome.md)). No new physiological constant: the run records,
accelerates, summarises and exports what US-25 / 28 / 29 / 30 / 31 compute.

## Écouter sa foulée

En solo, le haut-parleur active les pas et le souffle. En suivi automatique, les pas utilisent la surface du profil au point parcouru. En déplacement libre, ils utilisent celle du moteur de course. L’allure, la montée et la réserve d’effort règlent la respiration indépendamment des pas. La nage, la pause et l’arrivée coupent ces deux pistes. Le replay du bilan suit les mêmes approximations que le [replay de compétition](competition-aneto.md).

## Lire l’effort en Trail solo

Le bandeau reprend le nom du catalogue et précise le nom local du parcours s’il diffère. Sur téléphone, ces noms figurent dans **État** pour garder le chrono visible. Les anciennes reprises sans nom de catalogue conservent le nom local.

Dans **État**, sélectionne une jauge pour comprendre sa valeur. Les **Réserves disponibles** indiquent ce qu’il te reste. Par exemple, si tes jambes ont encore 94 % de réserve, **Effort réel** indique 6 % de fatigue. Ce panneau explique d’abord ce qui limite ton allure. En mouvement, la rubrique **Calcul de l’effort** détaille les contributions de chaque facteur. Le chrono continue pendant la lecture. Utilise **Pause** pour figer les valeurs. En essai, la mention « Simulation · profil fictif » rappelle quel profil sert au calcul.

**Boire** indique le volume de la prochaine gorgée, puis le stock total. La dernière gorgée d’une flasque peut être plus petite. Après la prise, le jeu confirme la quantité bue et, dans **Mon sac**, la flasque utilisée. Le stock baisse immédiatement. La jauge **Hydratation** suit le bilan entre les pertes et l’eau absorbée progressivement.

## Code map

| Part | Where |
| --- | --- |
| Shared route profile (1 m, DEM, slope over 25 m, technicity, water ≤ 15 m) | `crates/pyren3d-terrain/src/sortie/route.rs` |
| Lifecycle, the single 1 s step, policies, alerts, recording | `sortie/sim.rs` |
| Accumulator loop, multipliers, fallback | `sortie/clock.rs` |
| Figures, slope classes, the stored bilan (≤ 500 points) | `sortie/bilan.rs` |
| French labels (alerts, events, chronometers) | `sortie/text.rs` |
| Control bar, guard, pause on alert, bilan screen, « Dernière sortie » | `sortie/ui.rs` |
| Acceptance tests (lifecycle, ×1 = ×50, policies, bilan, ghost) | `sortie/tests.rs` |
| Frame loop (keys, accumulator, autoplay, guard, bilan, ghost popover) | `crates/pyren3d-viewer/src/app_sortie.rs` |
| Page (DOM, `localStorage`, Blob, `beforeunload`, hooks) | `crates/pyren3d-viewer/src/sortie.rs`, `sortie.css` |

The designer hypotheses are named in `modele-physio.v1.json`, groups
`sortie` and `fantome` (notes `sortie_*`, `fantome_*`): 1 s step, moving
threshold 0,2 m/s, frame clamp 0,1 s, 3 steps per frame, fallback after 1 s,
multipliers ×1 ×2 ×5 ×10 ×20 ×50 (×10 the first time), raccrochage 30 m,
slope over 25 m, out of model beyond 50°, straight link ≤ 500 m, drink every
15 min, layers after 5 min, Souffle twice in 10 min, light frozen 1 h before
sunset, keep threshold 1 min / 100 m, `beforeunload` beyond 1 min moving,
≤ 500 points, pills grouped from ×20, `fantome.seuil_pente = 0.05`,
`fantome.duree_max_s = 86 400`.

## Lifecycle (D32-1)

| State | Entry | What runs | Exit |
| --- | --- | --- | --- |
| Prête | configured itinerary | timers at 0 | automatic start |
| En cours | launch or resume | route progression and physiology at 1 Hz | Space, X, alert, arrival |
| En pause | Space, auto-pause, alert | clock and physiology frozen | resume, decision, X |
| Terminée | arrival or confirmed end | frozen | report, then main menu |

Launching a solo route starts the runner and clock immediately. Switching
tabs during preparation has no effect on the start. On desktop, hiding
the tab pauses the run until the player resumes, unless the solo route is
visible in **Fenêtre flottante**. On desktop browsers with Document Picture
in Picture, use the button next to the timer to move the 3D view into a
floating window. Its footer shows elapsed time, distance, ascent and heart
rate. The marker tracks actual effort against the athlete’s cardiac zone
thresholds. Adjust the target intensity from 0 to 100% with **Cible**.
The slider stays available during a manual pause and locks while a
blocking decision is open. Playback speed remains in the main tab. A banner names a pending incident or alert without hiding the stats.
Blocking alerts show their response buttons directly. For an optional
incident, **Décider** opens the same paused choice as in the main tab.
Choose a response in the floating window or use **Retour** to dismiss the
incident panel. The next pending choice appears first if several coincide.
Lamp settings stay open for multiple changes until **Retour**. The window
keeps its size, and **Onglet** remains available for full details and
additional controls such as playback speed. Both views use the same
decision handlers and preserve manual pauses. Closing the window returns
the view to the tab. If that tab is hidden, the usual pause applies. The
window uses the same canvas and drives the existing simulation clock so
the two windows never advance the runner independently.

On mobile, switching apps
suspends the simulation clock. Returning to the same session preserves the
playback speed, manual pauses and pending decisions. If the light is already
frozen at departure, « Fin de journée » stays in the forecast and journal
without opening a dialog. Crossing the threshold one hour before sunset
during the run still triggers a pause.

Camera changes preserve the run. Movement keys have no effect on the route.
X or a request to return home prompts the player to continue or end the run.
Closing a historical report leaves the current session unchanged.

**Grandeurs.** Total time = simulated seconds from start to end, game pauses
excluded, stops (rest, refills, layer changes) included. Moving time =
simulated seconds at ≥ 0,2 m/s on land, or any forward motion in water.
The threshold filters statistics only. Even below it, a runner gaining ground
uses energy, maintains cardiac effort and accumulates fatigue. The report
separates « Progression lente » from time spent stationary, including stops
for supplies or a blocked passage. A swimmer treading water still expends
energy. Pausing the game freezes all these clocks.

Distance and D+ / D− follow the US-11 streaming hysteresis rule. Mean and
maximum HR cover the whole run, including stops. Zone durations sum to the
total. Pace = moving time / distance.

## The single step (D32-3, D32-15)

`Sortie::step(Motion)` is the only place where the model advances:
`Motion::Route` (autoplay and ghost, along the profile) or
`Motion::Manual` (by hand: position, metres moved since the last step,
slope, grade, surface, Maj). One `Sample` (position, DEM height, distance,
HR, zone, glycogen share, speed, slope, moving, autoplay) per step;
events (intake, drink, refill, layer, alert, decision, pause, multiplier,
fallback, arrival…) are stamped with the step. Events are split into
*simulation* events (identical at ×1 and ×50) and *game* events (how it was
played: start, pause / resume, decisions, multiplier changes, fallbacks).

Manual physiological movement shares the [10 m trailing grade](../crates/pyren3d-terrain/src/trail_mode/grade.rs)
with Aventure. A known course profile can sample both sides of the runner
and keeps its centred smoothing of about 25 m. The 50° movement check
still samples the local terrain independently of the trailing average.

Solo runners follow the configured route. The player can set the clock
from ×1 to ×50 beside the timer, including during a pause. The viewer
reserves manual simulation steps for its internal test drive.
Private competitions use server time and have no speed selector.

US-35 (PO 35.1 A): by
hand as in the autoplay, the weather is frozen at the run's start
(`Sortie::freeze_weather` → `SimWeather::Series`: the cached forecast of the
cells, 12 past + 48 hours, or a scenario's 48 h series replayed from the
start hour) and interpolated at each 1 s step at the runner (see
[`meteo.md`](meteo.md#météo-évolutive-en-cours-de-sortie-us-35)); no
Open-Meteo call happens while a run is Running or Paused (the poll is held).
The step also advances the soil humidity H and the fresh-snow window,
records « Météo rencontrée » (T min / max at the runner and minimal
ressenti, wind and maximal gust, rain and snow water, time under
precipitation, on wet and on frozen ground, storm alerts, horizon passed)
and the events « Début de pluie / de neige », « Fin des précipitations »,
« Gel » (chart marks `debut-pluie`, `debut-neige`, `gel-meteo`), and raises
« Orage annoncé dans 30 min » with the live forecast only (codes 95 / 96 / 99,
pause on alert in the autoplay, a pill by hand). The bilan shows the block
« Météo rencontrée » with the Open-Meteo credit.

**Accumulator (D32-4).** Each frame, the due simulated time (frame clamped
to 0,1 s × multiplier) is consumed by whole 1 s steps, at most 3; the surplus
is dropped. When the loop stays saturated for more than 1 s of real time, the
multiplier falls one notch (pill « ×50 trop rapide pour cette machine ·
×20 »), never raised again. The runner is drawn interpolated between the last
two steps; the gauges show the last step. Determinism: the multiplier only
changes how many steps a frame plays — `one_sample_per_second_and_x1_equals_x50_even_with_a_fallback`
checks identical samples, aggregates, simulation events and alerts with a
fallback at ×50.

## Following a configured itinerary

- The planner selects the route. The runner starts at its first point.
- Loops finish when the runner reaches the last metre of the route.
- The solo clock supports ×1 to ×50. Competition uses the live clock.

### Reprendre une sortie solo

Sur ordinateur et mobile, **Pause** affiche directement les actions disponibles. Choisis **Sauvegarder et quitter** pour conserver ta progression. Le jeu revient à l’accueil après confirmation de l’écriture sur cet appareil. Si la sauvegarde échoue, la course reste ouverte et tu peux réessayer ou choisir **Reprendre**. Sur un profil fictif, seule la reprise immédiate est possible.

Sur téléphone en paysage, les actions de pause restent au-dessus de l’onglet actif pour laisser les commandes de carte et de son accessibles. Dans **Carte**, elles passent dans le coin opposé à ces commandes.

Si le navigateur se ferme, reviens sur **Accueil** ou **Itinéraires** avec le même compte, sur le même navigateur et le même appareil. **Reprendre ma sortie** indique le parcours, la distance et l’heure du dernier enregistrement. La course revient en pause. Vérifie la carte et les réserves, puis choisis **Reprendre**. Le temps écoulé pendant ton absence ne compte pas.

Le navigateur conserve dans IndexedDB une seule sortie du planificateur par compte, avec son tracé, son historique, son profil de simulation, son équipement, ses imprévus et sa météo. Le jeu enregistre au départ, aux changements de pause et, si possible, quand la page passe en arrière-plan. En course, il déclenche une sauvegarde après environ 15 secondes réelles (30 secondes à partir de 30 km) ou 5 minutes simulées, dès le premier seuil atteint. À ×50, cela représente environ 6 secondes réelles si l’écriture précédente est terminée. Une interruption brutale peut perdre la progression depuis le dernier enregistrement. Une sortie très longue ou un refus de stockage peut empêcher l’enregistrement. Le jeu le signale et la course continue.

**Terminer la sortie** demande confirmation avant de clore la course et d’ouvrir le bilan. Si la simulation a imposé l’arrêt, le bilan indique le motif connu et propose un ajustement pour le prochain essai.

**Effacer** supprime cette copie après confirmation. Le jeu demande aussi confirmation avant de la remplacer au départ d’une autre sortie. Elle expire après sept jours et disparaît à l’arrivée, à l’arrêt confirmé, à la déconnexion ou au retrait du profil. Le bilan reste indépendant de la reprise. Un essai avec profil fictif, une Aventure et une compétition ne prennent jamais cette place.

### Live solo view

Once the run starts, solo uses the same tactical map, course profile, camera
choices, journal and runner gauges as a competition. The local simulation owns
the clock, actions and position. It needs no room, bib, ranking or public
broadcast. The mobile panel has three tabs for the runner, map and journal.
Solo alerts use the local decision policy. Pausing and changing speed stay
available in the header.

On desktop, **Auto** alternates 75 seconds of **Immersion** with 15 seconds
of **Drone**. It uses active play time (`realPlayedS`) so even at ×50 the
camera can finish each transition. A pause holds the shot timer. Selecting
a specific view stops the alternation. The camera selector shows the current
mode. The adjacent speaker switch toggles footsteps and breathing independently
of the view, with sound off by default.

The gauges compare current readings with one minute earlier in simulated time.
The runner keeps the history locally, so the refresh rate and acceleration do
not affect the comparison. The effort slider updates the target immediately
and writes a single journal entry when released.

The optional aid station lets a runner plan a refill, a drink on site, a
two-minute rest and, on the Aneto loop, a banana. No service is selected by
default. The checkpoint follows the race atlas for the Aneto and Paderna loops
and sits halfway along other routes. It operates independently of springs
and refuges. Circuits retain their existing resupply every 5 km.

En suivi automatique, ouvre **Ravito** avant le point de passage. À vitesse
accélérée, mets la course en pause pour choisir ou retirer des services à ton
rythme. Un clic, un toucher ou la touche Espace sur un bouton sélectionne
ou désélectionne ce service. Le chrono reste arrêté. Choisis **Reprendre**
pour continuer la sortie. Les services sélectionnés s’appliquent au passage.
Si une alerte bloque la course, réponds d’abord à cette alerte.

Le rappel du prochain ravitaillement, refuge ou point d’eau apparaît à
175 m, ou plus tôt si tu peux y arriver en 10 secondes réelles à l’allure
et à la vitesse de simulation actuelles. À 10 km/h, cela représente environ
278 m à ×10 et 1,39 km à ×50. La distance s’adapte si le jeu ralentit.

Si tu actives les [imprévus](evenements-course.md#sortie-solo), le coureur
applique la consigne prévue après 2 minutes simulées sans réponse si
l’imprévu persiste. **Me demander** met la course en pause et ouvre le
panneau de décision. En **Auto**, ouvre-le depuis le journal ou l’alerte.
Le décompte reste suspendu pendant la consultation et reprend avec la course.

### Mobile controls

Solo and competition share Course, Carte and Journal. Only competitions
show Classement. In a competition, Course keeps distance, altitude, speed
and heart rate visible above the controls. Scroll down for gauges, the aid
station and conditions. A new decision brings the top of Course back into
view once, without interrupting a different tab. Use Carte for the map.
Swipe sideways on the kit strip for more actions if the runner has
additional supplies or equipment. All ten gauges share two columns above
the station block. The competition journal shows the whole feed without
category controls. The station uses
five columns and only shows services available on that route. Supply
quantities live on the action tiles. The flask badge counts remaining
sips, including the last partial sip of each container. Its label shows
the total volume left in millilitres. Tap an equipped headlamp to change
its beam, switch it on or off, or replace a low battery. The solo dialog
preserves a manual pause. Competition time continues while it is open.
Notification settings stay out of the mobile race panel. Wind, temperature
and simulated daylight share one row. Competition uses the room’s night
flag, solo uses the incident engine or the simulated sun when incidents
are disabled. Missing readings display N/D.
Tap a gauge for its current value, explanation and available one-minute
comparison. These details do not pause the run. Solo keeps pause and
speed beside the clock. Open Stratégie from the options menu to pause
and preview a different effort. Ending the outing from the
options menu still requires confirmation.

### Policies (PO 32.1) and alerts (D32-7, D32-8)

| Domain | « Automatique » (default) | Pause on alert |
| --- | --- | --- |
| Effort | Z1 to Z5, adjustable in the dock or at a decision | Souffle emptied twice in 10 min |
| Manger | [cumulative plan](ravitaillement-adaptatif.md), one eligible portion when fully due | no plan: the US-28 45 min reminder; Sac empty; low reserves |
| Boire | every 15 min, whole gorgées of at most the loss since the last drink | flasks empty; beyond −2 % |
| Remplir | potable point ≤ 15 m of the route: full refill, 20 s per container | source without potability tag (« Remplir ? ») |
| Vêtements | same thermal state for 5 min: the most insulating packed layer (the waterproof one in the rain), or the outer layer off when hot (30 s) | cold for 5 min with no packed layer |
| Itinéraire | — | slope > 50°, off the DEM / gap, hidden track, sunset |

The « Décisions » controls switch between « Auto » and « Me demander ».
In the latter mode, the runner also offers a packed waterproof layer once
per wet spell. Enter activates the focused choice. Space skips optional actions. Required equipment must be worn before continuing.
Adjusting the target zone keeps the clock paused until a choice is made.
Automatic actions give a 3 s pill, grouped from ×20. Alerts are never grouped.

## L’arrivée en solo

Au terme du parcours, le chrono s’arrête et le jeu calcule le bilan avant de lancer le plan d’arrivée. La caméra tourne autour du coureur puis recule en prenant de la hauteur. Le temps, la distance et le dénivelé positif reprennent les valeurs du bilan. Le plan dure quatre secondes réelles à toutes les vitesses de simulation, y compris à ×50.

Un clic, un toucher, Entrée, Espace ou Échap passe directement au bilan. Une sortie écourtée, un abandon ou la préférence de réduction des animations donnent accès au bilan immédiatement. Consulter le dernier bilan ne relance pas le plan. Le public et les arches sont réservés aux [compétitions](competition-aneto.md).

## Bilan (D32-12)

**Bilan** affiche le résultat, le chrono, la distance et les deux dénivelés en mètres. L’écart au plan et le record personnel concernent uniquement les parcours terminés. Le record reste lié au compte, au tracé et à l’appareil, séparément des compétitions.

**Analyse** regroupe les courbes par temps ou distance, la stratégie, les secteurs, l’état physique et le parcours. La stratégie compare le prévu et le réalisé et détaille les arrêts et les montées. Les secteurs restent consultables sans prévision si les temps de passage ont été mesurés. Chaque secteur donne accès à ses événements.

L’état physique détaille les zones cardiaques, les réserves, les apports, l’hydratation, la fatigue thermique et le souffle. Parcours réunit la date, l’heure de départ, le temps de jeu, le matériel, la météo et sa source, les rencontres et les comparaisons avec l’estimation de Découvrir ou une trace compatible.

**Journal** permet de filtrer les événements et de revoir un moment précis. Le replay reste à côté du bilan sur ordinateur et dans **Replay** sur mobile. Il utilise un point toutes les 15 secondes simulées et la distance finale. Après rechargement, les événements renvoient aux courbes enregistrées. Le replay et l’export GPX nécessitent la sortie en mémoire.

**Itinéraire** donne accès au **Dernier bilan** du compte sur cet appareil, même après rechargement. Le menu **Options du bilan** rassemble l’avis, l’export si disponible et la suppression. Échap revient d’abord au bilan depuis une autre vue. La flèche de retour ferme le bilan.

Storage (6.6): one `localStorage` slot `pyren3d.sortie.bilan.v1`
(aggregates, events, ≤ 500-point series), replaced by each kept run; a run
of less than 1 min moving **and** less than 100 m does not overwrite it.
« Supprimer ce bilan », sign-out and removing the profile delete it (6.3).
Nothing goes to Supabase or Realtime. The full 1 s recording stays in the
tab's memory for « Exporter le fantôme (GPX) » until the next run or a
reload; after a reload the button is disabled with « Export indisponible :
la sortie complète n'est gardée que jusqu'au rechargement ».

## Multiplayer (US-24, PO 32.2)

`PlayMode::TrailAutoplay` (code 5) covers both solo control modes. Beyond
×1 the emitter sends one last position with this mode, then no position at
all. The account stays in Presence. Others
see the runner frozen with « Nom · Autoplay » and « Trail · Autoplay » in
the list P. Back to ×1 or end: the next tick broadcasts again; a
gap beyond 15 m re-syncs with the existing 150 ms fade. No HR, zone, energy
or ghost data is ever sent. A newcomer during an accelerated solo run gets
no position until ×1 (strict reading of « aucun paquet de position »).

## Keys

| Action | Code | Context |
| --- | --- | --- |
| Pause / resume | Space | Trail · Réaliste |
| Intensity −1 / +1 | KeyJ / KeyK | Solo race HUD |
| End the run | KeyX (new) | run in progress or paused: confirmation, X twice ends |
| Close the bilan | Escape | bilan screen |

X is ignored in a text field and with Ctrl, Alt or Meta.

## Hooks (dev, headless tests; never broadcast)

- `pyren3dSortieInfo()` → JSON: `phase`, `auto`, `multiplier`, `gestion`,
  `clockS`, `samples`, `movingS`, `distanceM`, `cursorD`, `routeM`,
  `routeName`, `events`, `alerts`, `pendingAlert`, `arrived`,
  `realPlayedS`, `sceneUnixS`, `sunFrozen`, `weatherHeld`, `guardOpen`,
  `bilanOpen`, `exportReady`, `mpMode` (`trail-autoplay` beyond ×1),
  `routeChoice`, `activeTrack`, `lastFile`, `bilan`, `ghost`.
- `pyren3dSortieSet({...})`: `autoplay`, `multiplier`,
  `advance` (N simulated seconds now; `space: true` resolves alerts by
  Space), `pause`, `end`, `confirm`, `guard` (`continue` / `end`),
  `openBilan`, `closeBilan`, `deleteBilan`, `gestion`, `hideTab`,
  `ghost: { source: "discover:<rank>" | "sac" | "bilan", weather, start,
  zone, hr }`, `ghostRunAll`, `ghostDownload: { dry }`, `closeGhost`.
- `pyren3dFantomeFile()` → `{ name, text }` of the last GPX prepared.
- `pyren3dRealisteSet({ advance_s })` now goes through the run's step.

## Deviations and limits

See the report of the story (README « Sortie ») and [`fantome.md`](fantome.md).
Main ones: the 12/6 dashed ribbon of a ghost track is not drawn (badge
only); the Web Worker is replaced by time slicing on the main thread; the
duplicate rule of the tracks did not exist before and is added minimally.

## US-34: policy « Matériel », alerts, bilan

The route profile (D32-16) also carries, per metre, the winter class and θ
(the steepest terrain slope over 25 m), computed once when the profile is
built (main thread, like the rest of the US-32 profile: no Web Worker; time
in `pyren3dMaterielInfo().profileMs`). The single 1 s step applies the
gear matrix at the runner (malus, caps, walking gait in crampons), checks
each metre the second would enter and stops at the last practicable one
when gear is missing. Policy « Matériel » (Automatique): chausser / sortir
le piolet there when the Sac holds them, bâtons out at the start, piolet
stowed and crampons off after 150 m without need and nothing required in
the next 300 m. Players can equip required items or finish the run.
If the pack lacks a required item, the only option is to finish the run.
Events: `geste`, `blocage`, `gel`. Bilan
grandeur « Matériel (US-34) » (`StoredBilan::materiel`, absent in bilans
stored before). Details in [`materiel.md`](materiel.md).

## US-36: refuges in the step

The route profile (D32-16) adds the refuges within 30 m of the route, one
entry per passage, with their type; their state (open, closed, unverified)
is evaluated in the 1 s step at the simulated date and time
(`refuges-saisons.v1.json`, 7 h – 21 h). Policies: « Remplir au refuge »
(open, water < 75 % of the capacity, 2 min + 20 s per container, no detour),
« Se ravitailler » (articles « au refuge » planned for this refuge or the
first open one, + 8 min, once per passage), alerts « Refuge : ouverture non
vérifiée · se ravitailler ? » and « Refuge fermé · achats prévus
impossibles »; « Me demander » turns each opportunity into an alert. By hand,
the card (no key, Échap ignores), the stop's progress bar (Space pauses, a
direction key interrupts: water kept, purchases not made). Stops are
immobile, counted in the total time. Bilan: Hydratation refills by place,
« Ravitaillement au refuge », the refuge events, unused refuges
(`StoredBilan::refuges`, read as `None` from older bilans). See
[`refuges.md`](refuges.md).

### Parcours sur téléphone

La préparation comporte trois étapes pour éviter les allers-retours entre
plusieurs écrans du sac. **Parcours** rassemble le tracé et la météo, fixés
par l’organisateur en compétition. En solo, la fiche précise la difficulté
du tracé (T3 signifie « Randonnée en montagne exigeante ») et le dénivelé
positif recalculé sur le terrain. Ce D+ peut différer de l’estimation du
catalogue affichée à l’accueil.

**Mon sac** regroupe matériel, vêtements, hydratation et alimentation.
En solo, le récapitulatif du kit distingue les ajouts des articles conservés.
Après **Kit léger**, **Kit montagne** ajoute la veste de pluie et conserve
les trois gels déjà choisis. **Compléter à 6 gels** ajoute les trois portions
manquantes. La quantité de flasques se complète séparément, sans changer
leur réglage **Plein au départ**. Les anciens plans de compétition gardent
leur éditeur jusqu’à la conversion volontaire du sac.

Si la simulation solo prévoit du froid, **Revoir les vêtements** ouvre le
catalogue des polaires et doudounes. Pour porter une couche dès le départ,
cocher **Porté au départ** dans **Mon sac**. Après **Terminé**, la stratégie
précise quelles couches sont portées ou rangées. Quand le modèle le permet,
elle compare l’isolation des vêtements portés au minimum simulé au point
haut en zone 2. Une couche rangée dans le sac ne contribue pas à cette valeur.

Dans **Stratégie**, le même éditeur permet de tracer, scinder, fusionner et
déplacer jusqu’à 30 secteurs. Chaque secteur a une intensité de 30 à 95 %.
En solo, le découpage initial utilise le point haut quand il est à plus de
100 m des deux extrémités. Changer de tracé réinitialise les secteurs.
La simulation et la course suivent les mêmes consignes. Un ajustement en
course reste actif jusqu’à la limite suivante. La programmation des actions
au ravito de l’organisateur reste propre aux compétitions.

Sur téléphone, le bilan et le journal utilisent toute la hauteur disponible
entre le titre et la navigation. Le replay conserve sa vue carte.

### Analyse détaillée à l’arrivée

Dans le bilan solo ou celui de son dossard, ouvrir **Analyse détaillée**.
Les onglets affichent la fréquence cardiaque, l’intensité demandée et
l’effort simulé, l’énergie et les fatigues. Les autres courbes sont dans le
sélecteur sous le graphique. Un déplacement sur la courbe ou le curseur
donne les valeurs à cet instant. Choisir le temps pour examiner un arrêt
pendant lequel la distance reste constante.

Les courbes décrivent la simulation. Les moyennes affichées sur le graphique
sont estimées en pondérant les échantillons par le temps écoulé, arrêts
compris. Les statistiques calculées par le moteur sur toute la course ou
uniquement en mouvement peuvent donc différer.

En compétition, le moteur conserve la première mesure, un relevé toutes
les 15 secondes et la dernière mesure. Il limite la série finale à 500 points
pour borner la taille du bilan. Seul le dossard concerné reçoit cette série
privée. Le replay public ne contient que les distances. Les courses terminées
avant cet ajout gardent leur bilan sans reconstitution de courbes manquantes.
