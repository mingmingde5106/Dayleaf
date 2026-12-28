"""Loopback-only HTTP checks for the desktop login boundary and session lifecycle."""
import base64
from contextlib import closing
from http.client import HTTPConnection
from http.server import ThreadingHTTPServer
import json
from pathlib import Path
import tempfile
import threading
import unittest
from unittest.mock import patch

from server import Handler, Notebook
from storage import Store


PNG = ("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR4nGNgYAAAAAMA"
       "ASsJTYQAAAAASUVORK5CYII=")


class LoginBoundaryTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        home = Path(tmp.name)
        store = Store(home)
        store.change("project.add", {"name": "测试项目", "color": "green"})
        self.before = store.change("note.add", {
            "text": "既有笔记", "projectId": 1, "images": ["data:image/png;base64," + PNG],
        })
        self.image = self.before["notes"][0]["images"][0]
        self.context = {"projectId": 1, "revision": self.before["revision"]}
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.addCleanup(self.server.server_close)
        self.server.book = Notebook(home, with_examples=False)
        thread = threading.Thread(target=self.server.serve_forever, args=(0.02,), daemon=True)
        thread.start()
        self.addCleanup(self.server.shutdown)

    def request(self, path, data=None, *, token="", expected=200):
        headers = {"Authorization": "Bearer " + token} if token else {}
        body = None
        if data is not None:
            body = json.dumps(data).encode()
            headers["Content-Type"] = "application/json"
        with closing(HTTPConnection(*self.server.server_address, timeout=15)) as conn:
            conn.request("GET" if body is None else "POST", path, body, headers)
            response = conn.getresponse()
            raw = response.read()
            self.assertEqual(response.status, expected, path)
            self.assertEqual(response.getheader("Cache-Control"), "no-store")
            if response.getheader("Content-Type").startswith("application/json"):
                return json.loads(raw)
            return raw

    def assert_locked(self, token=""):
        for path in ["/api/state", "/api/settings", "/api/draft", "/api/export", self.image]:
            with self.subTest(path=path):
                self.request(path, token=token, expected=401)
        for action, data in {
            "note.add": {"text": "禁止写入"},
            "draft": {"text": "禁止更改草稿", "images": []},
            "settings": {"provider": "codex"},
            "appearance": {"skin": "coast"},
            "organize": {"noteIds": [1], "revision": self.before["revision"]},
            "organize.apply": {},
            "memory.info": self.context, "memory.history": self.context,
            "memory.preview": self.context, "memory.save": self.context,
            "memory.restore": self.context, "auth.password": {}, "auth.lock": {},
        }.items():
            with self.subTest(action=action):
                self.request("/api/" + action, data, token=token, expected=401)

    def test_skin_is_local_and_independent_of_the_notebook(self):
        book = self.server.book
        account = {"username": "换肤测试", "password": "synthetic-only"}
        token = self.request("/api/auth.register", account)["token"]
        state = self.request("/api/state", token=token)
        with tempfile.TemporaryDirectory() as dist, patch("server.DIST", Path(dist).resolve()):
            (Path(dist) / "index.html").write_text('<html data-skin="lake">', encoding="utf-8")
            self.assertEqual(self.request("/"), b'<html data-skin="lake">')
            for skin in ("lake", "spring", "classic", "coast", "aurora"):
                result = self.request("/api/appearance", {"skin": skin, "extra": "ignored"}, token=token)
                self.assertEqual(result, {"skin": skin})
                self.assertEqual(json.loads(book.appearance_file.read_text("utf-8")), result)
                self.assertEqual(self.request("/"), f'<html data-skin="{skin}">'.encode())
            for bad in (None, ["lake"], '"><p>', "invalid"):
                self.request("/api/appearance", {"skin": bad}, token=token, expected=400)
            self.assertEqual(self.request("/api/state", token=token), state)
            self.server.book = Notebook(book.home, with_examples=False)
            self.assertEqual(self.request("/index.html"), b'<html data-skin="aurora">')
            book.appearance_file.write_text('{"skin":"unknown"}', encoding="utf-8")
            self.server.book = Notebook(book.home, with_examples=False)
            self.assertEqual(self.request("/"), b'<html data-skin="lake">')

    def test_draft_image_positions_and_legacy_fallback(self):
        account = {"username": "草稿测试", "password": "synthetic-only"}
        token = self.request("/api/auth.register", account)["token"]
        legacy = {"text": "标题\n下文", "images": ["data:image/png;base64," + PNG]}
        positioned = dict(legacy, imageLines=[1])
        draft = dict(positioned, imageWidths=[45])
        for value in (legacy, positioned, draft):
            self.request("/api/draft", value, token=token)
            self.assertEqual(self.request("/api/draft", token=token), value)
        for broken in (dict(draft, imageLines=[3]), dict(draft, imageWidths=[101])):
            self.request("/api/draft", broken, token=token, expected=400)
        self.assertEqual(self.request("/api/draft", token=token), draft)
        for broken, fallback in [
            (dict(draft, imageLines=[3]), dict(legacy, imageWidths=[45])),
            (dict(draft, imageWidths=[9]), positioned),
            (dict(draft, imageLines=[3], imageWidths=None), legacy),
        ]:
            self.server.book.draft_file.write_text(json.dumps(broken), encoding="utf8")
            self.assertEqual(self.request("/api/draft", token=token), fallback)
            self.assertTrue(self.server.book.draft_file.exists())

    @patch("server.model_api.organize", return_value={"groups": []})
    @patch("server.model_api.update_memory", return_value={})
    def test_only_current_session_can_read_or_mutate_the_notebook(self, memory, organize):
        account = {"username": "回环测试", "password": "synthetic-only"}
        self.assertEqual(self.request("/api/auth.status"), {"registered": False})
        self.assert_locked()
        first = self.request("/api/auth.register", account)["token"]
        self.assertEqual(self.request("/api/auth.status"), {"registered": True})
        self.assertEqual(self.request("/api/state", token=first)["notes"], self.before["notes"])
        self.assertEqual(self.request(self.image, token=first), base64.b64decode(PNG))
        self.assertTrue(self.request("/api/export", token=first).startswith(b"PK"))
        self.assertEqual(self.request("/api/memory.info", self.context, token=first)["noteIds"], [1])
        draft = {"text": "隔离草稿", "images": []}
        self.request("/api/draft", draft, token=first)

        change = {"currentPassword": account["password"], "newPassword": "synthetic-replacement"}
        second = self.request("/api/auth.password", change, token=first)["token"]
        self.assertNotEqual(second, first)
        self.request("/api/state", token=first, expected=401)
        self.assertEqual(self.request("/api/draft", token=second), draft)
        self.request("/api/auth.lock", {}, token=second)
        self.assert_locked(second)
        current = dict(account, password=change["newPassword"])
        third = self.request("/api/auth.login", current)["token"]
        self.assertEqual(self.request("/api/state", token=third)["notes"], self.before["notes"])
        self.assertEqual(self.request("/api/draft", token=third), draft)
        memory.assert_not_called()
        organize.assert_not_called()
