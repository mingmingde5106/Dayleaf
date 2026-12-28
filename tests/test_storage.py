import base64
import io
import sqlite3
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from pathlib import Path
from zipfile import ZipFile

from storage import Store


PNG = ("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR4nGNgYAAAAAMA"
       "ASsJTYQAAAAASUVORK5CYII=")
DATA_URL = "data:image/png;base64," + PNG


class StoreTests(unittest.TestCase):
    def setUp(self):
        home = tempfile.TemporaryDirectory()
        self.addCleanup(home.cleanup)
        self.directory = Path(home.name) / "笔记"
        self.store = Store(self.directory)
        self.change = self.store.change

    def test_projects_dates_and_reopen(self):
        self.assertEqual(self.store.state(), dict(notes=[], projects=[], reports=[], memories=[], revision=0))
        project = self.change("project.add", dict(name="拾页", color="green"))["projects"][0]
        self.change("note.add", dict(text="今天 #想法", createdAt="2026-12-27T09:10:00+08:00"))
        state = self.change("note.add", dict(text="昨天", createdAt="2026-12-26T22:30:00+08:00",
                                             projectId=project["id"]))
        today, yesterday = state["notes"]
        self.assertEqual(today["text"], "今天 #想法")
        self.assertEqual(yesterday["projectId"], project["id"])
        self.assertEqual(Store(self.directory).state(), state)
        renamed = self.change("project.edit", dict(id=project["id"], name="新名字", color="orange"))
        self.assertEqual(renamed["projects"], [dict(id=project["id"], name="新名字", color="orange")])
        removed = self.change("project.remove", dict(id=project["id"]))
        self.assertEqual(removed["projects"], [])
        self.assertTrue(all(n["projectId"] is None for n in removed["notes"]))
        self.assertEqual(removed["notes"][1]["text"], "昨天")

    def test_edit_conflict_star_and_recycle(self):
        note = self.change("note.add", dict(text="草稿"))["notes"][0]
        ref = dict(id=note["id"])
        edit = dict(ref, updatedAt=note["updatedAt"], text="正文\n#标签", projectId=None)
        edited = self.change("note.edit", edit)
        with self.assertRaises(ValueError):
            self.change("note.edit", dict(edit, text="错误覆盖"))
        self.assertEqual(self.store.state(), edited)
        with self.assertRaises(ValueError):
            self.change("note.purge", ref)
        self.assertTrue(self.change("note.star", dict(ref, starred=True))["notes"][0]["starred"])
        self.assertTrue(self.change("note.trash", ref)["notes"][0]["deletedAt"])
        restored = self.change("note.restore", ref)["notes"][0]
        self.assertIsNone(restored["deletedAt"])
        self.assertEqual(restored["text"], edit["text"])
        self.change("note.trash", ref)
        self.assertEqual(self.change("note.purge", ref)["notes"], [])

    def test_images_and_zip_export(self):
        (self.directory / "settings.json").write_text("PRIVATE", encoding="utf8")
        note = self.change("note.add", dict(text="正文", images=[DATA_URL]))["notes"][0]
        ref = dict(id=note["id"])
        url, = note["images"]
        image_id = int(url.removeprefix("/image/"))
        self.assertEqual(self.store.image(image_id), ("image/png", base64.b64decode(PNG)))
        self.change("note.edit", dict(ref, text="图文", projectId=None, images=[url, DATA_URL]))
        before = self.store.state()
        self.assertEqual(before["notes"][0]["images"][0], url)
        self.assertEqual(len(before["notes"][0]["images"]), 2)
        self.change("note.edit", dict(ref, text="图文", projectId=None, images=[url]))
        self.change("note.add", dict(text="回收的内容"))
        with self.assertRaises(ValueError):
            self.change("note.edit", dict(id=2, text="尝试跨笔记", projectId=None, images=[url]))
        state = self.change("note.trash", dict(id=2))
        self.change("organize.apply", dict(revision=state["revision"], groups=[
            dict(project="../项目/甲", summary="整理摘要", noteIds=[note["id"]])
        ]))
        with ZipFile(io.BytesIO(self.store.export())) as archive:
            self.assertFalse(any(".." in name.split("/") or "settings" in name for name in archive.namelist()))
            self.assertTrue(any("回收站" in name for name in archive.namelist()))
            self.assertTrue(any("项目" in name for name in archive.namelist()))
            self.assertEqual([archive.read(n) for n in archive.namelist() if n.endswith(".png")],
                             [base64.b64decode(PNG)])
            text = "".join(archive.read(n).decode("utf8") for n in archive.namelist() if n.endswith(".md"))
            for part in ["图文", "回收的内容", "整理摘要", ".png"]:
                self.assertIn(part, text)
            self.assertNotIn("PRIVATE", text)
        self.change("note.trash", ref)
        self.change("note.purge", ref)
        with self.assertRaises(ValueError):
            self.store.image(image_id)

    def test_legacy_images_upgrade_reposition_and_export(self):
        text = " 第一行\n\n第二段\n  末行  \n"
        original = self.change("note.add", dict(text=text, images=[DATA_URL, DATA_URL]))
        with closing(sqlite3.connect(self.store.path)) as db:
            db.execute("DROP TABLE image_lines")
            db.commit()
        self.assertEqual(Store(self.directory).state(), original)
        note = original["notes"][0]
        a, b = note["images"]
        self.assertNotIn("imageLines", note)

        def markdown():
            with ZipFile(io.BytesIO(self.store.export())) as archive:
                name, = [n for n in archive.namelist() if n.endswith(".md")]
                return archive.read(name).decode()

        def link(index):
            return f"![图片](../../images/{index}.png)"

        self.assertTrue(markdown().endswith(f"{text}\n\n{link(1)}\n\n{link(2)}\n"))
        updated = self.change("note.edit", dict(note, images=[b, DATA_URL, a, DATA_URL],
                                                imageLines=[0, 3, 3, 5]))
        self.assertEqual(Store(self.directory).state(), updated)
        edited = updated["notes"][0]
        self.assertEqual(edited["text"], text)
        self.assertEqual(edited["images"], [b, "/image/3", a, "/image/4"])
        self.assertEqual(edited["imageLines"], [0, 3, 3, 5])
        self.assertTrue(markdown().endswith(
            f"{link(2)}\n\n 第一行\n\n第二段\n\n{link(3)}\n\n{link(1)}\n\n  末行  \n\n\n{link(4)}\n"))
        self.change("note.trash", dict(id=note["id"]))
        restored = self.change("note.restore", dict(id=note["id"]))["notes"][0]
        self.assertEqual(restored["imageLines"], edited["imageLines"])
        shorter = self.change("note.edit", dict(id=note["id"], text="简写"))["notes"][0]
        self.assertEqual(shorter["imageLines"], [0, 1, 1, 1])
        self.change("note.edit", dict(shorter, images=[a], imageLines=[0]))
        with closing(sqlite3.connect(self.store.path)) as db:
            self.assertEqual(db.execute("SELECT imageId,line FROM image_lines").fetchall(), [(1, 0)])
            self.assertFalse(db.execute("PRAGMA foreign_key_check").fetchall())

    def test_image_positions_rejected_atomically(self):
        original = self.change("note.add", dict(text="上\n下", images=[DATA_URL] * 2, imageLines=[1, 2]))
        note = original["notes"][0]
        for lines in [None, {}, "12", [True, 2], [0, 1.5], [], [1], [0, 1, 2], [-1, 2], [1, 3], [2, 1]]:
            with self.subTest(lines=lines), self.assertRaises(ValueError):
                self.change("note.edit", dict(note, text="不应\n覆盖", imageLines=lines))
            self.assertEqual(self.store.state(), original)
        with self.assertRaises(ValueError):
            self.change("note.edit", dict(note, images=[note["images"][1], "/image/999"], imageLines=[0, 0]))
        self.assertEqual(self.store.state(), original)

    def test_image_widths_survive_legacy_edits_and_reordering(self):
        original = self.change("note.add", dict(text="上\n下", images=[DATA_URL] * 3, imageLines=[0, 1, 2]))
        with closing(sqlite3.connect(self.store.path)) as db:
            db.execute("DROP TABLE image_widths")
            db.commit()
        self.assertEqual(Store(self.directory).state(), original)
        note = original["notes"][0]
        self.assertNotIn("imageWidths", note)
        a, b, c = note["images"]
        sized = self.change("note.edit", dict(note, imageWidths=[0, 10, 100]))
        self.assertEqual(sized["notes"][0]["imageWidths"], [0, 10, 100])
        self.assertEqual(Store(self.directory).state(), sized)
        text_only = self.change("note.edit", dict(id=note["id"], text="上\n下文"))["notes"][0]
        self.assertEqual(text_only["imageWidths"], [0, 10, 100])
        legacy_edit = dict(id=note["id"], text="上\n下文", images=[c, a, DATA_URL, b], imageLines=[1, 1, 1, 2])
        moved = self.change("note.edit", legacy_edit)["notes"][0]
        self.assertEqual(moved["imageWidths"], [100, 0, 0, 10])
        self.assertEqual(moved["imageLines"], legacy_edit["imageLines"])
        with ZipFile(io.BytesIO(self.store.export())) as archive:
            md, = [archive.read(n).decode() for n in archive.namelist() if n.endswith(".md")]
            self.assertIn("上\n\n![图片](../../images/3.png)\n\n![图片](../../images/1.png)", md)
            self.assertEqual(archive.read("images/3.png"), base64.b64decode(PNG))
        # Explicit zero resets c, while removing b also removes its width.
        reset = self.change("note.edit", dict(moved, images=[c], imageLines=[1], imageWidths=[0]))
        self.assertNotIn("imageWidths", reset["notes"][0])
        self.assertEqual(Store(self.directory).state(), reset)
        with closing(sqlite3.connect(self.store.path)) as db:
            self.assertFalse(db.execute("SELECT * FROM image_widths").fetchall())
            self.assertFalse(db.execute("PRAGMA foreign_key_check").fetchall())

    def test_image_widths_rejected_atomically(self):
        original = self.change("note.add", dict(text="", images=[DATA_URL], imageWidths=[57]))
        note = original["notes"][0]
        for widths in [None, {}, "25", [], [50, 50], [False], [-1], [1], [9], [101], [25.5], ["20"]]:
            with self.subTest(widths=widths), self.assertRaises(ValueError):
                self.change("note.edit", dict(note, text="不应覆盖", imageWidths=widths))
            self.assertEqual(self.store.state(), original)
        with self.assertRaises(ValueError):
            self.change("note.edit", dict(note, images=[*note["images"], "/image/999"], imageWidths=[40, 0]))
        self.assertEqual(self.store.state(), original)

    def test_atomic_organize_and_report_lifecycle(self):
        self.change("project.add", dict(name="Alpha", color="teal"))
        self.change("note.add", dict(text="A"))
        self.change("note.add", dict(text="B"))
        state = self.change("note.add", dict(text="C", projectId=1))
        groups = [dict(project="新项目", summary="摘要 B", noteIds=[2]),
                  dict(project="alpha", summary="摘要 A", noteIds=[1]),
                  dict(project="", summary="随想", noteIds=[3])]
        for revision, items in [
            (state["revision"] - 1, groups),
            (state["revision"], [*groups, dict(project="重复", summary="摘要", noteIds=[1])]),
            (state["revision"], [*groups, dict(project="不存在", summary="摘要", noteIds=[999])]),
        ]:
            with self.assertRaises(ValueError):
                self.change("organize.apply", dict(revision=revision, groups=items))
            self.assertEqual(self.store.state(), state)
        saved = self.change("organize.apply", dict(revision=state["revision"], groups=groups))
        self.assertEqual({p["name"] for p in saved["projects"]}, {"Alpha", "新项目"})
        self.assertEqual([(n["text"], n["projectId"]) for n in saved["notes"]],
                         [("C", None), ("B", 2), ("A", 1)])
        self.assertEqual({r["summary"]: r["noteIds"] for r in saved["reports"]},
                         {"摘要 A": [1], "摘要 B": [2], "随想": [3]})
        removed = self.change("report.remove", dict(id=saved["reports"][0]["id"]))
        self.assertEqual(removed["notes"], saved["notes"])
        self.assertEqual(len(removed["reports"]), 2)

    def test_input_rejected_without_writes(self):
        for action, payload in [
            ("note.add", dict(text=" ", images=[])),
            ("note.add", dict(text="请选择有效项目", projectId=True)),
            ("note.add", dict(text="未找到项目", projectId=99)),
            ("note.add", dict(text="", images=["data:image/jpeg;base64," + PNG])),
            ("note.add", dict(text="超限", images=[DATA_URL] * 10)),
            ("note.add", dict(text="假地址", images=["/image/12"])),
            ("project.add", dict(name=" ", color="blue")),
            ("project.add", dict(name="A", color="bad")),
            ("organize.apply", dict(groups=[], revision=0)),
            ("unknown", {}),
        ]:
            with self.subTest(action=action, keys=payload.keys()), self.assertRaises(ValueError):
                self.change(action, payload)
            self.assertEqual(self.store.state()["revision"], 0)

    def test_concurrent_adds_return_consistent_snapshots(self):
        def add(i):
            return self.change("note.add", dict(text=str(i)))

        with ThreadPoolExecutor(max_workers=6) as pool:
            states = list(pool.map(add, range(24)))
        for state in states:
            self.assertEqual(len(state["notes"]), state["revision"])
        self.assertEqual({n["text"] for n in self.store.state()["notes"]}, {str(i) for i in range(24)})

    def test_clear_examples_preserves_modified_notes_real_work_and_reports(self):
        for index in range(1, 8):
            self.change("project.add", dict(name=f"项目 {index}", color="green"))
            self.change("note.add", dict(text=f"示例 {index}", projectId=index))
        seed = self.store.state()
        self.change("note.star", dict(id=2, starred=True))
        self.change("note.edit", dict(id=3, text="用户的文字", projectId=3))
        self.change("project.edit", dict(id=4, name="我的项目", color="green"))
        self.change("note.add", dict(text="新笔记", projectId=5))
        before = self.change("note.add", dict(text="额外笔记"))
        self.change("organize.apply", dict(revision=before["revision"], groups=[
            dict(project="项目 6", summary="摘要", noteIds=[6]),
            dict(project="项目 7", summary="其他", noteIds=[9]),
        ]))
        # Even an exact timestamp match must not remove a report source.
        seed["notes"] = [n for n in seed["notes"] if n["id"] != 6]
        seed["notes"].append(next(n for n in self.store.state()["notes"] if n["id"] == 6))
        self.change("note.edit", dict(id=9, text="额外笔记", projectId=None))
        result = self.store.clear_examples(seed)
        self.assertEqual({p["id"] for p in result["projects"]}, {2, 3, 4, 5, 6, 7})
        self.assertEqual({n["id"] for n in result["notes"]}, {2, 3, 6, 8, 9})
        self.assertEqual(self.store.clear_examples(seed), result)


if __name__ == "__main__":
    unittest.main()
