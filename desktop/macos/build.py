"""Build, verify and test Dayleaf.app on the current Mac architecture."""
from importlib import metadata
import json
import os
from pathlib import Path
import platform
import plistlib
import re
import shutil
import subprocess
import sys
import sysconfig
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parents[2]
MAC = ROOT / "desktop/macos"
MIN_OS = "14.5"


def run(*args, **options):
    subprocess.run(args, cwd=ROOT, check=True, **options)


def make_icon(tmp, resources):
    source = tmp / "leaf.png"
    run("node", MAC / "icon.mjs", source)
    icons = tmp / "Dayleaf.iconset"
    icons.mkdir()
    for size in (16, 32, 128, 256, 512):
        for scale in (1, 2):
            name = f"icon_{size}x{size}" + ("@2x" if scale == 2 else "") + ".png"
            run("sips", "-Z", str(size * scale), source, "--out", icons / name, stdout=subprocess.DEVNULL)
    run("iconutil", "-c", "icns", icons, "-o", resources / "Dayleaf.icns")


def notices(resources):
    dest = resources / "Licenses"
    dest.mkdir()
    for name in ("LICENSE", "THIRD_PARTY.txt"):
        shutil.copy2(ROOT / name, dest)
    shutil.copy2(ROOT / "docs/使用指南.md", resources)
    shutil.copy2(Path(sysconfig.get_path("stdlib")) / "LICENSE.txt", dest / "Python.txt")
    for name in ("PyInstaller", "certifi"):
        dist = metadata.distribution(name)
        for f in dist.files:
            if f.name.lower().startswith(("license", "copying")):
                shutil.copyfile(dist.locate_file(f), dest / (name + "-" + f.name))


def compile_shell(contents, arch, smoke=False):
    run("xcrun", "swiftc", "-swift-version", "5", "-parse-as-library", "-O", "-target", f"{arch}-apple-macosx{MIN_OS}",
        "-framework", "Cocoa", "-framework", "WebKit", *(["-D", "SMOKE_TEST"] if smoke else []),
        MAC / "main.swift", "-o", contents / "MacOS/Dayleaf")
    # Local integrity signature only. No Apple distribution identity is implied.
    run("codesign", "--force", "--sign", "-", "--timestamp=none", contents.parent)
    run("codesign", "--verify", "--deep", "--strict", "--verbose=2", contents.parent)


def main():
    arch = platform.machine()
    if sys.platform != "darwin" or arch not in ("arm64", "x86_64"):
        raise SystemExit("Run this build on macOS using a native Python interpreter.")
    version = json.loads((ROOT / "package.json").read_text("utf-8"))["version"]
    if not re.fullmatch(r"\d+\.\d+\.\d+", version):
        raise SystemExit("Invalid package version")
    target = "arm64" if arch == "arm64" else "x64"
    filename = f"Dayleaf-{version}-mac-{target}.zip"
    run("npm", "run", "build")

    with TemporaryDirectory(prefix="dayleaf-mac-") as folder:
        tmp = Path(folder)
        app = tmp / "Dayleaf.app"
        contents = app / "Contents"
        resources = contents / "Resources"
        resources.mkdir(parents=True)
        (contents / "MacOS").mkdir()
        info = {
            "CFBundleDevelopmentRegion": "zh_CN",
            "CFBundleDisplayName": "拾页 Dayleaf",
            "CFBundleName": "Dayleaf",
            "CFBundleExecutable": "Dayleaf",
            "CFBundleIconFile": "Dayleaf.icns",
            "CFBundleIdentifier": "io.github.mingmingde5106.dayleaf",
            "CFBundleInfoDictionaryVersion": "6.0",
            "CFBundlePackageType": "APPL",
            "CFBundleShortVersionString": version,
            "CFBundleVersion": version,
            "LSApplicationCategoryType": "public.app-category.productivity",
            "LSMinimumSystemVersion": MIN_OS,
            "NSHighResolutionCapable": True,
            "NSAppTransportSecurity": {"NSAllowsLocalNetworking": True},
        }
        (contents / "Info.plist").write_bytes(plistlib.dumps(info))
        make_icon(tmp, resources)
        notices(resources)
        run(sys.executable, "-m", "PyInstaller", "--onedir", "--noconfirm", "--noupx",
            "--name", "dayleaf-server", "--target-arch", arch,
            "--workpath", tmp / "work", "--specpath", tmp, "--distpath", tmp / "frozen",
            "--paths", ROOT, "--add-data", f"{ROOT / 'dist'}:dist", MAC / "backend.py")
        (tmp / "frozen/dayleaf-server").rename(resources / "backend")
        run("lipo", resources / "backend/dayleaf-server", "-verify_arch", arch)
        compile_shell(contents, arch)
        run("lipo", contents / "MacOS/Dayleaf", "-verify_arch", arch)
        archive = tmp / filename
        run("ditto", "-c", "-k", "--keepParent", app, archive)
        # Check the shipped ZIP, including executable bits and framework symlinks.
        unpacked = tmp / "Test 安装"
        run("ditto", "-x", "-k", archive, unpacked)
        copy = unpacked / "Dayleaf.app"
        run("codesign", "--verify", "--deep", "--strict", copy)
        run("node", "tests/macos.mjs", copy, timeout=150)
        # Build a test-only shell over the extracted copy, never into the release archive.
        compile_shell(copy / "Contents", arch, smoke=True)
        run(copy / "Contents/MacOS/Dayleaf", timeout=65,
            env={**os.environ, "SHIYE_HOME": str(tmp / "Smoke 笔记")})
        release = ROOT / "release"
        release.mkdir(exist_ok=True)
        shutil.copy2(archive, release / filename)
        run("shasum", "-a", "256", release / filename)


if __name__ == "__main__":
    main()
