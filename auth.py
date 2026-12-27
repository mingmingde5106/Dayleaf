"""One local account per notebook. Only credential verifiers survive a restart."""

from contextlib import closing
import hashlib
import hmac
import math
from pathlib import Path
import secrets
import sqlite3
import threading
import time


_SCHEMA = """
CREATE TABLE IF NOT EXISTS local_account (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    username TEXT NOT NULL,
    salt BLOB NOT NULL,
    scrypt_v1 BLOB NOT NULL,
    failures INTEGER NOT NULL DEFAULT 0,
    retry_at REAL NOT NULL DEFAULT 0
)
"""


def _username(data):
    name = data.get("username") if isinstance(data, dict) else None
    name = name.strip() if isinstance(name, str) else ""
    if not 1 <= len(name) <= 32 or not name.isprintable():
        raise ValueError("账号需为 1 到 32 个字符，不能含换行或控制字符。")
    return name


def _password(data, field="password"):
    text = data.get(field) if isinstance(data, dict) else None
    if not isinstance(text, str) or not 8 <= len(text) <= 128 or not text.strip():
        raise ValueError("密码需为 8 到 128 个字符，不能全是空白。")
    try:
        return text.encode("utf-8")
    except UnicodeError:
        raise ValueError("密码包含无效字符。") from None


def _scrypt_v1(password: bytes, salt: bytes) -> bytes:
    try:
        return hashlib.scrypt(password, salt=salt, n=2**17, r=8, p=1,
                              maxmem=256 * 1024 * 1024, dklen=32)
    except (MemoryError, ValueError):
        raise ValueError("无法校验密码，请释放一些系统内存后重试。") from None


class Account:
    def __init__(self, db_path: Path):
        self.path = db_path
        self._mutex = threading.Lock()
        self._token = None
        with closing(self._connect()) as db, db:
            db.execute(_SCHEMA)

    def _connect(self):
        db = sqlite3.connect(self.path, timeout=10)
        db.row_factory = sqlite3.Row
        return db

    def status(self) -> dict:
        with closing(self._connect()) as db:
            return {"registered": db.execute("SELECT 1 FROM local_account").fetchone() is not None}

    def _issue(self, name: str) -> dict:
        self._token = secrets.token_urlsafe(32)
        return {"username": name, "token": self._token}

    def _matches(self, token) -> bool:
        return (self._token is not None and isinstance(token, str) and token.isascii()
                and hmac.compare_digest(token, self._token))

    def valid(self, token: str) -> bool:
        with self._mutex:
            return self._matches(token)

    def lock(self, token: str):
        with self._mutex:
            if self._matches(token):
                self._token = None

    def register(self, data: dict) -> dict:
        name = _username(data)
        password = _password(data)
        with self._mutex:
            with closing(self._connect()) as db, db:
                db.execute("BEGIN IMMEDIATE")
                if db.execute("SELECT 1 FROM local_account").fetchone():
                    raise ValueError("本机已创建账号，请直接登录。")
                salt = secrets.token_bytes(16)
                db.execute("INSERT INTO local_account(id,username,salt,scrypt_v1) VALUES(1,?,?,?)",
                           (name, salt, _scrypt_v1(password, salt)))
            return self._issue(name)

    @staticmethod
    def _verify(db, password: bytes, name: str | None = None) -> str:
        # Serialize credential checks across processes, including the persistent retry delay.
        db.execute("BEGIN IMMEDIATE")
        row = db.execute("SELECT * FROM local_account WHERE id=1").fetchone()
        if row is None:
            raise ValueError("请先创建本机账号。")
        wait = math.ceil(row["retry_at"] - time.time())
        if wait > 0:
            raise ValueError(f"尝试次数过多，请在 {wait} 秒后重试。")
        matches = hmac.compare_digest(_scrypt_v1(password, row["salt"]), row["scrypt_v1"])
        if not matches or (name is not None and name != row["username"]):
            failures = row["failures"] + 1
            delay = min(300, 15 * 2**min(5, failures - 5)) if failures >= 5 else 0
            db.execute("UPDATE local_account SET failures=?,retry_at=? WHERE id=1",
                       (failures, time.time() + delay))
            db.commit()  # Retain the failed attempt when propagating the error.
            if delay:
                raise ValueError(f"尝试次数过多，请在 {delay} 秒后重试。")
            raise ValueError("账号或密码错误。" if name is not None else "当前密码错误。")
        db.execute("UPDATE local_account SET failures=0,retry_at=0 WHERE id=1")
        return row["username"]

    def login(self, data: dict) -> dict:
        name = _username(data)
        password = _password(data)
        with self._mutex:
            with closing(self._connect()) as db, db:
                self._verify(db, password, name)
            return self._issue(name)

    def change_password(self, token: str, data: dict) -> dict:
        with self._mutex:
            if not self._matches(token):
                raise ValueError("请重新登录。")
            current = _password(data, "currentPassword")
            replacement = _password(data, "newPassword")
            with closing(self._connect()) as db, db:
                name = self._verify(db, current)
                salt = secrets.token_bytes(16)
                db.execute("UPDATE local_account SET salt=?,scrypt_v1=? WHERE id=1",
                           (salt, _scrypt_v1(replacement, salt)))
            return self._issue(name)
