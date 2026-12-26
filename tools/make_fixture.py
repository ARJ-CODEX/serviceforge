#!/usr/bin/env python3
"""Create a seeded fake systemctl/journalctl/pkexec fixture for simulation.
Actions mutate only fixture state; real units are never touched. A.R.J."""
import json, os, stat, sys

DIR = sys.argv[1] if len(sys.argv) > 1 else "/tmp/serviceforge-fixture"
os.makedirs(DIR, exist_ok=True)

STATE = {
    "system": {
        "dbus.service": ["loaded", "active", "running", "static", "D-Bus System Message Bus"],
        "seeded.service": ["loaded", "active", "running", "enabled", "Seeded test service"],
        "broken.service": ["loaded", "failed", "failed", "enabled", "Seeded broken service"],
        "ssh.socket": ["loaded", "active", "listening", "enabled", "Seeded socket"],
        "apt-daily.timer": ["loaded", "active", "waiting", "enabled", "Daily apt activities"],
        "sockets.target": ["loaded", "active", "active", "static", "Socket units"],
        "home.mount": ["loaded", "active", "mounted", "static", "/home"],
        "multi-user.target": ["loaded", "active", "active", "static", "Multi-user system"],
    },
    "user": {
        "dummy.service": ["loaded", "inactive", "dead", "disabled", "Dummy user service for lifecycle tests"],
        "dummy.timer": ["loaded", "active", "waiting", "enabled", "Dummy timer"],
        "broken-user.service": ["loaded", "failed", "failed", "enabled", "Seeded broken user service"],
        "pipewire.socket": ["loaded", "active", "listening", "enabled", "Seeded user socket"],
    },
}

SYSTEMCTL = r'''#!/usr/bin/env python3
import json, os, sys, datetime
DIR = os.path.dirname(os.path.abspath(__file__))
STATE_PATH = os.path.join(DIR, "state.json")
LOG = os.path.join(DIR, "actions.log")
args = [a for a in sys.argv[1:] if a != "--"]
scope = "system"
if args and args[0] == "--user":
    scope = "user"; args = args[1:]
with open(STATE_PATH) as f: state = json.load(f)
units = state[scope]

def save():
    with open(STATE_PATH, "w") as f: json.dump(state, f)

def fmt_date(dt):
    return dt.strftime("%a %Y-%m-%d %H:%M:%S UTC")

if not args:
    sys.exit(1)
cmd = args[0]
if cmd == "list-units":
    types = [args[i+1] for i, a in enumerate(args) if a == "--type"]
    for name, (load, active, sub, enabled, desc) in sorted(units.items()):
        if types and name.rsplit(".", 1)[-1] not in types: continue
        print(f"{name} {load} {active} {sub} {desc}")
elif cmd == "list-unit-files":
    types = [args[i+1] for i, a in enumerate(args) if a == "--type"]
    for name, (load, active, sub, enabled, desc) in sorted(units.items()):
        if types and name.rsplit(".", 1)[-1] not in types: continue
        print(f"{name} {enabled} enabled")
elif cmd == "list-timers":
    now = datetime.datetime.now(datetime.timezone.utc)
    for name, (load, active, sub, enabled, desc) in sorted(units.items()):
        if not name.endswith(".timer"): continue
        nxt = now + datetime.timedelta(minutes=42)
        last = now - datetime.timedelta(hours=3)
        print(f"{fmt_date(nxt)} 42min {fmt_date(last)} 3h ago {name} {name[:-6]}.service")
elif cmd == "show":
    unit = args[-1]
    props = []
    if "-p" in args: props = args[args.index("-p")+1].split(",")
    load, active, sub, enabled, desc = units.get(
        unit, ["not-found", "inactive", "dead", "unknown", ""])
    values = {
        "Id": unit, "Description": desc, "LoadState": load,
        "ActiveState": active, "SubState": sub, "UnitFileState": enabled,
        "FragmentPath": f"/etc/systemd/{scope}/{unit}", "SourcePath": "",
        "MainPID": "4242" if active == "active" else "0",
        "MemoryCurrent": "12582912" if active == "active" else "[not set]",
        "CPUUsageNSec": "90000000000" if active == "active" else "[not set]",
        "ActiveEnterTimestamp": "Wed 2026-12-16 10:00:00 UTC" if active == "active" else "",
        "InactiveEnterTimestamp": "", "Requires": "basic.target" if scope == "system" else "",
        "Wants": "network.target" if unit.endswith(".service") else "",
        "After": "network.target basic.target", "Before": "multi-user.target",
        "Conflicts": "shutdown.target", "TriggeredBy": "", "Triggers": "",
        "NextElapseUSecRealtime": "", "LastTriggerUSec": "",
        "Result": "exit-code" if active == "failed" else "success",
        "NRestarts": "3" if active == "failed" else "0",
        "ExecMainStatus": "1" if active == "failed" else "0",
        "User": "", "Group": "", "WorkingDirectory": "",
    }
    for p in props:
        if p in values: print(f"{p}={values[p]}")
elif cmd == "cat":
    unit = args[-1]
    if unit not in units:
        print(f"No files found for {unit}.", file=sys.stderr); sys.exit(1)
    # Include a terminal escape sequence to prove sanitization.
    print(f"# /etc/systemd/{scope}/{unit}")
    print("\x1b[31m[Unit]\x1b[0m")
    print(f"Description={units[unit][4]}")
    print("After=network.target")
    print()
    print("[Service]")
    print("ExecStart=/usr/bin/true")
    print()
    print("[Install]")
    print("WantedBy=multi-user.target")
elif cmd == "list-dependencies":
    unit = args[-1]
    print(unit)
    if "--reverse" in args:
        print("  multi-user.target")
        print("  graphical.target")
    else:
        print("  basic.target")
        print("  network.target")
elif cmd in ("start", "stop", "restart", "enable", "disable", "mask", "unmask"):
    unit = args[-1]
    with open(LOG, "a") as f:
        f.write(json.dumps({"via": "systemctl", "scope": scope,
                            "action": cmd, "unit": unit}) + "\n")
    if unit not in units:
        print(f"Failed to {cmd} {unit}: not found", file=sys.stderr); sys.exit(1)
    row = units[unit]
    if cmd == "start" or cmd == "restart":
        if row[3] == "masked":
            print(f"Failed to start {unit}: unit is masked", file=sys.stderr); sys.exit(1)
        row[1], row[2] = "active", "running"
    elif cmd == "stop":
        row[1], row[2] = "inactive", "dead"
    elif cmd == "enable":
        if row[3] == "masked":
            print("Failed to enable: masked", file=sys.stderr); sys.exit(1)
        row[3] = "enabled"
    elif cmd == "disable":
        row[3] = "disabled"
    elif cmd == "mask":
        row[3] = "masked"
    elif cmd == "unmask":
        row[3] = "disabled"
    save()
else:
    print(f"fixture systemctl: unsupported {cmd}", file=sys.stderr); sys.exit(1)
'''

JOURNALCTL = r'''#!/usr/bin/env python3
import sys
args = sys.argv[1:]
unit = args[args.index("-u")+1] if "-u" in args else "unknown"
for i in range(1, 6):
    print(f"2026-12-16T10:0{i}:00+00:00 fixture-host {unit}[4242]: seeded journal line {i} for {unit}")
'''

PKEXEC = r'''#!/usr/bin/env python3
import json, os, subprocess, sys
DIR = os.path.dirname(os.path.abspath(__file__))
with open(os.path.join(DIR, "actions.log"), "a") as f:
    f.write(json.dumps({"via": "pkexec", "argv": sys.argv[1:]}) + "\n")
# Only ever run the fixture systemctl beside this script.
target = os.path.join(DIR, os.path.basename(sys.argv[1]))
sys.exit(subprocess.call([target] + sys.argv[2:]))
'''

for name, body in [("systemctl", SYSTEMCTL), ("journalctl", JOURNALCTL),
                   ("pkexec", PKEXEC)]:
    p = os.path.join(DIR, name)
    with open(p, "w") as f:
        f.write(body)
    os.chmod(p, os.stat(p).st_mode | stat.S_IEXEC)

with open(os.path.join(DIR, "state.json"), "w") as f:
    json.dump(STATE, f, indent=1)
open(os.path.join(DIR, ".serviceforge-fixture"), "w").write("fixture\n")
open(os.path.join(DIR, "actions.log"), "w").write("")
print(f"fixture ready at {DIR}")
