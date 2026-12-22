#!/usr/bin/env bash
# Provision only an isolated Supabase CLI stack, never the linked project.
set -euo pipefail
cd "$(dirname "$0")/../.."
work=target/cretes-load
if [[ -e "$work" || -e target/aneto-load.json ]]; then
  echo 'An existing load fixture must be closed before starting another.' >&2
  exit 1
fi
command -v supabase >/dev/null
docker network create -o com.docker.network.bridge.host_binding_ipv4=127.0.0.1 cretes-load >/dev/null
mkdir -p "$work/supabase"
cat > "$work/supabase/config.jsonc" <<'JSON'
{
  "project_id": "cretes-load",
  "api": { "port": 57421 },
  "db": { "port": 57422, "shadow_port": 57420, "major_version": 17 }
}
JSON
cd "$work"
supabase start --network-id cretes-load \
  -x storage-api,imgproxy,mailpit,postgres-meta,studio,edge-runtime,logflare,vector,supavisor >/dev/null
supabase status -o json | node ../../scripts/aneto-load/prepare.mjs
