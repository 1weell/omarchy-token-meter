import importlib.machinery
import importlib.util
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


if __name__ == "__main__":
    unittest.main()
