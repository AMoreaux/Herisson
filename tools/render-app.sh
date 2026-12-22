#!/bin/sh
# Regenerate the web logo, app icons and iOS launch images.
# Run from the repository root with librsvg and ImageMagick installed.
set -eu
assets=crates/pyren3d-viewer/assets/app
logo=tools/brand/herisson-logo.png
# Keep the mountain scene above the wordmark in the 1254 px source.
emblem=864x864+195+52
magick "$logo" -crop "$emblem" +repage -resize 128x128 -strip "$assets/mark.png"
magick "$logo" -resize 768x768 -strip -quality 94 "$assets/logo.webp"
# Installed icons need an opaque background. Leave room for the OS corner mask.
for size in 180 192 512; do
  magick "$logo" -crop "$emblem" +repage -resize "$((size * 9 / 10))" \
    -background '#fffaf4' -gravity center -extent "${size}x$size" -alpha remove -alpha off \
    -strip "$assets/icon-$size.png"
done
# Match the portrait launch screen in index.html.
for size in 640x1136 750x1334 828x1792 1080x2340 1125x2436 1170x2532 1179x2556 1206x2622 1242x2208 1242x2688 1260x2736 1284x2778 1290x2796 1320x2868; do
  height=${size#*x}
  sed "s/width=\"390\" height=\"844\"/width=\"${size%x*}\" height=\"$height\"/" "$assets/dawn.svg" |
    rsvg-convert | magick png:- \( "$assets/logo.webp" -resize "$((height / 4))" \) \
      -gravity north -geometry "+0+$((height / 10))" -composite -strip -quality 91 "$assets/launch-$size.jpg"
done
