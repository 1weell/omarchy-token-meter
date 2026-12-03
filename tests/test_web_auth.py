import importlib.machinery
import importlib.util
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import tempfile
import threading
import time
import urllib.error
import urllib.request
import unittest
from http.server import ThreadingHTTPServer
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
WEB_PATH = ROOT / "bin" / "omatokens-web"
loader = importlib.machinery.SourceFileLoader("web_auth_under_test", str(WEB_PATH))
spec = importlib.util.spec_from_loader(loader.name, loader)
web = importlib.util.module_from_spec(spec)
loader.exec_module(web)


class WebAuthTests(unittest.TestCase):
    def test_unrelated_token_parent_permissions_are_preserved(self):
        with tempfile.TemporaryDirectory() as tmp:
            directory = Path(tmp) / "shared"
            directory.mkdir(mode=0o755)
            directory.chmod(0o755)
            token_path = directory / "web.token"
            web._write_private_file(token_path, "private-token")
            self.assertEqual(stat.S_IMODE(directory.stat().st_mode), 0o755)
            self.assertEqual(stat.S_IMODE(token_path.stat().st_mode), 0o600)

    def test_unsafe_world_writable_token_parent_is_rejected_unchanged(self):
        with tempfile.TemporaryDirectory() as tmp:
            directory = Path(tmp) / "unsafe"
            directory.mkdir(mode=0o700)
            directory.chmod(0o777)
            with self.assertRaisesRegex(RuntimeError, "world-writable"):
                web._write_private_file(directory / "web.token", "private-token")
            self.assertEqual(stat.S_IMODE(directory.stat().st_mode), 0o777)
            self.assertFalse((directory / "web.token").exists())

    def test_lock_hides_hidden_elements_and_clears_dashboard_dom(self):
        css = (ROOT / "web" / "styles.css").read_text()
        app = (ROOT / "web" / "app.js").read_text()
        self.assertRegex(css, r"\[hidden\]\s*\{\s*display:\s*none\s*!important")
        locked = re.search(r"function setLockedState\(\)\s*\{(.*?)\n\}", app, re.S)
        self.assertIsNotNone(locked)
        body = locked.group(1)
        for marker in (
            "el.contentRoot.replaceChildren()",
            "el.providerFilter",
            "el.accountFilter",
            "el.modelFilter",
            "el.drawerBody.replaceChildren()",
            "el.drawerTitle.textContent = \"\"",
            "el.tooltip.replaceChildren()",
            "el.contentRoot.hidden = true",
            "state.filters = null",
            "state.authEpoch++",
        ):
            self.assertIn(marker, body)
        self.assertRegex(app, r"if \(!state\.authenticated \|\| authEpoch !== state\.authEpoch\) return")
        self.assertIn("const isCurrentAuth = () => state.authenticated && authEpoch === state.authEpoch", app)

    def test_initial_token_creation_is_serialized_across_threads(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "state" / "web.token"
            barrier = threading.Barrier(10)
            count = 0
            count_lock = threading.Lock()
            original = web.secrets.token_urlsafe

            def make_token(length):
                nonlocal count
                with count_lock:
                    count += 1
                    serial = count
                time.sleep(0.02)
                return original(length) + str(serial)

            def create():
                barrier.wait(timeout=3)
                return web._load_or_create_token(path)

            with mock.patch.object(web.secrets, "token_urlsafe", side_effect=make_token):
                results = []
                errors = []

                def run():
                    try:
                        results.append(create())
                    except Exception as exc:  # surface worker exceptions in the test thread
                        errors.append(exc)

                workers = [threading.Thread(target=run) for _ in range(10)]
                for worker in workers:
                    worker.start()
                for worker in workers:
                    worker.join(timeout=5)
            self.assertFalse(errors, errors)
            self.assertEqual(len(results), 10)
            self.assertEqual(len(set(results)), 1)
            self.assertEqual(count, 1)

    def test_revoked_session_survives_reload_and_expired_entries_are_pruned(self):
        cookie, nonce, expiry = web._issue_session_cookie()
        web._revoke_session_nonce(nonce, expiry)
        self.assertEqual(stat.S_IMODE(web._revoked_nonces_path().stat().st_mode), 0o600)
        web._REVOKED_NONCES.clear()  # simulate a fresh handler/process memory state
        self.assertIn(nonce, web._reload_revoked_nonces())
        self.assertFalse(web._verify_session_cookie(cookie)[0])
        expired = "old-expired-nonce"
        web._REVOKED_NONCES[expired] = int(time.time()) - 1
        web._persist_revoked_nonces(web._REVOKED_NONCES)
        self.assertNotIn(expired, json.loads(web._revoked_nonces_path().read_text()))

    def test_revoked_nonce_file_symlink_fails_closed(self):
        cookie, _, _ = web._issue_session_cookie()
        target = Path(self.tmp.name) / "elsewhere.json"
        target.write_text("{}")
        web._revoked_nonces_path().symlink_to(target)
        self.assertFalse(web._verify_session_cookie(cookie)[0])

    def test_rotate_refuses_to_sighup_a_different_process(self):
        with mock.patch.object(web, "_is_pid_alive", return_value=True), \
             mock.patch.object(web, "_is_omatokens_web_process", return_value=False), \
             mock.patch.object(web.os, "kill") as kill:
            self.assertFalse(web._signal_web_server_reload(os.getpid()))
        kill.assert_not_called()

    def test_pid_file_cleanup_removes_only_this_process_record(self):
        old_path = web.PID_PATH
        try:
            with tempfile.TemporaryDirectory() as tmp:
                web.PID_PATH = Path(tmp) / "web.pid"
                web._write_pid_file(os.getpid(), 8765)
                web._cleanup_pid_file()
                self.assertFalse(web.PID_PATH.exists())
                web._write_pid_file(os.getpid() + 100000, 8765)
                web._cleanup_pid_file()
                self.assertTrue(web.PID_PATH.exists())
        finally:
            web.PID_PATH = old_path

    def test_private_token_permissions_symlink_safety_and_rotation(self):
        with tempfile.TemporaryDirectory() as tmp:
            directory = Path(tmp) / "state"
            token_path = directory / "web.token"
            token = web._load_or_create_token(token_path)
            self.assertGreaterEqual(len(token), 40)
            self.assertEqual(stat.S_IMODE(directory.stat().st_mode), 0o700)
            self.assertEqual(stat.S_IMODE(token_path.stat().st_mode), 0o600)
            self.assertNotEqual(token, web._load_or_create_token(token_path, rotate=True))
            link = Path(tmp) / "link"
            link.symlink_to(token_path)
            with self.assertRaises(RuntimeError):
                web._load_or_create_token(link)
            linked_dir = Path(tmp) / "linked-dir"
            linked_dir.symlink_to(directory)
            with self.assertRaises(RuntimeError):
                web._ensure_private_dir(linked_dir)

    def test_running_server_token_reload_invalidates_existing_cookie(self):
        with tempfile.TemporaryDirectory() as tmp:
            token_path = Path(tmp) / "web.token"
            old_token = "A" * 48
            web._write_private_file(token_path, old_token)
            old_path, active = web.TOKEN_PATH, web._ACTIVE_TOKEN
            try:
                web.TOKEN_PATH = token_path
                web._ACTIVE_TOKEN = old_token
                cookie, _, _ = web._issue_session_cookie(old_token)
                web._write_private_file(token_path, "B" * 48)
                web._handle_token_reload(0, None)
                self.assertEqual(web._ACTIVE_TOKEN, "B" * 48)
                self.assertFalse(web._verify_session_cookie(cookie)[0])
            finally:
                web.TOKEN_PATH, web._ACTIVE_TOKEN = old_path, active

    def test_cli_prints_and_rotates_token_in_isolated_state(self):
        with tempfile.TemporaryDirectory() as tmp:
            env = dict(os.environ, XDG_DATA_HOME=tmp)
            cmd = [os.sys.executable, str(WEB_PATH)]
            first = subprocess.run(cmd + ["--print-token"], env=env, capture_output=True, text=True, check=True).stdout.strip()
            subprocess.run(cmd + ["--rotate-token"], env=env, capture_output=True, text=True, check=True)
            second = subprocess.run(cmd + ["--print-token"], env=env, capture_output=True, text=True, check=True).stdout.strip()
            self.assertNotEqual(first, second)
            self.assertEqual((Path(tmp) / "omarchy-tokens" / "web.token").stat().st_mode & 0o777, 0o600)

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.old = (web._ACTIVE_TOKEN, web._ACTIVE_HOST, web._ACTIVE_PORT, web._ACTIVE_WEB_DIR, web.TOKEN_PATH)
        web.TOKEN_PATH = Path(self.tmp.name) / "web.token"
        web._ACTIVE_TOKEN = "T" * 48
        web._ACTIVE_HOST = "127.0.0.1"
        web._ACTIVE_WEB_DIR = ROOT / "web"
        web._REVOKED_NONCES.clear()
        web._reload_revoked_nonces()
        web._LOGIN_FAILURES.clear()
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), web.AnalyticsHandler)
        self.server.daemon_threads = True
        web._ACTIVE_PORT = self.server.server_port
        self.server.auth_token = web._ACTIVE_TOKEN
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.base = f"http://127.0.0.1:{self.server.server_port}"

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=2)
        web._ACTIVE_TOKEN, web._ACTIVE_HOST, web._ACTIVE_PORT, web._ACTIVE_WEB_DIR, web.TOKEN_PATH = self.old
        self.tmp.cleanup()

    def request(self, path, *, method="GET", headers=None, body=None):
        req = urllib.request.Request(self.base + path, data=body, headers=headers or {}, method=method)
        try:
            response = urllib.request.urlopen(req, timeout=2)
        except urllib.error.HTTPError as exc:
            response = exc
        return response.status, response.headers, response.read()

    def test_api_requires_auth_and_bearer_unlocks(self):
        for path in ("/api/health", "/api/filters", "/api/overview", "/api/models", "/api/export.csv", "/api/export.json", "/api/health?token=secret"):
            status, headers, body = self.request(path)
            self.assertEqual(status, 401, path)
            self.assertEqual(headers.get("Cache-Control"), "no-store")
            self.assertTrue(json.loads(body)["auth_required"])
        status, _, body = self.request("/api/auth/status")
        self.assertEqual(status, 200)
        self.assertFalse(json.loads(body)["authenticated"])
        with mock.patch.object(web, "api_health", return_value={"status": "ok", "tokens_db_ok": True, "pid": os.getpid()}):
            status, _, _ = self.request("/api/health", headers={"Authorization": "bEaReR " + web._ACTIVE_TOKEN})
        self.assertEqual(status, 200)
        self.assertEqual(self.request("/api/health", headers={"Authorization": "Bearer invalid"})[0], 401)

    def test_login_cookie_logout_revocation_and_security_headers(self):
        status, headers, _ = self.request("/api/auth/login", method="POST", headers={"Content-Type": "application/json"}, body=json.dumps({"token": web._ACTIVE_TOKEN}).encode())
        self.assertEqual(status, 200)
        cookie = headers.get("Set-Cookie")
        self.assertIn("HttpOnly", cookie)
        self.assertIn("SameSite=Strict", cookie)
        status, _, _ = self.request("/api/auth/status", headers={"Cookie": cookie.split(";", 1)[0]})
        self.assertTrue(json.loads(_)["authenticated"])
        value = cookie.split("=", 1)[1].split(";", 1)[0]
        self.assertTrue(web._verify_session_cookie(value, "T" * 48)[0])
        self.assertFalse(web._verify_session_cookie(value, "R" * 48)[0])
        status, _, _ = self.request("/api/auth/logout", method="POST", headers={"Cookie": cookie.split(";", 1)[0]})
        self.assertEqual(status, 200)
        self.assertFalse(web._verify_session_cookie(value)[0])
        status, headers, _ = self.request("/", headers={"Host": "evil.example"})
        self.assertEqual(status, 403)
        status, headers, _ = self.request("/api/auth/status", headers={"Origin": "https://evil.example"})
        self.assertEqual(status, 403)
        status, headers, _ = self.request("/api/auth/login", method="POST", headers={"Content-Type": "application/json", "Sec-Fetch-Site": "cross-site"}, body=b'{"token":"x"}')
        self.assertEqual(status, 403)
        status, headers, _ = self.request("/api/auth/status", method="OPTIONS")
        self.assertEqual(status, 405)
        self.assertIsNone(headers.get("Access-Control-Allow-Origin"))
        self.assertEqual(headers.get("X-Frame-Options"), "DENY")
        self.assertIn("default-src 'self'", headers.get("Content-Security-Policy", ""))

    def test_login_rate_limit_and_panel_has_no_curl(self):
        with mock.patch.object(web, "LOGIN_RATE_LIMIT_MAX", 1):
            self.assertEqual(self.request("/api/auth/login", method="POST", headers={"Content-Type": "application/json"}, body=b'{"token":"bad"}')[0], 401)
            status, headers, _ = self.request("/api/auth/login", method="POST", headers={"Content-Type": "application/json"}, body=b'{"token":"bad"}')
            self.assertEqual(status, 429)
            self.assertEqual(headers.get("Retry-After"), "60")
        panel = (ROOT / "Panel.qml").read_text()
        self.assertNotIn("curl", panel)
        self.assertIn('root.webCli, "--open"', panel)


if __name__ == "__main__":
    unittest.main()
