"""拾页 single-user desktop backend. The UI and database never need internet access."""
import argparse
from datetime import datetime, timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import re
import sys
import threading
from urllib.parse import urlsplit, quote

import model_api
from auth import Account
from memory import MemoryUpdates
from storage import Store, valid_image_lines, valid_image_widths

DIST = Path(__file__).resolve().parent / "dist"
DEFAULT_HOME = (Path.home() / "Library/Application Support/Dayleaf" if sys.platform == "darwin"
                else Path(os.getenv("LOCALAPPDATA", Path.home())) / "Shiye")
HOME = Path(os.environ.get("SHIYE_HOME") or DEFAULT_HOME)
MIMES = {".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
         ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".ico": "image/x-icon"}
MAX_BODY = 65 * 1024 * 1024
SKINS = ("lake", "coast", "spring", "aurora", "classic")


def write_json(path, value):
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(value, ensure_ascii=False), encoding="utf-8")
    tmp.replace(path)


def read_optional(path, valid):
    """Damaged auxiliary data must never prevent opening saved notes."""
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        if isinstance(data, dict) and valid(data):
            return data
    except FileNotFoundError:
        return {}
    except (ValueError, KeyError, TypeError, RecursionError, OSError):
        pass
    try:
        path.rename(path.with_suffix(f".{datetime.now():%Y%m%d%H%M%S}.bak"))
    except OSError:
        pass
    return {}


def examples(store, home):
    """First use only. Keep IDs and original versions so removal never targets user work."""
    projects = []
    for name, color in (("个人网站", "blue"), ("阅读计划", "orange"), ("旅行手记", "purple")):
        state = store.change("project.add", {"name": name, "color": color})
        projects.append(next(p for p in state["projects"] if p["name"] == name))
    now = datetime.now().astimezone()
    samples = [
        (0, 0, "把首页的作品列表改成了双列布局，留白多了一些，读起来舒服多了。明天再试试手机上的效果。\n#项目进展  #设计"),
        (20, None, "好的工具应该让人忘记工具本身。先把想法记下来，等积累到一定数量，再交给 AI 按项目整理。\n#灵感"),
        (95, 1, "这周的阅读清单\n- [x] 读完《小王子》\n- [ ] 整理读书摘录，写一篇短评\n#阅读"),
        (1440, 2, "下次去杭州，想沿着杨公堤走到曲院风荷。带上相机，给日落留一点时间。\n#生活  #灵感"),
        (1800, 0, "列好了个人网站第一版的内容：自我介绍、近期作品和随笔。先上线最简单的版本。\n#项目进展"),
        (4080, 1, "把喜欢的句子记下来，顺手再写一句自己为什么喜欢它。\n#阅读"),
    ]
    notes = []
    for minutes, idx, text in reversed(samples):
        delta = min(minutes, (now.hour * 60 + now.minute) * minutes / 120) if minutes < 120 else minutes
        date = (now - timedelta(minutes=delta)).isoformat(timespec="milliseconds")
        state = store.change("note.add", {"text": text, "createdAt": date,
                              "projectId": projects[idx]["id"] if idx is not None else None})
        note = max(state["notes"], key=lambda n: n["id"])
        if idx is None:
            state = store.change("note.star", {"id": note["id"], "starred": True})
            note = next(n for n in state["notes"] if n["id"] == note["id"])
        notes.append({"id": note["id"], "updatedAt": note["updatedAt"]})
    write_json(home / "examples.json", {"notes": notes, "projects": projects})


class Notebook:
    def __init__(self, home, with_examples):
        self.home = home
        home.mkdir(parents=True, exist_ok=True)
        new = not (home / "shiye.sqlite3").exists()
        self.store = Store(home)
        self.account = Account(self.store.path)
        self.memory = MemoryUpdates(self.store, home)
        self.lock = threading.RLock()
        self.organizing = threading.Lock()
        self.example_file = home / "examples.json"
        self.draft_file = home / "draft.json"
        self.appearance_file = home / "appearance.json"
        self.skin = read_optional(self.appearance_file, lambda d: d["skin"] in SKINS).get("skin", "lake")
        if new and with_examples:
            examples(self.store, home)

    def view(self, state):
        markers = read_optional(self.example_file, lambda data:
            isinstance(data["projects"], list) and isinstance(data["notes"], list)
            and all(isinstance(n["id"], int) and isinstance(n["updatedAt"], str)
                    for n in data["notes"]))
        original = {n["id"]: n["updatedAt"] for n in markers.get("notes", [])}
        return state | {"examples": [n["id"] for n in state["notes"]
                                     if original.get(n["id"]) == n["updatedAt"]],
                        "canClear": bool(markers)}

    def post(self, action, data, token):
        if action in ("organize", "memory.preview"):
            if not self.organizing.acquire(blocking=False):
                raise ValueError("已有整理正在进行，请稍后再试。")
            try:
                if action == "memory.preview":
                    return self.memory.preview(data, token)
                state = self.store.state()
                ids = data.get("noteIds")
                if not isinstance(ids, list) or not ids or any(type(i) is not int for i in ids):
                    raise ValueError("请先选择要整理的笔记。")
                if data.get("revision") != state["revision"]:
                    raise ValueError("笔记已有更新，请重新打开整理。")
                notes = [n for n in state["notes"] if n["id"] in ids and not n["deletedAt"]]
                if len(notes) != len(ids):
                    raise ValueError("笔记已变化，请重新选择。")
                return model_api.organize(self.home, notes, state["projects"])
            finally:
                self.organizing.release()
        with self.lock:
            if action == "auth.lock":
                self.account.lock(token)
                self.memory.clear()
                return {}
            if action == "auth.password":
                updated = self.account.change_password(token, data)
                self.memory.clear()
                return updated
            if action == "memory.info":
                return self.memory.info(data)
            if action == "memory.history":
                return self.store.memory_history(data.get("projectId"))
            if action == "memory.save":
                return self.view(self.memory.save(data, token))
            if action == "settings":
                return model_api.save_settings(self.home, data)
            if action == "appearance":
                if data.get("skin") not in SKINS:
                    raise ValueError("请选择已有的皮肤。")
                appearance = {"skin": data["skin"]}
                write_json(self.appearance_file, appearance)
                self.skin = appearance["skin"]
                return appearance
            if action == "draft":
                if not valid_image_lines(data):
                    raise ValueError("草稿图片位置无效，请重新调整")
                if not valid_image_widths(data):
                    raise ValueError("草稿图片宽度无效，请重新调整")
                if not data.get("text") and not data.get("images"):
                    self.draft_file.unlink(missing_ok=True)
                else:
                    write_json(self.draft_file, data)
                return {}
            if action == "examples.clear":
                if self.example_file.exists():
                    markers = json.loads(self.example_file.read_text(encoding="utf-8"))
                    self.store.clear_examples(markers)
                    self.example_file.unlink()
                return self.view(self.store.state())
            if action == "note.add":
                data.pop("createdAt", None)
            return self.view(self.store.change(action, data))


class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        pass

    def send(self, status, value, mime="", name=None):
        if not mime:
            mime = "application/json; charset=utf-8"
            value = json.dumps(value, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", mime)
        self.send_header("Cache-Control", "no-store")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Content-Security-Policy", "default-src 'self'; img-src 'self' data: blob:; "
                         "style-src 'self' 'unsafe-inline'; object-src 'none'; "
                         "frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
        if name:
            self.send_header("Content-Disposition", "attachment; filename*=UTF-8''" + quote(name))
        self.send_header("Content-Length", str(len(value)))
        self.end_headers()
        self.wfile.write(value)

    def serve(self):
        host = "127.0.0.1:" + str(self.server.server_port)
        if self.headers.get("Host") != host or self.headers.get("Origin", "http://" + host) != "http://" + host:
            return self.send(403, {"error": "只允许本机窗口访问。"})
        path = urlsplit(self.path).path
        book = self.server.book
        if path == "/api/auth.status" and self.command == "GET":
            return self.send(200, book.account.status())
        auth_actions = {"/api/auth.register": book.account.register,
                        "/api/auth.login": book.account.login}
        public_auth = self.command == "POST" and path in auth_actions
        token = self.headers.get("Authorization", "")
        token = token[7:] if token.startswith("Bearer ") else ""
        if (path.startswith(("/api/", "/image/")) and not public_auth
                and not book.account.valid(token)):
            return self.send(401, {"error": "请先登录拾页。"})
        if self.command == "POST":
            if (self.headers.get("Content-Type", "").split(";")[0] != "application/json"
                    or not path.startswith("/api/")):
                return self.send(403, {"error": "无效请求。"})
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= (8192 if path.startswith("/api/auth.") else MAX_BODY):
                raise ValueError("请检查笔记和附件大小。")
            data = json.loads(self.rfile.read(length))
            if not isinstance(data, dict):
                raise ValueError("无效请求。")
            if public_auth:
                return self.send(200, auth_actions[path](data))
            if not book.account.valid(token):
                return self.send(401, {"error": "会话已失效，请重新登录。"})
            return self.send(200, book.post(path[5:], data, token))
        if path == "/api/state":
            with book.lock:
                return self.send(200, book.view(book.store.state()))
        if path == "/api/draft":
            with book.lock:
                draft = read_optional(book.draft_file, lambda data:
                    isinstance(data["text"], str) and isinstance(data["images"], list)
                    and all(isinstance(img, str) for img in data["images"]))
                if not valid_image_lines(draft):
                    del draft["imageLines"]
                if not valid_image_widths(draft):
                    del draft["imageWidths"]
                return self.send(200, draft)
        if path == "/api/settings":
            return self.send(200, model_api.get_settings(book.home) | {"home": str(book.home.resolve())})
        if path == "/api/export":
            return self.send(200, book.store.export(), "application/zip",
                             datetime.now().strftime("拾页笔记-%Y%m%d-%H%M.zip"))
        if re.fullmatch("/image/[0-9]+", path):
            mime, raw = book.store.image(int(path[7:]))
            return self.send(200, raw, mime)
        file = (DIST / (path.lstrip("/") or "index.html")).resolve()
        if file.is_relative_to(DIST) and file.suffix in MIMES and file.is_file():
            content = file.read_bytes()
            if file == DIST / "index.html":
                # Set the palette before first paint. Only a built-in identifier reaches the login screen.
                content = content.replace(b'data-skin="lake"', f'data-skin="{book.skin}"'.encode(), 1)
            return self.send(200, content, MIMES[file.suffix])
        self.send(404, {"error": "内容不存在。"})

    def do_GET(self):
        try:
            self.serve()
        except (BrokenPipeError, ConnectionError):
            pass
        except ValueError as exc:
            self.send(400, {"error": str(exc)})
        except Exception:
            import traceback
            traceback.print_exc()
            self.send(500, {"error": "读写失败，请检查本机存储空间与权限。"})

    do_POST = do_GET


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--desktop", action="store_true")
    parser.add_argument("--empty", action="store_true", help="首次启动不创建示例")
    parser.add_argument("--port", type=int, default=0)
    args = parser.parse_args()
    if not (DIST / "index.html").exists():
        raise SystemExit("Missing frontend. Run npm ci and npm run build.")
    with ThreadingHTTPServer(("127.0.0.1", args.port), Handler) as server:
        server.book = Notebook(HOME, not args.empty)
        print(f"http://127.0.0.1:{server.server_port}/", flush=True)
        if args.desktop:
            def watch_parent():
                try:
                    sys.stdin.buffer.read()
                finally:
                    server.shutdown()
            threading.Thread(target=watch_parent, daemon=True).start()
        server.serve_forever(poll_interval=0.2)


if __name__ == "__main__":
    main()
