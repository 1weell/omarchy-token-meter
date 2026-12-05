import importlib.machinery
import importlib.util
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest import mock


ROOT = Path(__file__).resolve().parents[1]


def load_script(name):
    path = ROOT / "bin" / name
    loader = importlib.machinery.SourceFileLoader(name.replace("-", "_"), str(path))
    spec = importlib.util.spec_from_loader(loader.name, loader)
    module = importlib.util.module_from_spec(spec)
    loader.exec_module(module)
    return module


core = load_script("omatokens")
web = load_script("omatokens-web")


class RobustnessTests(unittest.TestCase):
    def test_quota_api_lists_configured_tiers_and_only_explicit_usd_capacity(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            path = root / "tokens.db"
            limits = [
                {"label": "5h window", "percent": 0.1, "capacityUsd": 12.5},
                {"label": "Weekly (7-day)", "percent": 0.1, "remainingUsd": 100},
            ]
            with mock.patch.object(core, "DATA_DIR", root), mock.patch.object(core, "DB_PATH", path):
                conn = core.get_db()
                try:
                    conn.execute(
                        "INSERT INTO account_limits (provider,account,limits_json,updated_ts,tier,tier_source) VALUES (?,?,?,?,?,?)",
                        ("codex", "acct", json.dumps(limits), 100, "Business", "auth"),
                    )
                    conn.commit()
                finally:
                    conn.close()
            cfg = {"account_tiers": {"agy:configured": "Pro"}}
            with mock.patch.object(web, "TOKENS_DB_PATH", path), mock.patch.object(web, "_load_config_ro", return_value=cfg), mock.patch.object(web.CORE, "configured_accounts", return_value=[("agy", "configured")]):
                result = web.api_quota_history({})
            tiers = {row["account"]: row["tier"] for row in result["accounts"]}
            self.assertEqual(tiers, {"acct": "Business", "configured": "Pro"})
            reported = result["capacity_history"]["reported"]
            self.assertEqual([(row["window"], row["capacity_usd"]) for row in reported], [("5h", 12.5)])

    def test_unconfigured_codex_default_is_hidden_after_account_identification(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            path = root / "tokens.db"
            limits = json.dumps([{"label": "5h window", "percent": 0.1, "capacityUsd": 12.5}])
            with mock.patch.object(core, "DATA_DIR", root), mock.patch.object(core, "DB_PATH", path):
                conn = core.get_db()
            self.addCleanup(conn.close)
            conn.execute(
                "INSERT INTO provider_meta (provider,name,tier,active_account,updated_at) VALUES (?,?,?,?,?)",
                ("codex", "Codex", "Business", "real", "2026-12-05T00:00:00"),
            )
            conn.executemany(
                "INSERT INTO account_limits (provider,account,limits_json,updated_ts,tier) VALUES (?,?,?,?,?)",
                [("codex", name, limits, 100, "Business") for name in ("default", "real")],
            )
            conn.execute(
                "INSERT INTO quota_snapshots (provider,account,label,ts,percent,cum_tokens) VALUES (?,?,?,?,?,0)",
                ("codex", "default", "5h window", int(web.time.time()), 0.1),
            )
            conn.commit()
            with (
                mock.patch.object(web, "TOKENS_DB_PATH", path),
                mock.patch.object(web, "_load_config_ro", return_value={}),
                mock.patch.object(web, "_get_currency_and_rate", return_value=("USD", 5.0)),
                mock.patch.object(core, "load_config", return_value={}),
                mock.patch.object(core, "configured_accounts", return_value=set()),
                mock.patch.object(web.CORE, "configured_accounts", return_value=set()) as configured,
            ):
                self.assertEqual({r["account"] for r in core.compute_quotas(conn, "2026-12-05", "2026-11-29")}, {"real"})
                self.assertEqual({r["account"] for r in web.api_filters()["accounts"]}, {"real"})
                result = web.api_quota_history({})
                self.assertEqual({r["account"] for r in result["accounts"]}, {"real"})
                self.assertEqual({r["account"] for r in result["capacity_history"]["reported"]}, {"real"})
                self.assertEqual(result["buckets"], [])
                self.assertEqual(conn.execute("SELECT COUNT(*) FROM quota_snapshots").fetchone()[0], 1)
                configured.return_value = {("codex", "default")}
                self.assertEqual({r["account"] for r in web.api_quota_history({})["accounts"]}, {"real", "default"})
                configured.return_value = set()
                conn.execute("UPDATE provider_meta SET active_account = 'default' WHERE provider = 'codex'")
                conn.commit()
                self.assertEqual({r["account"] for r in web.api_quota_history({})["accounts"]}, {"real", "default"})

    def test_static_mjs_is_served_as_javascript(self):
        self.assertEqual(
            web._static_content_type(Path("refresh.mjs")),
            "application/javascript; charset=utf-8",
        )

    def test_sample_filter_index_is_created_in_temporary_database(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            with mock.patch.object(core, "DATA_DIR", root), mock.patch.object(
                core, "DB_PATH", root / "tokens.db"
            ):
                conn = core.get_db()
                try:
                    columns = [
                        row[2]
                        for row in conn.execute(
                            "PRAGMA index_info(idx_samples_provider_account_date_model)"
                        )
                    ]
                    self.assertEqual(columns, ["provider", "account", "date", "model"])
                    plan = " ".join(
                        str(row[3])
                        for row in conn.execute(
                            "EXPLAIN QUERY PLAN SELECT total_tokens FROM samples "
                            "WHERE date >= ? AND date <= ? AND provider = ? "
                            "AND account = ? AND model = ?",
                            ("2026-01-01", "2026-01-07", "codex", "acct", "model"),
                        )
                    )
                    self.assertIn("idx_samples_provider_account_date_model", plan)
                finally:
                    conn.close()

    def test_keyring_timeout_is_bounded_and_falls_back(self):
        with tempfile.TemporaryDirectory() as tmp, mock.patch.object(
            Path, "home", return_value=Path(tmp)
        ), mock.patch.object(
            core.subprocess, "run", side_effect=subprocess.TimeoutExpired("secret-tool", 3)
        ) as run:
            self.assertIsNone(core._read_agy_keyring_email())
            self.assertEqual(run.call_args.kwargs["timeout"], 3)

    def test_benchmark_lookup_distinguishes_effort_tiers_and_rates(self):
        nh_i, nh_c, _ = web._lookup_model_benchmark("gemini-4-neon-high")
        nm_i, nm_c, _ = web._lookup_model_benchmark("gemini-4-neon-medium")
        nl_i, nl_c, _ = web._lookup_model_benchmark("gemini-4-neon-low")
        self.assertGreater(nh_i, nm_i)
        self.assertGreater(nm_i, nl_i)
        self.assertGreater(nh_c, nm_c)
        self.assertGreater(nm_c, nl_c)

        hh_i, _, _ = web._lookup_model_benchmark("gemini-4-hydrogen-high")
        hm_i, _, _ = web._lookup_model_benchmark("gemini-4-hydrogen-medium")
        hl_i, _, _ = web._lookup_model_benchmark("gemini-4-hydrogen-low")
        self.assertGreater(hh_i, hm_i)
        self.assertGreater(hm_i, hl_i)

        ah_i, _, _ = web._lookup_model_benchmark("gemini-4-argon-high")
        self.assertGreater(nh_i, ah_i)

        luna_rates, _ = core._model_pricing_and_role("codex", "gpt-6-luna")
        terra_rates, _ = core._model_pricing_and_role("codex", "gpt-6.1-terra")
        mini_rates, _ = core._model_pricing_and_role("codex", "gpt-5-mini")
        gpt5_rates, _ = core._model_pricing_and_role("codex", "gpt-5")
        self.assertLess(luna_rates[0], terra_rates[0])
        self.assertLess(mini_rates[0], gpt5_rates[0])

    def test_agy_cli_usage_fallback_and_account_isolation(self):
        payload = {
            "command": {
                "name": "usage",
                "data": {
                    "groups": [
                        {
                            "name": "Gemini Models",
                            "buckets": [
                                {
                                    "id": "gemini-weekly",
                                    "name": "Weekly Limit Remaining",
                                    "window": "weekly",
                                    "remaining_fraction": 0.4649,
                                    "capacity_usd": 18.5,
                                    "reset_time": "2026-12-08T08:43:54Z",
                                },
                                {
                                    "id": "gemini-5h",
                                    "name": "Five Hour Limit Remaining",
                                    "window": "5h",
                                    "remaining_fraction": 0.5555,
                                    "reset_time": "2026-12-03T13:48:17Z",
                                },
                            ],
                        },
                        {
                            "name": "Claude and GPT models",
                            "buckets": [
                                {
                                    "id": "3p-weekly",
                                    "window": "weekly",
                                    "remaining_fraction": 1,
                                    "reset_time": "1970-01-01T00:00:00Z",
                                },
                            ],
                        },
                    ]
                },
            }
        }
        parsed = core._parse_agy_usage_limits(payload)
        self.assertEqual(
            [item["label"] for item in parsed],
            ["Gemini weekly", "Gemini 5-hour", "Claude + GPT weekly"],
        )
        self.assertAlmostEqual(parsed[0]["percent"], 0.5351, places=4)
        self.assertEqual(parsed[0]["capacityUsd"], 18.5)
        self.assertEqual(parsed[0]["resetsAt"], "2026-12-08T08:43:54Z")
        self.assertEqual(parsed[2]["resetsAt"], "")

        self.assertTrue(
            core._is_agy_limits_incomplete([
                {"label": "Session (5-hour)", "percent": 0.0, "resetsAt": ""},
                {"label": "Weekly (7-day)", "percent": 0.0, "resetsAt": ""},
            ])
        )
        self.assertFalse(core._is_agy_limits_incomplete(parsed))

        with tempfile.TemporaryDirectory() as tmp:
            cache = Path(tmp)
            (cache / "agy-limits-test.json").write_text(
                '{"fetchedAtMs": 9999999999999, "limits": [{"label": "Session (5-hour)", "percent": 0.0, "resetsAt": ""}]}',
                encoding="utf-8",
            )
            fake_cli = subprocess.CompletedProcess([], 0, stdout=core.json.dumps(payload), stderr="")

            def fake_run(cmd, **kwargs):
                if cmd[0] == "omarchy":
                    return subprocess.CompletedProcess(cmd, 0, stdout="", stderr="")
                return fake_cli

            with mock.patch.object(core, "AGENT_CACHE_DIR", cache), \
                 mock.patch.object(core, "_LAST_AGY_REFRESH", 0.0), \
                 mock.patch.object(core, "_find_agy_bin", return_value="/usr/bin/agy"), \
                 mock.patch.object(core.subprocess, "run", side_effect=fake_run):
                core.maybe_refresh_agy(force=True, active_account="nath@example.org")

                self.assertEqual(
                    [item["label"] for item in core.read_limits_for_provider("agy", active_account="nath@example.org")],
                    ["Gemini weekly", "Gemini 5-hour", "Claude + GPT weekly"],
                )
                # Different account must not reuse antigravity-limits.json written for nath
                self.assertEqual(
                    [item["label"] for item in core.read_limits_for_provider("agy", active_account="other@example.org")],
                    ["Session (5-hour)"],
                )


if __name__ == "__main__":
    unittest.main()
