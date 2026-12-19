#!/usr/bin/env python3
"""Exercise the real loopback handler and Rust worker with a server-owned clock."""

import http.client
import json
import runpy
import sys
import threading
from http.server import HTTPServer
from pathlib import Path

replay = runpy.run_path(str(Path(__file__).with_name("adventure-replay-server.py")))
origin = "http://127.0.0.1:8080"
directory = Path(sys.argv[1])
clock = 0


class QuietHandler(replay["Handler"]):
    def log_message(self, *_):
        pass


def send(data, status=200, site=origin):
    conn = http.client.HTTPConnection(*server.server_address, timeout=30)
    try:
        conn.request("POST", "/trial", json.dumps(data), {"Content-Type": "application/json", "Origin": site})
        response = conn.getresponse()
        assert response.status == status, (response.status, data["op"])
        return json.loads(response.read())
    finally:
        conn.close()


def run(departure, label):
    global clock
    start = {"op": "start", "from": departure, "intensity": 65}
    for extra in ({"from": "other"}, {"start": 10}, {"terrain": "fake"}, {"rules": 2},
                  {"intensity": True}, {"name": "runner"}, {"weather": "fake"}):
        send({**start, **extra}, 400)
    send(start, 403, site="https://example.invalid")
    now = send(start)
    key = now["key"]
    assert now["elapsed"] == 0 and not now["done"] and now["xy"] == now["route"][0]
    assert "ghost" not in now and "proof" not in now
    read = {"op": "read", "key": key}
    pace = {"op": "pace", "key": key, "intensity": 0}
    send(pace, 400)  # Cannot rewrite the initial command.
    send(read, 404, site="http://localhost:9000")
    send({**read, "key": "other"}, 404)
    for extra in ({"elapsed": 9000}, {"result": {}}, {"tick": 100}, {"seconds": 1},
                  {"trace": []}, {"at": 50}, {"op": "finish"}, {"from": "other"}):
        send({**pace, **extra}, 400)
    # The clock double exists only here. No HTTP route allows advancing time.
    clock += 90.1 / 3.25
    stopped = send(pace)
    assert stopped["elapsed"] == 90 and stopped["intensity"] == 0 and stopped["metres"] > 0
    clock += 15 / 3.25
    assert send(read)["xy"] == stopped["xy"]
    resumed = send({**pace, "intensity": 70})
    assert resumed["elapsed"] == 105 and resumed["intensity"] == 70
    assert resumed["metres"] >= stopped["metres"]
    clock += 3
    assert send(read)["metres"] > stopped["metres"]
    assert len(list(directory.glob("trial-*.json"))) == 0
    clock += 1200
    result = send(read)
    assert result["done"] and result["ghost"]["from"] == departure
    assert result == send({**pace, "intensity": 90}) == send(read)
    [receipt] = directory.glob("trial-*.json")
    assert key not in receipt.read_text()
    record = json.loads(receipt.read_text())
    assert record["journal"]["controls"] == [[0, 65], [90, 0], [105, 70]]
    assert record["journal"]["attempt"].startswith("trial-")
    assert record["proof"]["result"]["id"] == result["ghost"]["id"]
    assert record["proof"]["ticks"] == result["ghost"]["seconds"] < 1200 * 3.25
    assert record["proof"]["result"]["trace"] == result["ghost"]["trace"]
    receipt.rename(directory / (label + ".json"))
    send({"op": "quit", "key": key})
    send(read, 404)
    abandoned = send(start)
    send({"op": "quit", "key": abandoned["key"]})
    clock += 1300
    send({"op": "read", "key": abandoned["key"]}, 404)
    assert not list(directory.glob("trial-*.json"))


with HTTPServer(("127.0.0.1", 0), QuietHandler) as server:
    server.trials = replay["Trials"](directory, clock=lambda: clock)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        run("parking:way/1530149422", "parking")
        run("start:besurta-sentier", "advanced")
    finally:
        server.shutdown()
        thread.join()
