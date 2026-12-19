#!/usr/bin/env bash
# Keep the original catalogue, terrain and simulation together. Only the
# response protocol and reporting of rejected commands differ from #140.
set -euo pipefail

cd "$(dirname "$0")/.."
commit=cdf1d1d038199c7750b6b1b51d3156ecd2d35f9e
repo=${ANETO_140_REPO:-.}
if ! git -C "$repo" cat-file -e "$commit^{commit}" 2>/dev/null; then
  echo "Missing Aneto #140 sources. Run git fetch origin $commit" >&2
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
src=$(mktemp -d "$PWD/target/aneto-140.XXXXXXXX")
trap 'rm -rf "$src"' EXIT
git -C "$repo" archive "$commit" Cargo.toml Cargo.lock LICENSE crates server/race-ground.bin | tar -xf - -C "$src"

# An error response has no running status, so the historical cache rejects it.
# Keep three lines of context on each side for GNU patch with zero fuzz.
patch -d "$src" -F 0 -p1 <<'PATCH'
--- a/crates/pyren3d-terrain/src/bin/aneto.rs
+++ b/crates/pyren3d-terrain/src/bin/aneto.rs
@@ -1069,6 +1069,9 @@
         for d in req.commands.into_iter().skip(self.commands.len()) {
             self.advance(d.at);
             self.error = self.decide(&d).err();
+            if let Some(error) = self.error {
+                return json!({"error":error,"errorIndex":self.commands.len()});
+            }
             self.commands.push(d);
         }
         self.advance(req.elapsed);
@@ -1264,13 +1267,15 @@
                     println!("null");
                     continue;
                 };
-                if req.briefing {
-                    println!("{}", briefing(route, &req.entry));
+                let mut result = if req.briefing {
+                    briefing(route, &req.entry)
                 } else if req.forecast {
-                    println!("{}", Runner::new(route, req.entry).forecast());
+                    Runner::new(route, req.entry).forecast()
                 } else {
-                    println!("{}", cache.answer(route, req));
-                }
+                    cache.answer(route, req)
+                };
+                result["workerVersion"] = json!(140);
+                println!("{}", result);
             }
             Err(_) => println!("null"),
         }
PATCH

cargo build --manifest-path "$src/Cargo.toml" --target-dir target/aneto-140-build \
  --locked --release --bin aneto "$@"
cp "target/aneto-140-build/$release/aneto" "$src/aneto-140"
mv "$src/aneto-140" "target/$release/aneto-140"
