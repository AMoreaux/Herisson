#!/usr/bin/env bash
# ESA WorldCover v200 and the two Meta/WRI v6 tiles intersecting Maladeta.
set -euo pipefail
cd "$(dirname "$0")/../.."
mkdir -p data/hd
cd data/hd
download() {
  local url="$1" file="$2"
  if [[ ! -f "$file" ]]; then
    curl -fsSL --retry 3 "$url" -o "$file.part"
    mv "$file.part" "$file"
  fi
}
download https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/ESA_WorldCover_10m_2021_v200_N42E000_Map.tif worldcover.tif
base=https://dataforgood-fb-data.s3.amazonaws.com/forests/v1/alsgedi_global_v6_float
for key in 120222200 120222201; do
  download "$base/chm/$key.tif" "$key.tif"
  download "$base/msk/$key.tif.msk" "$key.tif.msk"
done
sha256sum -c - <<'HASHES'
a874b1aa68a6fe196436c594cc7d304e7d9c6b8cdbf24518f89e831f3a065e77  120222200.tif
4b29fa14802ee4a93c222b1f46cc87db30a64308c7fb979d77561ab5f469ea4d  120222200.tif.msk
c2ae260f933d8c406ea74a9b22a69f7f0c9f014f803a834d2797009c94fa504f  120222201.tif
1e30faa55c6c1085d47b7ceb2b7473e06f2a37b8b759244638ff07b0829d487d  120222201.tif.msk
6f00549b7d0a3df766ca2366b30b98bd2cf3ece726da01aea4ad42143abe9016  worldcover.tif
HASHES
