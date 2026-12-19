# Que reste-t-il d’un départ trop rapide ?

Un coureur qui ralentit retrouve progressivement sa capacité à digérer. Les jambes peuvent rester moins efficaces jusqu’à l’arrivée. Le moteur applique ces effets après chaque effort intense, y compris une relance au milieu de la course. Une accélération précoce laisse plus de kilomètres à parcourir avec ses conséquences.

## Fondements et limites

- La [revue sur la course en descente](https://pubmed.ncbi.nlm.nih.gov/33037592/) décrit les contraintes excentriques du freinage et une récupération de la force qui peut prendre plusieurs jours. La [revue sur l’économie de course](https://pubmed.ncbi.nlm.nih.gov/23431253/) souligne que les conséquences varient selon le protocole. Les [temps de passage en ultra-trail](https://www.mdpi.com/2411-5142/7/4/103) justifient d’examiner séparément la descente.
- Les travaux sur la [diminution du débit sanguin digestif](https://pubmed.ncbi.nlm.nih.gov/21811592/) motivent un effet transitoire de l’effort sur la digestion. Dans [l’expérience de Kashima et coll.](https://pubmed.ncbi.nlm.nih.gov/28596270/), la vidange gastrique est plus lente quand la boisson est prise 5 minutes après l’effort qu’après 30 minutes. Cette expérience utilise du vélo et une boisson glucido-protéinée. Le test du jeu vérifie le sens de l’effet sur le passage d’une portion de glucides.
- Des [symptômes digestifs ont été étudiés sur 161 km](https://doi.org/10.1080/02640414.2015.1012104). Une baisse de capacité, un symptôme et un abandon sont trois événements différents. Le jeu peut produire le premier sans les deux autres.

Les courbes et leurs coefficients sont des hypothèses de jeu. Aucun résultat public utilisé ici ne mesure directement une lésion, la force musculaire ou le débit digestif des coureurs simulés.

## Calcul à chaque pas

Le [moteur](../crates/pyren3d-terrain/src/physio/resilience.rs) suit deux états supplémentaires. On note R(x,a,b) la rampe bornée de 0 à 1 entre a et b, f la fraction aérobie réalisée, v la vitesse en m/s, S la [charge d’effort sévère](validation-intensite.md) et Δt le pas en secondes.

### Indice musculaire D

Le [calcul de la fatigue des jambes](../crates/pyren3d-terrain/src/physio/performance.rs) fournit déjà le freinage B, qui dépend de la pente, de la vitesse, du poids, du terrain, des aptitudes et des bâtons. Le dénivelé négatif ordinaire reste dans le cumul excentrique existant. Le moteur ajoute une dose pour le freinage à haute vitesse et le recrutement intense.

    U = R(pente, 0, 0.20)
    chocs = B × R(v, 4, 5.5)²
    effort bref = 0.5 × R(f, 0.82, 1)²
    effort prolongé = S² × R(f, 0.35, 0.65)
    recrutement = max(effort bref, effort prolongé) × (0.15 + 0.25 U + B)
    dose = (chocs + recrutement) × Δt / 10800
    D suivant = 1 − (1 − D) exp(−dose)

D reste entre 0 et 1. Il ne diminue pas pendant cette sortie et revient à zéro à la fin. Il n’y a pas de persistance entre courses. À l’arrêt, le coureur cesse d’accumuler des dommages. La fatigue aiguë suit toujours sa propre récupération.

Le terme de coût des jambes lié à l’effort sévère passe de 0,035 S² à 0,035 S³ + 0,020 D. Pour le contrôle des descentes raides, l’usure W devient W + (1 − W) D. Le coût de foulée lié à la surcharge métabolique O utilise O / (1 + 2,25 max(0, O − 0,15)), car la surcharge réduit déjà le plafond de puissance. Ce partage évite de cumuler intégralement plusieurs pénalités sur les mêmes efforts. Un indice D de 0,10 ne signifie donc pas 10 % de vitesse perdue.

### Frein digestif G

Le [pas de simulation](../crates/pyren3d-terrain/src/physio/session.rs) utilise la dernière intensité réalisée pour calculer le passage de l’eau et des glucides. À l’arrêt simulé, f vaut zéro. Une pause utilisateur gèle les deux états. La nage et les anciennes simulations à zone fixe restent hors de ce calcul.

    manque = 1 − √min(1, souffle / bande de libération)
    activation = max(R(f, 0.78, 1), manque² × R(f, 0.60, 0.82))
    sensibilité = 1 − 0.25 × biais de digestion
    cible = min(0.45, activation × sensibilité ×
        (0.25 + 0.08 × fatigue thermique + 0.06 × R(déficit hydrique, 0.01, 0.04)))
    G suivant = cible + (G − cible) exp(−Δt / τ)

Le déficit tient compte de l’eau restant dans l’estomac. Les biais d’aptitude vont de −1 à 1. La constante τ vaut 300 secondes à la hausse, puis 600 / (1 − 0,5 f + 0,15 × biais de récupération) à la baisse. On conserve le maximum du frein immédiat et de G avant d’ajouter l’effet de la dette prolongée. Le multiplicateur final de transit reste au moins égal à 0,30. Une portion retenue reste dans le tube digestif. Elle peut passer plus tard. Les plafonds d’absorption, les symptômes et les pertes éventuelles utilisent les mécanismes existants.

## Comparaisons sur six courses

Les 54 simulations croisent trois profils de VO₂max 48, 55 et 65, six courses et trois consignes. Départ à 48, 75 ou 95 % jusqu’au premier poste, puis 48 % pour tous. Les ajustements d’allure du moteur restent actifs. Les apports programmés sont de 60 g/h avec 2 L au départ. Le premier poste se trouve vers 4,0 km à Afton, 6,9 km à Pikes Peak et 17,4 km à la Western States. Les expositions n’ont donc pas la même durée. Les tableaux décrivent la version `681c7c0`. Le banc actuel et sa référence `8eb1a34` partagent les [profils corrigés de Pikes Peak et d’Afton](validation-intensite.md#profils-des-courses-courtes).

Chaque chiffre temporel est la médiane des écarts entre profils identiques. Une valeur négative indique un gain de temps. La dernière colonne donne le frein G pour le départ à 95 %, au premier poste puis 30 minutes simulées plus tard.

| Épreuve | Arrivée 75 contre 48 | Premier poste 95 contre 48 | Dernier tiers seul 95 contre 48 | Arrivée 95 contre 48 | G |
|---|---:|---:|---:|---:|---:|
| Pikes Peak Ascent 2023 | −3 min 23 | −5 min 36 | +1 min 16 | −11 s | 15,9 → 2,0 % |
| Pikes Peak Marathon 2023 | −3 min 08 | −5 min 51 | +1 min 25 | +1 min 10 | 15,9 → 2,0 % |
| Afton 25 km 2024 | −8 min 04 | −8 min 41 | +33 s | −6 min 48 | 17,5 → 1,9 % |
| Afton 50 km 2024 | −8 min 21 | −8 min 06 | +13 s | −5 min 45 | 17,6 → 1,9 % |
| Western States 2023 | +29 min 40 | −12 min 05 | +6 min 39 | +43 min 14 | 10,1 → 1,2 % |
| Western States 2024 | +30 min 27 | −12 min 06 | +5 min 37 | +42 min 45 | 10,0 → 1,1 % |

Ces écarts comparent des stratégies dans le moteur complet. La mise à jour seule change les 54 chronos de moins de 0,5 % par rapport à la version 8eb1a34. Par exemple, sur la Western States 2024, le départ à 95 % termine 90 secondes plus tôt qu’avec l’ancien calcul, malgré un dernier tiers 18 secondes plus lent. La nouvelle répartition entre effets immédiats et persistants explique pourquoi les variations peuvent aller dans les deux sens.

## Comparaison aux pointages réels

Sur les [deux épreuves](https://results.pikespeakmarathon.org/2023/PPA/) de [Pikes Peak](https://results.pikespeakmarathon.org/2023/PPM/) et les [Western States](https://www.wser.org/splits/), on conserve les arrivants avec trois pointages ordonnés. Le premier est No Name ou Lyon Ridge, le second Barr Camp ou Duncan Canyon. On forme dix groupes de durée similaire entre les deux premiers postes. Dans chacun, on compare les tiers les plus rapides et les plus lents au premier poste, puis on prend la médiane des dix écarts relatifs de durée. La part initiale mesure le temps au premier poste divisé par le temps final.

| Épreuve | Arrivants analysés | Part initiale réelle | Part simulée à 48 % | Reste de course réel après le deuxième poste, rapides contre lents |
|---|---:|---:|---:|---:|
| Montée | 1 370 | 25,78 % | 26,41 % | −2,02 % |
| Marathon | 609 | 15,62 % | 16,56 % | −2,12 % |
| Western States 2023 | 327 | 10,56 % | 10,77 % | −0,13 % |
| Western States 2024 | 286 | 9,67 % | 10,61 % | +1,19 % |

Les départs rapides observés ne correspondent pas forcément à une consigne excessive. Les groupes peuvent différer par le niveau, la stratégie, les arrêts ou les conditions. La durée du deuxième secteur est elle-même susceptible de dépendre du départ. Les abandons sont exclus de ce calcul. Les résultats d’[Afton](https://www.aftontrailrun.com/afton-2024-recap/) servent au contrôle de l’arrivée, sans pointage intermédiaire exploité. Les chronos contrôlent la cohérence générale et ne suffisent pas à identifier les mécanismes physiologiques.

## Reproduire

Les deux commandes hors ligne utilisent le moteur Rust et les agrégats du dépôt.

```sh
python3 -B scripts/validation/test_score.py
python3 -B scripts/validation/score.py
```

Le script `scripts/validation/starts_data.py` reconstruit les agrégats publics avec accès réseau. Les noms et les pointages individuels ne sont pas sauvegardés. La référence `starts_before.json` contient uniquement des simulations effectuées avec la physiologie de 8eb1a34 et le nouveau scénario de départ. Chaque triplet donne les secondes au premier poste, à l’arrivée et sur le dernier tiers.
