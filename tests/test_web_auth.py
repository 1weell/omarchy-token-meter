import importlib.machinery
import importlib.util
import hmac
import hashlib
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
import urllib.parse
import urllib.request
import unittest
from http.server import ThreadingHTTPServer
from http.server import BaseHTTPRequestHandler
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
WEB_PATH = ROOT / "bin" / "omatokens-web"
loader = importlib.machinery.SourceFileLoader("web_auth_under_test", str(WEB_PATH))
spec = importlib.util.spec_from_loader(loader.name, loader)
web = importlib.util.module_from_spec(spec)
loader.exec_module(web)


class WebAuthTests(unittest.TestCase):
    def test_probe_response_limits_reject_content_length_and_chunked_overflow(self):
        class Conn:
            timeout = 1
            sock = None
        class Resp:
            def __init__(self, length=None, chunks=()): self.length, self.chunks, self.reads = length, list(chunks), 0
            def read(self, amt=None):
                self.reads += 1
                return self.chunks.pop(0) if self.chunks else b""
        deadline = time.monotonic() + 2
        for cap in (web.MAX_LIVENESS_BODY_BYTES, web.MAX_HEALTH_BODY_BYTES):
            too_big = Resp(length=cap + 1)
            with self.assertRaises(ValueError):
                web._read_bounded_response(Conn(), too_big, deadline, cap)
            self.assertEqual(too_big.reads, 0)
            overflow = Resp(chunks=[b"x" * 4096] * (cap // 4096 + 2))
            with self.assertRaises(ValueError):
                web._read_bounded_response(Conn(), overflow, deadline, cap)
            self.assertLessEqual(overflow.reads, cap // 4096 + 1)

    def test_connected_peer_owner_fails_closed_without_matching_established_socket(self):
        class Sock:
            def getsockname(self): return ("127.0.0.1", 40000)
            def getpeername(self): return ("127.0.0.1", 4660)
        with mock.patch.object(Path, "read_text", return_value="  sl local_address rem_address st tx_queue rx_queue tr tm->when retrnsmt uid timeout inode\n"):
            self.assertEqual(web._verify_connected_peer_owner(Sock()), (False, None))

    def test_connected_peer_owner_rejects_wrong_uid_and_untrusted_process(self):
        class Sock:
            def getsockname(self): return ("127.0.0.1", 40000)
            def getpeername(self): return ("127.0.0.1", 4660)
        ip = web._encode_proc_ip(web.ipaddress.ip_address("127.0.0.1"))
        header = "  sl local_address rem_address st tx_queue rx_queue tr tm->when retrnsmt uid timeout inode\n"
        def proc_row(uid):
            return header + f"   0: {ip}:1234 {ip}:9C40 01 00000000:00000000 00:00000000 00000000 {uid} 0 98765\n"
        with mock.patch.object(Path, "read_text", side_effect=lambda *a, **k: proc_row(1001)), \
             mock.patch.object(web.os, "getuid", return_value=1000):
            self.assertEqual(web._verify_connected_peer_owner(Sock()), (False, None))
        with mock.patch.object(Path, "read_text", side_effect=lambda *a, **k: proc_row(1000)), \
             mock.patch.object(web.os, "getuid", return_value=1000), \
             mock.patch.object(web, "_find_pid_for_socket_inodes", return_value=(424242, True)), \
             mock.patch.object(web, "_is_omatokens_web_process", return_value=False):
            self.assertEqual(web._verify_connected_peer_owner(Sock()), (False, None))

        def read_ipv4_only_tcp(path_obj, *args, **kwargs):
            if str(path_obj) == "/proc/net/tcp6":
                raise FileNotFoundError("no ipv6")
            return proc_row(1000)

        with mock.patch.object(Path, "read_text", autospec=True, side_effect=read_ipv4_only_tcp), \
             mock.patch.object(web.os, "getuid", return_value=1000), \
             mock.patch.object(web, "_find_pid_for_socket_inodes", return_value=(os.getpid(), True)):
            self.assertEqual(web._verify_connected_peer_owner(Sock()), (True, os.getpid()))

    def test_slow_drip_probe_obeys_total_deadline(self):
        class SlowHandler(BaseHTTPRequestHandler):
            def do_GET(self):
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Connection", "keep-alive")
                self.end_headers()
                try:
                    for _ in range(30):
                        self.wfile.write(b" ")
                        self.wfile.flush()
                        time.sleep(0.08)
                except (BrokenPipeError, ConnectionResetError):
                    pass
            def log_message(self, *_args): pass
        server = ThreadingHTTPServer(("127.0.0.1", 0), SlowHandler)
        thread = threading.Thread(target=server.serve_forever, daemon=True); thread.start()
        start = time.monotonic()
        try:
            self.assertFalse(web._probe_liveness_and_health("127.0.0.1", "127.0.0.1", server.server_port, "T" * 48, total_timeout_s=0.3))
            self.assertLess(time.monotonic() - start, 0.8)
        finally:
            server.shutdown(); server.server_close(); thread.join(timeout=2)

    def test_slow_drip_headers_obey_total_deadline(self):
        srv = web.socket.socket(web.socket.AF_INET, web.socket.SOCK_STREAM)
        srv.bind(("127.0.0.1", 0))
        srv.listen(1)
        port = srv.getsockname()[1]
        stop_ev = threading.Event()

        def serve():
            try:
                conn, _ = srv.accept()
            except OSError:
                return
            try:
                conn.recv(4096)
                conn.sendall(b"HTTP/1.1 200 OK\r\n")
                while not stop_ev.is_set():
                    try:
                        conn.sendall(b"X-Slow: a\r\n")
                    except OSError:
                        break
                    stop_ev.wait(0.05)
            finally:
                conn.close()

        thread = threading.Thread(target=serve, daemon=True)
        thread.start()
        start = time.monotonic()
        try:
            self.assertFalse(web._probe_liveness_and_health("127.0.0.1", "127.0.0.1", port, "T" * 48, total_timeout_s=0.25))
            self.assertLess(time.monotonic() - start, 0.8)
        finally:
            stop_ev.set()
            srv.close()
            thread.join(timeout=2)

    def test_slow_drip_close_delimited_chunked_response_obeys_total_deadline(self):
        srv = web.socket.socket(web.socket.AF_INET, web.socket.SOCK_STREAM)
        srv.bind(("127.0.0.1", 0))
        srv.listen(1)
        port = srv.getsockname()[1]
        stop_ev = threading.Event()

        def serve():
            try:
                conn, _ = srv.accept()
            except OSError:
                return
            try:
                conn.recv(4096)
                conn.sendall(b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n")
                while not stop_ev.is_set():
                    try:
                        conn.sendall(b"1\r\n \r\n")
                    except OSError:
                        break
                    stop_ev.wait(0.05)
            finally:
                conn.close()

        thread = threading.Thread(target=serve, daemon=True)
        thread.start()
        start = time.monotonic()
        try:
            self.assertFalse(web._probe_liveness_and_health("127.0.0.1", "127.0.0.1", port, "T" * 48, check_health=False, total_timeout_s=0.25))
            self.assertLess(time.monotonic() - start, 0.8)
        finally:
            stop_ev.set()
            srv.close()
            thread.join(timeout=2)

    def test_liveness_is_public_minimal_and_proves_valid_challenge(self):
        challenge = "valid_challenge_123456"
        status, headers, body = self.request("/api/liveness?challenge=" + challenge)
        self.assertEqual(status, 200)
        self.assertEqual(headers.get("Cache-Control"), "no-store")
        data = json.loads(body)
        self.assertEqual(data["status"], "ok")
        self.assertEqual(data["service"], "omatokens-web")
        self.assertEqual(data["version"], web.VERSION)
        self.assertNotIn("pid", data)
        self.assertFalse({"db", "database", "accounts", "tokens"} & data.keys())
        expected = hmac.new(web._ACTIVE_TOKEN.encode(), f"omatokens-liveness:v1:{challenge}".encode("ascii"), hashlib.sha256).hexdigest()
        self.assertTrue(hmac.compare_digest(data.get("proof", ""), expected))
        status, _, body = self.request("/api/liveness")
        self.assertEqual(status, 200)
        self.assertNotIn("proof", json.loads(body))
        for invalid in ("short", "bad challenge with spaces"):
            status, _, body = self.request("/api/liveness?challenge=" + urllib.parse.quote(invalid))
            self.assertEqual(status, 200)
            self.assertNotIn("proof", json.loads(body))
        self.assertEqual(self.request("/api/health")[0], 401)

    def test_liveness_checker_rejects_rogue_responses_without_credentials(self):
        class RogueHandler(BaseHTTPRequestHandler):
            seen = []
            mode = "404"

            def do_GET(self):
                type(self).seen.append((self.path, dict(self.headers)))
                if self.path.startswith("/api/liveness"):
                    if type(self).mode == "fake":
                        payload = b'{"status":"ok","service":"omatokens-web","proof":"forged"}'
                        self.send_response(200)
                    else:
                        payload = b'{"error":"not found"}'
                        self.send_response(404)
                else:
                    payload = b'{"status":"ok","pid":1}'
                    self.send_response(200)
                self.send_header("Content-Length", str(len(payload)))
                self.end_headers()
                self.wfile.write(payload)

            def log_message(self, *_args):
                pass

        rogue = ThreadingHTTPServer(("127.0.0.1", 0), RogueHandler)
        thread = threading.Thread(target=rogue.serve_forever, daemon=True)
        thread.start()
        try:
            for mode in ("404", "fake"):
                RogueHandler.mode = mode
                RogueHandler.seen.clear()
                with mock.patch.object(web, "_verify_local_listener_owner", return_value=True):
                    self.assertFalse(web._check_liveness_and_identity("127.0.0.1", rogue.server_port, "T" * 48))
                    self.assertFalse(web._is_server_healthy("127.0.0.1", rogue.server_port, "T" * 48))
                self.assertTrue(RogueHandler.seen)
                self.assertTrue(all(path.startswith("/api/liveness") for path, _ in RogueHandler.seen))
                for _, headers in RogueHandler.seen:
                    self.assertFalse({"Authorization", "X-Omatokens-Token", "Cookie"} & {k.title() for k in headers})
        finally:
            rogue.shutdown()
            rogue.server_close()
            thread.join(timeout=2)

    def test_listener_owner_rejects_foreign_uid_before_http(self):
        tcp_text = (
            "  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode\n"
            "   0: 0100007F:1234 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1234        0 98765\n"
        )
        orig_read_text = Path.read_text

        def fake_read_text(path_obj, *args, **kwargs):
            if str(path_obj) == "/proc/net/tcp":
                return tcp_text
            if str(path_obj) == "/proc/net/tcp6":
                return "  sl  local_address\n"
            return orig_read_text(path_obj, *args, **kwargs)

        with mock.patch.object(web.socket, "getaddrinfo", return_value=[(web.socket.AF_INET, web.socket.SOCK_STREAM, 6, "", ("127.0.0.1", 0))]), \
             mock.patch.object(Path, "read_text", fake_read_text), \
             mock.patch.object(web.os, "getuid", return_value=1000):
            self.assertFalse(web._verify_local_listener_owner("127.0.0.1", 0x1234))
        with mock.patch.object(web, "_verify_local_listener_address_owner", return_value=False), \
             mock.patch.object(web.http.client, "HTTPConnection") as connection:
            self.assertFalse(web._is_server_healthy("127.0.0.1", 0x1234, "T" * 48))
        connection.assert_not_called()

    def test_localhost_uses_legitimate_ipv4_when_ipv6_listener_is_foreign(self):
        tcp_text = (
            "  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode\n"
            "   1: 0100007F:1234 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 98766\n"
        )
        orig_read_text = Path.read_text

        def fake_read_text(path_obj, *args, **kwargs):
            if str(path_obj) == "/proc/net/tcp":
                return tcp_text
            if str(path_obj) == "/proc/net/tcp6":
                return (
                    "  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode\n"
                    "   0: 00000000000000000000000000000001:1234 00000000000000000000000000000000:0000 0A 00000000:00000000 00:00000000 00000000  1234        0 98765\n"
                )
            return orig_read_text(path_obj, *args, **kwargs)

        answers = [
            (web.socket.AF_INET6, web.socket.SOCK_STREAM, 6, "", ("::1", 0, 0, 0)),
            (web.socket.AF_INET, web.socket.SOCK_STREAM, 6, "", ("127.0.0.1", 0)),
        ]
        with mock.patch.object(web.socket, "getaddrinfo", return_value=answers), \
             mock.patch.object(Path, "read_text", fake_read_text), \
             mock.patch.object(web.os, "getuid", return_value=1000):
            self.assertTrue(web._verify_local_listener_owner("localhost", 0x1234))

        class FakeResponse:
            status = 200
            will_close = False
            def __init__(self, data): self.data = data
            def read(self, amt=None):
                data = json.dumps(self.data).encode()
                if amt is None:
                    return data
                if not data:
                    return b""
                chunk, self._remaining = (getattr(self, "_remaining", data)[:amt], getattr(self, "_remaining", data)[amt:])
                return chunk

        class FakeConnection:
            def __init__(self, address, port, timeout): self.address, self.port, self.sock = address, port, object()
            def connect(self): pass
            def request(self, method, path, headers): seen.append((self.address, path, headers.get("Host"), headers.get("Authorization")))
            def getresponse(self):
                path = seen[-1][1]
                if path.startswith("/api/liveness"):
                    challenge = urllib.parse.parse_qs(urllib.parse.urlparse(path).query)["challenge"][0]
                    return FakeResponse({"status":"ok", "service":"omatokens-web", "proof":web._compute_liveness_proof(challenge, "T" * 48)})
                return FakeResponse({"status":"ok", "pid":os.getpid()})
            def close(self): pass

        seen = []
        with mock.patch.object(web.socket, "getaddrinfo", return_value=answers), \
             mock.patch.object(web, "_verify_local_listener_address_owner", side_effect=lambda address, _port, _pid=None, **_kw: address == "127.0.0.1"), \
             mock.patch.object(web.http.client, "HTTPConnection", FakeConnection), \
             mock.patch.object(web, "_pid_owned_by_current_user", return_value=True), \
             mock.patch.object(web, "_verify_connected_peer_owner", return_value=(True, os.getpid())):
            self.assertTrue(web._is_server_healthy("localhost", 0x1234, "T" * 48))
        self.assertTrue(seen)
        self.assertTrue(all(host == "127.0.0.1" for host, *_ in seen))
        self.assertTrue(all(host_header == "localhost:4660" for _, _, host_header, _ in seen))
        self.assertTrue(all(path.startswith("/api/liveness") or path == "/api/health" for _, path, *_ in seen))

    def test_listener_owner_ignores_foreign_tcp6_wildcard_for_ipv4_target(self):
        tcp6_text = (
            "  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode\n"
            "   0: 00000000000000000000000000000000:1234 00000000000000000000000000000000:0000 0A 00000000:00000000 00:00000000 00000000  1234        0 98765\n"
        )
        orig_read_text = Path.read_text

        def fake_read_text(path_obj, *args, **kwargs):
            if str(path_obj) == "/proc/net/tcp":
                return "  sl  local_address\n"
            if str(path_obj) == "/proc/net/tcp6":
                return tcp6_text
            return orig_read_text(path_obj, *args, **kwargs)

        with mock.patch.object(web.socket, "getaddrinfo", return_value=[(web.socket.AF_INET, web.socket.SOCK_STREAM, 6, "", ("127.0.0.1", 0))]), \
             mock.patch.object(Path, "read_text", fake_read_text), \
             mock.patch.object(web, "_ipv6_bindv6only_enabled", return_value=False), \
             mock.patch.object(web.os, "getuid", return_value=1000):
            self.assertFalse(web._verify_local_listener_owner("127.0.0.1", 0x1234))
        with mock.patch.object(web.socket, "getaddrinfo", return_value=[(web.socket.AF_INET, web.socket.SOCK_STREAM, 6, "", ("127.0.0.1", 0))]), \
             mock.patch.object(Path, "read_text", fake_read_text), \
             mock.patch.object(web, "_ipv6_bindv6only_enabled", return_value=True), \
             mock.patch.object(web.os, "getuid", return_value=1000):
            self.assertTrue(web._verify_local_listener_owner("127.0.0.1", 0x1234))

    def test_liveness_connection_close_never_sends_authenticated_health(self):
        class Response:
            status = 200
            will_close = True
            def __init__(self, data): self.data = data
            def read(self, amt=None):
                data = json.dumps(self.data).encode()
                if amt is None:
                    return data
                if not data:
                    return b""
                chunk, self._remaining = (getattr(self, "_remaining", data)[:amt], getattr(self, "_remaining", data)[amt:])
                return chunk

        class Connection:
            instances = []
            def __init__(self, *_args, **_kwargs): self.sock = object(); self.requests = []; self.__class__.instances.append(self)
            def connect(self): pass
            def request(self, method, path, headers): self.requests.append((method, path, headers))
            def getresponse(self):
                challenge = urllib.parse.parse_qs(urllib.parse.urlparse(self.requests[-1][1]).query)["challenge"][0]
                return Response({"status":"ok", "service":"omatokens-web", "proof":web._compute_liveness_proof(challenge, "T" * 48)})
            def close(self): pass

        with mock.patch.object(web.socket, "getaddrinfo", return_value=[(web.socket.AF_INET, web.socket.SOCK_STREAM, 6, "", ("127.0.0.1", 0))]), \
             mock.patch.object(web, "_verify_local_listener_address_owner", return_value=True), \
             mock.patch.object(web.http.client, "HTTPConnection", Connection):
            self.assertFalse(web._is_server_healthy("127.0.0.1", 4660, "T" * 48))
        self.assertEqual(len(Connection.instances), 1)
        self.assertEqual(len(Connection.instances[0].requests), 1)
        self.assertTrue(Connection.instances[0].requests[0][1].startswith("/api/liveness"))
        self.assertNotIn("Authorization", Connection.instances[0].requests[0][2])

    def test_listener_owner_prefers_specific_bind_over_foreign_wildcard(self):
        tcp_text = (
            "  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode\n"
            "   0: 0100007F:1234 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 98765\n"
            "   1: 00000000:1234 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1234        0 98766\n"
        )
        orig_read_text = Path.read_text

        def fake_read_text(path_obj, *args, **kwargs):
            if str(path_obj) == "/proc/net/tcp":
                return tcp_text
            if str(path_obj) == "/proc/net/tcp6":
                return "  sl  local_address\n"
            return orig_read_text(path_obj, *args, **kwargs)

        orig_iterdir = Path.iterdir
        fake_pid = os.getpid()

        def fake_iterdir(path_obj):
            if str(path_obj) == "/proc":
                return iter([Path(f"/proc/{fake_pid}")])
            if str(path_obj) == f"/proc/{fake_pid}/fd":
                return iter([Path(f"/proc/{fake_pid}/fd/3")])
            return orig_iterdir(path_obj)

        with mock.patch.object(web.socket, "getaddrinfo", return_value=[(web.socket.AF_INET, web.socket.SOCK_STREAM, 6, "", ("127.0.0.1", 0))]), \
             mock.patch.object(Path, "read_text", fake_read_text), \
             mock.patch.object(Path, "iterdir", fake_iterdir), \
             mock.patch.object(web.os, "readlink", return_value="socket:[98765]"), \
             mock.patch.object(web, "_pid_owned_by_current_user", return_value=True), \
             mock.patch.object(web, "_is_omatokens_web_process", return_value=False), \
             mock.patch.object(web.os, "getuid", return_value=1000):
            self.assertTrue(web._verify_local_listener_owner("127.0.0.1", 0x1234))

    def test_same_uid_unrecognized_listener_rejected_before_http(self):
        tcp_text = (
            "  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode\n"
            "   0: 0100007F:1234 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 98765\n"
        )
        orig_read_text = Path.read_text
        orig_iterdir = Path.iterdir
        fake_pid = 424242

        def fake_read_text(path_obj, *args, **kwargs):
            if str(path_obj) == "/proc/net/tcp":
                return tcp_text
            if str(path_obj) == "/proc/net/tcp6":
                return "  sl  local_address\n"
            return orig_read_text(path_obj, *args, **kwargs)

        def fake_iterdir(path_obj):
            if str(path_obj) == "/proc":
                return iter([Path(f"/proc/{fake_pid}")])
            if str(path_obj) == f"/proc/{fake_pid}/fd":
                return iter([Path(f"/proc/{fake_pid}/fd/3")])
            return orig_iterdir(path_obj)

        with mock.patch.object(web.socket, "getaddrinfo", return_value=[(web.socket.AF_INET, web.socket.SOCK_STREAM, 6, "", ("127.0.0.1", 0))]), \
             mock.patch.object(Path, "read_text", fake_read_text), \
             mock.patch.object(Path, "iterdir", fake_iterdir), \
             mock.patch.object(web.os, "readlink", return_value="socket:[98765]"), \
             mock.patch.object(web, "_pid_owned_by_current_user", return_value=True), \
             mock.patch.object(web, "_is_omatokens_web_process", return_value=False), \
             mock.patch.object(web.os, "getuid", return_value=1000):
            self.assertFalse(web._verify_local_listener_owner("127.0.0.1", 0x1234))

    def test_legitimate_server_liveness_and_expected_pid(self):
        with mock.patch.object(web, "_verify_local_listener_owner", return_value=True):
            self.assertTrue(web._check_liveness_and_identity("127.0.0.1", self.server.server_port, web._ACTIVE_TOKEN))
            self.assertTrue(web._is_server_healthy("127.0.0.1", self.server.server_port, web._ACTIVE_TOKEN, expected_pid=os.getpid()))
            self.assertFalse(web._is_server_healthy("127.0.0.1", self.server.server_port, web._ACTIVE_TOKEN, expected_pid=os.getpid() + 1))

    def test_health_probe_bypasses_http_proxy_for_resolved_loopback(self):
        with mock.patch.dict(os.environ, {"HTTP_PROXY": "http://127.0.0.1:9", "http_proxy": "http://127.0.0.1:9", "NO_PROXY": "localhost", "no_proxy": "localhost"}), \
             mock.patch.object(web, "_verify_local_listener_owner", return_value=True), \
             mock.patch.object(web, "_verify_local_listener_address_owner", return_value=True), \
             mock.patch.object(web, "api_health", return_value={"status": "ok", "tokens_db_ok": True, "pid": os.getpid()}):
            self.assertTrue(web._is_server_healthy("localhost", self.server.server_port, web._ACTIVE_TOKEN, expected_pid=os.getpid()))

    def test_open_rejects_rogue_server_without_sending_owner_token(self):
        class RogueHandler(BaseHTTPRequestHandler):
            seen = []

            def do_GET(self):
                type(self).seen.append((self.path, dict(self.headers)))
                self.send_error(404)

            def log_message(self, *_args):
                pass

        rogue = ThreadingHTTPServer(("127.0.0.1", 0), RogueHandler)
        thread = threading.Thread(target=rogue.serve_forever, daemon=True)
        thread.start()
        try:
            with tempfile.TemporaryDirectory() as tmp:
                token_path = Path(tmp) / "web.token"
                web._write_private_file(token_path, "owner-secret-token-" + ("X" * 32) + "\n")
                fake_proc = mock.Mock()
                fake_proc.pid = os.getpid() + 999999
                fake_proc.poll.return_value = 1
                with mock.patch.object(web, "PID_PATH", Path(tmp) / "web.pid"), \
                     mock.patch.object(web, "_verify_local_listener_owner", return_value=True), \
                     mock.patch.object(web.subprocess, "Popen", return_value=fake_proc) as popen:
                    result = web.main(["--open", "--host", "127.0.0.1", "--port", str(rogue.server_port), "--token-file", str(token_path)])
                self.assertNotEqual(result, 0)
                self.assertEqual(popen.call_count, 1)
                self.assertNotIn("xdg-open", popen.call_args[0][0])
            self.assertTrue(RogueHandler.seen)
            self.assertTrue(all(path.startswith("/api/liveness") for path, _ in RogueHandler.seen))
            for _, headers in RogueHandler.seen:
                self.assertFalse({"Authorization", "X-Omatokens-Token", "Cookie"} & {k.title() for k in headers})
        finally:
            rogue.shutdown()
            rogue.server_close()
            thread.join(timeout=2)

    def test_open_replaces_legacy_omatokens_server_without_liveness(self):
        with tempfile.TemporaryDirectory() as tmp:
            pid_path = Path(tmp) / "web.pid"
            token_path = Path(tmp) / "web.token"
            web._write_private_file(token_path, "owner-secret-token-" + ("Y" * 32) + "\n")
            legacy_pid = os.getpid() + 888888
            web._write_private_file(pid_path, json.dumps({"pid": legacy_pid, "port": 8765}))
            alive_calls = {"n": 0}

            def fake_alive(pid):
                if pid != legacy_pid:
                    return False
                alive_calls["n"] += 1
                return alive_calls["n"] == 1

            fake_proc = mock.Mock()
            fake_proc.pid = os.getpid()
            fake_proc.poll.return_value = None
            healthy_seq = iter([False, True, True])
            with mock.patch.object(web, "PID_PATH", pid_path), \
                 mock.patch.object(web, "_is_server_healthy", side_effect=lambda *_a, **_kw: next(healthy_seq)), \
                 mock.patch.object(web, "_is_pid_alive", side_effect=fake_alive), \
                 mock.patch.object(web, "_is_omatokens_web_process", return_value=True), \
                 mock.patch.object(web, "_process_token_path", return_value=token_path.resolve()), \
                 mock.patch.object(web, "_verify_local_listener_owner", return_value=True), \
                 mock.patch.object(web, "_probe_liveness_endpoint_status", return_value="legacy"), \
                 mock.patch.object(web, "_is_systemd_unit_pid", return_value=False), \
                 mock.patch.object(web, "_signal_web_server", return_value=True) as sig, \
                 mock.patch.object(web.subprocess, "Popen", return_value=fake_proc) as popen:
                result = web.main(["--open", "--host", "127.0.0.1", "--port", "8765", "--token-file", str(token_path)])
            self.assertEqual(result, 0)
            sig.assert_called_once_with(legacy_pid, web.signal.SIGTERM)
            self.assertEqual(popen.call_count, 2)
            self.assertEqual(popen.call_args_list[1][0][0][0], "xdg-open")

    def test_replace_legacy_restarts_systemd_and_ignores_stale_or_inconclusive(self):
        with tempfile.TemporaryDirectory() as tmp:
            pid_path = Path(tmp) / "web.pid"
            token_path = Path(tmp) / "web.token"
            web._write_private_file(token_path, "owner-secret-token-" + ("S" * 32) + "\n")
            legacy_pid = os.getpid() + 555555
            web._write_private_file(pid_path, json.dumps({"pid": legacy_pid, "port": 8765}))

            # Legacy server with a different --token-file must never be signaled.
            with mock.patch.object(web, "PID_PATH", pid_path), \
                 mock.patch.object(web, "TOKEN_PATH", token_path), \
                 mock.patch.object(web, "_is_pid_alive", return_value=True), \
                 mock.patch.object(web, "_is_omatokens_web_process", return_value=True), \
                 mock.patch.object(web, "_process_token_path", return_value=(Path(tmp) / "other.token").resolve()), \
                 mock.patch.object(web, "_signal_web_server") as sig:
                self.assertFalse(web._replace_legacy_server_if_needed("127.0.0.1", 8765))
            sig.assert_not_called()

            # Stale PID with no matching listener on port must never be signaled.
            with mock.patch.object(web, "PID_PATH", pid_path), \
                 mock.patch.object(web, "TOKEN_PATH", token_path), \
                 mock.patch.object(web, "_is_pid_alive", return_value=True), \
                 mock.patch.object(web, "_is_omatokens_web_process", return_value=True), \
                 mock.patch.object(web, "_process_token_path", return_value=token_path.resolve()), \
                 mock.patch.object(web.socket, "getaddrinfo", return_value=[(web.socket.AF_INET, web.socket.SOCK_STREAM, 6, "", ("127.0.0.1", 0))]), \
                 mock.patch.object(Path, "read_text", return_value="  sl  local_address\n"), \
                 mock.patch.object(web, "_signal_web_server") as sig:
                self.assertFalse(web._replace_legacy_server_if_needed("127.0.0.1", 8765))
            sig.assert_not_called()

            # Inconclusive probe ("unknown") must never trigger SIGTERM or systemd restart.
            with mock.patch.object(web, "PID_PATH", pid_path), \
                 mock.patch.object(web, "TOKEN_PATH", token_path), \
                 mock.patch.object(web, "_is_pid_alive", return_value=True), \
                 mock.patch.object(web, "_is_omatokens_web_process", return_value=True), \
                 mock.patch.object(web, "_process_token_path", return_value=token_path.resolve()), \
                 mock.patch.object(web, "_verify_local_listener_owner", return_value=True), \
                 mock.patch.object(web, "_probe_liveness_endpoint_status", return_value="unknown"), \
                 mock.patch.object(web, "_signal_web_server") as sig, \
                 mock.patch.object(web.subprocess, "run") as run_cmd:
                self.assertFalse(web._replace_legacy_server_if_needed("127.0.0.1", 8765))
            sig.assert_not_called()
            run_cmd.assert_not_called()

            # Systemd-supervised legacy server triggers `systemctl --user restart` instead of SIGTERM/Popen.
            healthy_seq = iter([False, True, True])
            with mock.patch.object(web, "PID_PATH", pid_path), \
                 mock.patch.object(web, "_is_server_healthy", side_effect=lambda *_a, **_kw: next(healthy_seq)), \
                 mock.patch.object(web, "_is_pid_alive", return_value=True), \
                 mock.patch.object(web, "_is_omatokens_web_process", return_value=True), \
                 mock.patch.object(web, "_process_token_path", return_value=token_path.resolve()), \
                 mock.patch.object(web, "_verify_local_listener_owner", return_value=True), \
                 mock.patch.object(web, "_probe_liveness_endpoint_status", return_value="legacy"), \
                 mock.patch.object(web, "_is_systemd_unit_pid", return_value=True), \
                 mock.patch.object(web, "_signal_web_server") as sig, \
                 mock.patch.object(web.subprocess, "run", return_value=mock.Mock(returncode=0)) as run_cmd, \
                 mock.patch.object(web.subprocess, "Popen") as popen:
                result = web.main(["--open", "--host", "127.0.0.1", "--port", "8765", "--token-file", str(token_path)])
            self.assertEqual(result, 0)
            sig.assert_not_called()
            run_cmd.assert_called_once_with(["systemctl", "--user", "restart", "omarchy-tokens-web.service"], capture_output=True, timeout=5.0, check=False)
            popen.assert_called_once()
            self.assertEqual(popen.call_args[0][0][0], "xdg-open")

            # Systemd restart timeout is handled gracefully without raising TimeoutExpired.
            with mock.patch.object(web, "PID_PATH", pid_path), \
                 mock.patch.object(web, "TOKEN_PATH", token_path), \
                 mock.patch.object(web, "_is_pid_alive", return_value=True), \
                 mock.patch.object(web, "_is_omatokens_web_process", return_value=True), \
                 mock.patch.object(web, "_process_token_path", return_value=token_path.resolve()), \
                 mock.patch.object(web, "_verify_local_listener_owner", return_value=True), \
                 mock.patch.object(web, "_probe_liveness_endpoint_status", return_value="legacy"), \
                 mock.patch.object(web, "_is_systemd_unit_pid", return_value=True), \
                 mock.patch.object(web, "_is_server_healthy", return_value=True), \
                 mock.patch.object(web.subprocess, "run", side_effect=subprocess.TimeoutExpired(["systemctl"], 5.0)):
                self.assertTrue(web._replace_legacy_server_if_needed("127.0.0.1", 8765))

    def test_open_does_not_terminate_healthy_server_with_different_token(self):
        class OtherTokenHandler(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def do_GET(self):
                if self.path.startswith("/api/liveness"):
                    qs = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
                    payload = {"status": "ok", "service": "omatokens-web", "version": web.VERSION}
                    if "challenge" in qs:
                        payload["proof"] = web._compute_liveness_proof(qs["challenge"][0], "T" * 48)
                    body = json.dumps(payload).encode()
                    self.send_response(200)
                else:
                    body = b'{"status":"error","error":"Unauthorized"}'
                    self.send_response(401)
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, *_args):
                pass

        other = ThreadingHTTPServer(("127.0.0.1", 0), OtherTokenHandler)
        thread = threading.Thread(target=other.serve_forever, daemon=True)
        thread.start()
        try:
            with tempfile.TemporaryDirectory() as tmp:
                pid_path = Path(tmp) / "web.pid"
                token_path = Path(tmp) / "other.token"
                web._write_private_file(token_path, "other-secret-token-" + ("Z" * 32) + "\n")
                other_pid = os.getpid() + 666666
                web._write_private_file(pid_path, json.dumps({"pid": other_pid, "port": other.server_port}))
                fake_proc = mock.Mock()
                fake_proc.pid = os.getpid() + 777777
                fake_proc.poll.return_value = 1
                with mock.patch.object(web, "PID_PATH", pid_path), \
                     mock.patch.object(web, "_is_pid_alive", side_effect=lambda pid: pid == other_pid), \
                     mock.patch.object(web, "_verify_local_listener_owner", return_value=True), \
                     mock.patch.object(web, "_verify_local_listener_address_owner", return_value=True), \
                     mock.patch.object(web, "_is_omatokens_web_process", return_value=True), \
                     mock.patch.object(web, "_signal_web_server") as sig, \
                     mock.patch.object(web.subprocess, "Popen", return_value=fake_proc):
                    result = web.main(["--open", "--host", "127.0.0.1", "--port", str(other.server_port), "--token-file", str(token_path)])
                self.assertEqual(result, 1)
                sig.assert_not_called()
        finally:
            other.shutdown()
            other.server_close()
            thread.join(timeout=2)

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
