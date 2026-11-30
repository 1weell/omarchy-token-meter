import importlib.machinery
import importlib.util
from contextlib import closing
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

PATH = Path(__file__).resolve().parents[1] / "bin" / "omatokens-web"
loader = importlib.machinery.SourceFileLoader("analytics_web", str(PATH))
spec = importlib.util.spec_from_loader(loader.name, loader)
web = importlib.util.module_from_spec(spec)
loader.exec_module(web)


class ExportPrivacyTests(unittest.TestCase):
    def test_quota_segmentation_respects_reset_timestamp_and_small_drop(self):
        points = [[1, 0.1], [2, 0.2], [3, 0.21], [4, 0.209], [5, 0.3]]
        segment, events = web._quota_reset_segments(points, ["a", "a", "b", "b", "b"])
        self.assertEqual(events, [3, 4])
        self.assertEqual(segment, points[3:])

    def test_quota_api_never_projects_stale_points(self):
        with tempfile.TemporaryDirectory() as directory:
            db = Path(directory) / "tokens.db"
            with closing(sqlite3.connect(db)) as conn, conn:
                conn.executescript("CREATE TABLE provider_meta (provider TEXT, name TEXT, tier TEXT, active_account TEXT, balance_remaining REAL, balance_funded REAL, balance_spent REAL, currency TEXT, limits_json TEXT, updated_at TEXT); CREATE TABLE account_limits (provider TEXT, account TEXT, limits_json TEXT, updated_ts INTEGER, tier TEXT); CREATE TABLE daily_totals (provider TEXT, account TEXT, model TEXT, total_tokens INTEGER, date TEXT); CREATE TABLE quota_snapshots (id INTEGER PRIMARY KEY, ts INTEGER, provider TEXT, account TEXT, label TEXT, percent REAL, resets_at TEXT, seen_ts INTEGER);")
                conn.executemany("INSERT INTO quota_snapshots VALUES (?, ?, 'codex', 'test', '5h', ?, '', ?)", [(1, 90000, 0.1, 90000), (2, 92000, 0.4, 92000)])
            with mock.patch.object(web, "TOKENS_DB_PATH", db), mock.patch.object(web, "_load_config_ro", return_value={}), mock.patch.object(web.CORE, "compute_quotas", return_value=[]), mock.patch.object(web.time, "time", return_value=100000):
                result = web.api_quota_history({"hours": "48"})
            bucket = result["buckets"][0]
            self.assertEqual(bucket["forecast_status"], "stale")
            self.assertIsNone(bucket["eta_hours_to_100"])
            self.assertIsNone(bucket["pace_pct_per_hour"])
            with closing(sqlite3.connect(db)) as conn, conn:
                conn.execute("UPDATE quota_snapshots SET ts=75000, seen_ts=75000 WHERE id=1")
                conn.execute("UPDATE quota_snapshots SET ts=80000, seen_ts=80000 WHERE id=2")
                conn.execute("INSERT INTO quota_snapshots VALUES (3, 99990, 'codex', 'test', '5h', 0.5, '', 99990)")
            with mock.patch.object(web, "TOKENS_DB_PATH", db), mock.patch.object(web, "_load_config_ro", return_value={}), mock.patch.object(web.CORE, "compute_quotas", return_value=[]), mock.patch.object(web.time, "time", return_value=100000):
                bucket = web.api_quota_history({"hours": "48"})["buckets"][0]
            self.assertIsNone(bucket["eta_hours_to_100"])
            self.assertIsNone(bucket["pace_pct_per_hour"])
            self.assertEqual(bucket["forecast_status"], "insufficient_recent_samples")
    def test_reference_score_never_claims_high_confidence(self):
        self.assertEqual(web._value_score(0.5, 0.1, 80, 0)[2], "low")
    def test_manual_task_is_local_and_never_infers_account(self):
        with tempfile.TemporaryDirectory() as directory:
            env = dict(os.environ, XDG_DATA_HOME=directory)
            command = [sys.executable, str(PATH.parent / "omatokens-task"), "--provider", "codex", "--model", "model", "--category", "coding", "--outcome", "success", "--input", "100", "--output", "10", "--cache-read", "30", "--cache-create", "0"]
            subprocess.run(command, env=env, check=True, capture_output=True)
            path = Path(directory) / "omarchy-tokens" / "task-observations.jsonl"
            self.assertEqual(path.stat().st_mode & 0o777, 0o600)
            self.assertNotIn("account", json.loads(path.read_text()))
            with mock.patch.object(web, "DATA_DIR", path.parent):
                result = web._manual_task_summary("0000-00-00", "9999-12-31", "", "", "")
                self.assertEqual((result[0]["tasks"], result[0]["successes"], result[0]["tokens"]), (1, 1, 140))
                self.assertEqual(web._manual_task_summary("0000-00-00", "9999-12-31", "", "account", ""), [])
    def test_quota_forecast_requires_fresh_observation_and_change(self):
        now = 100000
        self.assertEqual(web._quota_forecast_status(now - 901, now - 1000, now + 100, now), "stale")
        self.assertEqual(web._quota_forecast_status(now - 10, now - 11000, now + 100, now), "insufficient_recent_change")
        self.assertEqual(web._quota_forecast_status(now - 10, now - 100, now + 100, now), "available")
        self.assertEqual(web._quota_forecast_status(now - 100, now - 100, now - 50, now), "expired")
    def test_filtered_json_anonymizes_rows_and_metadata(self):
        with tempfile.TemporaryDirectory() as directory:
            db = Path(directory) / "tokens.db"
            with closing(sqlite3.connect(db)) as conn, conn:
                conn.execute("CREATE TABLE daily_totals (date TEXT, provider TEXT, account TEXT, model TEXT, input_tokens INTEGER, output_tokens INTEGER, cache_read_tokens INTEGER, cache_creation_tokens INTEGER, total_tokens INTEGER)")
                conn.execute("INSERT INTO daily_totals VALUES ('2026-01-01', 'codex', 'private@example.org', 'model', 1, 2, 0, 0, 3)")
            with mock.patch.object(web, "TOKENS_DB_PATH", db), mock.patch.object(web, "_load_config_ro", return_value={}):
                data, _, _ = web.api_export({"period": "custom", "start_date": "2026-01-01", "end_date": "2026-01-01", "account": "private@example.org", "anonymize": "1"}, "json")
            self.assertNotIn(b"private@example.org", data)
            payload = json.loads(data)
            self.assertEqual(payload["row_count"], 1)
            self.assertEqual(payload["filters"]["account"], payload["rows"][0]["account"])
            with mock.patch.object(web, "TOKENS_DB_PATH", db), mock.patch.object(web, "_load_config_ro", return_value={}):
                data, _, _ = web.api_export({"start_date": "2026-01-01", "end_date": "2026-01-01", "account": "all", "anonymize": "1"}, "json")
            self.assertEqual(json.loads(data)["filters"]["account"], "all")
            self.assertNotIn(b"private@example.org", data)

    def test_peak_hour_respects_selected_period(self):
        with tempfile.TemporaryDirectory() as directory:
            db = Path(directory) / "tokens.db"
            with closing(sqlite3.connect(db)) as conn, conn:
                conn.execute("CREATE TABLE daily_totals (date TEXT, provider TEXT, account TEXT, model TEXT, input_tokens INTEGER, output_tokens INTEGER, cache_read_tokens INTEGER, cache_creation_tokens INTEGER, total_tokens INTEGER)")
                conn.execute("CREATE TABLE samples (date TEXT, hour INTEGER, provider TEXT, account TEXT, model TEXT, total_tokens INTEGER)")
                conn.executemany("INSERT INTO samples VALUES (?, ?, 'codex', 'test', 'model', ?)", [("2026-01-01", 8, 10), ("2026-01-02", 20, 1000)])
            with mock.patch.object(web, "TOKENS_DB_PATH", db), mock.patch.object(web, "_load_config_ro", return_value={}), mock.patch.object(web.CORE, "compute_quotas", return_value=[]), mock.patch.object(web, "_collect_transcript_model_errors", return_value={}):
                result = web.api_insights({"start_date": "2026-01-01", "end_date": "2026-01-01"})
            peak = next(item for item in result["insights"] if item["id"] == "peak_hour")
            self.assertEqual(peak["metric_value"], 8)

    def test_cost_series_cache_share_and_missing_input(self):
        with tempfile.TemporaryDirectory() as directory:
            db = Path(directory) / "tokens.db"
            with closing(sqlite3.connect(db)) as conn, conn:
                conn.execute("CREATE TABLE daily_totals (date TEXT, provider TEXT, account TEXT, model TEXT, input_tokens INTEGER, output_tokens INTEGER, cache_read_tokens INTEGER, cache_creation_tokens INTEGER, total_tokens INTEGER)")
                conn.execute("CREATE TABLE provider_meta (provider TEXT, name TEXT, tier TEXT, balance_funded REAL, balance_remaining REAL, balance_spent REAL)")
                conn.execute("INSERT INTO daily_totals VALUES ('2026-01-01', 'codex', 'test', 'model', 25, 10, 75, 0, 110)")
                conn.execute("INSERT INTO daily_totals VALUES ('2026-01-02', 'codex', 'test', 'model', 0, 10, 0, 0, 10)")
            with mock.patch.object(web, "TOKENS_DB_PATH", db), mock.patch.object(web, "_load_config_ro", return_value={}):
                result = web.api_costs({"start_date": "2026-01-01", "end_date": "2026-01-02"})
            self.assertEqual(result["by_period"][0]["cache_hit_pct"], 75.0)
            self.assertIsNone(result["by_period"][1]["cache_hit_pct"])

    def test_spike_uses_prior_matching_weekdays(self):
        with tempfile.TemporaryDirectory() as directory:
            db = Path(directory) / "tokens.db"
            with closing(sqlite3.connect(db)) as conn, conn:
                conn.execute("CREATE TABLE daily_totals (date TEXT, provider TEXT, account TEXT, model TEXT, input_tokens INTEGER, output_tokens INTEGER, cache_read_tokens INTEGER, cache_creation_tokens INTEGER, total_tokens INTEGER)")
                conn.execute("CREATE TABLE samples (date TEXT, hour INTEGER, provider TEXT, account TEXT, model TEXT, total_tokens INTEGER)")
                conn.executemany("INSERT INTO daily_totals VALUES (?, 'codex', 'test', 'model', ?, 0, 0, 0, ?)", [(day, tokens, tokens) for day, tokens in [("2026-01-05", 100), ("2026-01-12", 120), ("2026-01-19", 80), ("2026-01-26", 300)]])
            with mock.patch.object(web, "TOKENS_DB_PATH", db), mock.patch.object(web, "_load_config_ro", return_value={}), mock.patch.object(web.CORE, "compute_quotas", return_value=[]), mock.patch.object(web, "_collect_transcript_model_errors", return_value={}):
                result = web.api_insights({"start_date": "2026-01-26", "end_date": "2026-01-26"})
            anomaly = next(item for item in result["insights"] if item["id"] == "volume_anomaly")
            self.assertEqual((anomaly["date"], anomaly["metric_value"]), ("2026-01-26", 3.0))

    def test_overview_reports_unsplit_coverage(self):
        with tempfile.TemporaryDirectory() as directory:
            db = Path(directory) / "tokens.db"
            with closing(sqlite3.connect(db)) as conn, conn:
                conn.execute("CREATE TABLE daily_totals (date TEXT, provider TEXT, account TEXT, model TEXT, input_tokens INTEGER, output_tokens INTEGER, cache_read_tokens INTEGER, cache_creation_tokens INTEGER, total_tokens INTEGER)")
                conn.execute("CREATE TABLE samples (ts INTEGER, date TEXT, provider TEXT, account TEXT, model TEXT, total_tokens INTEGER)")
                conn.execute("CREATE TABLE quota_snapshots (ts INTEGER)")
                conn.executemany("INSERT INTO daily_totals VALUES ('2026-01-01', 'codex', 'test', ?, ?, 0, 0, 0, ?)", [("daily-aggregate", 25, 25), ("model", 75, 75)])
                conn.execute("INSERT INTO daily_totals VALUES ('2025-12-31', 'codex', 'test', 'model', 40, 0, 0, 0, 40)")
                conn.execute("INSERT INTO samples VALUES (1, '2026-01-01', 'codex', 'test', 'model', 120)")
            with mock.patch.object(web, "TOKENS_DB_PATH", db), mock.patch.object(web, "_load_config_ro", return_value={}), mock.patch.object(web.CORE, "compute_quotas", return_value=[]):
                result = web.api_overview({"start_date": "2026-01-01", "end_date": "2026-01-01", "compare": "1"})
            self.assertEqual(result["data_quality"]["unsplit_tokens"], 25)
            self.assertEqual(result["data_quality"]["unsplit_share_pct"], 25.0)
            self.assertEqual(result["data_quality"]["sample_minus_daily_tokens"], 20)
            self.assertEqual(result["data_quality"]["token_provenance"], "mixed_or_unknown")
            self.assertEqual(result["account_comparison"][0]["current"]["tokens"], 100)
            self.assertEqual(result["account_comparison"][0]["previous"]["tokens"], 40)


if __name__ == "__main__":
    unittest.main()
