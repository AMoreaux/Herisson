#!/usr/bin/env bash
# This revision already reports workerVersion 171. Build the original
# simulation, catalogue and terrain together without patching the worker.
set -euo pipefail

cd "$(dirname "$0")/.."
commit=cf3f5f7988d0606b1f5dfab0168d250e150b578e
repo=${ANETO_171_REPO:-.}
if ! git -C "$repo" cat-file -e "$commit^{commit}" 2>/dev/null; then
  echo "Missing Aneto #171 sources. Run git fetch origin $commit" >&2
  exit 1
fi

target=${1:-}
case "$target" in
  "") set -- ;;
  aarch64-unknown-linux-musl)
    export CARGO_TARGET_AARCH64_UNKNOWN_LINUX_MUSL_LINKER=rust-lld
    set -- --target "$1" ;;
  *) echo "Usage: $0 [aarch64-unknown-linux-musl]" >&2; exit 1 ;;
esac
release="${target:+$target/}release"
mkdir -p "target/$release"
src=$(mktemp -d "$PWD/target/aneto-171.XXXXXXXX")
trap 'rm -rf "$src"' EXIT
git -C "$repo" archive "$commit" Cargo.toml Cargo.lock LICENSE crates server/race-ground.bin | tar -xf - -C "$src"

cargo build --manifest-path "$src/Cargo.toml" --target-dir target/aneto-171-build \
  --locked --release --bin aneto "$@"
cp "target/aneto-171-build/$release/aneto" "$src/aneto-171"
mv "$src/aneto-171" "target/$release/aneto-171"
