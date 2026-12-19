#!/usr/bin/env python3
"""Local solo trials on the La Rencluse approaches. No database or identity."""

import json
import math
import os
import re
import subprocess
import tempfile
import time
import uuid
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
WORKER = Path(os.environ.get("CARGO_TARGET_DIR", ROOT / "target")) / "debug/examples/adventure_verify"
ADDRESS = ("127.0.0.1", 4897)
HUT = "refuge:way/220270171"
ORIGINS = {"start:besurta-sentier", "parking:way/1530149422"}
SPEED = 3.25
MAX_TICKS = 7200  # Bound shared with the Rust worker.


def pace(value, allow_stop=False):
    if type(value) is not int or not (45 <= value <= 100 or (allow_stop and value == 0)):
        raise ValueError("Invalid intensity")
    return value


def new_journal(request, kind):
    start = request["from"]
    if not isinstance(start, str) or start not in ORIGINS:
        raise ValueError("Unsupported start")
    return {
        "attempt": kind + "-" + uuid.uuid4().hex,
        "start": 1782907200,
        "rules": 1,
        "terrain": "maladeta-4",
        "from": start,
        "to": HUT,
        "controls": [[0, pace(request["intensity"])]],
        "checks": [start, HUT],
    }


def verify(journal):
    output = subprocess.run(
        [str(WORKER)], input=json.dumps(journal), text=True, capture_output=True,
        cwd=ROOT, timeout=20, check=True,
    )
    proof = json.loads(output.stdout)
    row = proof["result"]
    if (proof["weather"] != "chaud" or proof["start"] != "fresh-v1"
            or proof["members"] != 1 or proof["ticks"] != row["seconds"]
            or row["from"] != journal["from"] or row["to"] != HUT
            or any(proof[k] != journal[k] for k in ("checks", "rules", "terrain"))):
        raise ValueError("Invalid worker response")
    return proof


def ghost(row):
    return {key: row[key] for key in ("id", "from", "to", "trace", "seconds", "metres", "ascent")}


def replay(request):
    if not isinstance(request, dict) or set(request) != {"from", "intensity"}:
        raise ValueError("Invalid controls")
    return ghost(verify(new_journal(request, "reference"))["result"])


def progress(row, tick):
    # Interpolate for display only. Rust is the sole source of arrival and time.
    trace = row["trace"]
    covered = total = 0.0
    position = trace[0][:2]
    for a, b in zip(trace, trace[1:]):
        length = math.hypot(b[0]-a[0], b[1]-a[1])
        total += length
        if tick >= a[2]:
            u = min(1.0, (tick-a[2]) / (b[2]-a[2]))
            position = [round(a[i] + u*(b[i]-a[i])) for i in (0, 1)]
            covered += u*length
    return {"xy": position, "metres": round(row["metres"] * covered / total)}


class Trial:
    def __init__(self, request, origin, clock):
        self.journal = new_journal(request, "trial")
        # A constant-effort projection gives us the current prefix of the
        # deterministic trajectory. It cannot itself produce an admission.
        self.projection = verify(self.journal)["result"]
        self.started = clock()
        self.origin = origin
        self.completed = False
        self.marker = {"metres": 0, "xy": self.projection["trace"][0][:2]}

    def snapshot(self, tick, include_route=False):
        at, intensity = self.journal["controls"][-1]
        if self.completed:
            return {"done": True, "ghost": ghost(self.projection)}
        # A change in the spacing of sampled points after a stop can shift
        # the interpolated distance slightly. Keep the display monotonic.
        marker = progress(self.projection, tick if intensity else at)
        if marker["metres"] > self.marker["metres"]:
            self.marker = marker
        result = {
            "done": False, "elapsed": tick, "intensity": intensity,
            **self.marker,
        }
        if include_route:
            result["route"] = [p[:2] for p in self.projection["trace"]]
            result["distance"] = round(self.projection["metres"])
        return result

    def update(self, tick, change, directory):
        if self.completed:
            return self.snapshot(tick)
        at, current = self.journal["controls"][-1]
        if current and tick >= self.projection["seconds"]:
            # Replay the final command log at the finish, independently of
            # the projection. No client time, position, result or identity.
            proof = verify(self.journal)
            if proof["result"] != self.projection:
                raise ValueError("Simulation changed during trial")
            path = directory / (self.journal["attempt"] + ".json")
            with path.open("x", encoding="utf-8") as out:
                json.dump({"journal": self.journal, "proof": proof}, out, separators=(",", ":"))
            self.completed = True
        elif tick >= MAX_TICKS:
            raise LookupError("Expired trial")
        elif change is not None and current != change:
            if tick <= at:
                raise ValueError("One command per simulated second")
            revised = {**self.journal, "controls": [*self.journal["controls"], [tick, change]]}
            # A stationary athlete cannot reach the finish. Keep the last
            # position until a new movement command replays the pause too.
            if change:
                self.projection = verify(revised)["result"]
            self.journal = revised
        return self.snapshot(tick)


class Trials:
    def __init__(self, directory, clock=time.monotonic):
        self.directory = directory
        self.clock = clock
        self.sessions = {}

    def handle(self, request, origin):
        if not isinstance(request, dict):
            raise ValueError("Invalid request")
        now = self.clock()
        self.sessions = {
            k: v for k, v in self.sessions.items()
            if now - v.started <= MAX_TICKS / SPEED + 60
        }
        op = request.get("op")
        if op == "start" and set(request) == {"op", "from", "intensity"}:
            if len(self.sessions) >= 8:
                raise ValueError("Too many active trials")
            trial = Trial(request, origin, self.clock)
            # This transient control key is never written to the replay journal.
            key = uuid.uuid4().hex
            self.sessions[key] = trial
            return {"key": key, **trial.snapshot(0, include_route=True)}
        if op not in ("read", "pace", "quit") or set(request) != (
            {"op", "key", "intensity"} if op == "pace" else {"op", "key"}
        ):
            raise ValueError("Invalid command")
        key = request["key"]
        trial = self.sessions.get(key) if isinstance(key, str) else None
        if not trial or trial.origin != origin:
            raise LookupError("Unknown trial")
        if op == "quit":
            del self.sessions[key]
            return {}
        change = pace(request["intensity"], allow_stop=True) if op == "pace" else None
        return trial.update(int((now-trial.started)*SPEED), change, self.directory)


class Handler(BaseHTTPRequestHandler):
    def allowed(self):
        origin = self.headers.get("Origin", "")
        return (
            self.path in ("/replay", "/trial")
            and self.headers.get("Host") == "127.0.0.1:" + str(self.server.server_port)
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
            request = json.loads(self.rfile.read(n))
            if self.path == "/replay":
                result = replay(request)
            else:
                result = self.server.trials.handle(request, self.headers["Origin"])
        except (ValueError, RecursionError):
            self.respond(400, {})
        except LookupError:
            self.respond(404, {})
        except (OSError, subprocess.SubprocessError):
            self.respond(503, {})
        else:
            self.respond(200, result)


if __name__ == "__main__":
    if not WORKER.is_file() or not (ROOT / "data/tiles/maladeta/index.json").is_file():
        raise SystemExit("Generate the Maladeta terrain and build the adventure_verify example first.")
    with HTTPServer(ADDRESS, Handler) as server:
        directory = Path(tempfile.mkdtemp(prefix="aventure-trials-"))
        server.trials = Trials(directory)
        print("Rejeu local disponible sur http://127.0.0.1:4897/replay", flush=True)
        print("Journaux privés des tentatives terminées dans", directory, flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
