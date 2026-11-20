"""
Drives the latest entegris-bridge against in-process mock NCS gateways and writes into the isolated local
Postgres + local trace store the portal reads. Injects outages, duplicates, out-of-order data, bus damage,
missing headers and a database outage, and records what the bridge did for each.

Usage: python -I bridge_harness.py <scratch dir> [<bridge checkout>]
The bridge checkout defaults to <scratch dir>/bridge-latest. See ../README.md.
"""

import importlib.util
import json
import os
import shutil
import socket
import sys
import threading
import time
from dataclasses import asdict

S = sys.argv[1]
BRIDGE = os.path.abspath(sys.argv[2]) if len(sys.argv) > 2 else os.path.join(S, "bridge-latest")
sys.path.insert(0, os.path.join(BRIDGE, "py"))

import pandas as pd  # noqa: E402
import pg8000.dbapi  # noqa: E402

import file_writer  # noqa: E402
from extract import SAVE_CAPTURE, Options, extract_pump  # noqa: E402
from file_writer import local_writer  # noqa: E402
from postgres_writer import PostgresDBWriter  # noqa: E402
from profile_decode import TRACE_COLUMNS, TIME_TITLE, scaled_value  # noqa: E402
from pump_config import PumpAddress, PumpConfig  # noqa: E402
from writer_base import StorageWriter, Writer  # noqa: E402

STORE = os.path.join(S, "store")
OUT = os.path.join(S, "bridge-out")
RESULTS = os.path.join(S, "results")
PG = dict(user="postgres", host="127.0.0.1", port=55439, database="skywater_test")
PERIOD_S = 20
T0 = 1_778_000_000          # true time of each pump's first cycle (2026-05-05)


# ------------------------------------------------------------------ portal-side storage writer
class PortalLocalStore(StorageWriter):
    """Stand-in for the blob/bucket writer: puts the CSV in the portal's local store, returns its local:/// URI."""
    def write_obj(self, path, data: pd.DataFrame):
        full = os.path.join(STORE, path + ".csv")
        os.makedirs(os.path.dirname(full), exist_ok=True)
        data.to_csv(full, index=False, lineterminator="\n")
        return f"local:///{path}.csv"


class Switch:
    """Lets a test take the database away from the bridge mid-run."""
    down = False


def connect():
    if Switch.down:
        raise OSError("simulated database outage")
    return pg8000.dbapi.connect(**PG)


# ------------------------------------------------------------------ controllable mock pumps
class MockPump:
    def __init__(self, serial, port, first_cycle, clock_offset_s, variant):
        spec = importlib.util.spec_from_file_location(f"mock_{serial}", os.path.join(BRIDGE, "mock", "mock_ncs.py"))
        m = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(m)
        m.print = lambda *a, **k: None
        for cmd in m.SERIAL_REPLIES:
            fmt, values = m.PUMP_REPLIES[cmd]
            m.PUMP_REPLIES[cmd] = (fmt, tuple(serial.encode() if v == m.PUMP_SERIAL else v for v in values))
        self.m, self.serial, self.port = m, serial, port
        self.first_cycle, self.offset, self.variant = first_cycle, clock_offset_s, variant
        self.reset_base = None      # (cycle, true time) after a counter reset
        self.truth = {}             # cycle -> (pump-clock time, list of trace sample lists)
        m.held_profile = self.held_profile
        self.sock = None
        self.set_cycle(first_cycle)

    def true_time(self, cycle):
        if self.reset_base is not None:
            base_cycle, base_time = self.reset_base
            return base_time + (cycle - base_cycle) * PERIOD_S
        return T0 + (cycle - self.first_cycle) * PERIOD_S

    def blocks(self, cycle):
        m = self.m
        b = [list(x) for x in m.PROFILE_BLOCKS]
        # make every cycle and pump distinct, so a cross-wired CSV can't pass the comparison
        b[1] = [m.PROFILE_BLOCKS[1][0], ("run", 485 + self.variant * 7 + (cycle + self.epoch()) % 41, 1544)]
        b[3] = [("run", (cycle * 3 + self.variant) % 97, 1000), ("delta", 0, [-1] * 670), ("run", 670, 473)]
        return b

    def epoch(self):
        return 0 if self.reset_base is None else 13

    def held_profile(self, cycle):
        m = self.m
        if not (self.newest - m.PROFILE_RETENTION < cycle <= self.newest):
            return None
        pump_time = int(self.true_time(cycle) + self.offset)
        blocks = self.blocks(cycle)
        words = [m.blocks_to_words(x) for x in blocks]
        self.truth[(cycle, pump_time)] = [m.blocks_to_samples(x) for x in blocks]
        info = (0x0101, 5, pump_time, m.PROFILE_START, 721, 1576, 1943, 1922, m.PROFILE_SAMPLES,
                *[len(w) for w in words])
        return cycle, info, words

    def set_cycle(self, cycle):
        m = self.m
        self.newest = cycle
        t = int(self.true_time(cycle) + self.offset)
        rt = list(m.RT_COMMON)
        rt[2] = rt[20] = cycle
        for cmd in (100, 110):
            fmt, values = m.PUMP_REPLIES[cmd]
            m.PUMP_REPLIES[cmd] = (fmt, tuple(rt) + tuple(values[len(rt):]))
        fmt, values = m.PUMP_REPLIES[167]
        m.PUMP_REPLIES[167] = (fmt, (cycle,) + tuple(values[1:]))
        m.SVIDS[1056] = ("L", cycle)
        m.SVIDS[1058] = ("L", cycle)
        m.SVIDS[1071] = ("L", t)
        d = list(m.DISPENSE_INFO)
        d[2], d[4] = cycle, t
        m.DISPENSE_INFO = tuple(d)

    def advance(self, n=1):
        self.set_cycle(self.newest + n)

    def before_read(self):
        self.m.SVIDS[1025] = ("L", int(time.time() + self.offset))   # the pump's clock

    def start(self):
        self.mock = self.m.Mock()
        self.sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        self.sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        self.sock.bind(("127.0.0.1", self.port))
        self.sock.listen(5)
        sock = self.sock

        def loop():
            while True:
                try:
                    conn, _ = sock.accept()
                except OSError:
                    return
                with conn:
                    conn.settimeout(10)
                    try:
                        pkt = conn.recv(4096)
                        if pkt:
                            conn.sendall(self.mock.handle(pkt))
                    except OSError:
                        pass
        threading.Thread(target=loop, daemon=True).start()

    def stop(self):
        self.sock.close()
        self.sock = None


PUMPS = [
    # P1 and P2 are a coupled pair: same true dispense moments, P2's clock runs 37 s fast
    MockPump("SIM-P1", 47011, 5000, 0, 1),
    MockPump("SIM-P2", 47012, 5000, 37, 2),
    MockPump("SIM-P3", 47013, 9000, -125, 3),
]
CONFIG = {p.serial: PumpConfig(PumpAddress(2, "127.0.0.1", p.port, 8), 30, p.serial) for p in PUMPS}


# ------------------------------------------------------------------ run helpers
db_writer = None


def writers():
    return [local_writer(OUT), Writer(db_writer, PortalLocalStore())]


log = []


def run(label, pumps):
    for p in pumps:
        p.before_read()
    run_time = time.strftime("%Y%m%d_%H%M%S") + f"_{len(log):02d}"
    options = Options(OUT, SAVE_CAPTURE, run_time, writers())
    results = [extract_pump(CONFIG[p.serial], options) for p in pumps]
    run_dir = file_writer.run_dir(OUT, run_time)
    os.makedirs(run_dir, exist_ok=True)
    file_writer.write_json(os.path.join(run_dir, "run.json"),
                           {"run_time": run_time, "pumps": [asdict(r) for r in results]})
    entry = {"label": label, "run_time": run_time, "run_json": os.path.join(run_dir, "run.json"),
             "pumps": {r.serial or r.address: {"error": r.error,
                                               "cycles": [(c.cycle, c.state) for c in r.cycles]} for r in results}}
    log.append(entry)
    return entry


def db(sql, *args):
    conn = pg8000.dbapi.connect(**PG)
    cur = conn.cursor()
    cur.execute(sql, args)
    rows = cur.fetchall() if cur.description else None
    conn.commit()
    conn.close()
    return rows


def dispense_rows(serial):
    return db("select d.cycle_number, extract(epoch from d.triggered_at)::bigint, d.blank_traces, d.reconstructed, "
              "d.header_available, d.problems, d.cycles_behind, d.trace_object_uri "
              "from dispense d join pump p using (pump_id) where p.serial_number = %s order by cycle_number", serial)


def header_fields(serial):
    return {r[0]: r[1:] for r in db(
        "select cycle_number, header_available, recipe_number, confirmation_pct, dispense_volume_measured_ml "
        "from dispense d join pump p using (pump_id) where p.serial_number = %s", serial)}


def retries(serial, cycle):
    return db("select retries from dispense d join pump p using (pump_id) "
              "where p.serial_number = %s and cycle_number = %s", serial, cycle)[0][0]


checks = []


def check(cid, fc, condition, expected, observed, handled, flagged=None, note=None):
    checks.append(dict(id=cid, fc=fc, condition=condition, expected=expected, observed=observed,
                       handled=bool(handled), flagged=flagged, note=note))
    print(f"[{'PASS' if handled else 'FAIL'}] {cid} {condition}: {observed}")


def forget(serial):
    """The bridge's local memory of what it collected, as after a move to a new host."""
    path = file_writer.collected_path(OUT, serial)
    if os.path.exists(path):
        os.remove(path)


# ------------------------------------------------------------------ scenarios
def main():
    global db_writer
    shutil.rmtree(OUT, ignore_errors=True)
    os.makedirs(RESULTS, exist_ok=True)
    for p in PUMPS:
        p.start()
    db_writer = PostgresDBWriter(connect)
    p1, p2, p3 = PUMPS

    # B1 normal collection, newest held cycle first (inherently out of order arrival)
    r = run("initial collection", PUMPS)
    for p in PUMPS:
        got = [row[0] for row in dispense_rows(p.serial)]
        check(f"B1-{p.serial}", "FC4", "initial collection (3 held cycles, collected newest first)",
              [p.newest - 2, p.newest - 1, p.newest], got, got == [p.newest - 2, p.newest - 1, p.newest])

    # B2 normal advance
    for p in PUMPS:
        p.advance()
    run("advance 1", PUMPS)
    for p in PUMPS:
        got = [row[0] for row in dispense_rows(p.serial)]
        check(f"B2-{p.serial}", "FC4", "next cycle collected, held cycles not re-pulled",
              4, len(got), len(got) == 4 and got[-1] == p.newest)

    # D1 duplicate collection (same cycles offered again)
    before = {p.serial: dispense_rows(p.serial) for p in PUMPS}
    e = run("duplicate, unchanged pumps", PUMPS)
    skipped = all(s == "already collected" for v in e["pumps"].values() for _, s in v["cycles"])
    after = {p.serial: dispense_rows(p.serial) for p in PUMPS}
    check("D1", "FC4", "duplicate records offered again (bridge memory intact)",
          "skipped, rows unchanged", f"skipped={skipped}, rows unchanged={before == after}", skipped and before == after,
          flagged="bridge console/run.json: 'already collected'")

    # D2 duplicate collection after the bridge loses its local memory (restart on a new host)
    header_before = {p.serial: header_fields(p.serial) for p in PUMPS}
    for p in PUMPS:
        forget(p.serial)
    run("duplicate, bridge memory lost", PUMPS)
    after2 = {p.serial: dispense_rows(p.serial) for p in PUMPS}
    lost_header = {s: [c for c, h in header_before[s].items() if h[0] and not header_fields(s)[c][0]] for s in before}
    same_samples = all([row[:2] for row in before[s]] == [row[:2] for row in after2[s]] for s in before)
    n_lost = sum(len(v) for v in lost_header.values())
    check("D2", "FC4", "identical duplicates re-sent after bridge memory loss", "one row per cycle, same values",
          f"row counts {[len(v) for v in after2.values()]}; identity/time unchanged={same_samples}; "
          f"{n_lost} dispenses lost recipe/confirmation/volume/ready-pressure fields (set to NULL): {lost_header}",
          same_samples and n_lost == 0, flagged="none: upsert overwrites with the poorer copy")

    # O1 NCS outage shorter than the pump's 3-cycle buffer: 2 dispenses happen while unreachable
    p1.stop()
    p1.advance(2)
    e = run("P1 NCS outage", [p1])
    err = e["pumps"]["127.0.0.1:47011:COM8 addr 2" if False else list(e["pumps"].keys())[0]]["error"]
    run_json = json.load(open(e["run_json"]))
    logged = run_json["pumps"][0]["error"] is not None
    check("O1a", "FC4", "NCS outage reported and logged with time and source", "error in run.json with address",
          f"error={err!r}; run.json time={run_json['run_time']}; address={run_json['pumps'][0]['address']}", logged,
          flagged="bridge run.json + console only; nothing reaches the portal")
    p1.start()
    have = {row[0] for row in dispense_rows(p1.serial)}
    run("P1 reconnected", [p1])
    now = {row[0] for row in dispense_rows(p1.serial)}
    missed = {p1.newest - 1, p1.newest}
    check("O1b", "FC4", "buffered dispenses backfilled after short outage (2 missed <= 3 held)",
          sorted(missed), sorted(now - have), missed <= now)

    # O2 NCS outage longer than the buffer: 6 dispenses while unreachable, pump keeps 3
    p2.stop()
    p2.advance(6)
    run("P2 long outage", [p2])
    p2.start()
    have = {row[0] for row in dispense_rows(p2.serial)}
    e = run("P2 reconnected", [p2])
    now = {row[0] for row in dispense_rows(p2.serial)}
    lost = set(range(p2.newest - 5, p2.newest - 2))
    gap_text = json.dumps(e) + json.dumps(json.load(open(e["run_json"]))) + json.dumps(dispense_rows(p2.serial), default=str)
    gap_flag = any(str(c) in gap_text for c in lost)
    check("O2a", "FC4", "buffered dispenses backfilled after long outage", 3, len(now - have), len(now - have) == 3)
    check("O2b", "FC4", "unrecoverable gap (3 cycles overwritten on the pump during outage) flagged",
          f"gap {sorted(lost)} reported", f"missing cycles mentioned anywhere: {gap_flag}; cycles_behind of oldest recovered="
          f"{[row[6] for row in dispense_rows(p2.serial) if row[0] == p2.newest - 2]}",
          gap_flag, flagged="not flagged by bridge or portal",
          note="the 3 cycles were never buffered, so D5 is not violated, but the gap is invisible (T5/D1)")

    # M1 single-bit bus corruption, repairable via CRC
    m = p3.m
    m.CORRUPT_TRACE, m.CORRUPT_TRACE_TIMES, m.CORRUPT_TRACE_MASK = 3, 1, 0x80
    p3.advance()
    run("P3 single bit flip", [p3])
    row = [r for r in dispense_rows(p3.serial) if r[0] == p3.newest][0]
    n_retries = retries(p3.serial, p3.newest)
    check("M1", "FC4", "single-bit corrupted reply on the bus", "rejected by CRC and re-requested or repaired",
          f"retries={n_retries}, reconstructed={row[3]}, blank_traces={row[2]} (samples verified against ground truth below)",
          (n_retries >= 1 or row[3] is True) and row[2] == [],
          flagged="dispense.retries / reconstructed (DB and API; not shown in UI)")

    # M2 bus damage past repair: one trace is blank
    m.CORRUPT_TRACE, m.CORRUPT_TRACE_TIMES, m.CORRUPT_TRACE_MASK, m.CORRUPT_REPLY = 1, 10**6, 0x81, False
    p3.advance()
    run("P3 damaged trace", [p3])
    row = [r for r in dispense_rows(p3.serial) if r[0] == p3.newest][0]
    check("M2", "FC4", "malformed trace (2-bit damage, unrepairable)", "trace left blank and flagged, not invented",
          f"blank_traces={row[2]}, problems={row[5]}", row[2] == [1] and row[5],
          flagged="dispense.blank_traces / problems (DB; API exposes blankTraces; not shown in UI)")
    damaged_cycle = p3.newest

    # M3 the bus clears: the bridge replaces the blank copy with a clean one on the next run
    m.CORRUPT_TRACE = None
    run("P3 bus clean again", [p3])
    row = [r for r in dispense_rows(p3.serial) if r[0] == damaged_cycle][0]
    check("M3", "FC4", "damaged cycle re-pulled once the bus is clean", "clean copy replaces blank copy",
          f"blank_traces={row[2]}", row[2] == [])

    # M4 header refused by the pump (missing metadata)
    p1.m.REFUSE = {155: 32}
    p1.advance()
    run("P1 header refused", [p1])
    row = [r for r in dispense_rows(p1.serial) if r[0] == p1.newest][0]
    p1.m.REFUSE = {}
    check("M4", "FC4", "pump refuses DISPENSE_INFO (header fields missing)", "header_available false, problem noted",
          f"header_available={row[4]}, problems={row[5]}", row[4] is False and row[5],
          flagged="dispense.header_available / problems; UI shows '-' for missing fields")

    # W1 database outage while the bridge is collecting, then recovery
    p2.advance()
    db_writer.connection.close()
    Switch.down = True
    t = time.time()
    e = run("P2 database outage", [p2])
    Switch.down = False
    err = list(e["pumps"].values())[0]["error"]
    present = p2.newest in {row[0] for row in dispense_rows(p2.serial)}
    check("W1a", "FC4", "database outage during collection reported and logged", "WriteError in run.json",
          f"error={err!r} after {time.time() - t:.0f}s; row present={present}", err and not present,
          flagged="bridge run.json + console")
    run("P2 database back", [p2])
    present = p2.newest in {row[0] for row in dispense_rows(p2.serial)}
    check("W1b", "FC4", "dispense held back during database outage written after recovery", True, present, present)

    # R1 out-of-order: replay an older saved capture (render.py path) after newer data is stored
    from capture import Capture
    from render import render as render_capture, write_pump
    from file_writer import CollectedCycles
    serial = p3.serial
    cap_root = os.path.join(OUT, "captures", serial)
    oldest_cycle = min(int(c) for c in os.listdir(cap_root))
    cap_dir = os.path.join(cap_root, str(oldest_cycle))
    cap_dir = os.path.join(cap_dir, sorted(os.listdir(cap_dir))[0])
    before_rows = dispense_rows(serial)
    read_at_before = db("select read_at from pump where serial_number=%s", serial)[0][0]
    capture = Capture.read_raw(cap_dir)
    write_pump(capture.pump, PumpAddress.parse(capture.address), writers())
    render_capture(capture, writers(), CollectedCycles(OUT, serial))
    read_at_after = db("select read_at from pump where serial_number=%s", serial)[0][0]
    after_rows = dispense_rows(serial)
    check("R1a", "FC4", "older capture replayed after newer data (out-of-order arrival)",
          "dispense rows unchanged", f"rows unchanged={[r[:5] for r in before_rows] == [r[:5] for r in after_rows]}",
          [r[:5] for r in before_rows] == [r[:5] for r in after_rows])
    check("R1b", "FC4", "older pump metadata replayed after newer", "newer pump row kept",
          f"pump.read_at {read_at_before} -> {read_at_after}", read_at_after >= read_at_before,
          flagged="none: direct writer upserts unconditionally")

    # R2 pump cycle counter reset: cycle numbers start again inside the range already stored
    reset_to = p3.first_cycle - 1   # previously stored cycles first-2..first are reused
    old_rows = {r[0]: r for r in dispense_rows(p3.serial)}
    p3.reset_base = (reset_to - 2, time.time() - 3 * PERIOD_S)
    p3.set_cycle(reset_to)
    e = run("P3 counter reset, bridge memory intact", [p3])
    rows = {r[0]: r for r in dispense_rows(p3.serial)}
    changed = [c for c in rows if c in old_rows and rows[c][1] != old_rows[c][1]]
    check("R2a", "FC4", "cycle counter reset with bridge memory intact",
          "3 new dispenses stored or flagged", f"states={list(e['pumps'].values())[0]['cycles']}; rows changed={changed}",
          False, flagged="none: new dispenses reported as 'already collected' and dropped")
    forget(p3.serial)
    e = run("P3 counter reset, bridge memory lost", [p3])
    rows = {r[0]: r for r in dispense_rows(p3.serial)}
    replaced = [c for c in rows if c in old_rows and rows[c][1] != old_rows[c][1]]
    check("R2b", "FC4", "cycle counter reset after bridge memory loss",
          "old dispenses preserved, new ones stored or rejected", f"{len(replaced)} stored dispenses overwritten "
          f"in place (cycles {replaced})", not replaced, flagged="none: ON CONFLICT DO UPDATE replaces the history row")

    # ground truth for FC1: every CSV the portal reads against the samples the mock pump actually sent
    truth_checks = []
    for p in PUMPS:
        for cycle, pump_time, blank, _rec, _h, _pr, _cb, uri in dispense_rows(p.serial):
            samples = p.truth.get((cycle, int(pump_time)))
            if samples is None:
                truth_checks.append(dict(serial=p.serial, cycle=cycle, status="no ground truth"))
                continue
            frame = pd.read_csv(os.path.join(STORE, uri[len("local:///"):]), dtype=str, keep_default_na=False)
            compared = mismatched = 0
            for trace, column in enumerate(TRACE_COLUMNS):
                if trace in (blank or []):
                    continue
                for raw, text in zip(samples[trace], frame[column.title]):
                    compared += 1
                    if float(text) != float(scaled_value(raw, column)):
                        mismatched += 1
            truth_checks.append(dict(serial=p.serial, cycle=cycle, compared=compared, mismatched=mismatched,
                                     rows=len(frame), expected_rows=len(samples[0])))
    json.dump(dict(checks=checks, runs=log, truth=truth_checks,
                   pumps={p.serial: dict(offset=p.offset, first_cycle=p.first_cycle) for p in PUMPS}),
              open(os.path.join(RESULTS, "bridge.json"), "w"), indent=1, default=str)
    print("truth:", sum(t.get("compared", 0) for t in truth_checks), "values compared,",
          sum(t.get("mismatched", 0) for t in truth_checks), "mismatched,",
          sum(1 for t in truth_checks if t.get("status")), "without ground truth")


if __name__ == "__main__":
    main()
