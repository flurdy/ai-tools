import json
import os
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).with_name("pi-models.py")
SPEND = Path(".agents/skills/pi-spend/scripts/pi_spend.py")
POLICY = ".pi/agent/pi-spend-billing-policy.json"


class ModelConfigTest(unittest.TestCase):
    def setUp(self):
        self.home = Path(tempfile.mkdtemp(prefix="model-config-"))
        self.addCleanup(shutil.rmtree, self.home)

    def write(self, relative, data):
        path = self.home / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(data), encoding="utf-8")

    def run_script(self):
        env = {**os.environ, "HOME": str(self.home)}
        env.pop("PI_CODING_AGENT_DIR", None)
        return subprocess.run(
            ["python3", "-B", str(SCRIPT)],
            env=env,
            text=True,
            capture_output=True,
            check=False,
        )

    def test_renders_every_source(self):
        self.write(
            ".pi/agent/settings.json",
            {
                "defaultProvider": "p",
                "defaultModel": "m",
                "defaultThinkingLevel": "high",
                "enabledModels": ["p/m", "q/n"],
            },
        )
        self.write(
            ".pi/agent/pl-launcher.json",
            {"defaultModel": "p/m", "defaultThinking": "low"},
        )
        self.write(
            ".pi/agent/model-tier-router.json",
            {
                "modelPolicies": {"q/n": {"metered": True}},
                "tiers": {
                    "premium": {
                        "rank": 40,
                        "thinking": "high",
                        "candidates": [{"model": "q/n", "weight": 3}],
                    },
                    "economy": {
                        "rank": 10,
                        "thinking": "low",
                        "candidates": [
                            {"model": "p/m", "enabled": False, "thinking": "off"}
                        ],
                    },
                },
            },
        )
        self.write(
            ".agents/second-opinion/config.json",
            {
                "profiles": {
                    "focused": {
                        "quorum": 2,
                        "routes": [
                            {
                                "id": "codex",
                                "kind": "local",
                                "agent": "codex",
                                "model": "a|b",
                            },
                        ],
                    }
                },
                "subscriptionRoutes": {"codex": ["x", "y"]},
            },
        )
        result = self.run_script()
        self.assertEqual(result.returncode, 0, result.stderr)
        out = result.stdout
        self.assertIn("| pi       | p/m   | high     |", out)
        self.assertIn("| pl       | p/m   | low      |", out)
        self.assertIn("| 2 | q/n   |", out)
        self.assertLess(out.index("| economy"), out.index("| premium"))
        self.assertIn(
            "| economy | p/m   | -      | off      | no      | -       |", out
        )
        self.assertIn(
            "| premium | q/n   | 3      | high     | yes     | yes     |", out
        )
        self.assertIn("a\\|b", out)
        self.assertIn("| codex | x, y   |", out)

    def test_consent_is_file_specific_and_flags_metered_gaps(self):
        self.write(
            ".pi/agent/model-tier-router.json",
            {
                "modelPolicies": {
                    "p/one": {"metered": True, "consent": "allow"},
                    "p/two": {"metered": True, "consent": "ask"},
                    "p/three": {"metered": False},
                    "p/four": {"metered": True},
                    "p/five": {"metered": True, "consent": "ALLOW"},
                },
                "tiers": {
                    "fast": {
                        "candidates": [
                            {"model": "p/one"},
                            {"model": "p/two"},
                            {"model": "p/three"},
                            {"model": "p/four"},
                            {"model": "p/five"},
                            {"model": "p/six", "metered": True},
                            {"model": "p/seven", "metered": False},
                            {"model": "p/unknown"},
                        ]
                    }
                },
            },
        )
        self.write(
            ".agents/second-opinion/config.json",
            {
                "modelPolicies": {
                    "openrouter/p/m": {"metered": True, "consent": "allow"}
                },
                "profiles": {
                    "panel": {
                        "routes": [
                            {"kind": "openrouter", "model": "openrouter/p/m"},
                            {"kind": "openrouter", "model": "openrouter/p/m-new"},
                            {"kind": "local", "agent": "codex", "model": "p/one"},
                        ]
                    }
                },
            },
        )
        result = self.run_script()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout.count("| Metered | Consent"), 2)
        self.assertIn("! = metered without explicit allow", result.stdout)
        rows = [
            [cell.strip() for cell in line.split("|")[-4:-2]]
            for line in result.stdout.splitlines()
            if line.startswith("|") and "p/" in line
        ]
        self.assertEqual(
            rows,
            [
                ["yes", "allow"],
                ["yes", "! ask"],
                ["no", "—"],
                ["yes", "! unset"],
                ["yes", "! invalid"],
                ["-", "! unset"],
                ["-", "—"],
                ["-", "unset"],
                ["yes", "allow"],
                ["-", "! unset"],
                ["-", "—"],
            ],
        )

    def test_missing_spend_helper_does_not_hide_models_or_guess_billing(self):
        self.write(
            ".pi/agent/settings.json",
            {"enabledModels": ["p/m", "p/*", "m", "p/m:high"]},
        )
        result = self.run_script()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("pi-spend helper unavailable", result.stdout)
        self.assertEqual(
            self.spend_cells(result.stdout), ["—", "unavailable", "—", "—", "—"]
        )

    @staticmethod
    def spend_cells(output):
        cells = []
        for section in output.split("## "):
            lines = [line for line in section.splitlines() if line.startswith("| ")]
            if lines and lines[0].split("|")[-2].strip() == "Spend":
                cells.extend(line.split("|")[-2].strip() for line in lines[1:])
        return cells

    @unittest.skipUnless((Path.home() / SPEND).is_file(), "requires installed pi-spend")
    def test_spend_uses_current_exact_policy_and_skips_local_routes(self):
        helper = self.home / SPEND
        helper.parent.mkdir(parents=True)
        helper.symlink_to(Path.home() / SPEND)
        self.write(
            ".pi/agent/settings.json",
            {
                "defaultProvider": "p",
                "defaultModel": "m",
                "enabledModels": ["p/m", "p/m:high"],
            },
        )
        self.write(".pi/agent/pl-launcher.json", {"defaultModel": "p/m-old"})
        self.write(
            ".pi/agent/model-tier-router.json",
            {
                "tiers": {
                    "fast": {
                        "candidates": [
                            {"model": "p/m", "metered": False},
                            {"model": "p/m", "metered": True},
                            {"model": "other/m"},
                        ]
                    }
                }
            },
        )
        self.write(
            ".agents/second-opinion/config.json",
            {
                "profiles": {
                    "panel": {
                        "routes": [
                            {"kind": "openrouter", "model": "openrouter/p/m"},
                            {"kind": "openrouter", "model": "openrouter/p/wrong"},
                            {"kind": "local", "model": "p/m"},
                        ]
                    }
                }
            },
        )
        past, future = "2000-01-01T00:00:00Z", "2999-01-01T00:00:00Z"
        paid = {"effectiveFrom": past, "effectiveUntil": None, "billing": "metered"}
        sub = {**paid, "billing": "subscription"}
        self.write(
            POLICY,
            {
                "schemaVersion": 1,
                "models": {
                    "p/m": [
                        {**sub, "effectiveUntil": future},
                        {**paid, "effectiveFrom": future},
                    ],
                    "p/m-old": [{**paid, "effectiveUntil": "2001-01-01T00:00:00Z"}],
                    "openrouter/p/m": [paid],
                    "openrouter/p/wrong": [sub],
                    "invalid/overlap": [paid, paid],
                },
            },
        )
        result = self.run_script()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("partial", result.stdout)
        self.assertEqual(
            self.spend_cells(result.stdout),
            [
                "subscription",
                "! missing",
                "subscription",
                "—",
                "subscription",
                "! mismatch",
                "! missing",
                "metered",
                "! mismatch",
                "—",
            ],
        )
        self.write(POLICY, {"schemaVersion": 0})
        result = self.run_script()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(set(self.spend_cells(result.stdout)), {"! invalid", "—"})
        (self.home / POLICY).unlink()
        result = self.run_script()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("billing policy is missing", result.stdout)
        self.assertEqual(set(self.spend_cells(result.stdout)), {"! missing", "—"})

    def test_separators_only_between_groups(self):
        models = [{"model": "a"}, {"model": "b"}]
        self.write(
            ".pi/agent/model-tier-router.json",
            {"tiers": {name: {"candidates": models} for name in ("low", "high")}},
        )
        self.write(
            ".agents/second-opinion/config.json",
            {"profiles": {name: {"routes": models} for name in ("fast", "deep")}},
        )
        result = self.run_script()
        self.assertEqual(result.returncode, 0, result.stderr)
        for title in ("Model router tiers", "Second-opinion routes"):
            section = result.stdout.split(f"## {title}")[1].split("##")[0]
            lines = [line for line in section.splitlines() if line.startswith("|")]
            self.assertEqual(len(lines), 7)
            self.assertEqual(lines[4], lines[1])
            self.assertEqual(lines.count(lines[1]), 2)

    def test_pi_alone_needs_no_optional_configs(self):
        self.write(".pi/agent/settings.json", {"enabledModels": ["p/*"]})
        result = self.run_script()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("p/*", result.stdout)
        for absent in ("Missing", "| pl ", "Model router", "Second-opinion"):
            self.assertNotIn(absent, result.stdout)

    def test_missing_settings_are_reported_not_fatal(self):
        result = self.run_script()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("_Missing:", result.stdout)
        self.assertIn("_None configured._", result.stdout)

    def test_invalid_json_fails(self):
        path = self.home / ".pi/agent/settings.json"
        path.parent.mkdir(parents=True)
        path.write_text("{", encoding="utf-8")
        result = self.run_script()
        self.assertEqual(result.returncode, 1)
        self.assertIn("_Unreadable:", result.stdout)


if __name__ == "__main__":
    unittest.main()
