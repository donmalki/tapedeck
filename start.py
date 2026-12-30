"""Starts Tapedeck and its YouTube helper. Installs what is missing the first time.

Stop with Ctrl+C or by closing the window. Tapedeck.cmd runs this with a double-click.
"""

import os
import shutil
import socket
import subprocess
import sys
import threading
from pathlib import Path

ROOT = Path(__file__).resolve().parent
VENV = ROOT / ".venv"
MODULES = ROOT / "node_modules"
ADDRESS = "http://127.0.0.1:47123"
PORTS = (47123, 47124)
OLDEST_PYTHON = (3, 11)
OLDEST_NODE = (22, 13)


class Problem(Exception):
    """Something the user can fix. Its text is all they see."""


def dotted(version: tuple[int, ...]) -> str:
    return ".".join(str(part) for part in version)


def find_node() -> tuple[str, str]:
    node, npm = shutil.which("node"), shutil.which("npm")
    if not node or not npm:
        raise Problem("Node.js was not found. Install it from https://nodejs.org and try again.")
    text = subprocess.run([node, "--version"], capture_output=True, text=True, check=True).stdout.strip()
    version = tuple(int(part) for part in text.lstrip("v").split(".")[:2])
    if version < OLDEST_NODE:
        raise Problem(f"Node.js {text} is too old. Install version {dotted(OLDEST_NODE)} or later from https://nodejs.org.")
    return node, npm


def in_use(port: int) -> bool:
    with socket.socket() as probe:
        probe.settimeout(1)
        return probe.connect_ex(("127.0.0.1", port)) == 0


def up_to_date(wanted: Path, installed: Path) -> bool:
    """installed is a copy of the last list of packages that installed well."""
    return installed.is_file() and installed.read_bytes() == wanted.read_bytes()


def install_app(npm: str) -> None:
    wanted, installed = ROOT / "package-lock.json", MODULES / ".tapedeck-lock.json"
    if up_to_date(wanted, installed):
        return
    print("Installing the app's packages...", flush=True)
    subprocess.run([npm, "ci", "--no-audit", "--no-fund"], cwd=ROOT, check=True)
    shutil.copy2(wanted, installed)


def install_helper() -> Path:
    python = VENV / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
    wanted, installed = ROOT / "helper" / "requirements.txt", VENV / "requirements.txt"
    if python.is_file() and up_to_date(wanted, installed):
        return python
    print("Installing the YouTube helper's packages...", flush=True)
    subprocess.run([sys.executable, "-m", "venv", "--clear", str(VENV)], check=True)
    subprocess.run([str(python), "-m", "pip", "install", "--quiet", "--disable-pip-version-check",
                    "-r", str(wanted)], check=True)
    shutil.copy2(wanted, installed)
    return python


def start_helper(python: Path) -> subprocess.Popen[str]:
    helper = subprocess.Popen([str(python), "-B", str(ROOT / "helper" / "server.py")],
                              stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
    output = helper.stdout
    assert output is not None
    first: list[str] = []
    reader = threading.Thread(target=lambda: first.append(output.readline()), daemon=True)
    reader.start()
    reader.join(30)
    if not first or first[0].strip() != "ready":
        stop_helper(helper)
        raise Problem("The YouTube helper did not start. If it said why, its message is above.")
    return helper


def stop_helper(helper: subprocess.Popen[str]) -> None:
    assert helper.stdin is not None
    try:
        helper.stdin.close()  # the helper ends when its input closes
        helper.wait(timeout=5)
    except (OSError, subprocess.TimeoutExpired):
        helper.kill()
        helper.wait()


def run() -> None:
    if sys.version_info < OLDEST_PYTHON:
        raise Problem(f"This Python is too old. Install version {dotted(OLDEST_PYTHON)} or later from https://www.python.org.")
    if any(in_use(port) for port in PORTS):
        raise Problem(f"Tapedeck is already running. Use {ADDRESS}, or close its other window first.")
    node, npm = find_node()
    install_app(npm)
    python = install_helper()
    # Vite is started directly: through npm, Ctrl+C on Windows stops to ask a question.
    vite = [node, str(MODULES / "vite" / "bin" / "vite.js")]
    # Every time, so that a new version, skin or Spotify client ID is never missed. It takes seconds.
    subprocess.run([*vite, "build", "--logLevel", "warn"], cwd=ROOT, check=True)
    helper = start_helper(python)
    try:
        print(f"\nTapedeck is ready: {ADDRESS}\nKeep this window open while you use YouTube. Close it to stop.\n", flush=True)
        subprocess.run([*vite, "preview", "--logLevel", "warn"], cwd=ROOT, check=True)
    finally:
        stop_helper(helper)


def main() -> int:
    try:
        run()
    except KeyboardInterrupt:
        print("Stopped.")
    except Problem as problem:
        print(f"\n{problem}", file=sys.stderr)
        return 1
    except (subprocess.CalledProcessError, OSError) as error:
        print(f"\nTapedeck could not start: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
