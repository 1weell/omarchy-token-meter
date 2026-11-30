import importlib.machinery
import importlib.util
from pathlib import Path
import unittest
import sqlite3
import tempfile
from contextlib import nullcontext
from unittest import mock

path = Path(__file__).resolve().parents[1] / "bin" / "omatokens"
loader = importlib.machinery.SourceFileLoader("token_core_test", str(path))
spec = importlib.util.spec_from_loader(loader.name, loader)
core = importlib.util.module_from_spec(spec)
loader.exec_module(core)


class TokenSplitTests(unittest.TestCase):
    def test_failed_automatic_scan_does_not_stop_sync(self):
        conn = sqlite3.connect(":memory:")
        self.addCleanup(conn.close)
        conn.execute("CREATE TABLE meta_kv (k TEXT, v TEXT)")
        with mock.patch.object(core, "detect_active_account", return_value="test"), mock.patch.object(core, "_scan_agy_transcripts", side_effect=core.AGYBackfillIncomplete("incomplete")), mock.patch.object(core, "_sync_lock", return_value=nullcontext()), mock.patch.object(core, "read_usage_files", return_value={}), mock.patch.object(core, "backfill_if_needed"), mock.patch("sys.stderr"):
            self.assertEqual(core.sync_once(conn, {}), 0)
            with self.assertRaises(core.AGYBackfillIncomplete):
                core.sync_once(conn, {}, force_backfill=True)
    def test_rounding_preserves_total(self):
        usage = {"inputTokens": 1, "outputTokens": 0, "cacheReadInputTokens": 1, "cacheCreationInputTokens": 1}
        for total in range(1, 100):
            with self.subTest(total=total):
                split = core._split_by_model_ratio(total, usage)
                self.assertEqual(sum(split), total)
                self.assertTrue(all(value >= 0 for value in split))
                self.assertEqual(split[1], 0)

    def test_incomplete_backfill_does_not_replace_history(self):
        conn = sqlite3.connect(":memory:")
        self.addCleanup(conn.close)
        conn.executescript("CREATE TABLE daily_totals (date TEXT, provider TEXT, account TEXT, model TEXT, input_tokens INTEGER, output_tokens INTEGER, cache_read_tokens INTEGER, cache_creation_tokens INTEGER, total_tokens INTEGER); CREATE TABLE meta_kv (k TEXT PRIMARY KEY, v TEXT);")
        conn.execute("INSERT INTO daily_totals VALUES ('2026-01-01', 'agy', 'test', 'model', 100, 0, 0, 0, 100)")
        with self.assertRaisesRegex(RuntimeError, "does not cover"):
            core._apply_agy_transcripts_backfill(conn, {("2026-01-01", "test", "model"): [50, 0, 0, 0, 50]})
        self.assertEqual(conn.execute("SELECT total_tokens FROM daily_totals").fetchone()[0], 100)
        self.assertEqual(conn.execute("SELECT count(*) FROM meta_kv").fetchone()[0], 0)
        self.assertFalse(core._apply_agy_transcripts_backfill(conn, {}))
        self.assertEqual(conn.execute("SELECT count(*) FROM meta_kv").fetchone()[0], 0)

    def test_malformed_transcript_aborts_scan(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            log = root / "brain" / "fixture" / ".system_generated" / "logs"
            log.mkdir(parents=True)
            (log / "transcript.jsonl").write_text('{"model":"test","input_tokens":10}\n{broken\n')
            with mock.patch.object(core, "AGY_DIR", root), self.assertRaisesRegex(RuntimeError, "scan incomplete"):
                core._scan_agy_transcripts({})

    def test_complete_backfill_preserves_uncovered_prior(self):
        conn = sqlite3.connect(":memory:")
        self.addCleanup(conn.close)
        conn.executescript("CREATE TABLE daily_totals (date TEXT, provider TEXT, account TEXT, model TEXT, input_tokens INTEGER, output_tokens INTEGER, cache_read_tokens INTEGER, cache_creation_tokens INTEGER, total_tokens INTEGER, PRIMARY KEY(date,provider,account,model)); CREATE TABLE meta_kv (k TEXT PRIMARY KEY, v TEXT);")
        conn.executemany("INSERT INTO daily_totals VALUES (?, 'agy', 'test', ?, ?, 0, 0, 0, ?)", [("2026-01-01", "model", 100, 100), ("prior", "historical", 20, 20)])
        self.assertTrue(core._apply_agy_transcripts_backfill(conn, {("2026-01-01", "test", "model"): [120, 0, 0, 0, 120]}))
        self.assertEqual(conn.execute("SELECT date,total_tokens FROM daily_totals ORDER BY date").fetchall(), [("2026-01-01", 120), ("prior", 20)])


if __name__ == "__main__":
    unittest.main()
