#!/usr/bin/env python3
"""Offline sync fixture: emit a v2 report and record the actual target, never scan."""

import json
import os
import sys
import time
from pathlib import Path

with Path(os.environ["COMMAND_LOG"]).open("a") as log:
    print(f"audit {Path.cwd()}", file=log)

marker = Path(".git/project-workspace-audit")
case = marker.read_text() if marker.exists() else "clean"
secret = "UNSAFE-REPORT-TEXT"
print(secret, file=sys.stderr)
report = {
    "schemaVersion": "artifact-hygiene/v2",
    "status": "complete",
    "verdict": "clean",
    "coverage": [
        {"source": source, "status": "complete", "errors": [], "limits": []}
        for source in ("working-tree", "branch-history", "custom-detectors")
    ],
    "findings": [],
    "extra": secret,
}
if case in ("advisory", "block", "inconsistent"):
    grade = "advisory" if case == "advisory" else "block"
    report["findings"] = [
        {"category": secret, "severity": "high", "policy": {"grade": grade}}
    ]
    if case != "inconsistent":
        report["verdict"] = grade
elif case == "partial":
    report["coverage"][1]["status"] = "partial"
elif case in ("hang", "closed"):
    if case == "closed":
        os.close(1)
    time.sleep(10)
    sys.exit(0)
elif case == "invalid":
    print(secret)
    sys.exit(0)
elif case == "oversize":
    print(json.dumps(report).ljust(4_000_001))
    sys.exit(0)
elif case == "changed":
    status = Path(".git/project-workspace-status")
    status.write_text(status.read_text().replace("1" * 40, "2" * 40))
print(json.dumps(report))
sys.exit(3 if case == "failed" else 0)
