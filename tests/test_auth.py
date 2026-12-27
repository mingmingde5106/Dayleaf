import sqlite3
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from pathlib import Path
from unittest.mock import patch

from auth import Account
from storage import Store


CREDS = {"username": "临时笔记", "password": "本地测试Only_1234 "}


class AccountTests(unittest.TestCase):
    def setUp(self):
        home = tempfile.TemporaryDirectory()
        self.addCleanup(home.cleanup)
        self.store = Store(Path(home.name))
        self.path = self.store.path
        self.before = self.store.change("note.add", {"text": "升级前的笔记 #原文"})
        self.account = Account(self.path)

    def test_registration_preserves_existing_notes_and_sessions_do_not_persist(self):
        self.assertEqual(self.account.status(), {"registered": False})
        result = self.account.register(dict(CREDS, username="  临时笔记  "))
        self.assertEqual(set(result), {"username", "token"})
        self.assertEqual(result["username"], CREDS["username"])
        self.assertTrue(self.account.valid(result["token"]))
        self.assertEqual(self.store.state(), self.before)
        reopened = Account(self.path)
        self.assertEqual(reopened.status(), {"registered": True})
        self.assertFalse(reopened.valid(result["token"]))
        with self.assertRaises(ValueError):
            reopened.register(dict(CREDS, username="另一账号"))
        self.assertEqual(self.store.state(), self.before)
        with closing(sqlite3.connect(self.path)) as db:
            dump = "\n".join(db.iterdump())
        self.assertNotIn(CREDS["password"], dump)
        self.assertNotIn(result["token"], dump)
        self.assertNotIn(CREDS["password"].encode(), self.path.read_bytes())

    def test_registration_race_allows_only_one_owner(self):
        other = Account(self.path)

        def claim(account):
            try:
                return account.register(CREDS)
            except ValueError:
                return None

        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(claim, (self.account, other)))
        self.assertEqual(sum(bool(r) for r in results), 1)

    def test_login_lock_password_change_and_old_token_revocation(self):
        first = self.account.register(CREDS)["token"]
        for bad in (None, "", 123, "中文", first[:-1]):
            self.assertFalse(self.account.valid(bad))
        update = {"currentPassword": CREDS["password"], "newPassword": "My revised passphrase"}
        with self.assertRaises(ValueError):
            self.account.change_password("", update)
        with self.assertRaises(ValueError):
            self.account.change_password(first, dict(update, currentPassword="invalid test"))
        self.assertTrue(self.account.valid(first))
        second = self.account.change_password(first, update)["token"]
        self.assertNotEqual(first, second)
        self.assertFalse(self.account.valid(first))
        self.account.lock(first)
        self.assertTrue(self.account.valid(second))
        self.account.lock(second)
        self.assertFalse(self.account.valid(second))
        with self.assertRaises(ValueError):
            self.account.login(CREDS)
        current = dict(CREDS, password=update["newPassword"])
        with self.assertRaises(ValueError):
            self.account.login(dict(current, username="其他"))
        third = self.account.login(current)["token"]
        self.assertTrue(self.account.valid(third))
        last = self.account.login(current)["token"]
        self.assertFalse(self.account.valid(third))
        self.assertTrue(self.account.valid(last))

    def test_invalid_input_does_not_register_an_account(self):
        for fields in [
            None, {}, dict(CREDS, username="   "), dict(CREDS, username="A\nB"),
            dict(CREDS, username="A" * 33), dict(CREDS, password="a" * 7),
            dict(CREDS, password=" " * 10), dict(CREDS, password="你" * 129),
            dict(CREDS, password=12345678), dict(CREDS, password="a" * 8 + "\ud800"),
        ]:
            with self.subTest(value=fields), self.assertRaises(ValueError):
                self.account.register(fields)
        self.assertEqual(self.account.status(), {"registered": False})

    def test_cooldown_survives_restart_and_success_clears_it(self):
        self.account.register(CREDS)
        with patch("auth.time.time", return_value=1000) as clock:
            for _ in range(5):
                with self.assertRaises(ValueError):
                    self.account.login(dict(CREDS, password=CREDS["password"].rstrip()))
            reopened = Account(self.path)
            with self.assertRaisesRegex(ValueError, "秒"):
                reopened.login(CREDS)
            clock.return_value += 16
            token = reopened.login(CREDS)["token"]
            self.assertTrue(reopened.valid(token))
            with self.assertRaises(ValueError):
                reopened.login(dict(CREDS, username="错误账号"))
            self.assertTrue(reopened.valid(reopened.login(CREDS)["token"]))


if __name__ == "__main__":
    unittest.main()
