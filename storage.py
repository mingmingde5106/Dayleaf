"""Local notebook. Every change and its returned snapshot share one SQLite transaction."""

import base64
from contextlib import closing, contextmanager
from datetime import datetime
from hashlib import sha256
from io import BytesIO
from pathlib import Path
import re
import sqlite3
import unicodedata
from urllib.parse import quote
from zipfile import ZIP_DEFLATED, ZipFile


COLORS = ("blue", "orange", "green", "purple", "pink", "teal")
MEMORY_FIELDS = {"goal": "目标", "progress": "进展", "next": "下一步"}
IMAGE_LIMIT = 5 * 1024 * 1024
SCHEMA = """
CREATE TABLE IF NOT EXISTS revision (
    id INTEGER PRIMARY KEY CHECK (id=1), value INTEGER NOT NULL
);
INSERT OR IGNORE INTO revision VALUES (1,0);
CREATE TABLE IF NOT EXISTS projects (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL, color TEXT NOT NULL, nameKey TEXT NOT NULL UNIQUE
);
CREATE TABLE IF NOT EXISTS notes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    text TEXT NOT NULL,
    projectId INTEGER REFERENCES projects ON DELETE SET NULL,
    starred INTEGER NOT NULL DEFAULT 0,
    createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL, deletedAt TEXT
);
CREATE TABLE IF NOT EXISTS images (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    noteId INTEGER NOT NULL REFERENCES notes ON DELETE CASCADE,
    position INTEGER NOT NULL,
    mime TEXT NOT NULL, content BLOB NOT NULL
);
CREATE INDEX IF NOT EXISTS images_order ON images(noteId, position);
-- Older attachments have no entry and stay together at the end of the note.
CREATE TABLE IF NOT EXISTS image_lines (
    imageId INTEGER PRIMARY KEY REFERENCES images ON DELETE CASCADE,
    line INTEGER NOT NULL CHECK (line >= 0)
);
-- Automatic display size has no row. Width follows the image even if an older client reorders it.
CREATE TABLE IF NOT EXISTS image_widths (
    imageId INTEGER PRIMARY KEY REFERENCES images ON DELETE CASCADE,
    width INTEGER NOT NULL CHECK (width BETWEEN 10 AND 100)
);
CREATE TABLE IF NOT EXISTS reports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    projectId INTEGER REFERENCES projects ON DELETE SET NULL,
    summary TEXT NOT NULL, createdAt TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sources (
    reportId INTEGER NOT NULL REFERENCES reports ON DELETE CASCADE,
    noteId INTEGER NOT NULL REFERENCES notes ON DELETE CASCADE,
    position INTEGER NOT NULL,
    PRIMARY KEY (reportId, position)
);
CREATE INDEX IF NOT EXISTS sources_note ON sources(noteId);
CREATE TABLE IF NOT EXISTS memory_versions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    projectId INTEGER NOT NULL REFERENCES projects ON DELETE CASCADE,
    createdAt TEXT NOT NULL,
    mode TEXT NOT NULL CHECK (mode IN ('manual','ai','restore')),
    goal TEXT NOT NULL, progress TEXT NOT NULL, next TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS memory_by_project ON memory_versions(projectId, id);
-- Keep the ID, not the body, of a removed source until the next review.
CREATE TABLE IF NOT EXISTS memory_sources (
    memoryId INTEGER NOT NULL REFERENCES memory_versions ON DELETE CASCADE,
    field TEXT NOT NULL, position INTEGER NOT NULL, noteId INTEGER NOT NULL,
    PRIMARY KEY (memoryId, field, position)
);
CREATE INDEX IF NOT EXISTS memory_by_note ON memory_sources(noteId);
CREATE TABLE IF NOT EXISTS memory_inputs (
    projectId INTEGER NOT NULL REFERENCES projects ON DELETE CASCADE,
    noteId INTEGER NOT NULL, digest BLOB NOT NULL,
    PRIMARY KEY (projectId, noteId)
);
"""


def _now():
    return datetime.now().astimezone().isoformat(timespec="microseconds")


def _timestamp(raw):
    try:
        value = datetime.fromisoformat(raw)
        if value.tzinfo is not None:
            return value.astimezone().isoformat(timespec="microseconds")
    except (TypeError, ValueError, OverflowError, OSError):
        pass
    raise ValueError("笔记日期需包含时区")


def _id(value):
    if type(value) is not int or not 0 < value < 2**63:
        raise ValueError("无效的记录编号")
    return value


def _text(value, label, limit, allow_empty=False):
    if not isinstance(value, str) or "\0" in value or (not allow_empty and not value.strip()):
        raise ValueError(f"请填写有效的{label}")
    if len(value) > limit:
        raise ValueError(f"{label}不能超过 {limit} 字")
    return value


def _name(value, allow_empty=False):
    name = _text(value, "项目名", 40, allow_empty).strip()
    if not name.isprintable():
        raise ValueError("项目名不能有换行或控制字符")
    return name, unicodedata.normalize("NFKC", name).casefold()


def _decode_image(data_url):
    prefix, _, encoded = data_url.partition(",")
    if prefix not in ("data:image/png;base64", "data:image/jpeg;base64", "data:image/webp;base64"):
        raise ValueError("仅支持 PNG、JPEG 和 WebP 图片")
    if len(encoded) > ((IMAGE_LIMIT + 2) // 3) * 4:
        raise ValueError("单张图片不能超过 5 MB")
    try:
        raw = base64.b64decode(encoded, validate=True)
    except ValueError:
        raise ValueError("图片编码有误") from None
    if len(raw) > IMAGE_LIMIT:
        raise ValueError("单张图片不能超过 5 MB")
    mime = prefix[5:-7]
    header = {
        "image/png": raw.startswith(b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR") and b"IEND" in raw[-12:],
        "image/jpeg": raw.startswith(b"\xff\xd8\xff") and raw.endswith(b"\xff\xd9"),
        "image/webp": raw.startswith(b"RIFF") and raw[8:15] == b"WEBPVP8",
    }
    if not header[mime]:
        raise ValueError("图片格式与内容不符")
    return mime, raw


def valid_image_lines(data):
    """Each position counts preceding plain-text lines. Equal positions retain image order."""
    if "imageLines" not in data:
        return True
    text, images, lines = data.get("text"), data.get("images"), data["imageLines"]
    if not (isinstance(text, str) and isinstance(images, list) and isinstance(lines, list)
            and len(lines) == len(images)):
        return False
    end = text.count("\n") + 1
    previous = 0
    for line in lines:
        if type(line) is not int or not previous <= line <= end:
            return False
        previous = line
    return True


def valid_image_widths(data):
    if "imageWidths" not in data:
        return True
    images, widths = data.get("images"), data["imageWidths"]
    return (isinstance(images, list) and isinstance(widths, list) and len(widths) == len(images)
            and all(type(w) is int and (w == 0 or 10 <= w <= 100) for w in widths))


def _save_images(db, note_id, images, lines, widths):
    # Only references belonging to the edited note may be retained or reordered.
    existing = {f"/image/{r[0]}": r[0] for r in db.execute(
        "SELECT id FROM images WHERE noteId=?", (note_id,))}
    for index, value in enumerate(images):
        if not isinstance(value, str):
            raise ValueError("图片信息无效")
        if value in existing:
            image_id = existing.pop(value)
            db.execute("UPDATE images SET position=? WHERE id=? AND position<>?", (index, image_id, index))
        else:
            mime, raw = _decode_image(value)
            image_id = db.execute("INSERT INTO images(noteId, position, mime, content) VALUES (?,?,?,?)",
                                  (note_id, index, mime, raw)).lastrowid
        if lines is None:
            db.execute("DELETE FROM image_lines WHERE imageId=?", (image_id,))
        else:
            db.execute("INSERT OR REPLACE INTO image_lines(imageId,line) VALUES (?,?)", (image_id, lines[index]))
        if widths is not None:
            if widths[index]:
                db.execute("INSERT OR REPLACE INTO image_widths(imageId,width) VALUES (?,?)",
                           (image_id, widths[index]))
            else:
                db.execute("DELETE FROM image_widths WHERE imageId=?", (image_id,))
    db.executemany("DELETE FROM images WHERE id=?", [(image_id,) for image_id in existing.values()])


def _write_note(db, data, current, now):
    text = _text(data.get("text"), "笔记内容", 50_000, allow_empty=True)
    project_id = data.get("projectId")
    if project_id is not None:
        if not db.execute("SELECT 1 FROM projects WHERE id=?", (_id(project_id),)).fetchone():
            raise ValueError("项目已不存在，请重新选择")
    images = data.get("images", [])
    if not isinstance(images, list) or len(images) > 9:
        raise ValueError("一条笔记最多添加 9 张图片")
    if not valid_image_lines(data):
        raise ValueError("图片位置无效，请重新调整")
    if not valid_image_widths(data):
        raise ValueError("图片宽度无效，请重新调整")
    keep_images = current is not None and "images" not in data
    if not text.strip() and not images:
        if not keep_images or not db.execute("SELECT 1 FROM images WHERE noteId=?", (current["id"],)).fetchone():
            raise ValueError("请写下内容或添加图片")
    if current is None:
        created = _timestamp(data["createdAt"]) if "createdAt" in data else now
        note_id = db.execute("INSERT INTO notes(text, projectId, createdAt, updatedAt) VALUES (?,?,?,?)",
                             (text, project_id, created, created)).lastrowid
    else:
        note_id = current["id"]
        if "updatedAt" in data and current["updatedAt"] != data["updatedAt"]:
            raise ValueError("这条笔记已经更新，请保留你的修改，刷新后再编辑")
        db.execute("UPDATE notes SET text=?,projectId=?,updatedAt=? WHERE id=?",
                   (text, project_id, now, note_id))
    if keep_images:
        # A text-only edit can shorten the note without resubmitting its attachments.
        db.execute("""UPDATE image_lines SET line=min(line,?)
                      WHERE imageId IN (SELECT id FROM images WHERE noteId=?)""",
                   (text.count("\n") + 1, note_id))
    else:
        _save_images(db, note_id, images, data.get("imageLines"), data.get("imageWidths"))


def _note(db, action, data, now):
    if action == "note.add":
        return _write_note(db, data, None, now)
    note_id = _id(data.get("id"))
    current = db.execute("SELECT * FROM notes WHERE id=?", (note_id,)).fetchone()
    needs_trash = action in ("note.restore", "note.purge")
    if current is None or bool(current["deletedAt"]) != needs_trash:
        raise ValueError("笔记已被移动或删除，请刷新后重试")
    if action == "note.edit":
        _write_note(db, data, current, now)
    elif action == "note.star":
        if type(data.get("starred")) is not bool:
            raise ValueError("请指定星标状态")
        db.execute("UPDATE notes SET starred=?,updatedAt=? WHERE id=?", (data["starred"], now, note_id))
    elif action in ("note.trash", "note.restore"):
        db.execute("UPDATE notes SET deletedAt=?,updatedAt=? WHERE id=?",
                   (now if action == "note.trash" else None, now, note_id))
    elif action == "note.purge":
        db.execute("DELETE FROM notes WHERE id=?", (note_id,))
    else:
        raise ValueError("未知笔记操作")


def _project(db, action, data, now):
    if action == "project.remove":
        project_id = _id(data.get("id"))
        db.execute("UPDATE notes SET updatedAt=? WHERE projectId=?", (now, project_id))
        if not db.execute("DELETE FROM projects WHERE id=?", (project_id,)).rowcount:
            raise ValueError("找不到该项目")
        return
    name, key = _name(data.get("name"))
    color = data.get("color")
    if color not in COLORS:
        raise ValueError("请选择有效的项目颜色")
    try:
        if action == "project.add":
            return db.execute("INSERT INTO projects(name, color, nameKey) VALUES (?,?,?)",
                              (name, color, key)).lastrowid
        if action == "project.edit":
            if not db.execute("UPDATE projects SET name=?, color=?, nameKey=? WHERE id=?",
                              (name, color, key, _id(data.get("id")))).rowcount:
                raise ValueError("找不到该项目")
        else:
            raise ValueError("未知项目操作")
    except sqlite3.IntegrityError:
        raise ValueError("项目名称已存在") from None


def _revision(db):
    return db.execute("SELECT value FROM revision").fetchone()[0]


def _organize(db, data, now):
    if type(data.get("revision")) is not int or data["revision"] != _revision(db):
        raise ValueError("整理期间笔记库已更新，请重新整理")
    groups = data.get("groups")
    if not isinstance(groups, list) or not groups:
        raise ValueError("没有可应用的整理结果")
    projects = {p["nameKey"]: p["id"] for p in db.execute("SELECT id,nameKey FROM projects")}
    seen = set()
    for group in groups:
        if not isinstance(group, dict):
            raise ValueError("整理结果格式有误")
        ids = group.get("noteIds")
        if not isinstance(ids, list) or not ids:
            raise ValueError("请为每组选择至少一条笔记")
        name, key = _name(group.get("project"), allow_empty=True)
        summary = _text(group.get("summary"), "整理摘要", 10_000).strip()
        if name and key not in projects:
            color = COLORS[len(projects) % len(COLORS)]
            projects[key] = _project(db, "project.add", dict(name=name, color=color), now)
        project_id = projects.get(key)
        report_id = db.execute("INSERT INTO reports(projectId,summary,createdAt) VALUES (?,?,?)",
                               (project_id, summary, now)).lastrowid
        for index, note_id in enumerate(ids):
            if _id(note_id) in seen:
                raise ValueError("同一条笔记不能重复归类")
            seen.add(note_id)
            if not db.execute("UPDATE notes SET projectId=?,updatedAt=? WHERE id=? AND deletedAt IS NULL",
                              (project_id, now, note_id)).rowcount:
                raise ValueError("有笔记已被移除，请重新整理")
            db.execute("INSERT INTO sources VALUES (?,?,?)", (report_id, note_id, index))


def _memory_project(db, project_id):
    row = db.execute("SELECT id,name,color FROM projects WHERE id=?", (_id(project_id),)).fetchone()
    if row is None:
        raise ValueError("找不到该项目")
    return dict(row)


def _memories(db, project_id=None, *, history=False, include_missing=False):
    """Normal reads link only to live sources in this project. Model input also needs removed IDs."""
    conditions = []
    params = ()
    if project_id is not None:
        conditions.append("m.projectId=?")
        params = (project_id,)
    if not history:
        conditions.append("m.id IN (SELECT MAX(id) FROM memory_versions GROUP BY projectId)")
    where = " WHERE " + " AND ".join(conditions) if conditions else ""
    rows = db.execute("""
        SELECT m.*,s.field,s.noteId,n.text AS liveText FROM memory_versions m
        LEFT JOIN memory_sources s ON s.memoryId=m.id
        LEFT JOIN notes n ON n.id=s.noteId AND n.projectId=m.projectId AND n.deletedAt IS NULL
            AND length(trim(n.text))>0
        """ + where + " ORDER BY m.id DESC,s.field,s.position", params)
    versions = {}
    for row in rows:
        if row["id"] not in versions:
            fields = {k: dict(text=row[k], noteIds=[]) for k in MEMORY_FIELDS}
            versions[row["id"]] = dict(id=row["id"], projectId=row["projectId"],
                                      createdAt=row["createdAt"], mode=row["mode"], fields=fields)
        if row["field"] and (include_missing or (row["liveText"] or "").strip()):
            versions[row["id"]]["fields"][row["field"]]["noteIds"].append(row["noteId"])
    return list(versions.values())


def _memory_input(db, project_id):
    project = _memory_project(db, project_id)
    current = next(iter(_memories(db, project_id, include_missing=True)), None)
    previous = dict(db.execute("SELECT noteId,digest FROM memory_inputs WHERE projectId=?", (project_id,)))
    known = set(previous)
    if current:
        for item in current["fields"].values():
            known.update(item["noteIds"])
    changed = {}
    for row in db.execute("""
        SELECT * FROM notes WHERE projectId=? AND deletedAt IS NULL
        ORDER BY julianday(createdAt), id
    """, (project_id,)):
        if not row["text"].strip():
            continue
        note_id = row["id"]
        known.discard(note_id)
        if previous.get(note_id) != sha256(row["text"].encode()).digest():
            changed[note_id] = dict(row, starred=bool(row["starred"]), images=[])
    if changed:
        for image_id, note_id in db.execute("""
            SELECT i.id,i.noteId FROM images i JOIN notes n ON n.id=i.noteId
            WHERE n.projectId=? ORDER BY i.noteId,i.position
        """, (project_id,)):
            if note_id in changed:
                changed[note_id]["images"].append(f"/image/{image_id}")
    return dict(project=project, current=current, revision=_revision(db), notes=list(changed.values()),
                removedIds=sorted(known), pendingCount=len(changed)+len(known))


def _memory_fields(db, project_id, raw):
    if not isinstance(raw, dict) or raw.keys() != MEMORY_FIELDS.keys():
        raise ValueError("项目记忆需包含目标、进展、下一步")
    fields = {}
    for key, label in MEMORY_FIELDS.items():
        item = raw[key]
        if not isinstance(item, dict):
            raise ValueError("项目记忆格式有误")
        text = _text(item.get("text"), label, 60, allow_empty=True)
        if any(unicodedata.category(c) in ("Cc", "Cs", "Zl", "Zp") for c in text):
            raise ValueError(f"{label}应为单行文字")
        ids = item.get("noteIds")
        if not isinstance(ids, list) or len(ids) > 3 or len({_id(i) for i in ids}) != len(ids):
            raise ValueError("每项最多引用 3 条不同笔记")
        for note_id in ids:
            source = db.execute("SELECT text FROM notes WHERE id=? AND projectId=? AND deletedAt IS NULL",
                                (note_id, project_id)).fetchone()
            if not source or not source["text"].strip():
                raise ValueError("来源必须是本项目中有文字的笔记")
        fields[key] = dict(text=text.strip(), noteIds=ids if text.strip() else [])
    return fields


def _consume_inputs(db, project_id, ids):
    pending = _memory_input(db, project_id)
    changed = {n["id"]: n["text"] for n in pending["notes"]}
    removed = set(pending["removedIds"])
    if (not isinstance(ids, list) or len({_id(i) for i in ids}) != len(ids)
            or not set(ids).issubset(changed.keys() | removed) or not (ids or removed)):
        raise ValueError("请核对本次更新的笔记范围")
    db.executemany("DELETE FROM memory_inputs WHERE projectId=? AND noteId=?",
                   [(project_id, i) for i in removed])
    db.executemany("""
        INSERT OR REPLACE INTO memory_inputs(projectId,noteId,digest) VALUES (?,?,?)
    """, [(project_id, i, sha256(changed[i].encode()).digest()) for i in ids if i in changed])
    return removed


def _save_memory(db, action, data, now):
    if type(data.get("revision")) is not int or data["revision"] != _revision(db):
        raise ValueError("笔记库已更新，请重新核对项目记忆")
    project_id = _memory_project(db, data.get("projectId"))["id"]
    if action == "memory.restore":
        mode = "restore"
        target = _id(data.get("id"))
        saved = next((v for v in _memories(db, project_id, history=True) if v["id"] == target), None)
        if not saved:
            raise ValueError("找不到该项目的历史版本")
        fields = saved["fields"]
        db.execute("DELETE FROM memory_inputs WHERE projectId=?", (project_id,))
    else:
        mode = data.get("mode")
        if mode not in ("manual", "ai"):
            raise ValueError("请选择记忆更新方式")
        fields = _memory_fields(db, project_id, data.get("fields"))
        if mode == "ai":
            removed = _consume_inputs(db, project_id, data.get("consumedIds"))
            current = next(iter(_memories(db, project_id)), None)
            if current and fields == current["fields"]:
                # Mark the review as done without adding an identical version.
                db.executemany("DELETE FROM memory_sources WHERE memoryId=? AND noteId=?",
                               [(current["id"], i) for i in removed])
                return
    memory_id = db.execute("""
        INSERT INTO memory_versions(projectId,createdAt,mode,goal,progress,next)
        VALUES (?,?,?,?,?,?)
    """, (project_id, now, mode, *(fields[k]["text"] for k in MEMORY_FIELDS))).lastrowid
    db.executemany("""
        INSERT INTO memory_sources(memoryId,field,position,noteId) VALUES (?,?,?,?)
    """, [(memory_id, k, i, note_id) for k, item in fields.items()
          for i, note_id in enumerate(item["noteIds"])])
    db.execute("""
        DELETE FROM memory_versions WHERE projectId=? AND id NOT IN
            (SELECT id FROM memory_versions WHERE projectId=? ORDER BY id DESC LIMIT 10)
    """, (project_id, project_id))


def _state(db):
    notes = {r["id"]: dict(r, starred=bool(r["starred"]), images=[]) for r in db.execute(
        "SELECT * FROM notes ORDER BY julianday(createdAt) DESC, id DESC")}
    for image_id, note_id, line, width in db.execute("""
        SELECT i.id,i.noteId,l.line,w.width FROM images i
        LEFT JOIN image_lines l ON l.imageId=i.id
        LEFT JOIN image_widths w ON w.imageId=i.id
        ORDER BY i.noteId,i.position
    """):
        note = notes[note_id]
        note["images"].append(f"/image/{image_id}")
        if line is not None:
            note.setdefault("imageLines", []).append(line)
        note.setdefault("imageWidths", []).append(width or 0)
    # A legacy version may have edited the note without maintaining its layout.
    for note in notes.values():
        if not valid_image_lines(note):
            del note["imageLines"]
        if "imageWidths" in note and not any(note["imageWidths"]):
            del note["imageWidths"]
    reports = {r["id"]: dict(r, noteIds=[]) for r in db.execute("SELECT * FROM reports ORDER BY id DESC")}
    for report_id, note_id in db.execute("SELECT reportId,noteId FROM sources ORDER BY reportId,position"):
        reports[report_id]["noteIds"].append(note_id)
    projects = [dict(p) for p in db.execute("SELECT id,name,color FROM projects ORDER BY id")]
    return dict(notes=list(notes.values()), projects=projects, reports=list(reports.values()),
                memories=_memories(db), revision=_revision(db))


class Store:
    def __init__(self, data_dir: Path):
        data_dir = Path(data_dir)
        data_dir.mkdir(parents=True, exist_ok=True)
        self.path = data_dir / "shiye.sqlite3"
        with closing(sqlite3.connect(self.path, timeout=10)) as db:
            db.execute("PRAGMA journal_mode=WAL")
            db.executescript("BEGIN IMMEDIATE;\n" + SCHEMA + "\nCOMMIT;")

    @contextmanager
    def _transaction(self, write=False):
        # One connection per operation. BEGIN IMMEDIATE serializes revision checks with writes.
        with closing(sqlite3.connect(self.path, timeout=10, isolation_level=None)) as db, db:
            db.row_factory = sqlite3.Row
            db.execute("PRAGMA foreign_keys=ON")
            db.execute("PRAGMA synchronous=FULL")
            db.execute("BEGIN IMMEDIATE" if write else "BEGIN")
            yield db

    def state(self):
        with self._transaction() as db:
            return _state(db)

    def memory_history(self, project_id):
        with self._transaction() as db:
            _memory_project(db, project_id)
            return _memories(db, project_id, history=True)

    def memory_input(self, project_id):
        with self._transaction() as db:
            return _memory_input(db, project_id)

    def change(self, action: str, data: dict):
        if not isinstance(action, str) or not isinstance(data, dict):
            raise ValueError("无效的操作参数")
        with self._transaction(write=True) as db:
            now = _now()
            if action.startswith("note."):
                _note(db, action, data, now)
            elif action.startswith("project."):
                _project(db, action, data, now)
            elif action == "organize.apply":
                _organize(db, data, now)
            elif action in ("memory.save", "memory.restore"):
                _save_memory(db, action, data, now)
            elif action == "report.remove":
                if not db.execute("DELETE FROM reports WHERE id=?", (_id(data.get("id")),)).rowcount:
                    raise ValueError("找不到这份整理摘要")
            else:
                raise ValueError("未知操作")
            db.execute("UPDATE revision SET value=value+1")
            return _state(db)

    def image(self, id: int):
        with self._transaction() as db:
            row = db.execute("SELECT mime,content FROM images WHERE id=?", (_id(id),)).fetchone()
            if not row:
                raise ValueError("找不到该图片")
            return tuple(row)

    def clear_examples(self, markers: dict):
        """Use the seed-time manifest to remove only untouched, unreferenced examples."""
        with self._transaction(write=True) as db:
            db.executemany("""
                DELETE FROM notes WHERE id=? AND updatedAt=? AND deletedAt IS NULL
                  AND NOT EXISTS (SELECT 1 FROM sources WHERE noteId=notes.id)
                  AND NOT EXISTS (SELECT 1 FROM memory_sources WHERE noteId=notes.id)
            """, [(_id(n["id"]), n["updatedAt"]) for n in markers["notes"]])
            db.executemany("""
                DELETE FROM projects WHERE id=? AND name=? AND color=?
                  AND NOT EXISTS (SELECT 1 FROM notes WHERE projectId=projects.id)
                  AND NOT EXISTS (SELECT 1 FROM reports WHERE projectId=projects.id)
                  AND NOT EXISTS (SELECT 1 FROM memory_versions WHERE projectId=projects.id)
            """, [(_id(p["id"]), p["name"], p["color"]) for p in markers["projects"]])
            if db.total_changes:
                db.execute("UPDATE revision SET value=value+1")
            return _state(db)

    def export(self) -> bytes:
        output = BytesIO()
        with self._transaction() as db, ZipFile(output, "w", compression=ZIP_DEFLATED) as archive:
            _export(db, archive)
        return output.getvalue()


def _export(db, archive):
    state = _state(db)
    projects = {p["id"]: p["name"] for p in state["projects"]}
    projects[None] = "未分类"
    folders = {pid: f"{pid or 0}-" + re.sub(r'[\\/:*?"<>|]', "_", name).rstrip(". ")
               for pid, name in projects.items()}
    for folder in folders.values():
        archive.mkdir(f"笔记/{folder}/")
    pictures, paths = {}, {}
    for image_id, mime, raw in db.execute("SELECT id,mime,content FROM images"):
        path = f"images/{image_id}.{mime.split('/')[1]}"
        archive.writestr(path, raw)
        pictures[f"/image/{image_id}"] = path
    for note in state["notes"]:
        stamp = note["createdAt"]
        root = "回收站" if note["deletedAt"] else "笔记"
        path = f"{root}/{folders[note['projectId']]}/{stamp[:10]}-{note['id']}.md"
        paths[note["id"]] = path
        lines = [f"# {stamp}", "", f"项目 · {projects[note['projectId']]}", "",
                 f"更新于 {note['updatedAt']}"]
        if note["starred"]:
            lines += ["", "★ 星标"]
        if note["deletedAt"]:
            lines += ["", f"删除于 {note['deletedAt']}"]
        body = note["text"].split("\n")
        positions = note.get("imageLines", [len(body)] * len(note["images"]))
        cursor = 0
        for image, line in zip(note["images"], positions):
            if cursor < line:
                lines += ["", *body[cursor:line]]
            lines += ["", f"![图片](../../{pictures[image]})"]
            cursor = line
        if cursor < len(body):
            lines += ["", *body[cursor:]]
        archive.writestr(path, "\n".join(lines) + "\n")
    for report in state["reports"]:
        stamp = report["createdAt"]
        lines = [f"# {projects[report['projectId']]}", "", stamp, "", report["summary"], "", "## 来源", ""]
        for note_id in report["noteIds"]:
            lines.append(f"- [笔记 {note_id}](../{quote(paths[note_id])})")
        archive.writestr(f"整理报告/{stamp[:10]}-{report['id']}.md", "\n".join(lines) + "\n")
    for memory in state["memories"]:
        pid = memory["projectId"]
        lines = [f"# {projects[pid]} · 项目记忆", "", f"更新于 {memory['createdAt']}"]
        for key, label in MEMORY_FIELDS.items():
            field = memory["fields"][key]
            lines.extend(["", f"## {label}", "", field["text"] or "暂无"])
            for note_id in field["noteIds"]:
                lines.append(f"- [笔记 {note_id}](../{quote(paths[note_id])})")
        archive.writestr(f"项目记忆/{folders[pid]}.md", "\n".join(lines) + "\n")
