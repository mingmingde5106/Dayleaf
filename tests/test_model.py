"""Exercise both model transports with synthetic notes and isolated local providers."""

from http.server import BaseHTTPRequestHandler, HTTPServer
import json
import os
from pathlib import Path
import sys
import tempfile
import threading
import unittest
from unittest.mock import patch

import mac_keychain
import model_api


PROJECTS = [{"id": 9, "name": "纸飞机", "other": "private project metadata"}]
NOTES = [
    {"id": 11, "createdAt": "2026-12-01", "text": "纸飞机完成原型", "projectId": 9},
    {"id": 13, "createdAt": "2026-12-02", "text": "计划周五试飞", "projectId": None,
     "image": "private image data"},
]
RESULT = {"groups": [{"project": "纸飞机", "summary": "完成原型，计划周五试飞。", "noteIds": [11, 13]}]}
KEY = "only-a-test-key"


class LocalModel(BaseHTTPRequestHandler):
    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        self.server.calls.append((self.path, self.headers.get("Authorization"), body))
        self.send_response(self.server.status)
        self.send_header("Location", "/unexpected")
        self.end_headers()
        self.wfile.write(self.server.body)

    def log_message(self, *args):
        pass


class ModelTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)

    def start_api(self):
        server = HTTPServer(("127.0.0.1", 0), LocalModel)
        self.addCleanup(server.server_close)
        server.calls = []
        server.status = 200
        text = "```json\n" + json.dumps(RESULT, ensure_ascii=False) + "\n```"
        server.body = json.dumps({"choices": [{"message": {"content": text}}]}).encode()
        threading.Thread(target=server.serve_forever, args=(0.02,), daemon=True).start()
        self.addCleanup(server.shutdown)
        self.config = {"provider": "api", "model": "demo-1",
                       "baseUrl": f"http://127.0.0.1:{server.server_port}/v1"}
        return server

    def test_codex_is_default_and_gets_only_selected_content_on_stdin(self):
        self.assertEqual(model_api.get_settings(self.root)["provider"], "codex")
        fake = self.root / "模拟 codex.py"
        fake.write_text("""
import sys, json
from pathlib import Path
args = sys.argv[1:]
assert args[0] == 'exec' and args[-1] == '-'
assert args[args.index('--sandbox')+1] == 'read-only'
assert args[args.index('--web-search')+1] == 'disabled'
assert {'--ephemeral','--ignore-user-config','--no-read-memories'} <= set(args)
assert '纸飞机' not in str(args)
schema = Path(args[args.index('--output-schema')+1])
assert 'groups' in json.loads(schema.read_text())['properties']
prompt = sys.stdin.buffer.read().decode('utf-8')
assert 'private' not in prompt
payload = json.loads(prompt.splitlines()[-1])
assert [n['id'] for n in payload['notes']] == [11, 13]
assert payload['projects'] == [{'id':9, 'name':'纸飞机'}]
assert Path.cwd() != Path(__file__).parent
output = Path(args[args.index('--output-last-message')+1])
output.write_text(""" + repr(json.dumps(RESULT, ensure_ascii=False)) + """, encoding='utf-8')
""", encoding="utf-8")
        with patch.object(model_api, "_codex_command", return_value=[sys.executable, str(fake)]):
            self.assertEqual(model_api.organize(self.root, NOTES, PROJECTS), RESULT)
            fake.write_text("raise SystemExit(1)")
            with self.assertRaisesRegex(ValueError, "Codex"):
                model_api.organize(self.root, NOTES, PROJECTS)

    def test_loopback_api_receives_selected_note_fields_and_model(self):
        server = self.start_api()
        model_api.save_settings(self.root, {**self.config, "baseUrl": self.config["baseUrl"] + "/"})
        self.assertEqual(model_api.organize(self.root, NOTES, PROJECTS), RESULT)
        (path, auth, body), = server.calls
        self.assertEqual(path, "/v1/chat/completions")
        self.assertIsNone(auth)
        self.assertEqual(body["model"], "demo-1")
        system, data = body["messages"]
        self.assertEqual((system["role"], data["role"]), ("system", "user"))
        self.assertNotIn("private", data["content"])
        self.assertIn(NOTES[1]["text"], data["content"])

    @patch.object(sys, "platform", "darwin")
    def test_mac_cli_searches_finder_and_homebrew_locations(self):
        with patch.dict(os.environ, PATH="/usr/bin:/bin"), patch("model_api.shutil.which") as which:
            which.return_value = "/opt/homebrew/bin/codex"
            self.assertEqual(model_api._codex_command(), [which.return_value])
            folders = which.call_args.kwargs["path"].split(os.pathsep)
            self.assertIn("/opt/homebrew/bin", folders)
            self.assertIn("/usr/local/bin", folders)
            self.assertIn("/Applications/Codex.app/Contents/Resources", folders)

    @patch.object(sys, "platform", "darwin")
    def test_keychain_references_and_save_rollback(self):
        server = self.start_api()
        items = {}

        def item(operation, endpoint, ref, value=None):
            if operation == "add":
                items[endpoint, ref] = value
            if operation == "remove":
                del items[endpoint, ref]
            if operation == "read":
                if (endpoint, ref) not in items:
                    raise ValueError("missing item")
                return items[endpoint, ref]

        with patch.object(mac_keychain, "_item", side_effect=item):
            config = self.root / "model.json"
            model_api.save_settings(self.root, {**self.config, "apiKey": KEY})
            first = json.loads(config.read_text())
            self.assertRegex(first["key"], r"^keychain:[0-9a-f]{32}$")
            self.assertNotIn(KEY, config.read_text())
            self.assertNotIn("keychain:", str(model_api.get_settings(self.root)))
            # A malformed or copied configuration must not redirect the saved credential.
            config.write_text(json.dumps({**first, "baseUrl": first["baseUrl"] + "/other"}))
            with self.assertRaisesRegex(ValueError, "密钥"):
                model_api.organize(self.root, NOTES, PROJECTS)
            self.assertFalse(server.calls)
            config.write_text(json.dumps(first))
            with patch.object(Path, "replace", side_effect=OSError):
                with self.assertRaisesRegex(ValueError, "保存失败"):
                    model_api.save_settings(self.root, {**self.config, "apiKey": KEY + "2"})
            self.assertEqual(items, {(first["baseUrl"], first["key"]): KEY.encode()})
            self.assertEqual(first, json.loads(config.read_text()))
            model_api.save_settings(self.root, {**self.config, "apiKey": KEY + "3"})
            self.assertEqual(list(items.values()), [(KEY + "3").encode()])
            model_api.organize(self.root, NOTES, PROJECTS)
            self.assertEqual(server.calls[-1][1], "Bearer " + KEY + "3")
            changed = model_api.save_settings(self.root, {**self.config, "baseUrl": first["baseUrl"] + "/new"})
            self.assertFalse(changed["hasKey"])
            self.assertFalse(items)
            model_api.save_settings(self.root, {**self.config, "apiKey": KEY})
            model_api.save_settings(self.root, {**self.config, "apiKey": ""})
            self.assertFalse(items)

    @unittest.skipUnless(sys.platform == "darwin" and os.getenv("DAYLEAF_TEST_KEYCHAIN") == "1",
                         "Run only with an isolated macOS test keychain")
    def test_native_keychain_round_trip_and_endpoint_binding(self):
        endpoint = "https://test.invalid/v1"
        ref = mac_keychain.add(endpoint, KEY.encode())
        self.addCleanup(mac_keychain.remove, endpoint, ref)
        self.assertEqual(mac_keychain.read(endpoint, ref), KEY.encode())
        with self.assertRaises(ValueError):
            mac_keychain.read(endpoint + "/other", ref)
        mac_keychain.remove(endpoint, ref)
        with self.assertRaises(ValueError):
            mac_keychain.read(endpoint, ref)

    @unittest.skipUnless(os.name == "nt", "Windows DPAPI")
    def test_key_is_protected_never_returned_and_cleared_on_url_change(self):
        server = self.start_api()
        model_api.save_settings(self.root, {**self.config, "apiKey": KEY})
        self.assertTrue(model_api.get_settings(self.root)["hasKey"])
        self.assertNotIn(KEY, str(model_api.get_settings(self.root)))
        self.assertNotIn(KEY, (self.root / "model.json").read_text())
        model_api.save_settings(self.root, {"provider": "codex"})
        model_api.save_settings(self.root, {"provider": "api", "model": "demo-2"})
        model_api.organize(self.root, NOTES, PROJECTS)
        self.assertEqual(server.calls[-1][1], "Bearer " + KEY)
        changed = model_api.save_settings(self.root, {**self.config, "baseUrl": self.config["baseUrl"] + "/new"})
        self.assertFalse(changed["hasKey"])
        model_api.organize(self.root, NOTES, PROJECTS)
        self.assertIsNone(server.calls[-1][1])
        model_api.save_settings(self.root, {**self.config, "apiKey": KEY})
        self.assertFalse(model_api.save_settings(self.root, {**self.config, "apiKey": ""})["hasKey"])

    def test_bad_settings_are_not_persisted(self):
        for url in ("http://example.com", "https://user:secret@api.test", "https://api.test/?key=xyz",
                    "https://api.test:xyz", "file:///somewhere", "", "http://localhost.invalid"):
            with self.subTest(url=url), self.assertRaises(ValueError):
                model_api.save_settings(self.root, {"provider": "api", "baseUrl": url, "model": "demo"})
        self.assertEqual(model_api.get_settings(self.root)["provider"], "codex")

    def test_corrupt_file_blocks_sending_until_the_user_saves_settings(self):
        server = self.start_api()
        (self.root / "model.json").write_text('{"provider":')
        self.assertIn("error", model_api.get_settings(self.root))
        with patch.object(model_api, "_codex_command", return_value=[]):
            with self.assertRaisesRegex(ValueError, "模型配置"):
                model_api.organize(self.root, NOTES, PROJECTS)
        self.assertEqual(server.calls, [])
        model_api.save_settings(self.root, self.config)
        self.assertEqual(model_api.organize(self.root, NOTES, PROJECTS), RESULT)

    def test_request_limits_apply_before_sending(self):
        server = self.start_api()
        model_api.save_settings(self.root, self.config)
        for notes in ([], NOTES * 51, [{**n, "text": "文" * 30000} for n in NOTES]):
            with self.assertRaises(ValueError):
                model_api.organize(self.root, notes, PROJECTS)
        self.assertEqual(server.calls, [])

    def test_errors_redirects_and_invalid_proposals_never_apply(self):
        server = self.start_api()
        model_api.save_settings(self.root, self.config)
        for status in (307, 401, 429, 500):
            server.status = status
            server.body = KEY.encode()
            with self.subTest(status=status), self.assertRaises(ValueError) as exc:
                model_api.organize(self.root, NOTES, PROJECTS)
            self.assertNotIn(KEY, str(exc.exception))
        self.assertEqual(len(server.calls), 4)
        server.status = 200
        for ids in ([11], [11, 13, 13], [11, 13, 15], [11.0, 13], [], None):
            group = {**RESULT["groups"][0], "noteIds": ids}
            text = json.dumps({"groups": [group]})
            server.body = json.dumps({"choices": [{"message": {"content": text}}]}).encode()
            with self.subTest(ids=ids), self.assertRaises(ValueError):
                model_api.organize(self.root, NOTES, PROJECTS)
        self.assertEqual(NOTES[0]["text"], "纸飞机完成原型")
        self.assertIsNone(NOTES[1]["projectId"])


if __name__ == "__main__":
    unittest.main()
