"""Project memory stays small, reversible, and scoped to the current project."""
from concurrent.futures import ThreadPoolExecutor
from io import BytesIO
from pathlib import Path
import sqlite3
import tempfile
import unittest
from zipfile import ZipFile

from storage import Store


def fields(text="原型已完成", sources=(1,)):
    return {
        "goal": {"text": "交付第一版", "noteIds": []},
        "progress": {"text": text, "noteIds": list(sources)},
        "next": {"text": "", "noteIds": []},
    }


class MemoryTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.home = Path(temp.name)
        self.store = Store(self.home)
        self.change = self.store.change
        for name in ("项目甲", "项目乙"):
            self.change("project.add", {"name": name, "color": "blue"})
        for project, text in ((1, "初稿"), (1, "更新"), (2, "其他内容")):
            self.change("note.add", {"projectId": project, "text": text})

    def save(self, body=None, mode="manual", **extra):
        return self.change("memory.save", {
            "revision": self.store.state()["revision"], "projectId": 1,
            "mode": mode, "fields": fields() if body is None else body, **extra,
        })

    def test_legacy_database_upgrade(self):
        before = self.store.state()
        db = sqlite3.connect(self.store.path)
        try:
            tables = db.execute("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'memor%'")
            for (name,) in tables.fetchall():
                db.execute(f'DROP TABLE "{name}"')
            db.commit()
        finally:
            db.close()
        self.assertEqual(Store(self.home).state(), before)
        self.assertEqual(self.store.memory_history(1), [])
        saved = self.save(fields("测试" * 30))
        self.assertEqual(Store(self.home).state(), saved)
        self.assertEqual(saved["memories"][0]["fields"], fields("测试" * 30))
        self.assertEqual(saved["notes"], before["notes"])

    def test_incremental_text_batches_unchanged_and_manual(self):
        initial = self.store.memory_input(1)
        self.assertEqual(initial["pendingCount"], 2)
        self.assertEqual([n["id"] for n in initial["notes"]], [1, 2])
        self.assertIsNone(initial["current"])
        self.save()
        self.assertEqual(self.store.memory_input(1)["pendingCount"], 2)
        self.save(mode="ai", consumedIds=[1])
        self.assertEqual([n["id"] for n in self.store.memory_input(1)["notes"]], [2])
        self.save(mode="ai", consumedIds=[2])
        self.assertEqual(len(self.store.memory_history(1)), 1)
        self.save(fields("手动调整"))
        self.change("note.star", {"id": 1, "starred": True})
        self.assertEqual(self.store.memory_input(1)["pendingCount"], 0)
        self.change("note.edit", {"id": 1, "text": "新内容", "projectId": 1})
        self.assertEqual([n["text"] for n in self.store.memory_input(1)["notes"]], ["新内容"])
        self.assertEqual(self.store.memory_input(2)["pendingCount"], 1)

    def test_moved_and_removed_sources(self):
        self.save(fields(sources=(1, 2)), mode="ai", consumedIds=[1, 2])
        self.change("note.edit", {"id": 1, "text": "移动到项目乙", "projectId": 2})
        self.change("note.trash", {"id": 2})
        self.change("note.purge", {"id": 2})
        pending = self.store.memory_input(1)
        self.assertEqual(pending["notes"], [])
        self.assertEqual(pending["removedIds"], [1, 2])
        self.assertEqual(pending["current"]["fields"]["progress"]["noteIds"], [1, 2])
        self.assertEqual(pending["pendingCount"], 2)
        self.assertNotIn("移动到项目乙", str(pending))
        self.assertEqual(self.store.state()["memories"][0]["fields"]["progress"]["noteIds"], [])
        self.assertEqual(self.store.memory_history(1)[0]["fields"]["progress"]["noteIds"], [])
        self.save(fields("已核对", ()), mode="ai", consumedIds=[])
        self.assertEqual(self.store.memory_input(1)["pendingCount"], 0)
        self.assertEqual(self.store.memory_input(2)["pendingCount"], 2)

    def test_manually_referenced_source_removed_before_first_ai_update(self):
        self.save()
        self.change("note.trash", {"id": 1})
        self.assertEqual(self.store.memory_input(1)["removedIds"], [1])
        self.save(fields(sources=()), "ai", consumedIds=[2])
        self.assertEqual(self.store.memory_input(1)["pendingCount"], 0)
        self.assertEqual(len(self.store.memory_history(1)), 1)
        self.change("note.restore", {"id": 1})
        self.assertEqual(self.store.memory_input(1)["pendingCount"], 1)

    def test_bad_input_rolls_back(self):
        before = self.store.state()
        for invalid in (fields("字" * 61), fields("第一行\n第二行"), fields(sources=(1, 2, 3, 4)),
                        fields(sources=(1, 1)), fields(sources=(3,)), fields(sources=(True,)),
                        {"progress": None}, {**fields(), "extra": ""}):
            with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                self.save(invalid, mode="ai", consumedIds=[1, 2])
        for invalid in ([3], [1, 1], [0], [True], [2, 10000], None):
            with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                self.save(mode="ai", consumedIds=invalid)
        with self.assertRaises(ValueError):
            self.save(revision=before["revision"]-1)
        with self.assertRaises(ValueError):
            self.save(projectId=99)
        self.assertEqual(self.store.state(), before)
        self.assertEqual(self.store.memory_input(1)["pendingCount"], 2)

    def test_history_restore_export_and_remove(self):
        for i in range(11):
            self.save(fields(f"第{i}版"))
        self.save(fields("本周完成"), "ai", consumedIds=[1, 2])
        history = self.store.memory_history(1)
        self.assertEqual(len(history), 10)
        self.assertEqual(history[-1]["fields"], fields("第2版"))
        self.assertEqual(self.store.state()["memories"], [history[0]])
        revision = self.store.state()["revision"]
        with self.assertRaises(ValueError):
            self.change("memory.restore", {"projectId": 2, "revision": revision, "id": history[-1]["id"]})
        restored = self.change("memory.restore", {"projectId": 1, "revision": revision, "id": history[-1]["id"]})
        self.assertEqual(restored["memories"][0]["fields"], history[-1]["fields"])
        self.assertEqual(restored["memories"][0]["mode"], "restore")
        self.assertEqual(self.store.memory_input(1)["pendingCount"], 2)
        self.assertEqual(self.store.memory_history(1)[1], history[0])
        with ZipFile(BytesIO(self.store.export())) as archive:
            name, = [n for n in archive.namelist() if n.startswith("项目记忆/") and n.endswith(".md")]
            md = archive.read(name).decode()
            for word in ("项目甲", "交付第一版", "第2版", "笔记 1"):
                self.assertIn(word, md)
            self.assertNotIn("本周完成", md)
        self.assertEqual(self.change("project.remove", {"id": 1})["memories"], [])
        with self.assertRaises(ValueError):
            self.store.memory_input(1)

    def test_clear_examples_preserves_sources_and_memory(self):
        markers = self.store.state()
        self.save()
        self.save(fields("无引用", ()))
        result = self.store.clear_examples(markers)
        self.assertEqual([p["id"] for p in result["projects"]], [1])
        self.assertEqual([n["id"] for n in result["notes"]], [1])
        self.assertEqual(len(result["memories"]), 1)

    def test_concurrent_confirmation(self):
        revision = self.store.state()["revision"]
        def confirm(i):
            try:
                self.save(fields(str(i)), "ai", revision=revision, consumedIds=[1])
                return True
            except ValueError:
                return False

        with ThreadPoolExecutor(max_workers=2) as executor:
            self.assertEqual(sum(executor.map(confirm, (1, 2))), 1)
        self.assertEqual(len(self.store.memory_history(1)), 1)
        self.assertEqual(self.store.memory_input(1)["pendingCount"], 1)
