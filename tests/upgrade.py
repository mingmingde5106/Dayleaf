"""Exercise two Windows portable builds offline using a new notebook and their own runtimes.

python3 -B tests/upgrade.py PREVIOUS.zip CURRENT.zip
Either argument may also be an extracted directory containing Dayleaf.exe.
"""
import argparse
import base64
from contextlib import closing
from io import BytesIO
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import sys
from tempfile import TemporaryDirectory
from zipfile import ZipFile


PNG = ("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR4nGNgYAAAAAMA"
       "ASsJTYQAAAAASUVORK5CYII=")
IMAGE = "data:image/png;base64," + PNG
ACCOUNT = {"username": "升级测试", "password": "isolated-notebook"}
DRAFT = {"text": "未完成草稿", "images": [IMAGE], "projectId": 1}
SETTINGS = {"provider": "api", "baseUrl": "http://127.0.0.1:1/v1", "model": "test-only"}


def exercise(step):
    # Executed by the embedded interpreter in a fresh process on each restart.
    import server

    previous = json.load(sys.stdin)
    home = Path(os.environ["SHIYE_HOME"])
    assert server.HOME == home and Path(server.__file__).resolve().parent == Path.cwd()
    book = server.Notebook(home, with_examples=False)
    if step == "create":
        token = book.account.register(ACCOUNT)["token"]
        book.post("project.add", {"name": "图文笔记", "color": "green"}, token)
        state = book.post("note.add", {
            "text": "第一段\n第二段", "images": [IMAGE], "imageLines": [1], "imageWidths": [25], "projectId": 1,
        }, token)
        book.post("memory.save", {
            "projectId": 1, "revision": state["revision"], "mode": "manual",
            "fields": {
                "goal": {"text": "验证升级", "noteIds": []},
                "progress": {"text": "已保存旧笔记", "noteIds": [1]},
                "next": {"text": "移动图片", "noteIds": []},
            },
        }, token)
        book.post("draft", DRAFT, token)
        book.post("settings", dict(SETTINGS, apiKey="synthetic-test-key"), token)
    else:
        token = book.account.login(ACCOUNT)["token"]
    assert book.account.valid(token)
    assert json.loads(book.draft_file.read_text("utf-8")) == DRAFT
    settings = server.model_api.get_settings(home)
    assert settings["hasKey"] and SETTINGS.items() <= settings.items()

    state = book.view(book.store.state())
    note, = state["notes"]
    assert note["images"] == ["/image/1"] and note["text"] == "第一段\n第二段"
    assert state["memories"][0]["fields"]["progress"]["noteIds"] == [note["id"]]
    config = (home / "model.json").read_text("utf-8")
    if previous:
        old = previous["state"]["notes"][0]
        if "imageLines" not in old and "imageLines" in note:
            old["imageLines"] = [len(old["text"].split("\n"))]
        assert state == previous["state"], "Notebook changed across restart"
        assert config == previous["config"], "Saved model configuration changed"
    if step == "upgrade":
        assert book.skin == "lake" and not book.appearance_file.exists()
        book.post("appearance", {"skin": "aurora"}, token)
        state = book.post("note.edit", dict(note, imageLines=[1], imageWidths=[55]), token)
        edited, = state["notes"]
        assert edited["imageLines"] == [1] and edited["images"] == note["images"]
        assert edited["imageWidths"] == [55]
        assert edited["text"] == note["text"] and state["memories"] == previous["state"]["memories"]
    if step == "reopen":
        assert book.skin == "aurora"
        assert note["imageWidths"] == [55]
        with ZipFile(BytesIO(book.store.export())) as archive:
            name, = [n for n in archive.namelist() if n.startswith("笔记/") and n.endswith(".md")]
            md = archive.read(name).decode()
            assert md.index("第一段") < md.index("![图片]") < md.index("第二段")
    assert book.store.image(1) == ("image/png", base64.b64decode(PNG))
    with closing(sqlite3.connect(book.store.path)) as db:
        assert db.execute("PRAGMA integrity_check").fetchall() == [("ok",)]
        assert not db.execute("PRAGMA foreign_key_check").fetchall()
    json.dump({"state": state, "config": config}, sys.stdout)


def bundle(path, target):
    if path.is_file():
        with ZipFile(path) as archive:
            archive.extractall(target)
        path = target / "Dayleaf"
    if not (path / "Dayleaf.exe").is_file() or not (path / "runtime/python.exe").is_file():
        raise ValueError(f"Expected a portable Dayleaf build at {path}")
    return path.resolve()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("previous", type=Path)
    parser.add_argument("current", type=Path)
    args = parser.parse_args()
    with TemporaryDirectory(prefix="dayleaf-upgrade-") as folder:
        root = Path(folder)
        old = bundle(args.previous, root / "old")
        new = bundle(args.current, root / "new")
        env = {**os.environ, "PATH": "", "SHIYE_HOME": str(root / "notebook")}
        snapshot = b"null"
        for build, step in [(old, "create"), (old, "restart"), (new, "upgrade"), (new, "reopen")]:
            result = subprocess.run([
                build / "runtime/python.exe", "-I", "-B", "-X", "utf8", "-c",
                "import runpy, sys; runpy.run_path(sys.argv[1])['exercise'](sys.argv[2])",
                Path(__file__).resolve(), step,
            ], cwd=build, env=env, input=snapshot, stdout=subprocess.PIPE, check=True, timeout=30)
            snapshot = result.stdout
            print("PASS", step, flush=True)


if __name__ == "__main__":
    main()
