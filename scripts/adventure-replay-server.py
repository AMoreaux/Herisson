#!/usr/bin/env python3
"""Loopback-only replay of the V1 starting segment, with no account access."""

import json
import os
import re
import subprocess
import uuid
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
WORKER = Path(os.environ.get("CARGO_TARGET_DIR", ROOT / "target")) / "debug/examples/adventure_verify"
ADDRESS = ("127.0.0.1", 4897)
HUT = "refuge:way/220270171"
ORIGINS = {"start:besurta-sentier", "parking:way/1530149422"}


def replay(request):
    if not isinstance(request, dict) or set(request) != {"from", "intensity"}:
        raise ValueError("Invalid controls")
    start = request["from"]
    intensity = request["intensity"]
    if not isinstance(start, str) or start not in ORIGINS or type(intensity) is not int or not 45 <= intensity <= 100:
        raise ValueError("Unsupported reference")
    # The reference time and rules are owned here. This process cannot mint
    # a public attempt or submit a score on behalf of the local athlete.
    journal = {
        "attempt": "reference-" + str(uuid.uuid4()),
        "start": 1782907200,
        "rules": 1,
        "terrain": "maladeta-4",
        "from": start,
        "to": HUT,
        "controls": [[0, intensity]],
        "checks": [start, HUT],
    }
    output = subprocess.run(
        [str(WORKER)], input=json.dumps(journal), text=True, capture_output=True,
        cwd=ROOT, timeout=20, check=True,
    )
    row = json.loads(output.stdout)["result"]
    return {key: row[key] for key in ("id", "from", "to", "trace", "seconds", "metres", "ascent")}


class Handler(BaseHTTPRequestHandler):
    def allowed(self):
        origin = self.headers.get("Origin", "")
        return (
            self.path == "/replay"
            and self.headers.get("Host") == "127.0.0.1:4897"
            and re.fullmatch(r"http://(?:localhost|127\.0\.0\.1)(?::[0-9]{1,5})?", origin)
        )

    def respond(self, code, payload):
        data = json.dumps(payload).encode()
        self.send_response(code)
        if self.allowed():
            self.send_header("Access-Control-Allow-Origin", self.headers["Origin"])
            self.send_header("Access-Control-Allow-Methods", "POST")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
            self.send_header("Vary", "Origin")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_OPTIONS(self):
        self.respond(200 if self.allowed() else 403, {})

    def do_POST(self):
        if not self.allowed() or self.headers.get_content_type() != "application/json":
            self.respond(403, {})
            return
        try:
            n = int(self.headers.get("Content-Length", 0))
            if not 0 < n <= 512:
                raise ValueError("Invalid size")
            result = replay(json.loads(self.rfile.read(n)))
        except (ValueError, RecursionError):
            self.respond(400, {})
        except (OSError, subprocess.SubprocessError):
            self.respond(503, {})
        else:
            self.respond(200, result)


if __name__ == "__main__":
    if not WORKER.is_file() or not (ROOT / "data/tiles/maladeta/index.json").is_file():
        raise SystemExit("Generate the Maladeta terrain and build the adventure_verify example first.")
    with HTTPServer(ADDRESS, Handler) as server:
        print("Rejeu local disponible sur http://127.0.0.1:4897/replay", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
