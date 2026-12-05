import importlib.util
from pathlib import Path
import sqlite3
import unittest

PATH = Path(__file__).resolve().parents[1] / "bin" / "quota_capacity.py"
spec = importlib.util.spec_from_file_location("quota_capacity", PATH)
quota_capacity = importlib.util.module_from_spec(spec)
spec.loader.exec_module(quota_capacity)


class Core:
    RATE_TABLE_VERSION = "test-rates"

    @staticmethod
    def _normalize_quota_label(label):
        return label.strip()

    @staticmethod
    def _quota_window_seconds(label):
        return 5 * 3600 if "5h" in label.lower() or "session" in label.lower() else 7 * 86400 if "week" in label.lower() else None

    @staticmethod
    def _parse_quota_reset_timestamp(reset):
        try:
            return int(reset)
        except (TypeError, ValueError):
            return None

    @staticmethod
    def _model_matches_quota_label(provider, model, label):
        return True

    @staticmethod
    def _estimate_usd(provider, inp, outp, cread, ccreate, total, model=""):
        return total / 1_000_000

    @staticmethod
    def _model_pricing_and_role_meta(provider, model=""):
        return ((1, 1, 1, 1), "test", False)


def make_db(with_metadata=True):
    conn = sqlite3.connect(":memory:")
    conn.row_factory = sqlite3.Row
    tier = ", tier TEXT, tier_source TEXT" if with_metadata else ""
    source_ts = ", source_ts INTEGER" if with_metadata else ""
    conn.executescript(
        "CREATE TABLE quota_snapshots (id INTEGER PRIMARY KEY, ts INTEGER, provider TEXT, account TEXT, label TEXT, percent REAL, resets_at TEXT"
        + tier + source_ts + ");"
        "CREATE TABLE samples (ts INTEGER, provider TEXT, account TEXT, model TEXT, input_tokens INTEGER, output_tokens INTEGER, cache_read_tokens INTEGER, cache_creation_tokens INTEGER, total_tokens INTEGER, synthetic INTEGER DEFAULT 0);"
    )
    return conn


class CapacityHistoryTests(unittest.TestCase):
    def test_estimates_only_aligned_usage_and_compares_consecutive_weeks(self):
        conn = make_db()
        # Two observed intervals, both same tier/reset. ts is collector time;
        # source_ts is provider observation time used for sample alignment.
        snapshots = [
            (1, 1767484800, "codex", "a", "Weekly (7-day)", .10, "1768089600", "pro", "api", 1767484800),
            (2, 1767502800, "codex", "a", "Weekly (7-day)", .30, "1768089600", "pro", "api", 1767502800),
            (3, 1768089600, "codex", "a", "Weekly (7-day)", .10, "1768694400", "pro", "api", 1768089600),
            (4, 1768107600, "codex", "a", "Weekly (7-day)", .30, "1768694400", "pro", "api", 1768107600),
        ]
        conn.executemany("INSERT INTO quota_snapshots VALUES (?,?,?,?,?,?,?,?,?,?)", snapshots)
        # In-range sample per interval, plus sample on open left boundary (excluded).
        conn.executemany("INSERT INTO samples (ts,provider,account,model,input_tokens,output_tokens,cache_read_tokens,cache_creation_tokens,total_tokens) VALUES (?,?,?,?,?,?,?,?,?)", [
            (1767484800, "codex", "a", "m", 9_000_000, 0, 0, 0, 9_000_000),
            (1767488400, "codex", "a", "m", 20_000_000, 0, 0, 0, 20_000_000),
            (1768093200, "codex", "a", "m", 40_000_000, 0, 0, 0, 40_000_000),
        ])
        conn.execute("INSERT INTO samples VALUES (1767500000,'codex','a','m',90000000,0,0,0,90000000,1)")
        result = quota_capacity.build_capacity_history(conn, Core, 1768400000, [{"account": "a"}])
        self.assertEqual(result["rate_table_version"], "test-rates")
        self.assertEqual(result["reported"], [])
        weeks = result["series"][0]["weeks"]
        self.assertEqual([w["week"] for w in weeks], ["2025-12-29", "2026-01-05"])
        self.assertEqual([w["observed_usage_usd"] for w in weeks], [20.0, 40.0])
        self.assertEqual([w["estimated_usd"] for w in weeks], [100.0, 200.0])
        self.assertEqual(weeks[1]["change_pct"], 100.0)

    def test_different_reset_and_missing_tier_do_not_blend(self):
        conn = make_db()
        conn.executemany("INSERT INTO quota_snapshots VALUES (?,?,?,?,?,?,?,?,?,?)", [
            (1, 1000, "codex", "a", "5h", .1, "4000", "pro", "api", 1000),
            (2, 2000, "codex", "a", "5h", .4, "5000", "pro", "api", 2000),
            (3, 3000, "codex", "a", "5h", .8, "5000", "team", "api", 3000),
        ])
        conn.execute("INSERT INTO samples (ts,provider,account,model,input_tokens,output_tokens,cache_read_tokens,cache_creation_tokens,total_tokens) VALUES (1500,'codex','a','m',1000000,0,0,0,1000000)")
        conn.execute("INSERT INTO samples (ts,provider,account,model,input_tokens,output_tokens,cache_read_tokens,cache_creation_tokens,total_tokens) VALUES (2500,'codex','a','m',1000000,0,0,0,1000000)")
        result = quota_capacity.build_capacity_history(conn, Core, 3000, [])
        self.assertEqual(result["series"], [])

    def test_legacy_schema_supported_but_tier_not_inferred(self):
        conn = make_db(with_metadata=False)
        conn.executemany("INSERT INTO quota_snapshots VALUES (?,?,?,?,?,?,?)", [
            (1, 1000, "codex", "a", "5h", .1, "5000"),
            (2, 2000, "codex", "a", "5h", .3, "5000"),
        ])
        conn.execute("INSERT INTO samples (ts,provider,account,model,input_tokens,output_tokens,cache_read_tokens,cache_creation_tokens,total_tokens) VALUES (1500,'codex','a','m',20000000,0,0,0,20000000)")
        result = quota_capacity.build_capacity_history(conn, Core, 3000, [])
        self.assertIsNone(result["series"][0]["tier"])
        self.assertTrue(result["series"][0]["weeks"][0]["legacy"])
        self.assertIsNone(result["series"][0]["weeks"][0]["change_pct"])

    def test_invalid_source_skew_reset_and_total_only_samples_are_excluded(self):
        conn = make_db()
        base = 1767484800
        reset = str(base + 4 * 3600)
        conn.executemany("INSERT INTO quota_snapshots VALUES (?,?,?,?,?,?,?,?,?,?)", [
            (1, base, "codex", "a", "5h", .1, reset, "pro", "api", base),
            # A source observation too far from its collector timestamp is unverified.
            (2, base + 18000, "codex", "a", "5h", .4, reset, "pro", "api", base + 16000),
        ])
        conn.execute(
            "INSERT INTO samples (ts,provider,account,model,input_tokens,output_tokens,cache_read_tokens,cache_creation_tokens,total_tokens) "
            "VALUES (?,?,?,?,?,?,?,?,?)",
            (base + 3600, "codex", "a", "m", 0, 0, 0, 0, 20_000_000),
        )
        result = quota_capacity.build_capacity_history(conn, Core, base + 20000, [])
        self.assertEqual(result["series"], [])

    def test_week_capacity_divides_aggregated_spend_by_aggregated_burn_and_dedupes_source(self):
        conn = make_db()
        base = 1767484800
        conn.executemany("INSERT INTO quota_snapshots VALUES (?,?,?,?,?,?,?,?,?,?)", [
            (1, base, "codex", "a", "Weekly (7-day)", .1, str(base + 6 * 86400), "pro", "api", base),
            (2, base + 18000, "codex", "a", "Weekly (7-day)", .2, str(base + 6 * 86400), "pro", "api", base + 18000),
            # Same verified source timestamp; this duplicate must not add burn.
            (3, base + 18030, "codex", "a", "Weekly (7-day)", .2, str(base + 6 * 86400), "pro", "api", base + 18000),
            (4, base + 36000, "codex", "a", "Weekly (7-day)", .5, str(base + 6 * 86400), "pro", "api", base + 36000),
        ])
        conn.executemany("INSERT INTO samples (ts,provider,account,model,input_tokens,output_tokens,cache_read_tokens,cache_creation_tokens,total_tokens) VALUES (?,?,?,?,?,?,?,?,?)", [
            (base + 3600, "codex", "a", "m", 10_000_000, 0, 0, 0, 10_000_000),
            (base + 27000, "codex", "a", "m", 60_000_000, 0, 0, 0, 60_000_000),
        ])
        result = quota_capacity.build_capacity_history(conn, Core, base + 200000, [])
        week = result["series"][0]["weeks"][0]
        self.assertEqual(week["observed_usage_usd"], 70.0)
        self.assertEqual(week["observed_burn"], .4)
        self.assertEqual(week["estimated_usd"], 175.0)
        self.assertEqual(week["windows"], 1)
        self.assertEqual(week["intervals"], 2)


if __name__ == "__main__":
    unittest.main()
