"""Validate a bounded v2 audit on stdin. Emit only fixed diagnostics and counts."""

import json
import sys


def require(condition):
    if not condition:
        raise ValueError()


def unique_object(pairs):
    result = {}
    for key, value in pairs:
        require(key not in result)
        result[key] = value
    return result


def reject_constant(_value):
    raise ValueError()


try:
    raw = sys.stdin.buffer.read(4_000_001)
    require(len(raw) <= 4_000_000)
    report = json.loads(raw.decode("utf-8"), object_pairs_hook=unique_object,
                        parse_constant=reject_constant)
    require(isinstance(report, dict))
    require(report["schemaVersion"] == "artifact-hygiene/v2")
    require(report["status"] == "complete")
    require(isinstance(report["coverage"], list))
    sources = set()
    for entry in report["coverage"]:
        require(isinstance(entry, dict))
        source = entry["source"]
        require(isinstance(source, str) and bool(source))
        require(source not in sources)
        sources.add(source)
        require(entry["status"] == "complete")
        require(entry["errors"] == [] and entry["limits"] == [])
    require({"working-tree", "branch-history", "custom-detectors"} <= sources)
    findings = report["findings"]
    require(isinstance(findings, list))
    counts = {
        grade: {severity: 0 for severity in ("critical", "high", "medium", "low", "info")}
        for grade in ("advisory", "block")
    }
    for finding in findings:
        require(isinstance(finding, dict))
        require(isinstance(finding["category"], str) and bool(finding["category"]))
        severity = finding["severity"]
        require(isinstance(severity, str) and severity in counts["block"])
        require(isinstance(finding["policy"], dict))
        grade = finding["policy"]["grade"]
        require(isinstance(grade, str) and grade in counts)
        require(severity != "critical" or grade == "block")
        counts[grade][severity] += 1
    expected = "block" if any(counts["block"].values()) else "advisory" if findings else "clean"
    require(report["verdict"] == expected)
except (ValueError, KeyError, TypeError, RecursionError):
    print("invalid audit report")
    sys.exit(2)

# An empty or truncated validator must not look like a clean report.
if expected == "clean":
    print("clean")
for grade, label in (("advisory", "advisory"), ("block", "blocking")):
    summary = [f"{severity}={count}" for severity, count in counts[grade].items() if count]
    if summary:
        print(label + " findings: " + ", ".join(summary))
if any(counts["block"].values()):
    sys.exit(2)
