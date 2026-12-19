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
