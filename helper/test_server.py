import http.client
import io
import json
import os
import socket
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import urllib.error
from contextlib import redirect_stderr
from pathlib import Path
from typing import Any
from unittest import mock
from urllib.parse import urlencode

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import server  # noqa: E402

VID = "NuKQjgZ5Cog"
GOOD = "http://127.0.0.1:5173"
SIZE = server.PIECE * 2 + 100


def refused() -> urllib.error.HTTPError:
    return urllib.error.HTTPError("u", 403, "Forbidden", None, None)  # type: ignore[arg-type]


class Fake:
    def __init__(self) -> None:
        self.lookups = 0
        self.refusals = 0
        self.opens_at = 0.0
        self.addresses: list[str] = []
        self.ranges: list[tuple[int, int]] = []
        self.calls: list[str] = []
        self.results: list[dict[str, Any]] = []
        self.list_failures = 0
        self.broken = False
        self.slow: threading.Event | None = None

    def search(self, text: str, kind: str) -> list[dict[str, Any]]:
        self.calls.append(kind)
        if self.broken:
            raise RuntimeError("secret technical detail")
        return self.results

    def playlist(self, list_id: str) -> dict[str, Any]:
        self.calls.append(list_id)
        if self.list_failures:
            self.list_failures -= 1
            raise KeyError("contents")
        return {"title": "Mix", "tracks": self.results}

    def lookup(self, vid: str) -> dict[str, Any]:
        if self.slow:
            self.slow.wait(5)
        self.lookups += 1
        return {"url": f"address-{self.lookups}", "headers": {}, "duration": 212, "opens_at": self.opens_at}

    def download(self, url: str, headers: dict[str, str], start: int, end: int) -> tuple[bytes, int]:
        self.addresses.append(url)
        if self.refusals:
            self.refusals -= 1
            raise refused()
        self.ranges.append((start, end))
        return b"a" * (min(end, SIZE - 1) - start + 1), SIZE


class Base(unittest.TestCase):
    def setUp(self) -> None:
        self.fake = Fake()
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.log = Path(folder.name) / "log.jsonl"
        for name, value in (("youtube", self.fake), ("log_file", self.log), ("songs", {}), ("locks", {})):
            patch = mock.patch.object(server, name, value)
            patch.start()
            self.addCleanup(patch.stop)
        self.errors = io.StringIO()
        quiet = redirect_stderr(self.errors)
        quiet.__enter__()
        self.addCleanup(quiet.__exit__, None, None, None)

    def events(self) -> list[dict[str, Any]]:
        if not self.log.exists():
            return []
        return [json.loads(line) for line in self.log.read_text(encoding="utf-8").splitlines()]


class Http(Base):
    httpd: Any

    @classmethod
    def setUpClass(cls) -> None:
        with mock.patch.object(server, "PORT", 0):
            cls.httpd = server.make_server()
        threading.Thread(target=cls.httpd.serve_forever, args=(0.05,), daemon=True).start()

    @classmethod
    def tearDownClass(cls) -> None:
        cls.httpd.shutdown()
        cls.httpd.server_close()

    def ask(self, path: str, origin: str | None = GOOD, host: str = "127.0.0.1:47124",
            body: bytes | None = None, **query: Any) -> tuple[int, Any, Any]:
        connection = http.client.HTTPConnection("127.0.0.1", self.httpd.server_port, timeout=10)
        self.addCleanup(connection.close)
        headers = {"Host": host, **({"Origin": origin} if origin is not None else {})}
        url = path + ("?" + urlencode(query) if query else "")
        connection.request("GET" if body is None else "POST", url, body, headers)
        response = connection.getresponse()
        data = response.read()
        if response.headers["Content-Type"] == "application/json":
            data = json.loads(data)
        return response.status, data, response.headers

    def test_right_origins(self) -> None:
        for origin in server.ORIGINS:
            status, _, headers = self.ask("/search", origin, q="x", kind="song")
            self.assertEqual(status, 200)
            self.assertEqual(headers["Access-Control-Allow-Origin"], origin)
            self.assertEqual(headers["Access-Control-Expose-Headers"], "X-Total")
            self.assertEqual(headers["Vary"], "Origin")
            self.assertEqual(headers["Cache-Control"], "no-store")

    def test_refused_requests(self) -> None:
        cases: list[dict[str, Any]] = [
            {"origin": None}, {"origin": "http://evil.example"}, {"origin": "null"},
            {"origin": "http://localhost:5173"}, {"origin": GOOD + "/"},
            {"host": "localhost:47124"}, {"host": "evil.example:47124"}, {"host": "127.0.0.1"},
        ]
        for case in cases:
            for body in (None, b"{}"):
                path = "/search" if body is None else "/log"
                status, _, headers = self.ask(path, body=body, q="x", kind="song", **case)
                self.assertEqual(status, 403, case)
                self.assertIsNone(headers["Access-Control-Allow-Origin"])
        self.assertEqual((self.fake.calls, self.events()), ([], []))

    def test_bad_input(self) -> None:
        cases: list[tuple[str, dict[str, str]]] = [
            ("/search", {"kind": "song"}), ("/search", {"q": "  ", "kind": "song"}),
            ("/search", {"q": "a" * 201, "kind": "song"}), ("/search", {"q": "a"}),
            ("/search", {"q": "a", "kind": "album"}),
            ("/playlist", {}), ("/playlist", {"id": "a"}), ("/playlist", {"id": "a" * 101}),
            ("/playlist", {"id": "ab/c"}),
            ("/prepare", {}), ("/prepare", {"id": "a" * 10}), ("/prepare", {"id": "a" * 12}),
            ("/prepare", {"id": VID + "\n"}), ("/prepare", {"id": "ñ" * 11}),
            ("/audio", {"id": "bad", "from": "0"}), ("/audio", {"id": VID}),
            ("/audio", {"id": VID, "from": "-1"}), ("/audio", {"id": VID, "from": "1.5"}),
            ("/audio", {"id": VID, "from": "x"}), ("/audio", {"id": VID, "from": "9" * 5000}),
        ]
        for path, query in cases:
            status, data, headers = self.ask(path, **query)
            self.assertEqual(status, 400, (path, query))
            self.assertIn("error", data)
            self.assertEqual(headers["Access-Control-Allow-Origin"], GOOD)
        self.assertEqual((self.fake.calls, self.fake.lookups), ([], 0))
        self.assertEqual(self.ask("/nothing")[0], 404)
        self.assertEqual(self.ask("/search", q="a" * 200, kind="song")[0], 200)

    def test_bad_log_bodies(self) -> None:
        big = json.dumps({"event": "x" * server.MAX_BODY}).encode()
        for body in (b"", b"no", b"[1]", b'"text"', b"\xff", b"[" * 15000, big):
            self.assertEqual(self.ask("/log", body=body)[0], 400, body[:20])
        self.assertEqual(self.events(), [])

    def test_log_reserved_names(self) -> None:
        body = {"event": "stall", "at": 1, "free_mb": -1, "self": 2, "data": 3}
        status, data, _ = self.ask("/log", body=json.dumps(body).encode())
        self.assertEqual((status, data), (200, {}))
        line = self.events()[0]
        self.assertEqual((line["event"], line["self"], line["data"]), ("page_stall", 2, 3))
        self.assertNotIn(line["at"], (1, None))
        self.assertNotEqual(line["free_mb"], -1)

    def test_502_hides_technical_text(self) -> None:
        self.fake.broken = True
        status, data, headers = self.ask("/search", q="x", kind="song")
        self.assertEqual((status, data), (502, {"error": server.FAILED}))
        self.assertEqual(headers["Access-Control-Allow-Origin"], GOOD)
        self.assertIn("secret technical detail", self.events()[0]["error"])
        self.assertIn("secret technical detail", self.errors.getvalue())

    def test_pieces(self) -> None:
        self.assertEqual(self.ask("/prepare", id=VID)[1], {"seconds": 212})
        for start, length in ((0, server.PIECE), (server.PIECE * 2, 100), (SIZE - 1, 1)):
            status, data, headers = self.ask("/audio", id=VID, **{"from": start})
            self.assertEqual((status, len(data), headers["X-Total"]), (200, length, str(SIZE)))
            self.assertEqual(headers["Content-Type"], "audio/mp4")
        for start in (SIZE, SIZE + 5):
            self.assertEqual(self.ask("/audio", id=VID, **{"from": start})[0], 400)

    def test_audio_without_prepare(self) -> None:
        self.assertEqual(self.ask("/audio", id=VID, **{"from": SIZE})[0], 400)
        self.assertEqual(self.fake.ranges, [(0, 1)])

    def test_search_and_playlist_answers(self) -> None:
        thumbs = [{"url": "https://i/60", "width": 60}]
        self.fake.results = [
            {"videoId": VID, "title": "T", "artists": [{"name": "A"}, {"name": "B"}], "duration": "3:45",
             "thumbnails": thumbs},
            {"videoId": None, "title": "no id"},
            {"videoId": "b" * 11, "title": "gone", "isAvailable": False},
            {"browseId": "VLabc", "title": "P", "author": "Me", "thumbnails": thumbs},
        ]
        song = {"id": VID, "title": "T", "artist": "A, B", "seconds": 225, "image": "https://i/60"}
        self.assertEqual(self.ask("/search", q="x", kind="song")[1][0], song)
        self.assertEqual(self.ask("/search", q="x", kind="playlist")[1],
                         [{"id": "VLabc", "title": "P", "author": "Me", "image": "https://i/60"}])
        self.assertEqual(self.fake.calls, ["songs", "community_playlists"])
        self.assertEqual(self.ask("/playlist", id="VLabc")[1], {"title": "Mix", "tracks": [song]})

    def test_playlist_tried_once_more(self) -> None:
        self.fake.list_failures = 1
        self.assertEqual(self.ask("/playlist", id="VLabc")[0], 200)
        self.fake.list_failures = 2
        self.assertEqual(self.ask("/playlist", id="VLabc")[0], 502)
        self.assertEqual(len(self.fake.calls), 4)


class Refusals(Base):
    def setUp(self) -> None:
        super().setUp()
        patch = mock.patch.object(server.time, "sleep")
        self.sleep = patch.start()
        self.addCleanup(patch.stop)

    def test_recovers_on_the_same_address(self) -> None:
        self.fake.refusals = 2
        self.assertEqual(server.fetch(VID, 0, 9)[1], SIZE)
        self.assertEqual(self.fake.addresses, ["address-1"] * 3)
        self.assertEqual(self.sleep.call_args_list, [mock.call(1)] * 2)
        self.assertIn("recovered", [e["event"] for e in self.events()])

    def test_retries_a_piece_cut_short(self) -> None:
        whole = (b"a" * 10, SIZE)
        with mock.patch.object(self.fake, "download", side_effect=[http.client.IncompleteRead(b"a"), whole]):
            self.assertEqual(server.fetch(VID, 0, 9), whole)

    def test_new_address_after_the_third(self) -> None:
        self.fake.refusals = 3
        server.fetch(VID, 0, 9)
        self.assertEqual(self.fake.addresses, ["address-1"] * 3 + ["address-2"])

    def test_gives_up(self) -> None:
        self.fake.refusals = 99
        with self.assertRaises(RuntimeError):
            server.fetch(VID, 0, 9)
        self.assertEqual(self.fake.addresses, ["address-1"] * 3 + ["address-2"] * 3)
        self.assertEqual(sum(e["event"] == "refused" for e in self.events()), 6)

    def test_an_address_that_is_not_open_yet_is_waited_for(self) -> None:
        clock = [1000.0]
        self.sleep.side_effect = lambda seconds: clock.__setitem__(0, clock[0] + seconds)
        self.fake.opens_at, self.fake.refusals = 1008.0, 8
        with mock.patch.object(server.time, "time", lambda: clock[0]):
            body, total = server.fetch(VID, 0, 9)
        self.assertEqual((len(body), total), (10, SIZE))
        self.assertEqual(set(self.fake.addresses), {"address-1"})  # a new one would start the wait again

    def test_once_open_the_usual_tries_are_left(self) -> None:
        clock = [1000.0]
        self.sleep.side_effect = lambda seconds: clock.__setitem__(0, clock[0] + seconds)
        self.fake.opens_at, self.fake.refusals = 1004.0, 99
        with mock.patch.object(server.time, "time", lambda: clock[0]), self.assertRaises(RuntimeError):
            server.fetch(VID, 0, 9)
        self.assertEqual(self.fake.addresses, ["address-1"] * 7 + ["address-2"] * 3)


class Pieces(Base):
    def test_one_lookup_for_two_at_once(self) -> None:
        self.fake.slow = threading.Event()
        threads = [threading.Thread(target=server.resolve, args=(VID,)) for _ in range(2)]
        for thread in threads:
            thread.start()
        threads[0].join(0.1)
        self.fake.slow.set()
        for thread in threads:
            thread.join(5)
        self.assertEqual(self.fake.lookups, 1)

    def test_length_to_seconds(self) -> None:
        self.assertEqual(server.seconds("3:45"), 225)
        self.assertEqual(server.seconds("1:02:03"), 3723)
        for bad in (None, "", "45", "a:bc", "1:2:3:4"):
            self.assertIsNone(server.seconds(bad), bad)

    def test_picture_choice(self) -> None:
        def thumbs(*widths: int) -> list[dict[str, Any]]:
            return [{"url": f"https://i/{w}", "width": w} for w in widths]

        self.assertEqual(server.picture(thumbs(576, 120, 226)), "https://i/226")
        self.assertEqual(server.picture(thumbs(192, 544)), "https://i/192")
        self.assertEqual(server.picture(thumbs(120, 60)), "https://i/120")
        self.assertIsNone(server.picture([{"url": "http://i/1", "width": 500}]))
        self.assertIsNone(server.picture(None))

    def test_without_a_log_file(self) -> None:
        with mock.patch.object(server, "log_file", None):
            server.log("mem")
        self.assertFalse(self.log.exists())


class Life(unittest.TestCase):
    def test_port_taken(self) -> None:
        with socket.socket() as taken:
            taken.bind(("127.0.0.1", 0))
            taken.listen()
            errors = io.StringIO()
            with mock.patch.object(server, "PORT", taken.getsockname()[1]), redirect_stderr(errors):
                self.assertEqual(server.main([]), 1)
        self.assertEqual(len(errors.getvalue().splitlines()), 1)

    def test_ends_when_input_closes(self) -> None:
        with tempfile.TemporaryDirectory() as folder:
            log = Path(folder) / "new" / "log.jsonl"
            code = f"import sys, server; server.PORT = 0; sys.exit(server.main(['--log', {str(log)!r}]))"
            child = subprocess.Popen([sys.executable, "-B", "-c", code], cwd=HERE, text=True,
                                     stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
            try:
                assert child.stdout is not None
                self.assertEqual(child.stdout.readline().strip(), "ready")
                child.communicate(timeout=10)
                self.assertEqual(child.returncode, 0)
            finally:
                child.kill()
                child.wait()
            events = [json.loads(line)["event"] for line in log.read_text(encoding="utf-8").splitlines()]
            self.assertIn("server_start", events)
            self.assertEqual(events[-1], "server_stop")



class PlayerCodeTest(unittest.TestCase):
    def test_old_files_go_and_the_switch_is_on(self) -> None:
        from yt_dlp.extractor.youtube.jsc._builtin.ejs import EJSBaseJCP

        with tempfile.TemporaryDirectory() as folder, mock.patch.object(server, "CACHE", Path(folder)), \
                mock.patch.object(EJSBaseJCP, "_ENABLE_PREPROCESSED_PLAYER_CACHE", False):
            old, new = Path(folder, "a", "old.json"), Path(folder, "a", "new.json")
            old.parent.mkdir()
            for file in (old, new):
                file.write_text("{}")
            long_ago = time.time() - (server.CACHE_DAYS + 1) * 86_400
            os.utime(old, (long_ago, long_ago))
            server.keep_player_code()
            self.assertFalse(old.exists())
            self.assertTrue(new.exists())
            self.assertTrue(EJSBaseJCP._ENABLE_PREPROCESSED_PLAYER_CACHE)

    def test_a_yt_dlp_without_the_switch_still_works(self) -> None:
        with mock.patch.object(server, "CACHE", Path("does-not-exist")), \
                mock.patch.dict(sys.modules, {"yt_dlp.extractor.youtube.jsc._builtin.ejs": None}):
            server.keep_player_code()


if __name__ == "__main__":
    unittest.main()
