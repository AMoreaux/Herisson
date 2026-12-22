# Étoiles du ciel nocturne

[HYG 4.0, David Nash / Astronexus](https://github.com/astronexus/HYG-Database/tree/main/hyg/CURRENT).
Le fichier dérivé `stars.dat` est diffusé sous la même licence
[CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).

Pour le reconstruire, télécharger [hygdata_v40.csv.gz](https://raw.githubusercontent.com/astronexus/HYG-Database/main/hyg/CURRENT/hygdata_v40.csv.gz)
puis lancer `python3 build.py hygdata_v40.csv.gz`. Chaque enregistrement
contient quatre flottants 32 bits petit-boutistes, dans l’ordre du catalogue.
On garde l’ascension droite et la déclinaison J2000 en radians, la magnitude
apparente et l’indice B−V (0,45 si inconnu). Le filtre conserve 8 920 entrées
de magnitude au plus 6,5 et exclut le Soleil.

## Repères en jeu

En Découverte, choisis **Beau froid**, assieds-toi de nuit et tourne le regard vers le nord. La Polaire reste à environ 43° au-dessus de l’horizon dans le massif. En accélérant le temps, regarde la Grande Ourse tourner autour du pôle. En juillet vers 2 h du matin, heure locale, le centre galactique se trouve bas vers le sud, parfois derrière les crêtes.

Le jeu calcule le [temps sidéral moyen](https://aa.usno.navy.mil/faq/GAST) avec l’heure UTC de la scène et la longitude de la caméra. Il applique la précession IAU 1976 puis convertit les directions en coordonnées locales. La luminosité, les couleurs et les poussières de la Voie lactée sont stylisées. Le plan galactique et son centre suivent la même rotation que le catalogue.

Ce rendu à l’œil nu néglige la réfraction, les mouvements propres, la nutation, l’aberration et la différence entre UTC et UT1. Les tests comparent quatre étoiles à Astropy, sans réfraction, le 14 janvier et le 14 juillet 2026.

## Lune

Le disque suit l’heure de la scène, y compris en position assise. Le calcul utilise
[les séries de Meeus](https://docs.rs/lunar-position/0.1.0/lunar_position/moon/index.html),
la position WGS84 de la caméra et la distance Terre-Lune. La lumière solaire
détermine le côté éclairé du disque. Le clair de lune varie avec la fraction
éclairée, la hauteur et la couverture nuageuse. Les ombres du relief utilisent
la même carte que le Soleil quand la qualité graphique le permet.

Pour comparer les nuits en Découverte, choisir **Beau froid** à 0 h UTC les 14 et
29 juillet 2026 depuis le versant nord du massif. La première nuit correspond
à la nouvelle lune. La seconde, la Lune presque pleine culmine au sud.
Le champ `moon` de `pyren3dSunInfo()` donne son azimut et sa hauteur apparente
en degrés ainsi que sa fraction éclairée entre 0 et 1.

La réfraction est approximative. Le passage du bord supérieur sur un horizon
dégagé sert de [référence aux tests de lever et de coucher](https://aa.usno.navy.mil/faq/RST_defs).
Les crêtes peuvent masquer la Lune bien plus longtemps. Pour que les phases
restent lisibles, le diamètre affiché passe progressivement de la taille réelle
sur l’horizon à 3,6 fois cette taille à 4° de hauteur. Les détails de surface
et l’intensité du clair de lune sont stylisés. Les éclipses ne sont pas simulées.

## Étoiles filantes

En Découverte, regarde une zone dégagée du ciel par nuit claire. Des météores
sporadiques apparaissent toute l’année. Les Perséides sont actives du 17 juillet
au 24 août avec un maximum autour de la nuit du 12 au 13 août. Les trajectoires
s’éloignent de la région de Persée, dont la hauteur varie au cours de la nuit.
Le calendrier et le déplacement du radiant sont approximés à partir du
[calendrier 2026 de l’International Meteor Organization](https://www.imo.net/files/meteor-shower/cal2026.pdf).

La fréquence est amplifiée pour les séances courtes. Chaque passage est simulé
et dure moins d’une seconde, même lorsque le temps de la scène est accéléré.
Les nuages et la brume masquent les traînées, le clair de lune les atténue.
La réduction des animations les désactive.
