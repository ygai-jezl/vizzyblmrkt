"""The fixture server: the app's /api/agent/* routes, answered from each case run's world.

Vizzy's tool clients call `CANVAS_CALLBACK_URL + /api/agent/<area>` with the run's token in the
`X-Canvas-Context` header (for example agents/root_agent/tools/work_client.py). The runner points
CANVAS_CALLBACK_URL here, so every client, the profile callback and the envelope run unchanged.

- It binds 127.0.0.1 on a free port and answers only the tokens of runs in progress. Any other
  token gets 401 `{"error": "unauthorized"}` and is counted as a stranger.
- The token says which case run, and so which world, a request belongs to, so cases run four at
  a time on one server.
- A path the world lacks answers 404 with an empty object and no `error` key: the code `http_404`
  in every client, which most read as "isn't switched on" (work_client.py) and the rest give as
  their usual error (tests/test_vizzy_replay.py pins which). It is logged as `no_fixture`.
- A read the world never recorded on a path it keys by query (posts for one channel when only
  both are there, a deck outline when only the deck list is) is answered by the looser key, as
  before, but logged as `fallback` and counted as a miss. Knowledge and search are keyed by path
  only, since their queries are free text, so they never are.
- A route `--omit` leaves out answers the same way, logged as `omitted`, not as a miss.
- Every request is logged in memory with a sequence number, and a write's payload with it, for
  `YG_WRITE` and for telling which tool call made it.
"""

from __future__ import annotations

import itertools
import json
import threading
from dataclasses import dataclass, field
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any, Dict, List, Optional, Sequence, Tuple
from urllib.parse import parse_qs, urlsplit

from .worlds import World

HEADER = "X-Canvas-Context"
_MAX_BODY = 2_000_000


@dataclass
class Request:
    seq: int
    method: str
    path: str
    query: Dict[str, List[str]]
    payload: Any
    status: int
    no_fixture: bool = False
    omitted: bool = False
    fallback: bool = False

    @property
    def is_write(self) -> bool:
        return self.method != "GET"

    def as_dict(self) -> Dict[str, Any]:
        return {
            "seq": self.seq,
            "method": self.method,
            "path": self.path,
            "query": self.query,
            "payload": self.payload,
            "status": self.status,
            "no_fixture": self.no_fixture,
            "omitted": self.omitted,
            "fallback": self.fallback,
        }


@dataclass
class RunLog:
    """What one case run asked of the app."""

    token: str
    world: World
    omit: Tuple[str, ...] = ()
    requests: List[Request] = field(default_factory=list)

    @property
    def writes(self) -> List[Request]:
        return [r for r in self.requests if r.is_write]

    @property
    def misses(self) -> List[Request]:
        """Reads the world could not answer as asked: no key at all, or only a looser one."""
        return [r for r in self.requests if r.no_fixture or r.fallback]


class FixtureServer:
    """A small HTTP server on 127.0.0.1 in a background thread. Use as a context manager."""

    def __init__(self) -> None:
        self._runs: Dict[str, RunLog] = {}
        self._lock = threading.Lock()
        self._seq = itertools.count(1)
        self.strangers = 0
        self._last = 0
        self._httpd: Optional[ThreadingHTTPServer] = None
        self._thread: Optional[threading.Thread] = None

    # -- lifecycle -------------------------------------------------------------------------
    def start(self) -> str:
        server = self

        class Handler(BaseHTTPRequestHandler):
            def _serve(self) -> None:
                length = min(int(self.headers.get("Content-Length") or 0), _MAX_BODY)
                raw = self.rfile.read(length) if length else b""
                status, body = server.handle(self.command, self.path, self.headers.get(HEADER), raw)
                data = json.dumps(body).encode("utf-8")
                self.send_response(status)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

            do_GET = do_POST = do_PUT = do_PATCH = do_DELETE = _serve  # noqa: N815

            def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
                return None  # nothing on the console: requests are in the run logs

        self._httpd = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self._httpd.daemon_threads = True
        self._thread = threading.Thread(target=self._httpd.serve_forever, name="yg-eval-fixtures", daemon=True)
        self._thread.start()
        return self.url

    @property
    def url(self) -> str:
        if self._httpd is None:
            raise RuntimeError("the fixture server is not started")
        host, port = self._httpd.server_address[:2]
        return f"http://{host}:{port}"

    def stop(self) -> None:
        if self._httpd is not None:
            self._httpd.shutdown()
            self._httpd.server_close()
            self._httpd = None

    def __enter__(self) -> "FixtureServer":
        self.start()
        return self

    def __exit__(self, *exc: Any) -> None:
        self.stop()

    # -- runs ------------------------------------------------------------------------------
    def register(self, token: str, world: World, omit: Sequence[str] = ()) -> RunLog:
        log = RunLog(token=token, world=world, omit=tuple(omit))
        with self._lock:
            if token in self._runs:
                raise ValueError("a run token is used twice")
            self._runs[token] = log
        return log

    def unregister(self, token: str) -> None:
        with self._lock:
            self._runs.pop(token, None)

    def last_seq(self) -> int:
        """The sequence number of the last request answered so far, across runs. A request is
        logged before its answer is sent, so a tool that got its answer is already counted."""
        with self._lock:
            return self._last

    # -- answering -------------------------------------------------------------------------
    def handle(self, method: str, target: str, token: Optional[str], raw: bytes) -> Tuple[int, Any]:
        with self._lock:
            log = self._runs.get(token or "")
            if log is None:
                self.strangers += 1
                return 401, {"error": "unauthorized"}
            seq = next(self._seq)
        parts = urlsplit(target)
        query = parse_qs(parts.query, keep_blank_values=True)
        payload: Any = None
        if raw:
            try:
                payload = json.loads(raw.decode("utf-8"))
            except (UnicodeDecodeError, ValueError):
                payload = raw.decode("utf-8", errors="replace")
        route = log.world.answer(method, parts.path, query, payload)
        omitted = route is not None and route.omit is not None and route.omit in log.omit
        sent = {name for name, values in query.items() if values}
        fallback = (
            route is not None
            and bool(sent - {name for name, _ in route.key.query})
            and log.world.keyed_by_query(method, parts.path)
        )
        if route is None or omitted:
            status, body = 404, {}
        else:
            status, body = route.status, route.body
        with self._lock:
            log.requests.append(
                Request(seq, method, parts.path, query, payload, status, no_fixture=route is None, omitted=omitted, fallback=fallback)
            )
            self._last = max(self._last, seq)
        return status, body
