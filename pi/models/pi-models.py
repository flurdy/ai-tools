#!/usr/bin/env python3
"""Print the locally configured Pi, launcher, router and second-opinion models as tables."""

from __future__ import annotations

import argparse
import json
import os
import re
import runpy
import sys
from datetime import datetime, timezone
from pathlib import Path


def agent_dir() -> Path:
    configured = os.environ.get("PI_CODING_AGENT_DIR")
    return (
        Path(configured).expanduser() if configured else Path.home() / ".pi" / "agent"
    )


def load(path: Path, *, optional: bool = False) -> dict | None:
    try:
        with path.open(encoding="utf-8") as handle:
            data = json.load(handle)
    except FileNotFoundError:
        if not optional:
            print(f"_Missing: {path}_\n")
        return None
    except (OSError, json.JSONDecodeError) as error:
        print(f"_Unreadable: {path}: {error}_\n")
        raise SystemExit(1) from error
    if not isinstance(data, dict):
        print(f"_Unexpected top-level JSON in {path}_\n")
        raise SystemExit(1)
    return data


def cell(value: object) -> str:
    if value is None or value == "":
        return "-"
    if isinstance(value, bool):
        return "yes" if value else "no"
    return str(value).replace("|", "\\|")


def table(
    title: str,
    headers: list[str],
    rows: list[list[object]],
    *,
    group_by_first: bool = False,
) -> None:
    print(f"## {title}\n")
    if not rows:
        print("_None configured._\n")
        return
    text = [[cell(value) for value in row] for row in rows]
    widths = [
        max(len(header), *(len(row[i]) for row in text))
        for i, header in enumerate(headers)
    ]

    def line(values: list[str]) -> str:
        return (
            "| "
            + " | ".join(value.ljust(width) for value, width in zip(values, widths))
            + " |"
        )

    separator = "|" + "|".join("-" * (width + 2) for width in widths) + "|"
    print(line(headers))
    print(separator)
    for i, row in enumerate(text):
        if group_by_first and i > 0 and row[0] != text[i - 1][0]:
            print(separator)
        print(line(row))
    print()


class Spend:
    """One offline pi-spend policy snapshot and timestamp for the whole report."""

    def __init__(self) -> None:
        self.now = datetime.now(timezone.utc)  # noqa: UP017 - support Python 3.10
        self.policy = None
        helper = Path.home() / ".agents/skills/pi-spend/scripts/pi_spend.py"
        if not helper.is_file():
            return
        try:
            api = runpy.run_path(str(helper))
            self.policy = api["load_billing_policy"](api["DEFAULT_BILLING_POLICY"])
        except (ImportError, KeyError, OSError, SyntaxError):
            return

    def cell(self, model: object, metered: object = None) -> str:
        if not isinstance(model, str) or not re.fullmatch(
            r"[\w.-]+/[^\s*?\[\]{}]+", model
        ):
            return "—"
        if model.endswith(
            (":off", ":minimal", ":low", ":medium", ":high", ":xhigh", ":max")
        ):
            return "—"
        provider, _, name = model.partition("/")
        if self.policy is None:
            return "unavailable"
        if self.policy.status == "invalid":
            return "! invalid"
        billing, _ = self.policy.classify(provider, name, self.now)
        if billing == "unknown":
            return "! missing"
        if isinstance(metered, bool) and metered != (billing == "metered"):
            return "! mismatch"
        return billing

    def legend(self) -> None:
        if self.policy is None:
            print("Spend: pi-spend helper unavailable; billing coverage not checked.")
            return
        if self.policy.status != "complete":
            print(f"Spend: pi-spend billing policy is {self.policy.status}.")
        if self.policy.status in ("complete", "partial"):
            print(
                "Spend: ! missing = no current coverage; ! mismatch = billing disagrees with route."
            )


def policy_cells(
    policies: object, model: object, spend: Spend, *, default_metered: bool | None
) -> tuple[object, str, str]:
    policy = policies.get(model) if isinstance(policies, dict) else None
    if not isinstance(policy, dict):
        policy = {}
    metered = policy.get("metered")
    classification = policy.get("metered", default_metered)
    coverage = spend.cell(model, classification)
    if classification is False:
        return metered, "—", coverage
    consent = policy.get("consent", "unset")
    if "consent" in policy and consent not in ("allow", "ask"):
        consent = "invalid"
    if classification is True and consent != "allow":
        consent = f"! {consent}"
    return metered, consent, coverage


def pi_and_launcher(settings: dict | None, launcher: dict | None, spend: Spend) -> None:
    rows = []
    if settings is not None:
        provider = settings.get("defaultProvider")
        model = settings.get("defaultModel")
        default = f"{provider}/{model}" if provider and model else model
        rows.append(
            ["pi", default, settings.get("defaultThinkingLevel"), spend.cell(default)]
        )
    if launcher is not None:
        default = launcher.get("defaultModel")
        rows.append(
            ["pl", default, launcher.get("defaultThinking"), spend.cell(default)]
        )
    table("Defaults", ["Launcher", "Model", "Thinking", "Spend"], rows)

    scoped = settings.get("enabledModels") if settings else None
    rows = [
        [index, model, spend.cell(model)]
        for index, model in enumerate(scoped or [], start=1)
    ]
    table("Pi scoped models (enabledModels)", ["#", "Model", "Spend"], rows)


def router(config: dict | None, spend: Spend) -> None:
    if config is None:
        return
    policies = config.get("modelPolicies")
    tiers = config.get("tiers") or {}
    ordered = sorted(tiers.items(), key=lambda item: item[1].get("rank", 0))
    rows = []
    for name, tier in ordered:
        for candidate in tier.get("candidates") or []:
            model = candidate.get("model")
            rows.append(
                [
                    name,
                    model,
                    candidate.get("weight"),
                    candidate.get("thinking") or tier.get("thinking"),
                    candidate.get("enabled", True),
                    *policy_cells(
                        policies, model, spend, default_metered=candidate.get("metered")
                    ),
                ]
            )
    state = "enabled" if config.get("enabled", True) else "DISABLED"
    table(
        f"Model router tiers ({state})",
        [
            "Tier",
            "Model",
            "Weight",
            "Thinking",
            "Enabled",
            "Metered",
            "Consent",
            "Spend",
        ],
        rows,
        group_by_first=True,
    )


def second_opinion(config: dict | None, spend: Spend) -> None:
    if config is None:
        return
    policies = config.get("modelPolicies")
    profiles = config.get("profiles") or {}
    rows = [
        [
            name,
            profile.get("enabled", True),
            profile.get("quorum"),
            profile.get("consensusQuorum"),
            len(profile.get("routes") or []),
        ]
        for name, profile in profiles.items()
    ]
    table(
        "Second-opinion profiles",
        ["Profile", "Enabled", "Quorum", "Consensus", "Routes"],
        rows,
    )

    rows = []
    for name, profile in profiles.items():
        for route in profile.get("routes") or []:
            model = route.get("model")
            kind = route.get("kind")
            if kind == "local":
                metered, consent, coverage = None, "—", "—"
            else:
                metered, consent, coverage = policy_cells(
                    policies,
                    model,
                    spend,
                    default_metered=True if kind == "openrouter" else None,
                )
            rows.append(
                [
                    name,
                    route.get("id"),
                    kind,
                    route.get("agent") or route.get("vendor"),
                    model,
                    route.get("effort"),
                    route.get("enabled", True),
                    metered,
                    consent,
                    coverage,
                ]
            )
    table(
        "Second-opinion routes",
        [
            "Profile",
            "Route",
            "Kind",
            "Agent/vendor",
            "Model",
            "Effort",
            "Enabled",
            "Metered",
            "Consent",
            "Spend",
        ],
        rows,
        group_by_first=True,
    )

    subscriptions = config.get("subscriptionRoutes") or {}
    rows = [[agent, ", ".join(models)] for agent, models in subscriptions.items()]
    table("Second-opinion subscription routes", ["Agent", "Models"], rows)


def main() -> int:
    argparse.ArgumentParser(prog="pi-models", description=__doc__).parse_args()
    pi = agent_dir()
    home = Path.home()
    spend = Spend()
    pi_and_launcher(
        load(pi / "settings.json"),
        load(home / ".pi/agent/pl-launcher.json", optional=True),
        spend,
    )
    tiers = load(pi / "model-tier-router.json", optional=True)
    panels = load(home / ".agents/second-opinion/config.json", optional=True)
    router(tiers, spend)
    second_opinion(panels, spend)
    if tiers or panels:
        print(
            "Consent: ! = metered without explicit allow (including OpenRouter by default)."
        )
    spend.legend()
    return 0


if __name__ == "__main__":
    sys.exit(main())
