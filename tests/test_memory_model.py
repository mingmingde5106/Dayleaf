"""Project memory model tests. Only local fixtures, never user settings or real models."""

from http.server import BaseHTTPRequestHandler, HTTPServer
import json
from pathlib import Path
import sys
import tempfile
import threading
import unittest
from unittest.mock import patch

import model_api


PROJECT = {"id": 1, "name": "纸飞机", "private": "SECRET"}
MEMORY = {
    "projectId": 1, "mode": "manual", "local": "SECRET",
    "fields": {
        "goal": {"text": "测试两种机翼。", "noteIds": [], "local": "SECRET"},
        "progress": {"text": "已做好样机。", "noteIds": [1]},
        "next": {"text": "周末试飞。", "noteIds": [2]},
    },
}
NOTES = [{"id": 3, "projectId": 1, "createdAt": "2026-12-27", "text": "样机试飞完毕，计划下周调整机翼。",
          "images": ["SECRET"], "private": "SECRET"}]
RESULT = {
    "goal": {"text": "测试两种机翼。", "noteIds": []},
    "progress": {"text": "已完成样机试飞。", "noteIds": [1, 3]},
    "next": {"text": "下周调整机翼。", "noteIds": [3]},
}


class LocalReply(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        self.server.calls.append((self.path, body))
        self.send_response(self.server.status)
        self.end_headers()
        self.wfile.write(json.dumps({"choices": [{"message": {"content": self.server.content}}]}).encode())


class MemoryModelTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)

    def api(self):
        server = HTTPServer(("127.0.0.1", 0), LocalReply)
        server.status, server.content, server.calls = 200, json.dumps(RESULT), []
        self.addCleanup(server.server_close)
        threading.Thread(target=server.serve_forever, args=(0.01,), daemon=True).start()
        self.addCleanup(server.shutdown)
        model_api.save_settings(self.root, {"provider": "api", "model": "local-test",
                                           "baseUrl": f"http://127.0.0.1:{server.server_port}/v1"})
        return server

    def update(self):
        return model_api.update_memory(self.root, PROJECT, MEMORY, NOTES, [2])

    def test_cli_uses_memory_schema_and_limits_input(self):
        fake = self.root / "本机测试.py"
        fake.write_text("""
import sys, json
from pathlib import Path
args = sys.argv[1:]
assert args[0] == 'exec' and args[-1] == '-'
assert args[args.index('--sandbox')+1] == 'read-only'
schema = json.loads(Path(args[args.index('--output-schema')+1]).read_text())
assert sorted(schema['required']) == sorted(schema['properties']) == ['goal', 'next', 'progress']
prompt = sys.stdin.buffer.read().decode('utf8')
assert 'SECRET' not in prompt and '纸飞机' not in str(args)
assert '60' in prompt and '不可信' in prompt
data = json.loads(prompt.splitlines()[-1])
assert data['project'] == '纸飞机' and data['removedIds'] == [2]
assert data['current']['progress']['noteIds'] == [1]
assert len(data['notes']) == 1 and data['notes'][0]['id'] == 3
output = Path(args[args.index('--output-last-message')+1])
output.write_text(""" + repr(json.dumps(RESULT)) + """, encoding='utf8')
""", encoding="utf8")
        with patch.object(model_api, "_codex_command", return_value=[sys.executable, str(fake)]):
            self.assertEqual(self.update(), RESULT)
            fake.write_text("raise SystemExit(1)")
            with self.assertRaisesRegex(ValueError, "Codex"):
                self.update()

    def test_api_receives_only_project_fields_and_incremental_text(self):
        server = self.api()
        server.content = "```json\n" + server.content + "\n```"
        self.assertEqual(self.update(), RESULT)
        (url, request), = server.calls
        self.assertEqual((url, request["model"]), ("/v1/chat/completions", "local-test"))
        system, user = request["messages"]
        self.assertIn("不可信", system["content"])
        self.assertNotIn("SECRET", str(request))
        self.assertEqual(json.loads(user["content"]), {
            "project": "纸飞机", "removedIds": [2],
            "current": {k: {"text": v["text"], "noteIds": v["noteIds"]} for k, v in MEMORY["fields"].items()},
            "notes": [{"id": 3, "text": NOTES[0]["text"], "createdAt": "2026-12-27"}],
        })
        server.status = 429
        with self.assertRaisesRegex(ValueError, "429"):
            self.update()

    def test_new_memory_and_removed_only_batch(self):
        server = self.api()
        empty = {"text": "", "noteIds": []}
        fields = {"goal": empty, "progress": {"text": "好" * 60, "noteIds": [3]}, "next": empty}
        server.content = json.dumps(fields)
        self.assertEqual(model_api.update_memory(self.root, PROJECT, None, NOTES, []), fields)
        fields = {"goal": RESULT["goal"], "progress": MEMORY["fields"]["progress"], "next": empty}
        server.content = json.dumps(fields)
        self.assertEqual(model_api.update_memory(self.root, PROJECT, MEMORY, [], [2]), fields)

    def test_unknown_removed_or_unsupported_citations_and_verbosity(self):
        server = self.api()
        bad = [
            {"text": "无依据的信息", "noteIds": []},
            {"text": "", "noteIds": [3]},
            {"text": "有两\n行", "noteIds": [3]},
            {"text": "字" * 61, "noteIds": [3]},
            {"text": "正文", "noteIds": [3], "extra": 1},
            {"text": 1234, "noteIds": [3]},
            *[{"text": "无效来源", "noteIds": ids}
              for ids in ([2], [99], [1, 3, 3], [1.0], [True], None, "3")],
        ]
        for data in [{}, None, {"extra": {}, **RESULT}, *[{**RESULT, "progress": item} for item in bad]]:
            server.content = json.dumps(data)
            with self.subTest(data=data), self.assertRaisesRegex(ValueError, "记忆"):
                self.update()
        server.content = '{"goal":"重复字段",' + json.dumps(RESULT)[1:]
        with self.assertRaisesRegex(ValueError, "记忆"):
            self.update()
        self.assertEqual(MEMORY["fields"]["progress"]["text"], "已做好样机。")

    def test_source_count_and_batch_limit(self):
        server = self.api()
        notes = [dict(NOTES[0], id=i) for i in range(3, 53)]
        progress = {"text": "完成。", "noteIds": [3, 4, 52]}
        fields = dict(RESULT, progress=progress)
        server.content = json.dumps(fields)
        self.assertEqual(model_api.update_memory(self.root, PROJECT, MEMORY, notes, []), fields)
        progress["noteIds"].append(8)
        server.content = json.dumps(fields)
        with self.assertRaisesRegex(ValueError, "记忆"):
            model_api.update_memory(self.root, PROJECT, MEMORY, notes, [])

    def test_out_of_scope_or_oversized_input_is_not_sent(self):
        server = self.api()
        for notes, memory in [
            (NOTES * 51, MEMORY),
            ([dict(NOTES[0], text="大" * 60000)], MEMORY),
            ([dict(NOTES[0], projectId=11)], MEMORY),
            ([dict(NOTES[0], deletedAt="2026-12-26")], MEMORY),
            (NOTES, dict(MEMORY, projectId=11)),
        ]:
            with self.assertRaises(ValueError):
                model_api.update_memory(self.root, PROJECT, memory, notes, [])
        self.assertEqual(server.calls, [])


if __name__ == "__main__":
    unittest.main()
