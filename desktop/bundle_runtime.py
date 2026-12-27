"""Build the private Windows x64 runtime for Dayleaf into a fresh staging folder."""
import argparse
import hashlib
from io import BytesIO
import os
from pathlib import Path
import subprocess
from urllib.request import urlopen
from zipfile import ZipFile


# Published digest: https://www.python.org/downloads/release/python-31314/
ARCHIVE = "python-3.13.14-embed-amd64.zip"
URL = f"https://www.python.org/ftp/python/3.13.14/{ARCHIVE}"
SHA256 = "90b4e5b9898b72d744650524bff92377c367f44bd5fbd09e3148656c080ad907"


def runtime_bytes():
    cache = Path(__file__).resolve().parents[1] / ".work" / ARCHIVE
    if cache.is_file():
        data = cache.read_bytes()
    else:
        with urlopen(URL, timeout=90) as response:
            data = response.read()
    if hashlib.sha256(data).hexdigest() != SHA256:
        raise SystemExit(f"Unexpected SHA-256 for {ARCHIVE}. Check the download and cache at {cache}.")
    if not cache.is_file():
        cache.parent.mkdir(parents=True, exist_ok=True)
        cache.write_bytes(data)
    return data


def bundle(stage):
    runtime = stage.resolve() / "runtime"
    with ZipFile(BytesIO(runtime_bytes())) as archive:
        runtime.mkdir(parents=True)
        for item in archive.namelist():
            # The catalog covers the unmodified upstream configuration.
            if item not in {"python.cat", "python313._pth", "pythonw.exe"}:
                archive.extract(item, runtime)
    # Relative to python313.dll. Keep site, PYTHONPATH and the process cwd out.
    (runtime / "python313._pth").write_text("python313.zip\n.\n..\n", encoding="ascii")
    subprocess.run(
        [runtime / "python.exe", "-I", "-B", "-X", "utf8", "-c", """
import ctypes, hashlib, sqlite3, ssl, sys, zlib
from pathlib import Path
root = Path(sys.executable).parent
assert [Path(p) for p in sys.path] == [root / "python313.zip", root, root.parent]
assert sys.flags.isolated and "site" not in sys.modules
assert sqlite3.connect(":memory:").execute("select 1").fetchone() == (1,)
assert len(hashlib.scrypt(b"test", salt=b"example", n=1024, r=8, p=1)) == 64
assert ctypes.windll.crypt32.CryptProtectData
ssl.create_default_context()
"""],
        check=True, timeout=30, env={**os.environ, "PATH": ""},
    )
    print(f"Bundled and verified {ARCHIVE}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("stage", type=Path)
    bundle(parser.parse_args().stage)
