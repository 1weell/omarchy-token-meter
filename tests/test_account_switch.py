import base64
import importlib.machinery
import importlib.util
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest import mock

PATH = Path(__file__).resolve().parents[1] / "bin" / "omatokens-accounts"
loader = importlib.machinery.SourceFileLoader("account_switch", str(PATH))
spec = importlib.util.spec_from_loader(loader.name, loader)
module = importlib.util.module_from_spec(spec)
loader.exec_module(module)


def credential(provider, email):
    if provider == "agy":
        return json.dumps({"id_token_email": email, "refresh_token": "secret"}).encode()
    payload = base64.urlsafe_b64encode(json.dumps({"email": email}).encode()).decode().rstrip("=")
    return json.dumps({"tokens": {"id_token": "a." + payload + ".b", "refresh_token": "secret"}}).encode()


class AccountSwitchTests(unittest.TestCase):
    def test_switch_both_providers_and_preserve_current(self):
        for provider in ("codex", "agy"):
            with self.subTest(provider=provider), tempfile.TemporaryDirectory() as tmp:
                root = Path(tmp)
                a = credential(provider, "a@example.org")
                b = credential(provider, "b@example.org")
                current = [a]
                saved = {}
                def secret_command(args, data=None):
                    if args[0] == "lookup" and args[1:3] == ["service", "gemini"]:
                        return current[0]
                    if args[0] == "store" and "gemini" in args:
                        current[0] = data
                        return b""
                    k = args[-1]
                    if args[0] == "store":
                        saved[k] = data
                        return b""
                    return saved[k]
                state = root / "state"
                auth = root / "auth.json"
                auth.write_bytes(a)
                def get_live(p):
                    return current[0] if p == "agy" else auth.read_bytes()
                with mock.patch.object(module, "STATE", state), \
                     mock.patch.object(module, "CATALOG", state / "accounts.json"), \
                     mock.patch.object(module, "AUTH", auth), \
                     mock.patch.object(module, "AGY_AUTH", root / "agy-auth.json"), \
                     mock.patch.object(module, "command", side_effect=secret_command), \
                     mock.patch.object(module, "live", side_effect=get_live), \
                     mock.patch.object(module, "sync") as sync, \
                     mock.patch.object(module.subprocess, "run", return_value=subprocess.CompletedProcess([], 0)) as run, \
                     mock.patch("builtins.print"):
                    module.remember([], provider, "b@example.org", b)
                    with mock.patch("sys.argv", ["switch", "switch", provider, "b@example.org"]):
                        module.main()
                    self.assertEqual(get_live(provider), b)
                    self.assertEqual(saved[module.key(provider, "a@example.org")], a)
                    self.assertNotIn(b"secret", module.CATALOG.read_bytes())
                    sync.assert_called_once()
                    if provider == "codex":
                        self.assertEqual(run.call_args.args[0], ["codex", "app-server", "daemon", "restart"])
                    else:
                        run.assert_not_called()

    def test_rejects_unidentified_credentials(self):
        for provider in ("codex", "agy"):
            with self.subTest(provider=provider), self.assertRaises(RuntimeError):
                module.account(provider, b"{}")


class AccountSwitchFailureTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.state = self.root / "state"
        self.auth = self.root / "auth.json"
        self.target = credential("codex", "b@example.org")
        self.current = credential("codex", "a@example.org")
        self.auth.write_bytes(self.current)
        patches = [
            mock.patch.object(module, "STATE", self.state),
            mock.patch.object(module, "CATALOG", self.state / "accounts.json"),
            mock.patch.object(module, "AUTH", self.auth),
            mock.patch.object(module, "catalog", return_value=[{"provider": "codex", "email": "b@example.org"}]),
            mock.patch.object(module, "get_secret", return_value=self.target),
            mock.patch.object(module, "remember"),
            mock.patch.object(module, "sync"),
            mock.patch.object(module.subprocess, "run", return_value=subprocess.CompletedProcess([], 0)),
            mock.patch("sys.argv", ["switch", "switch", "codex", "b@example.org"]),
            mock.patch("builtins.print"),
        ]
        for patch in patches:
            patch.start()
            self.addCleanup(patch.stop)

    def test_concurrent_login_is_not_overwritten(self):
        other = credential("codex", "c@example.org")
        with mock.patch.object(module, "live", side_effect=[self.current, other]):
            with self.assertRaisesRegex(RuntimeError, "Login mudou"):
                module.main()
        self.assertEqual(self.auth.read_bytes(), self.current)

    def test_read_error_does_not_count_as_logged_out(self):
        with mock.patch.object(module, "live", side_effect=PermissionError("denied")):
            with self.assertRaises(PermissionError):
                module.main()
        self.assertEqual(self.auth.read_bytes(), self.current)

    def test_restore_after_codex_logout(self):
        self.auth.unlink()
        module.main()
        self.assertEqual(self.auth.read_bytes(), self.target)

    def test_restart_failure_restores_previous_login(self):
        module.subprocess.run.return_value = subprocess.CompletedProcess([], 1)
        with self.assertRaisesRegex(RuntimeError, "Falhou reinício"):
            module.main()
        self.assertEqual(self.auth.read_bytes(), self.current)

    def test_failed_verification_restores_previous_login(self):
        other = credential("codex", "c@example.org")
        with mock.patch.object(module, "live", side_effect=[self.current, self.current, other, self.target]):
            with self.assertRaisesRegex(RuntimeError, "verificar a troca"):
                module.main()
        self.assertEqual(self.auth.read_bytes(), self.current)

    def test_keyring_error_is_distinct_from_missing_item(self):
        with mock.patch.object(module.subprocess, "run") as run:
            run.return_value = subprocess.CompletedProcess([], 1, b"", b"")
            with self.assertRaises(module.NoActiveLogin):
                module.command(["lookup", "service", "gemini"])
            run.return_value = subprocess.CompletedProcess([], 1, b"", b"keyring unavailable")
            with self.assertRaises(RuntimeError) as caught:
                module.command(["lookup", "service", "gemini"])
            self.assertNotIsInstance(caught.exception, module.NoActiveLogin)


if __name__ == "__main__":
    unittest.main()
