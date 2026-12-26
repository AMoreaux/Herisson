#!/usr/bin/env python3
"""Ten private libpq sessions, three parties and one physical disconnection.

Always create a private Unix socket and a disposable PostgreSQL cluster.
Do not read project credentials or connect to a configured database.
"""

import argparse
import ctypes as ct
import ctypes.util
import json
import math
import os
import shlex
import shutil
import subprocess
import tempfile
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from pathlib import Path

from adventure_migrations import migrations


PERIOD = 0.4
CUT = 15  # six seconds, in wall-clock time
GROUPS = (range(1, 5), range(5, 9), range(9, 11))
# Start outside each final gate. The tracks are synthetic SQL fixtures.
ROUTES = {
    1: (3330, 3415, -3205, "sommet:node/4252339778", "thanks"),
    5: (1959, 2072, -1507, "sommet:node/623866300", "slow"),
    9: (1100, 1200, 400, None, "help"),
}
BOOTSTRAP = """
create role anon;
create role authenticated;
create schema auth;
create table auth.users(id uuid primary key, email text, email_confirmed_at timestamptz, is_anonymous boolean default false);
create table auth.identities(user_id uuid, provider text);
create function auth.uid() returns uuid language sql as
  'select current_setting(''request.jwt.claim.sub'',true)::uuid';
create schema realtime;
create function realtime.topic() returns text language sql as 'select null::text';
create table realtime.messages(extension text, topic text);
insert into auth.users select ('10000000-0000-0000-0000-'||lpad(i::text,12,'0'))::uuid
    from generate_series(1,11) i;
insert into auth.identities select id,'custom:coros' from auth.users;
"""


def check(value, context):
    if not value:
        raise RuntimeError(context)


def load_libpq():
    library = ctypes.util.find_library("pq")
    if not library and shutil.which("pg_config"):
        folder = Path(subprocess.check_output(["pg_config", "--libdir"], text=True).strip())
        library = next((str(folder / n) for n in ("libpq.so", "libpq.dylib") if (folder / n).is_file()), None)
    check(library, "libpq not found. Put pg_config on PATH.")
    lib = ct.CDLL(library)
    ptr, text, integer = ct.c_void_p, ct.c_char_p, ct.c_int
    for name, result, args in (
        ("PQconnectdb", ptr, [text]),
        ("PQstatus", integer, [ptr]),
        ("PQexec", ptr, [ptr, text]),
        ("PQresultStatus", integer, [ptr]),
        ("PQresultErrorField", text, [ptr, integer]),
        ("PQgetvalue", text, [ptr, integer, integer]),
        ("PQntuples", integer, [ptr]),
        ("PQerrorMessage", text, [ptr]),
        ("PQclear", None, [ptr]),
        ("PQfinish", None, [ptr]),
    ):
        fn = getattr(lib, name)
        fn.restype = result
        fn.argtypes = args
    return lib


class Connection:
    """Single-threaded libpq handle. Queries contain only synthetic constants."""

    def __init__(self, lib):
        self.lib = lib
        self.handle = lib.PQconnectdb(b"connect_timeout=3")
        if not self.handle or lib.PQstatus(self.handle) != 0:
            self.close()
            raise RuntimeError("Unable to reach the temporary cluster")

    def query(self, sql, expect_denied=False):
        lib = self.lib
        result = lib.PQexec(self.handle, sql.encode())
        try:
            if result and expect_denied:
                # PG_DIAG_SQLSTATE. A syntax error is not an access denial.
                check(lib.PQresultErrorField(result, ord("C")) == b"42501", "Expected SQLSTATE 42501")
                return None
            if not result or lib.PQresultStatus(result) not in (1, 2):
                raise RuntimeError(lib.PQerrorMessage(self.handle).decode())
            if lib.PQntuples(result):
                return lib.PQgetvalue(result, 0, 0).decode()
        finally:
            if result:
                lib.PQclear(result)

    def close(self):
        if self.handle:
            self.lib.PQfinish(self.handle)
            self.handle = None


@contextmanager
def cluster():
    for key in list(os.environ):
        if key.startswith("PG"):
            del os.environ[key]
    with tempfile.TemporaryDirectory(prefix="party.") as folder:
        db = str(Path(folder) / "db")
        os.environ.update(PGHOST=folder, PGUSER="test_admin", PGDATABASE="postgres")
        subprocess.run(["initdb", "-D", db, "-U", "test_admin", "--auth-local=trust",
                        "--auth-host=reject", "--no-locale", "-E", "UTF8"],
                       stdout=subprocess.DEVNULL, check=True)
        ctl = ["pg_ctl", "-D", db, "-w"]
        options = "-h '' -k " + shlex.quote(folder)
        subprocess.run([*ctl, "-o", options, "-l", str(Path(folder) / "server.log"), "start"],
                       stdout=subprocess.DEVNULL, check=True)
        try:
            lib = load_libpq()
            admin = Connection(lib)
            try:
                check(admin.query("show listen_addresses") == "", "TCP must be disabled")
                admin.query(BOOTSTRAP)
                for path in migrations():
                    admin.query(path.read_text(encoding="utf-8"))
                yield lib, admin
            finally:
                admin.close()
        finally:
            subprocess.run([*ctl, "-m", "fast", "stop"], stdout=subprocess.DEVNULL, check=True)


def uid(number, namespace):
    # Distinct and deterministic account, character, seat and save IDs.
    return f"{namespace}0000000-0000-0000-0000-{number:012}"


class Client:
    def __init__(self, lib, number):
        self.number = number
        self.owner, self.avatar, self.session, save = (uid(number, n) for n in range(1, 5))
        self.group = next((g for g in GROUPS if number in g), range(11, 12))
        self.members = [uid(i, 2) for i in self.group]
        self.leader = number == self.group.start
        self.gestures = set()
        self.db = Connection(lib)
        self.identify()
        gear = [("baudrier", "worn"), ("petzl-gully-45-panne", "hand"),
                ("petzl-irvis-leverlock-fil", "worn"), ("frontale-compacte", "worn")]
        if self.leader:
            gear.append(("corde-30", "bag"))
        stock = {item: {"slot": slot, "carried": 1, "total": 1, "charge": 3600} for item, slot in gear}
        payload = json.dumps({
            "avatar": {"id": self.avatar}, "simulation": {"secret": "private-probe"},
            "runner": {}, "pack": {"light": 2, "stock": stock, "busy": 0},
            "journey": {"padding": "x" * 65536},
        })
        result = self.db.query(
            f"select public.adventure_sync('{self.owner}',0,'{save}',gen_random_uuid(),'{payload}')"
        )
        check(json.loads(result)["revision"] == 1, "Save rejected")
        self.seat = self.renew()

    def identify(self):
        self.pid = self.db.query(
            f"set request.jwt.claim.sub='{self.owner}'; set role authenticated;"
            "set statement_timeout='2s'; select pg_backend_pid()"
        )

    def renew(self):
        return int(self.db.query(
            f"select public.adventure_seat('{self.owner}','{self.avatar}','{self.session}')"
        ))

    def privacy(self):
        for table in ("saves", "seats", "party_members", "party_summits", "party_offers"):
            self.db.query(f"select count(*) from public.adventure_{table}", expect_denied=True)
        peer = self.number % 10 + 1
        self.db.query(
            f"select public.adventure_party('{uid(peer,3)}','{uid(peer,2)}','{{}}')", expect_denied=True
        )
        self.db.query(f"select public.adventure_sync('{uid(peer,1)}')", expect_denied=True)

    def send(self, op="ping", distance=0, **extra):
        origin, goal, y, summit, _ = ROUTES[self.group.start]
        x = min(goal, origin + distance) + self.number - self.group.start
        step = {
            "x": x, "y": y, "speed": 2.5 if x < goal else 0,
            "harness": True, "rope": int(self.leader),
            "summit": summit if abs(goal - x) <= 24 else None,
            "gate": {"minimum": 1, "reason": None},
        }
        action = {"op": op, **extra}
        sql = (f"select public.adventure_party('{self.session}','{self.avatar}',"
               f"'{json.dumps(step)}','{json.dumps(action)}')")
        started = time.monotonic()
        raw = self.db.query(sql)
        elapsed_ms = (time.monotonic() - started) * 1000
        check(not any(k in raw for k in ('"pack"', '"journey"', '"simulation"', "private-probe")),
              "Private fields in a response")
        return json.loads(raw), elapsed_ms

    def run(self, start, steady, total):
        rows = []
        _, _, _, _, gesture = ROUTES[self.group.start]
        # Do not compress two 7 m moves into the same server instant
        # when a CI runner wakes late. Keep the 400 ms target otherwise.
        last_response = 0.
        for tick in range(total):
            time.sleep(max(0, max(start + tick * PERIOD, last_response + 0.06) - time.monotonic()))
            if self.number == 1:
                if tick == steady:
                    self.db.close()
                if steady <= tick < steady + CUT:
                    continue
                if tick == steady + CUT:
                    old = self.pid
                    self.db = Connection(self.db.lib)
                    self.identify()
                    check(old != self.pid and self.renew() == self.seat, "Seat not recovered")
            if tick > 0 and tick % 40 == 0:
                check(self.renew() == self.seat, "Seat renewal failed")
            kwargs = {"op": "gesture", "gesture": gesture} if self.leader and tick == 4 else {}
            response, ms = self.send(distance=tick * (7 if steady == 20 else 1), **kwargs)
            last_response = time.monotonic()
            check(response["self"] == self.avatar, "Wrong recipient")
            check([m["id"] for m in response["members"]] == self.members, "Roster mismatch")
            for member in response["members"]:
                if member["gesture"]:
                    self.gestures.add(member["gesture"])
            if tick < steady or self.group.start != 1:
                check(response["confirmed"] and not response["paused"], "Unexpected interruption")
            rows.append((tick, ms, response["paused"], response["receipt"]))
        check(self.gestures == {gesture}, "Missing or leaked group gesture")
        check(response["confirmed"], "Group did not recover")
        return rows


def summary(label, rows):
    values = sorted(r[1] for r in rows)

    def percentile(q):
        return round(values[math.ceil(q * len(values)) - 1], 3)

    print(label, json.dumps({"requests": len(values), "p50_ms": percentile(.5),
                             "p95_ms": percentile(.95), "p99_ms": percentile(.99),
                             "max_ms": percentile(1), "over_400_ms": sum(v > 400 for v in values)}))


def benchmark(lib, admin, short):
    players = {}
    try:
        for i in range(1, 12):
            players[i] = Client(lib, i)
        check(players[11].seat == -1, "Eleventh client was admitted")
        players.pop(11).db.close()
        check(len({c.pid for c in players.values()}) == 10, "Expected ten sessions")
        check({c.seat for c in players.values()} == set(range(10)), "Missing seat")
        for client in players.values():
            client.privacy()
            if not client.leader:
                nonce = str(uuid.uuid4())
                players[client.group.start].send("invite", target=client.avatar, nonce=nonce)
                client.send("accept", nonce=nonce)
        for client in players.values():
            client.send("tie")
        print("10 sessions, 4/4/2, eleventh seat denied, 70 access denials verified", flush=True)
        steady = 20 if short else 150
        total = steady + CUT + (5 if short else 15)
        with ThreadPoolExecutor(max_workers=10) as pool:
            start = time.monotonic() + 0.25
            runs = [pool.submit(c.run, start, steady, total) for c in players.values()]
            results = [r.result() for r in runs]
        rows = [r for result in results for r in result]
        check(len(rows) == total * 10 - CUT, "Missing response")
        for follower in results[1:4]:
            check(any(r[2] for r in follower[steady:steady + CUT]), "Cut not observed")
            check(follower[-1][3] and follower[-1][3] == results[0][-1][3]
                  and follower[-1][3] != follower[steady - 1][3], "No fresh collective receipt after the cut")
        for group in GROUPS[:2]:
            receipts = {results[i-1][steady-1][3] for i in group}
            check(len(receipts) == 1 and None not in receipts, "Missing collective receipt")
        summary("steady", [r for r in rows if r[0] < steady])
        summary("including reconnect", rows)
        print("Isolated group gestures, 6 s disconnect, same seat and collective validation OK")
        check(admin.query("select deadlocks from pg_stat_database where datname=current_database()") == "0",
              "Deadlock")
    finally:
        for client in players.values():
            client.db.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--short", action="store_true", help="8 seconds steady instead of 60")
    options = parser.parse_args()
    with cluster() as (library, admin):
        benchmark(library, admin, options.short)
