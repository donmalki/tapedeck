"""Tapedeck's local helper: searches YouTube and fetches audio on 127.0.0.1:47124. Saves no songs."""

import argparse
import ctypes
import http.client
import json
import os
import re
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urlsplit

HOST = "127.0.0.1"
PORT = 47124
ORIGINS = ("http://127.0.0.1:5173", "http://127.0.0.1:47123")
PIECE = 1 << 20
PROBE = 1 << 18
MAX_BODY = 20_000
LONGEST_WAIT = 20  # seconds for an address to open; up to 5 were seen
MEMORY_EVERY = 30
CACHE = Path(tempfile.gettempdir()) / "tapedeck-youtube"  # YouTube's player code, never songs
CACHE_DAYS = 30
FAILED = "YouTube did not answer as expected. Try again."

SONG_ID = re.compile(r"[\w-]{11}", re.ASCII)
LIST_ID = re.compile(r"[\w-]{2,100}", re.ASCII)
NUMBER = re.compile(r"\d{1,15}", re.ASCII)
LENGTH = re.compile(r"\d+(:\d\d){1,2}", re.ASCII)


def keep_player_code() -> None:
    """Makes yt-dlp reuse the player code it has already worked through: about 5 s a song become 3.

    yt-dlp has this switched off because the files (5 MB for each version of YouTube's player)
    are never removed, so old ones are removed here. Without the switch it only gets slower.
    """
    for file in CACHE.rglob("*.json"):
        try:
            if time.time() - file.stat().st_mtime > CACHE_DAYS * 86_400:
                file.unlink()
        except OSError:
            pass
    try:
        from yt_dlp.extractor.youtube.jsc._builtin.ejs import EJSBaseJCP
    except ImportError:
        return
    EJSBaseJCP._ENABLE_PREPROCESSED_PLAYER_CACHE = True


class YouTube:
    """Everything that leaves the computer. The packages are imported only when first needed."""

    def __init__(self) -> None:
        self._music: Any = None
        self._lock = threading.Lock()

    def load(self) -> None:
        import yt_dlp  # noqa: F401

        keep_player_code()
        self.music()

    def music(self) -> Any:
        with self._lock:
            if self._music is None:
                from ytmusicapi import YTMusic

                self._music = YTMusic()
            return self._music

    def search(self, text: str, kind: str) -> list[dict[str, Any]]:
        return self.music().search(text, filter=kind, limit=20)

    def playlist(self, list_id: str) -> dict[str, Any]:
        return self.music().get_playlist(list_id, limit=500)

    def lookup(self, vid: str) -> dict[str, Any]:
        import yt_dlp

        options: Any = {"format": "bestaudio[ext=m4a][protocol=https]", "js_runtimes": {"node": {}},
                        "cachedir": str(CACHE), "extractor_args": {"youtube": {"skip": ["hls", "dash"]}},
                        "noplaylist": True, "skip_download": True, "quiet": True, "no_warnings": True}
        with yt_dlp.YoutubeDL(options) as downloader:
            info: Any = downloader.extract_info(f"https://www.youtube.com/watch?v={vid}", download=False)
        return {"url": info["url"], "headers": info.get("http_headers", {}), "abr": info.get("abr"),
                "ext": info.get("ext"), "duration": info.get("duration"),
                "opens_at": min(info.get("available_at") or 0, time.time() + LONGEST_WAIT)}

    def download(self, url: str, headers: dict[str, str], start: int, end: int) -> tuple[bytes, int]:
        """Bytes start to end, and the size of the whole file."""
        request = urllib.request.Request(url, headers={**headers, "Range": f"bytes={start}-{end}"})
        with urllib.request.urlopen(request, timeout=15) as response:
            body = response.read()
            return body, int(response.headers["Content-Range"].rsplit("/", 1)[1])


youtube = YouTube()
log_file: Path | None = None
songs: dict[str, dict[str, Any]] = {}
locks: dict[str, threading.Lock] = {}
guard = threading.Lock()


def free_mb() -> int | None:
    if sys.platform != "win32":
        return None
    # MEMORYSTATUSEX is 64 bytes: its own size first, the free physical memory third.
    status = (ctypes.c_ulonglong * 8)(64)
    ctypes.windll.kernel32.GlobalMemoryStatusEx(status)
    return status[2] >> 20


def log(event: str, data: dict[str, Any] | None = None) -> None:
    if log_file is None:
        return
    line = {**(data or {}), "at": round(time.time(), 2), "event": event, "free_mb": free_mb()}
    with guard, log_file.open("a", encoding="utf-8", errors="replace") as out:
        out.write(json.dumps(line, ensure_ascii=False) + "\n")


def report(event: str, error: BaseException, data: dict[str, Any]) -> None:
    text = f"{type(error).__name__}: {error}"[:300]
    print(f"helper: {event}: {text}", file=sys.stderr, flush=True)
    log(event, {**data, "error": text})


def resolve(vid: str, fresh: bool = False) -> dict[str, Any]:
    """The song's audio address, looked up once however many ask for it."""
    with guard:
        lock = locks.setdefault(vid, threading.Lock())
    with lock:
        if vid not in songs or fresh:
            started = time.perf_counter()
            song = songs[vid] = {**youtube.lookup(vid), "total": None}
            log("resolved", {"id": vid, "seconds": round(time.perf_counter() - started, 2),
                             "fresh": fresh, "abr": song.get("abr"), "ext": song.get("ext")})
        return songs[vid]


def fetch(vid: str, start: int, end: int) -> tuple[bytes, int]:
    """One range. On a refusal: same address after 1 s, twice, then a new address, three times.

    YouTube opens some addresses only seconds after giving them, as long as the ad it would have
    shown. Refusals before that are not counted, and a new address would start the wait again.
    """
    attempt = counted = 0
    fresh = False
    while counted < 6:
        song = resolve(vid, fresh)
        fresh = False
        attempt += 1
        started = time.perf_counter()
        try:
            body, total = youtube.download(song["url"], song["headers"], start, end)
        except (urllib.error.URLError, http.client.HTTPException, TimeoutError, ConnectionError,
                KeyError, TypeError) as error:
            code = getattr(error, "code", None)
            waiting = code == 403 and time.time() < song["opens_at"]
            log("refused", {"id": vid, "start": start, "attempt": attempt, "waiting": waiting,
                            "error": str(code or error)[:120]})
            if not waiting:
                counted += 1
                fresh = counted == 3
            if counted < 6:
                time.sleep(1)
            continue
        song["total"] = total
        if time.perf_counter() - started > 2:
            log("slow_download", {"id": vid, "start": start, "seconds": round(time.perf_counter() - started, 1)})
        if attempt > 1:
            log("recovered", {"id": vid, "start": start, "attempts": attempt})
        return body, total
    raise RuntimeError("audio not available")


def seconds(length: str | None) -> int | None:
    if not length or not LENGTH.fullmatch(length):
        return None
    total = 0
    for part in length.split(":"):
        total = total * 60 + int(part)
    return total


def picture(thumbnails: list[dict[str, Any]] | None) -> str | None:
    """The smallest at least 192 px wide, else the largest."""
    usable = [t for t in thumbnails or [] if str(t.get("url", "")).startswith("https://")]
    if not usable:
        return None
    usable.sort(key=lambda t: t.get("width") or 0)
    return next((t for t in usable if (t.get("width") or 0) >= 192), usable[-1])["url"]


def names(people: list[dict[str, Any]] | str | None) -> str:
    if isinstance(people, str):
        return people
    return ", ".join(p["name"] for p in people or [] if p.get("name"))


def song_entry(raw: dict[str, Any]) -> dict[str, Any]:
    return {"id": raw["videoId"], "title": raw.get("title") or "?", "artist": names(raw.get("artists")),
            "seconds": seconds(raw.get("length") or raw.get("duration")),
            "image": picture(raw.get("thumbnails"))}


def search(text: str, kind: str) -> list[dict[str, Any]]:
    if kind == "song":
        found = youtube.search(text, "songs")
        return [song_entry(s) for s in found if s.get("videoId")][:20]
    found = youtube.search(text, "community_playlists")
    return [{"id": p["browseId"], "title": p.get("title") or "?", "author": names(p.get("author")),
             "image": picture(p.get("thumbnails"))} for p in found if p.get("browseId")][:20]


def playlist(list_id: str) -> dict[str, Any]:
    try:
        raw = youtube.playlist(list_id)
    except Exception as error:
        report("playlist_retry", error, {"id": list_id})
        raw = youtube.playlist(list_id)
    tracks = [song_entry(t) for t in raw["tracks"] if t.get("videoId") and t.get("isAvailable", True)]
    return {"title": raw.get("title") or "?", "tracks": tracks[:500]}


def refusal(status: int, sentence: str) -> tuple[int, dict[str, str], None]:
    return status, {"error": sentence}, None


def answer(path: str, query: dict[str, str]) -> tuple[int, Any, int | None]:
    """Status, body (bytes for audio, else JSON) and, for audio, the size of the whole file."""
    if path == "/search":
        text, kind = query.get("q", ""), query.get("kind", "")
        if not text.strip() or len(text) > 200 or kind not in ("song", "playlist"):
            return refusal(400, "That search is not valid.")
        return 200, search(text, kind), None
    if path not in ("/playlist", "/prepare", "/audio"):
        return refusal(404, "There is nothing at that address.")
    wanted = query.get("id", "")
    if not (LIST_ID if path == "/playlist" else SONG_ID).fullmatch(wanted):
        return refusal(400, "That ID is not valid.")
    if path == "/playlist":
        return 200, playlist(wanted), None
    if path == "/prepare":
        fetch(wanted, 0, PROBE - 1)
        return 200, {"seconds": songs[wanted].get("duration")}, None
    if not NUMBER.fullmatch(query.get("from", "")):
        return refusal(400, "That position is not valid.")
    start = int(query["from"])
    total = resolve(wanted)["total"] or fetch(wanted, 0, 1)[1]
    if start >= total:
        return refusal(400, "That position is past the end of the song.")
    body, total = fetch(wanted, start, min(start + PIECE, total) - 1)
    return 200, body, total


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    timeout = 60

    def log_message(self, format: str, *args: Any) -> None:
        pass

    def handle(self) -> None:
        try:
            super().handle()
        except ConnectionError:  # the browser went away
            self.close_connection = True

    def allowed(self) -> bool:
        return self.headers.get("Origin") in ORIGINS and self.headers.get("Host") == f"{HOST}:{PORT}"

    def reply(self, status: int, body: Any, total: int | None = None) -> None:
        audio = isinstance(body, bytes)
        data = body if audio else json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", "audio/mp4" if audio else "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("Vary", "Origin")
        if self.allowed():
            self.send_header("Access-Control-Allow-Origin", self.headers["Origin"])
            self.send_header("Access-Control-Expose-Headers", "X-Total")
        if total is not None:
            self.send_header("X-Total", str(total))
        if self.close_connection:
            self.send_header("Connection", "close")
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self) -> None:
        if not self.allowed():
            return self.reply(*refusal(403, "This request is not allowed."))
        url = urlsplit(self.path)
        query = {key: values[0] for key, values in parse_qs(url.query).items()}
        try:
            result = answer(url.path, query)
        except Exception as error:
            report("server_error", error, {"path": url.path, "id": query.get("id")})
            result = refusal(502, FAILED)
        self.reply(*result)

    def do_POST(self) -> None:
        if not self.allowed():
            self.close_connection = True
            return self.reply(*refusal(403, "This request is not allowed."))
        if urlsplit(self.path).path != "/log":
            self.close_connection = True
            return self.reply(*refusal(404, "There is nothing at that address."))
        data = self.read_object()
        if data is None:
            return self.reply(*refusal(400, "That log entry is not valid."))
        log("page_" + str(data.pop("event", "?")), data)
        self.reply(200, {})

    def read_object(self) -> dict[str, Any] | None:
        length = self.headers.get("Content-Length", "")
        if not NUMBER.fullmatch(length):
            self.close_connection = True
            return None
        size = int(length)
        if size > MAX_BODY:
            # Read some of it anyway: closing with unread data can lose the answer on Windows.
            self.rfile.read(min(size, PIECE))
            self.close_connection = True
            return None
        try:
            data = json.loads(self.rfile.read(size))
        except (ValueError, RecursionError):
            return None
        return data if isinstance(data, dict) else None


def make_server() -> ThreadingHTTPServer:
    server = ThreadingHTTPServer((HOST, PORT), Handler, bind_and_activate=False)
    # On Windows, reusing an address would let a second helper take a port that is in use.
    server.allow_reuse_address = sys.platform != "win32"
    try:
        server.server_bind()
        server.server_activate()
    except OSError:
        server.server_close()
        raise
    return server


def watch_memory() -> None:
    while True:
        log("mem")
        threading.Event().wait(MEMORY_EVERY)


def load_packages() -> None:
    try:
        youtube.load()
    except Exception as error:
        report("load_error", error, {})


def stop_when_input_closes(server: ThreadingHTTPServer) -> None:
    pipe = os.fdopen(os.dup(0), "rb", buffering=0)
    # A read left waiting on the standard handle can hang child processes (node) on Windows.
    null = os.open(os.devnull, os.O_RDONLY)
    os.dup2(null, 0)
    os.close(null)

    def wait() -> None:
        try:
            while pipe.read(4096):
                pass
        except OSError:
            pass
        server.shutdown()

    threading.Thread(target=wait, daemon=True).start()


def main(argv: list[str] | None = None) -> int:
    global log_file
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--log", type=Path, help="file for the log; without it nothing is logged")
    log_file = parser.parse_args(argv).log
    try:
        server = make_server()
    except OSError as error:
        print(f"The helper could not use port {PORT}; is another one running? ({error})", file=sys.stderr)
        return 1
    if log_file is not None:
        log_file.parent.mkdir(parents=True, exist_ok=True)
    log("server_start", {"port": server.server_port})
    stop_when_input_closes(server)
    threading.Thread(target=watch_memory, daemon=True).start()
    threading.Thread(target=load_packages, daemon=True).start()
    print("ready", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
        log("server_stop")
    return 0


if __name__ == "__main__":
    sys.exit(main())
