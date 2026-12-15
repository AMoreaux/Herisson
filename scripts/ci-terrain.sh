#!/usr/bin/env bash
# Run in a clean CI workspace. The cache stores the finished quadtree.
set -euo pipefail
cd "$(dirname "$0")/.."
dem=Copernicus_DSM_COG_10_N42_00_E000_00_DEM
mkdir -p data/cache
curl --fail --silent --show-error --location --retry 4 --max-time 180 \
  "https://copernicus-dem-30m.s3.eu-central-1.amazonaws.com/$dem/$dem.tif" \
  -o "data/cache/$dem.tif"
echo "5eaed2f61e759d502b945e1f01a130eb88dd4d047ffa1d44dac6f49c0fc00c8f  data/cache/$dem.tif" | sha256sum -c -
cargo run --locked --release -p pyren3d-dem -- tile --input "data/cache/$dem.tif" --output data/tiles/maladeta
bash scripts/fetch-mdt05.sh --tile
