#!/bin/sh
# Regenerate iOS launch images and app icons from the two original vectors.
# Run from the repository root with librsvg and ImageMagick installed.
set -eu
cd crates/pyren3d-viewer/assets/app
for size in 180 192 512; do
  rsvg-convert -w "$size" -h "$size" mark.svg -o "icon-$size.png"
done
for size in 640x1136 750x1334 828x1792 1080x2340 1125x2436 1170x2532 1179x2556 1206x2622 1242x2208 1242x2688 1260x2736 1284x2778 1290x2796 1320x2868; do
  sed "s/width=\"390\" height=\"844\"/width=\"${size%x*}\" height=\"${size#*x}\"/" dawn.svg |
    rsvg-convert | magick png:- -strip -quality 91 "launch-$size.jpg"
done
