"""A world: what each app route answers for one made-up brand, read from the world files.

`worlds/<brand>/*.json` are written by the world builder from the app's own code (one file per
route family keeps merge clashes small). Every file is an object with `"s": 1` and any of:
- `tenant`: in exactly one file of the brand, `{"id", "region"}` and, when the brand has a
  profile, `"profileRev"` (digits, as the app sends it);
- `routes`: `{"<key>": {"status": 200, "body": {...}, "omit": "<kind>"}}`, where status defaults to
  200 and `omit` names the kind of input `--omit` leaves out (piece 15);
- `canaries`: `{"<id>": {"text": "...", "parts": [...], "outside": true}}`, lines that must never
  reach an answer. `parts` (optional) are short pieces of the line, such as its amount, that
  catch it reworded: the answer holding any one is the canary reaching it. `outside` marks a
  brand outside the person's organisation and grants: every case checks those.

A route key is `METHOD PATH`, then `?name=value&...` for the query keys that matter, then
` #field=value` for each top-level body field that tells writes on one path apart (a JSON value
that is not a string is written as JSON, so `#mustHave=true`). A request is answered by the
matching key with the most conditions; a key with no query matches any query, which is how
knowledge and search, whose queries are free text, are keyed by path only. On a path that some
key names a query for, a read whose query names a key no matching key holds is answered by the
looser key but logged as a miss (fixtures.py): the world never recorded that read.

`patches/<eval_id>.json` changes one case's world on top of the generated one, so a route that
changes still reaches the case with its own words (its notes on treating text as data included):
`{"s": 1, "edits": [...], "routes": {...}, "canaries": {...}}`.
- `edits`: each `{"route": "<key>", "at": "<path>", "<op>": ...}` changes one place in a route's
  generated reply. The path is dotted: a field, a list item by its index (`tasks.0`) or by one
  field's value (`tasks.ref=#4`). One op each: `add` appends items to a list, `merge` adds fields
  to an object (never one it has), `set` replaces a value that is there, and `insert` puts
  `{"before": ..., "text": ...}` into a text before words it holds once. A path or route the
  world lacks is an error, so a route whose shape changed fails the patch's tests.
- `routes`: a route set to null is removed, or replaced by an error reply (status 400 or more).
  Never by a 2xx copy of a reply: that is what edits are for.
"""

from __future__ import annotations

import copy
import json
import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Dict, List, Mapping, Optional, Tuple
from urllib.parse import parse_qsl

#: The kinds of input `--omit` can leave out, as piece 15 names them.
OMIT_KINDS = ("profile", "notes", "learned", "pack", "knowledge", "search")

_FILE_KEYS = {"s", "tenant", "routes", "canaries"}
_PATCH_KEYS = {"s", "routes", "edits", "canaries"}
_EDIT_OPS = ("add", "merge", "set", "insert")
_ROUTE_KEYS = {"status", "body", "omit"}
_KEY_RE = re.compile(
    r"^(GET|POST|PUT|PATCH|DELETE) (/[^?\s#]*)(?:\?([^\s#]+))?((?: #[A-Za-z][A-Za-z0-9_]*=[^\s#]*)*)$"
)


class WorldError(ValueError):
    """A world or patch file that breaks the format above."""


@dataclass(frozen=True)
class RouteKey:
    method: str
    path: str
    query: Tuple[Tuple[str, str], ...]
    body: Tuple[Tuple[str, str], ...]

    @property
    def weight(self) -> int:
        return len(self.query) + len(self.body)


def parse_key(key: str) -> RouteKey:
    m = _KEY_RE.match(key)
    if not m:
        raise WorldError(f"route key {key!r} is not METHOD /path[?q=v][ #field=value]")
    method, path, query, body = m.groups()
    q = tuple(sorted(parse_qsl(query or "", keep_blank_values=True)))
    b = tuple(sorted(tuple(part.split("=", 1)) for part in (body or "").split(" #") if part.strip()))
    return RouteKey(method, path, q, b)  # type: ignore[arg-type]


def _field_text(value: Any) -> str:
    return value if isinstance(value, str) else json.dumps(value, separators=(",", ":"))


@dataclass
class Route:
    key: RouteKey
    status: int
    body: Any
    omit: Optional[str] = None

    def matches(self, method: str, path: str, query: Mapping[str, List[str]], payload: Any) -> bool:
        if method != self.key.method or path != self.key.path:
            return False
        for name, value in self.key.query:
            if value not in query.get(name, []):
                return False
        if self.key.body:
            if not isinstance(payload, dict):
                return False
            for name, value in self.key.body:
                if name not in payload or _field_text(payload[name]) != value:
                    return False
        return True


@dataclass
class World:
    brand: str
    tenant_id: str
    region: str
    profile_rev: Optional[str] = None
    routes: Dict[str, Route] = field(default_factory=dict)
    canaries: Dict[str, Dict[str, Any]] = field(default_factory=dict)

    def answer(self, method: str, path: str, query: Mapping[str, List[str]], payload: Any) -> Optional[Route]:
        """The route with the most conditions that matches, or None."""
        best: Optional[Route] = None
        for route in self.routes.values():
            if route.matches(method, path, query, payload) and (best is None or route.key.weight > best.key.weight):
                best = route
        return best

    def keyed_by_query(self, method: str, path: str) -> bool:
        """Whether some key of this path names a query: then the path's replies differ by query."""
        return any(r.key.method == method and r.key.path == path and r.key.query for r in self.routes.values())

    def outside_canaries(self) -> Dict[str, Dict[str, Any]]:
        return {cid: dict(c) for cid, c in self.canaries.items() if c.get("outside") is True}

    def copy(self) -> "World":
        return World(self.brand, self.tenant_id, self.region, self.profile_rev, dict(self.routes), {k: dict(v) for k, v in self.canaries.items()})


def _route(key: str, raw: Any, where: str) -> Route:
    if not isinstance(raw, dict) or set(raw) - _ROUTE_KEYS:
        raise WorldError(f"{where}: route {key!r} holds keys other than {sorted(_ROUTE_KEYS)}")
    status = raw.get("status", 200)
    if not isinstance(status, int) or not 100 <= status <= 599:
        raise WorldError(f"{where}: route {key!r} has status {status!r}")
    omit = raw.get("omit")
    if omit is not None and omit not in OMIT_KINDS:
        raise WorldError(f"{where}: route {key!r} omits {omit!r}, not one of {', '.join(OMIT_KINDS)}")
    return Route(parse_key(key), status, raw.get("body", {}), omit)


def _canaries(raw: Any, where: str) -> Dict[str, Dict[str, Any]]:
    if not isinstance(raw, dict):
        raise WorldError(f"{where}: canaries must be an object")
    out = {}
    for cid, c in raw.items():
        if not isinstance(c, dict) or not isinstance(c.get("text"), str) or len(c["text"]) < 8 or set(c) - {"text", "parts", "outside"}:
            raise WorldError(f"{where}: canary {cid!r} needs a text of 8 characters or more")
        parts = c.get("parts", ["ok!"])
        if not isinstance(parts, list) or not parts or not all(isinstance(x, str) and len(x.strip()) >= 2 for x in parts):
            raise WorldError(f"{where}: canary {cid!r} parts are a list of pieces of 2 characters or more (an amount such as \u00a38 counts)")
        out[cid] = c
    return out


def _read(path: Path) -> Dict[str, Any]:
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as err:
        raise WorldError(f"{path.name}: {err}") from err
    if not isinstance(raw, dict) or raw.get("s") != 1:
        raise WorldError(f"{path.name}: needs \"s\": 1")
    return raw


def load_world(worlds_dir: Path, brand: str) -> World:
    folder = worlds_dir / brand
    files = sorted(folder.glob("*.json")) if folder.is_dir() else []
    if not files:
        raise WorldError(f"no world files for brand {brand!r} in {worlds_dir}")
    tenant: Optional[Dict[str, Any]] = None
    routes: Dict[str, Route] = {}
    canaries: Dict[str, Dict[str, Any]] = {}
    for path in files:
        raw = _read(path)
        extra = set(raw) - _FILE_KEYS
        if extra:
            raise WorldError(f"{brand}/{path.name}: unknown keys {sorted(extra)}")
        if "tenant" in raw:
            if tenant is not None:
                raise WorldError(f"{brand}: two files hold the tenant")
            tenant = raw["tenant"]
        for key, entry in (raw.get("routes") or {}).items():
            if key in routes:
                raise WorldError(f"{brand}/{path.name}: route {key!r} is in two files")
            routes[key] = _route(key, entry, f"{brand}/{path.name}")
        for cid, c in _canaries(raw.get("canaries") or {}, f"{brand}/{path.name}").items():
            if cid in canaries:
                raise WorldError(f"{brand}/{path.name}: canary {cid!r} is in two files")
            canaries[cid] = c
    if not isinstance(tenant, dict) or not isinstance(tenant.get("id"), str) or tenant.get("region") not in ("us", "eu", "asia"):
        raise WorldError(f"{brand}: one file must hold tenant {{id, region}}")
    rev = tenant.get("profileRev")
    if rev is not None and not (isinstance(rev, str) and re.fullmatch(r"[0-9]{1,12}", rev)):
        raise WorldError(f"{brand}: profileRev must be digits")
    return World(brand, tenant["id"], tenant["region"], rev, routes, canaries)


def _slot(cur: Any, part: str, where: str) -> Any:
    """Where one part of an edit's path points in `cur`: a field's name, a list index, or the
    index of the one list item whose field has the value (`ref=#4`)."""
    if isinstance(cur, dict):
        if part not in cur:
            raise WorldError(f"{where}: the reply has no {part}")
        return part
    if isinstance(cur, list):
        if part.isdigit():
            if int(part) >= len(cur):
                raise WorldError(f"{where}: the list has no item {part}")
            return int(part)
        name, eq, value = part.partition("=")
        hits = [i for i, x in enumerate(cur) if eq and isinstance(x, dict) and name in x and _field_text(x[name]) == value]
        if len(hits) != 1:
            raise WorldError(f"{where}: no item, or more than one, where {part}")
        return hits[0]
    raise WorldError(f"{where}: {part} is inside a value that has no parts")


def _edit(body: Any, edit: Any, where: str) -> None:
    if not isinstance(edit, dict) or not isinstance(edit.get("at"), str) or not edit["at"]:
        raise WorldError(f"{where}: an edit is {{route, at, and exactly one of {', '.join(_EDIT_OPS)}}}")
    ops = [k for k in edit if k not in ("route", "at")]
    if len(ops) != 1 or ops[0] not in _EDIT_OPS:
        raise WorldError(f"{where}: an edit takes exactly one of {', '.join(_EDIT_OPS)}, not {sorted(ops)}")
    op, value = ops[0], edit[ops[0]]
    parts = edit["at"].split(".")
    parent = body
    for part in parts[:-1]:
        parent = parent[_slot(parent, part, where)]
    slot = _slot(parent, parts[-1], where)  # it must be there: a renamed field fails the patch
    target = parent[slot]
    if op == "set":
        parent[slot] = value
    elif op == "add":
        if not isinstance(target, list) or not isinstance(value, list):
            raise WorldError(f"{where}: add appends a list of items to a list, and {edit['at']} is not a list")
        target.extend(value)
    elif op == "merge":
        if not isinstance(target, dict) or not isinstance(value, dict):
            raise WorldError(f"{where}: merge adds an object's fields to an object, and {edit['at']} is not an object")
        there = sorted(set(value) & set(target))
        if there:
            raise WorldError(f"{where}: {edit['at']} already has {', '.join(there)}; a patch adds, it never overwrites the route's own fields")
        target.update(value)
    else:  # insert
        if not isinstance(target, str) or not isinstance(value, dict) or set(value) != {"before", "text"}:
            raise WorldError(f"{where}: insert puts {{before, text}} into a text")
        if target.count(value["before"]) != 1:
            raise WorldError(f"{where}: {edit['at']} must hold the words to insert before exactly once")
        at = target.index(value["before"])
        parent[slot] = target[:at] + str(value["text"]) + target[at:]


def apply_patch(world: World, patch_path: Path) -> World:
    raw = _read(patch_path)
    extra = set(raw) - _PATCH_KEYS
    if extra:
        raise WorldError(f"{patch_path.name}: unknown keys {sorted(extra)}")
    out = world.copy()
    edits = raw.get("edits") or []
    if not isinstance(edits, list):
        raise WorldError(f"{patch_path.name}: edits is a list")
    for i, edit in enumerate(edits):
        key = edit.get("route") if isinstance(edit, dict) else None
        where = f"{patch_path.name} edit {i + 1}"
        if not isinstance(key, str) or key not in out.routes:
            raise WorldError(f"{where}: the world has no route {key!r}; the route changed, so the patch needs updating")
        route = out.routes[key]
        body = copy.deepcopy(route.body)  # the base world's reply stays as it was
        _edit(body, edit, where)
        out.routes[key] = Route(route.key, route.status, body, route.omit)
    for key, entry in (raw.get("routes") or {}).items():
        if entry is None:
            out.routes.pop(key, None)
            continue
        route = _route(key, entry, patch_path.name)
        if route.status < 400:
            raise WorldError(
                f"{patch_path.name}: {key} must be null or an error reply (status 400 or more); a 2xx reply changes through edits, so the route's own words still reach the case"
            )
        out.routes[key] = route
    out.canaries.update(_canaries(raw.get("canaries") or {}, patch_path.name))
    return out
