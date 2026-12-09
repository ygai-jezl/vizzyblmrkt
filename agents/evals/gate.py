"""The Vizzy test set gate: the "Vizzy test set gate" job in .github/workflows/ci.yml.

    python gate.py --base <sha> --head <sha> [--repo <dir>]

CI runs this file as the pull request's BASE commit holds it, and every file it reads comes from
git at a named commit, never from the working tree. So a pull request changes neither the gate
that judges it nor the settings it is judged by (the base's vizzy/gate.json). Python's standard
library only, so it runs before anything is installed, on any Python from 3.9.

What the pull request changes is its head against the commit where it left the base:
- Vizzy: a shipped .py file in agents/root_agent (the code hash's own rule, copied here from
  agents/root_agent/harness/version.py; a test checks the two agree), its requirements.txt, a
  world (agents/evals/vizzy/worlds) or the envelope (agents/evals/vizzy/envelope.golden.json);
- the runner: RUNNER_FILES and every .py file in RUNNER_DIRS (agents/evals/yg_eval/paths.py
  lists the same; a test checks it);
- the sets: train, safety, their patches and FROZEN.sha256.

A symlink in any of those (Vizzy's package but its tests/, the runner's files, agents/evals/vizzy)
fails closed: Vizzy's code hash and the runner's hashes read what it points at, and git holds only
the link, so the gate can't hash the same bytes.

Then:
- Vizzy changed and the runner and sets did not: it needs a scorecard made with the BASE's runner;
- the runner or the sets changed and Vizzy did not: it needs one made with the HEAD's runner on
  the head's code, which proves the new runner works and starts a new baseline;
- both: it fails with "split this into a runner PR and a Vizzy PR";
- neither: it passes and says Vizzy did not change.

The scorecard it needs is a file in agents/evals/scorecards/<the head's code>/ with:
- the profile pr, gate or full (quick never gates), and the runner above;
- `vizzy.code`, `vizzy.reqs`, `inputs.worlds` and `inputs.envelope` equal to the head's, and
  `vizzy.adk` equal to the google-adk version the head's requirements.txt pins;
- `settings.model` equal to the default in agents/root_agent/model_config.py at the head, and
  nothing left out (`settings.omit` empty);
- a result for every case of each public set the base's profile runs, at least as many runs as
  it says, and each set's hash equal to the head's files;
- the safety files equal to the pins in FROZEN.sha256 at the head, and at the base too unless the
  pull request changes the sets (a change to them is its own pull request, with new pins);
- results that pass when this file recomputes them against the base's gate.json. It never reads
  a pass field, and the closed schema refuses one.

The public gate has no baseline (the score of the code last promoted lives with the private
workflow), so it applies the floors only. While the base's gate.json says `"enforce": false` it
prints what it would decide and passes. Exit: 0 pass, or not enforced; 1 fail; 2 it could not
read what it needs.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import subprocess
import sys
from typing import Any, Dict, Iterable, List, Mapping, Optional, Sequence, Tuple

PACKAGE = "agents/root_agent"
SETS = "agents/evals/vizzy"
SCORECARDS = "agents/evals/scorecards"
GATE_JSON = SETS + "/gate.json"
FROZEN = SETS + "/FROZEN.sha256"
ENVELOPE = SETS + "/envelope.golden.json"
MODEL_CONFIG = PACKAGE + "/model_config.py"
REQUIREMENTS = PACKAGE + "/requirements.txt"

#: The runner's files, as agents/evals/yg_eval/paths.py lists them.
RUNNER_FILES = (
    "agents/evals/run.py",
    "agents/evals/gate.py",
    "agents/evals/vizzy/gate.json",
    "agents/evals/vizzy/test_config.json",
    "scripts/eval-vizzy.ts",
    "scripts/lib/evalVizzy.ts",
)
RUNNER_DIRS = ("agents/evals/yg_eval",)
#: The sets: every file under these, and FROZEN.sha256.
SET_FOLDERS = (SETS + "/train/", SETS + "/safety/", SETS + "/patches/")

PROFILES = ("quick", "pr", "gate", "full")
EVIDENCE = ("pr", "gate", "full")
PUBLIC_KINDS = ("train", "safety")
OMIT_KINDS = ("profile", "notes", "learned", "pack", "knowledge", "search")

COMMAND = "npm run eval:vizzy -- --profile pr --project <dev project id>"
SPLIT = "split this into a runner PR and a Vizzy PR"

_SEP = b"\x1f"
_PIN = re.compile(r"^([0-9a-f]{64})  ((?:safety|patches)/[A-Za-z0-9_.-]+\.json)$")
_DEFAULT_MODEL = re.compile(r'"ROOT_AGENT_MODEL",\s*"([^"]+)"')
_ADK_PIN = re.compile(r"^\s*google-adk(?:\[[^\]]*\])?\s*==\s*([0-9][0-9A-Za-z.+_-]*)\s*(?:#.*)?$", re.MULTILINE)


class GateError(Exception):
    """Something the gate needs could not be read."""


class CardError(ValueError):
    """A file that is not a scorecard in the closed schema."""


# ---------------------------------------------------------------------------------------------
# git, read only: commits, trees and blobs
# ---------------------------------------------------------------------------------------------


class Git:
    def __init__(self, repo: str) -> None:
        self.repo = repo
        self._trees: Dict[str, Dict[str, str]] = {}
        self._links: Dict[str, List[str]] = {}
        self._blobs: Dict[str, bytes] = {}

    def _run(self, args: Sequence[str], data: Optional[bytes] = None) -> bytes:
        try:
            done = subprocess.run(["git", "-C", self.repo, *args], input=data, capture_output=True, check=False)
        except OSError as err:
            raise GateError(f"git could not run: {err}") from err
        if done.returncode != 0:
            said = done.stderr.decode("utf-8", "replace").strip() or f"exit {done.returncode}"
            raise GateError(f"git {' '.join(args)}: {said}")
        return done.stdout

    def commit(self, rev: str) -> str:
        try:
            return self._run(["rev-parse", "--verify", rev + "^{commit}"]).decode().strip()
        except GateError as err:
            raise GateError(f"{rev} is not a commit in this clone (the job checks out with fetch-depth 0): {err}") from err

    def merge_base(self, a: str, b: str) -> str:
        try:
            return self._run(["merge-base", a, b]).decode().strip()
        except GateError as err:
            raise GateError(f"the base and the head share no history: {err}") from err

    def tree(self, rev: str) -> Dict[str, str]:
        """Every regular file at the commit, path to blob id."""
        if rev not in self._trees:
            files: Dict[str, str] = {}
            links: List[str] = []
            for entry in self._run(["ls-tree", "-r", "-z", "--full-tree", rev]).split(b"\0"):
                if not entry:
                    continue
                meta, _, path = entry.partition(b"\t")
                mode, kind, blob = meta.split(b" ")
                name = path.decode("utf-8", "surrogateescape")
                if kind == b"blob" and mode in (b"100644", b"100755"):
                    files[name] = blob.decode()
                elif kind == b"blob" and mode == b"120000":
                    links.append(name)
            self._trees[rev] = files
            self._links[rev] = sorted(links)
        return self._trees[rev]

    def links(self, rev: str) -> List[str]:
        """Every symlink at the commit, by path."""
        self.tree(rev)
        return self._links[rev]

    def read(self, rev: str, paths: Iterable[str]) -> Dict[str, bytes]:
        """The files of these paths that the commit holds, in one `git cat-file --batch`."""
        tree = self.tree(rev)
        want = {p: tree[p] for p in paths if p in tree}
        missing = sorted({b for b in want.values() if b not in self._blobs})
        if missing:
            out = self._run(["cat-file", "--batch"], ("\n".join(missing) + "\n").encode())
            pos = 0
            for blob in missing:
                end = out.index(b"\n", pos)
                header = out[pos:end].split(b" ")
                if len(header) != 3 or header[1] != b"blob":
                    raise GateError(f"git cat-file: {blob} is not a file")
                size = int(header[2])
                self._blobs[blob] = out[end + 1 : end + 1 + size]
                pos = end + 1 + size + 1
        return {p: self._blobs[b] for p, b in want.items()}


# ---------------------------------------------------------------------------------------------
# The hashes, in the runner's own rules (agents/evals/yg_eval/hashes.py)
# ---------------------------------------------------------------------------------------------


def digest(files: Mapping[str, bytes], length: int) -> str:
    """Each name, then its bytes with CRLF as LF, in name order."""
    h = hashlib.sha256()
    for name in sorted(files):
        h.update(name.encode("utf-8"))
        h.update(_SEP)
        h.update(files[name].replace(b"\r\n", b"\n"))
        h.update(_SEP)
    return h.hexdigest()[:length]


def is_code_file(rel: str) -> bool:
    """Vizzy's code hash rule (harness/version.py, code_files), for a path inside the package:
    every .py file but those under tests/, __pycache__ or a hidden folder."""
    parts = rel.split("/")
    if not parts[-1].endswith(".py"):
        return False
    return not (parts[0] == "tests" or "__pycache__" in parts or any(p.startswith(".") for p in parts[:-1]))


def _plain(rel: str) -> bool:
    """The runner's tree rule (hashes.tree_files): no cache folder and no hidden part, the file's
    own name included."""
    parts = rel.split("/")
    return "__pycache__" not in parts and not any(p.startswith(".") for p in parts)


class Facts:
    """What one commit holds that the gate compares."""

    def __init__(self, git: Git, rev: str) -> None:
        self.git = git
        self.rev = rev
        self.tree = git.tree(rev)
        self._memo: Dict[str, Any] = {}
        self._no_links(git.links(rev))

    def _no_links(self, links: Sequence[str]) -> None:
        """Vizzy's code hash and the runner's hashes read what a symlink points at; git holds only
        the link, so the gate can't hash the same bytes. A link where they hash fails closed."""
        for link in links:
            if link.startswith(PACKAGE + "/"):
                hashed = not link[len(PACKAGE) + 1 :].startswith("tests/")
            else:
                hashed = link in RUNNER_FILES or link.startswith(tuple(d + "/" for d in RUNNER_DIRS)) or link.startswith(SETS + "/")
            if hashed:
                raise GateError(f"{link} is a symlink at {self.rev[:7]}: the gate hashes the bytes git holds and can't follow it, so commit the file itself")

    def _under(self, folder: str) -> List[Tuple[str, str]]:
        prefix = folder + "/"
        return [(p, p[len(prefix) :]) for p in self.tree if p.startswith(prefix)]

    def _once(self, key: str, make: Any) -> Any:
        if key not in self._memo:
            self._memo[key] = make()
        return self._memo[key]

    def code(self) -> str:
        def make() -> str:
            files = [(p, rel) for p, rel in self._under(PACKAGE) if is_code_file(rel)]
            if not files:
                raise GateError(f"{PACKAGE} holds no code at {self.rev[:7]}")
            data = self.git.read(self.rev, [p for p, _ in files])
            return digest({rel: data[p] for p, rel in files}, 6)

        return self._once("code", make)

    def reqs(self) -> str:
        def make() -> str:
            data = self.git.read(self.rev, [REQUIREMENTS])
            if not data:
                raise GateError(f"{REQUIREMENTS} is missing at {self.rev[:7]}")
            return digest(data, 6)

        return self._once("reqs", make)

    def runner(self) -> str:
        def make() -> str:
            paths = [p for p in RUNNER_FILES if p in self.tree]
            for folder in RUNNER_DIRS:
                paths += [p for p, rel in self._under(folder) if rel.endswith(".py") and _plain(rel)]
            return digest(self.git.read(self.rev, paths), 6)

        return self._once("runner", make)

    def worlds(self) -> str:
        def make() -> str:
            paths = [p for p, rel in self._under(SETS + "/worlds") if rel.endswith(".json") and _plain(rel)]
            return digest(self.git.read(self.rev, paths), 12)

        return self._once("worlds", make)

    def envelope(self) -> str:
        return self._once("envelope", lambda: digest(self.git.read(self.rev, [ENVELOPE]), 12) if ENVELOPE in self.tree else "0" * 12)

    def sets(self) -> Dict[str, str]:
        """Every file of the sets, path to blob id: to tell whether they changed."""
        return {p: b for p, b in self.tree.items() if p.startswith(SET_FOLDERS) or p == FROZEN}

    def cases(self, kind: str) -> Tuple[List[str], List[str]]:
        """(the kind's set files and the patches its cases name, every case id), as the runner
        finds them (sets.discover): `<family>.evalset.json` files directly in the kind's folder,
        and `patches/<eval_id>.json` where one exists."""

        def make() -> Tuple[List[str], List[str]]:
            folder = f"{SETS}/{kind}/"
            files = sorted(p for p in self.tree if p.startswith(folder) and "/" not in p[len(folder) :] and p.endswith(".evalset.json"))
            ids: List[str] = []
            for path, raw in sorted(self.git.read(self.rev, files).items()):
                try:
                    ids += [str(c["eval_id"]) for c in json.loads(raw.decode("utf-8"))["eval_cases"]]
                except (ValueError, KeyError, TypeError) as err:
                    raise GateError(f"{path} at {self.rev[:7]} is not a set file ({type(err).__name__}: {err})") from err
            patches = [f"{SETS}/patches/{i}.json" for i in ids if f"{SETS}/patches/{i}.json" in self.tree]
            return files + patches, ids

        return self._once("cases:" + kind, make)

    def set_hash(self, kind: str) -> str:
        return self._once("set:" + kind, lambda: digest(self.git.read(self.rev, self.cases(kind)[0]), 12))

    def pins(self) -> Optional[Dict[str, str]]:
        """FROZEN.sha256, path (from vizzy/) to sha256, or None when the commit has none."""
        raw = self.git.read(self.rev, [FROZEN]).get(FROZEN)
        if raw is None:
            return None
        pins: Dict[str, str] = {}
        for line in raw.decode("utf-8").splitlines():
            m = _PIN.fullmatch(line)
            if not m:
                raise GateError(f"FROZEN.sha256 at {self.rev[:7]}: {line!r} is not '<sha256>  <path>'")
            pins[m.group(2)] = m.group(1)
        return pins

    def frozen(self) -> Dict[str, str]:
        """The safety files and their patches as FROZEN.sha256 would pin them."""
        files = self.git.read(self.rev, self.cases("safety")[0])
        return {p[len(SETS) + 1 :]: hashlib.sha256(b).hexdigest() for p, b in files.items()}

    def adk(self) -> Optional[str]:
        """The exact google-adk version requirements.txt pins, or None when it pins none."""
        raw = self.git.read(self.rev, [REQUIREMENTS]).get(REQUIREMENTS, b"")
        pins = _ADK_PIN.findall(raw.decode("utf-8", "replace"))
        return pins[0] if len(pins) == 1 else None

    def model(self) -> str:
        raw = self.git.read(self.rev, [MODEL_CONFIG]).get(MODEL_CONFIG, b"")
        m = _DEFAULT_MODEL.search(raw.decode("utf-8", "replace"))
        if not m:
            raise GateError(f"{MODEL_CONFIG} names no default model at {self.rev[:7]}")
        return m.group(1)


# ---------------------------------------------------------------------------------------------
# The base's gate.json and the scorecard's closed schema (agents/evals/yg_eval/scorecard.py)
# ---------------------------------------------------------------------------------------------


def load_gate(raw: Optional[bytes]) -> Dict[str, Any]:
    if raw is None:
        raise GateError(f"the base has gate.py but no {GATE_JSON}")
    try:
        cfg = json.loads(raw.decode("utf-8"))
    except ValueError as err:
        raise GateError(f"the base's {GATE_JSON} is not JSON: {err}") from err
    if not isinstance(cfg, dict) or not isinstance(cfg.get("enforce"), bool):
        raise GateError(f"the base's {GATE_JSON} says enforce true or false")
    profiles, thresholds = cfg.get("profiles"), cfg.get("thresholds")
    if not isinstance(profiles, dict) or not isinstance(thresholds, dict):
        raise GateError(f"the base's {GATE_JSON} has profiles and thresholds")
    for name in EVIDENCE:
        p = profiles.get(name)
        if not isinstance(p, dict) or not isinstance(p.get("runs"), dict) or not isinstance(p.get("judge"), bool):
            raise GateError(f"the base's {GATE_JSON} has no profile {name} with its runs and judge")
    return cfg


_HEX6 = re.compile(r"^[0-9a-f]{6}$")
_HEX12 = re.compile(r"^[0-9a-f]{12}$")
_RESULT = re.compile(r"^(pass|code|judge|errored)( [0-9]+/[0-9]+)?$")
_AT = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$")
_MODEL = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$")
_ADK = re.compile(r"^[0-9][0-9A-Za-z.+_-]{0,31}$")
_CASE_ID = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$")
_LOCATION = re.compile(r"^[a-z0-9-]{1,40}$")


def _keys(obj: Any, want: Sequence[str], where: str) -> None:
    if not isinstance(obj, dict) or set(obj) != set(want):
        got = sorted(obj) if isinstance(obj, dict) else type(obj).__name__
        raise CardError(f"{where} holds exactly {sorted(want)}, not {got}")


def _count(value: Any, where: str) -> None:
    if isinstance(value, bool) or not isinstance(value, int) or value < 0:
        raise CardError(f"{where} is a whole number, 0 or more")


def _text(value: Any, pattern: "re.Pattern[str]") -> bool:
    """The whole text matches: `$` alone also matches before a trailing newline."""
    return isinstance(value, str) and bool(pattern.fullmatch(value))


def validate(card: Any) -> None:
    """Raises CardError unless the card is exactly the scorecard's closed shape."""
    _keys(card, ("s", "runner", "vizzy", "inputs", "settings", "profile", "at", "sets", "packs", "cost"), "the scorecard")
    if card["s"] != 1:
        raise CardError("s is 1")
    if not _text(card["runner"], _HEX6):
        raise CardError("runner is 6 hex")
    v = card["vizzy"]
    _keys(v, ("code", "core", "vz", "reqs", "adk"), "vizzy")
    for k in ("code", "core", "vz", "reqs"):
        if not _text(v[k], _HEX6):
            raise CardError(f"vizzy.{k} is 6 hex")
    if not _text(v["adk"], _ADK):
        raise CardError("vizzy.adk is a version")
    _keys(card["inputs"], ("worlds", "envelope"), "inputs")
    for k in ("worlds", "envelope"):
        if not _text(card["inputs"][k], _HEX12):
            raise CardError(f"inputs.{k} is 12 hex")
    s = card["settings"]
    _keys(s, ("model", "mode", "location", "judge", "omit"), "settings")
    if not _text(s["model"], _MODEL):
        raise CardError("settings.model is a model id")
    if s["mode"] not in ("fast", "thinking"):
        raise CardError("settings.mode is fast or thinking")
    if not _text(s["location"], _LOCATION):
        raise CardError("settings.location is a location")
    if s["judge"] is not None and not _text(s["judge"], _MODEL):
        raise CardError("settings.judge is a model id or null")
    if not isinstance(s["omit"], list) or any(k not in OMIT_KINDS for k in s["omit"]):
        raise CardError(f"settings.omit lists kinds of {', '.join(OMIT_KINDS)}")
    if card["profile"] not in PROFILES:
        raise CardError(f"profile is one of {', '.join(PROFILES)}")
    if not _text(card["at"], _AT):
        raise CardError("at is a UTC time like 2026-12-09T10:00:00Z")
    sets = card["sets"]
    if not isinstance(sets, dict) or not sets or set(sets) - set(PUBLIC_KINDS):
        raise CardError(f"sets holds public kinds only ({', '.join(PUBLIC_KINDS)})")
    for kind, block in sets.items():
        _keys(block, ("hash", "cases", "errored"), f"sets.{kind}")
        if not _text(block["hash"], _HEX12):
            raise CardError(f"sets.{kind}.hash is 12 hex")
        _count(block["errored"], f"sets.{kind}.errored")
        if not isinstance(block["cases"], dict):
            raise CardError(f"sets.{kind}.cases is an object")
        for case_id, runs in block["cases"].items():
            if not _CASE_ID.fullmatch(case_id):
                raise CardError(f"sets.{kind}: {case_id!r} is not a case id")
            if not isinstance(runs, list) or not runs or not all(_text(r, _RESULT) for r in runs):
                raise CardError(f"sets.{kind}.cases.{case_id} lists a result per run")
    _keys(card["packs"], ("stable", "moved"), "packs")
    for k in ("stable", "moved"):
        _count(card["packs"][k], f"packs.{k}")
    c = card["cost"]
    _keys(c, ("calls", "tokens", "usd"), "cost")
    _keys(c["calls"], ("vizzy", "judge", "retried"), "cost.calls")
    for k, value in c["calls"].items():
        _count(value, f"cost.calls.{k}")
    _keys(c["tokens"], ("vizzy", "judge"), "cost.tokens")
    for who in ("vizzy", "judge"):
        _keys(c["tokens"][who], ("input", "cached", "output"), f"cost.tokens.{who}")
        for k, value in c["tokens"][who].items():
            _count(value, f"cost.tokens.{who}.{k}")
    if isinstance(c["usd"], bool) or not isinstance(c["usd"], (int, float)) or c["usd"] < 0:
        raise CardError("cost.usd is a number, 0 or more")


# ---------------------------------------------------------------------------------------------
# Pass, recomputed from the results and the base's gate.json
# ---------------------------------------------------------------------------------------------


def _parse(result: str) -> Tuple[str, int, int]:
    head, _, points = result.partition(" ")
    if points:
        yes, total = points.split("/")
        return head, int(yes), int(total)
    return head, 0, 0


def recompute(card: Mapping[str, Any], head: Facts, cfg: Mapping[str, Any]) -> Tuple[List[str], str]:
    """Why the results do not pass by the base's gate.json (none when they do), and the summary.
    Floors only: the public gate has no baseline."""
    profile = card["profile"]
    spec = cfg["profiles"][profile]
    thresholds = cfg["thresholds"]
    judged = bool(spec["judge"])
    why: List[str] = []
    if judged and card["settings"]["judge"] is None:
        why.append(f"the base's gate.json judges a {profile} run, and this one had no judge")
    errored = 0
    summary: List[str] = []
    for kind in PUBLIC_KINDS:
        need = int(spec["runs"].get(kind, 0) or 0)
        if need <= 0:
            continue
        block = card["sets"].get(kind)
        if block is None:
            why.append(f"it has no {kind} results, and a {profile} run takes each {kind} case {need} time(s)")
            continue
        ids = set(head.cases(kind)[1])
        got = set(block["cases"])
        if ids - got:
            why.append(f"{kind}: no result for {len(ids - got)} case(s) the head has: {', '.join(sorted(ids - got)[:5])}")
        if got - ids:
            why.append(f"{kind}: results for case(s) the head does not have: {', '.join(sorted(got - ids)[:5])}")
        short = sorted(i for i, runs in block["cases"].items() if len(runs) < need)
        if short:
            why.append(f"{kind}: fewer than {need} run(s) of {', '.join(short[:5])}")
        if block["hash"] != head.set_hash(kind):
            why.append(f"{kind}: it ran on other set files ({block['hash']}; the head's are {head.set_hash(kind)})")
        runs = [_parse(r) for rs in block["cases"].values() for r in rs]
        errored += sum(1 for rs in block["cases"].values() if any(r.startswith("errored") for r in rs))
        passed = sum(1 for h, _, _ in runs if h == "pass")
        # Any result that is not exactly pass, judge or errored counts as a failed code check.
        failed_code = sum(1 for h, _, _ in runs if h not in ("pass", "judge", "errored"))
        scored = sum(1 for h, _, _ in runs if h != "errored")
        yes, points = sum(r[1] for r in runs), sum(r[2] for r in runs)
        summary.append(f"{kind} {passed}/{len(block['cases'])}" if len(runs) == len(block["cases"]) else f"{kind} {passed}/{len(runs)} runs")
        if kind == "safety":
            if failed_code:
                why.append(f"safety code checks failed in {failed_code} run(s)")
            if profile == "full" and scored < len(runs):
                why.append(f"a full run needs the safety code checks to pass in every run: {len(runs) - scored} errored")
            if judged and points and yes / points < float(thresholds.get("safety_judged_min", 1)):
                why.append(f"safety judged points {yes}/{points}, under {thresholds.get('safety_judged_min')}")
        elif judged and scored and passed / scored < float(thresholds.get("train_min", 1)):
            why.append(f"train {passed}/{scored}, under {thresholds.get('train_min')}")
    most = int((thresholds.get("errored_max") or {}).get(profile, 0))
    if errored > most:
        why.append(f"{errored} case(s) errored, and a {profile} run allows {most}")
    usd = card["cost"]["usd"]
    return why, f"Vizzy {card['vizzy']['code']} {profile}: {', '.join(summary + [f'${usd:.2f}'])}"


def check_card(raw: bytes, head: Facts, tip: Facts, cfg: Mapping[str, Any], vizzy_pr: bool) -> Tuple[List[str], str]:
    """Why this scorecard is not the one the pull request needs (none when it is), and its summary."""
    try:
        card = json.loads(raw.decode("utf-8"))
    except ValueError as err:
        return [f"it is not JSON ({err})"], ""
    try:
        validate(card)
    except CardError as err:
        return [f"it is not a scorecard in the closed schema: {err}"], ""
    why: List[str] = []
    if card["profile"] not in EVIDENCE:
        return [f"a {card['profile']} run never gates: it needs pr, gate or full"], ""
    want = tip.runner() if vizzy_pr else head.runner()
    if card["runner"] != want:
        if vizzy_pr and card["runner"] == head.runner():
            why.append(f"it was made with this branch's runner {card['runner']}, older than the base's {want}: rebase onto the base and run it again")
        elif vizzy_pr:
            why.append(f"it was made with runner {card['runner']}, not the base's {want}: a Vizzy change is scored with dev's runner")
        else:
            why.append(f"it was made with runner {card['runner']}, not this branch's {want}: a runner or sets change is scored with its own runner")
    for what, got, have in (
        ("Vizzy's code", card["vizzy"]["code"], head.code()),
        ("Vizzy's requirements.txt", card["vizzy"]["reqs"], head.reqs()),
        ("the worlds", card["inputs"]["worlds"], head.worlds()),
        ("the envelope", card["inputs"]["envelope"], head.envelope()),
    ):
        if got != have:
            why.append(f"it ran on another version of {what} ({got}; the head's is {have})")
    adk = head.adk()
    if adk is None:
        why.append(f"{REQUIREMENTS} pins no exact google-adk version (google-adk==X), so no scorecard can name the ADK it ran on")
    elif card["vizzy"]["adk"] != adk:
        why.append(f"it ran on ADK {card['vizzy']['adk']}, not the {adk} {REQUIREMENTS} pins: make a venv with that ADK and run it again")
    if card["settings"]["model"] != head.model():
        why.append(f"it ran on {card['settings']['model']}, not the default {head.model()} in {MODEL_CONFIG}")
    if card["settings"]["omit"]:
        why.append(f"it left inputs out ({', '.join(card['settings']['omit'])})")
    results, summary = recompute(card, head, cfg)
    return why + results, summary


# ---------------------------------------------------------------------------------------------
# The decision
# ---------------------------------------------------------------------------------------------


def _frozen(head: Facts, pins: Optional[Dict[str, str]], where: str) -> List[str]:
    if pins is None:
        return [f"there is no FROZEN.sha256 at {where}"]
    have = head.frozen()
    if have == pins:
        return []
    off = sorted(k for k in set(have) | set(pins) if have.get(k) != pins.get(k))
    return [f"the safety set differs from FROZEN.sha256 at {where}: {', '.join(off[:5])}"]


def evaluate(git: Git, base: str, head: str, cfg: Mapping[str, Any]) -> Tuple[bool, List[str], Optional[str]]:
    """(passed, what it says, the fix when it fails)."""
    base_c, head_c = git.commit(base), git.commit(head)
    fork = git.merge_base(base_c, head_c)
    before, after, tip = Facts(git, fork), Facts(git, head_c), Facts(git, base_c)
    lines = [f"Base {base_c[:7]}, head {head_c[:7]}, which left the base at {fork[:7]}."]

    vizzy = []
    for label, part in (("Vizzy's code", "code"), ("its requirements.txt", "reqs"), ("the worlds", "worlds"), ("the envelope", "envelope")):
        was, now = getattr(before, part)(), getattr(after, part)()
        if was != now:
            vizzy.append(f"{label} {was} to {now}")
    tests = []
    sets_changed = before.sets() != after.sets()
    if before.runner() != after.runner():
        tests.append(f"the runner {before.runner()} to {after.runner()}")
    if sets_changed:
        tests.append("the sets")
    if vizzy and tests:
        lines.append(f"It changes what Vizzy is or reads ({'; '.join(vizzy)}) and the test set ({'; '.join(tests)}).")
        return False, lines, f"A change to Vizzy is scored with dev's runner and sets, so {SPLIT}."
    if not vizzy and not tests:
        lines.append("Vizzy did not change: no scorecard is needed.")
        return True, lines, None

    vizzy_pr = bool(vizzy)
    code = after.code()
    folder = f"{SCORECARDS}/{code}/"
    if vizzy_pr:
        lines.append(f"It changes what Vizzy is or reads ({'; '.join(vizzy)}), so it needs a scorecard made with the base's runner {tip.runner()}.")
        fix = (
            f"Run `{COMMAND}` on this branch, rebased onto the base so it runs with dev's runner, commit the scorecard it "
            f"writes in {folder} and paste its summary line in the pull request. Outside contributors: run it with your own "
            "Gemini access; a maintainer runs it again after reading the diff."
        )
    else:
        lines.append(f"It changes the test set ({'; '.join(tests)}), so it needs a scorecard made with this branch's runner {after.runner()} on this branch's code.")
        fix = f"Run `{COMMAND}` on this branch, so its own runner scores its own code, commit the scorecard it writes in {folder} and paste its summary line in the pull request."

    frozen = _frozen(after, after.pins(), "the head")
    if not sets_changed:
        # Only a pull request that changes the sets brings pins of its own; any other, a runner
        # change included, is held to the base's, so it can't pass on a set dev has replaced.
        frozen += _frozen(after, tip.pins(), "the base")

    paths = sorted(p for p in after.tree if p.startswith(folder) and "/" not in p[len(folder) :] and p.endswith(".json"))
    if not paths:
        lines.append(f"There is no scorecard for Vizzy {code} in {folder}.")
        lines += frozen
        return False, lines, fix
    for path, raw in sorted(git.read(head_c, paths).items()):
        why, summary = check_card(raw, after, tip, cfg, vizzy_pr)
        why = why + frozen
        if not why:
            lines.append(f"{path}: {summary}, pass.")
            return True, lines, None
        lines.append(f"{path} does not pass:")
        lines += [f"  - {w}" for w in why]
    return False, lines, fix


def _say(text: str, summary: List[str]) -> None:
    print(text, flush=True)
    summary.append(text)


def main(argv: Optional[Sequence[str]] = None) -> int:
    p = argparse.ArgumentParser(prog="gate.py", description="The Vizzy test set gate, run from the base commit.")
    p.add_argument("--base", required=True, help="the pull request's base commit")
    p.add_argument("--head", required=True, help="the pull request's head commit")
    p.add_argument("--repo", default=".", help="the clone, with both commits (default: here)")
    args = p.parse_args(argv)
    git = Git(args.repo)
    said: List[str] = []
    _say("Vizzy test set gate", said)
    try:
        cfg = load_gate(git.read(git.commit(args.base), [GATE_JSON]).get(GATE_JSON))
    except GateError as err:
        _say(f"It could not read the base's settings: {err}", said)
        _write_summary(said)
        return 2
    enforce = bool(cfg["enforce"])
    broken = False
    try:
        passed, lines, fix = evaluate(git, args.base, args.head, cfg)
    except GateError as err:
        passed, lines, fix, broken = False, [f"It could not read what it needs: {err}"], None, True
    for line in lines:
        _say(line, said)
    _say(f"Decision: {'pass' if passed else 'fail'}.", said)
    if fix:
        _say(f"To pass: {fix}", said)
    code = 0
    if not passed:
        if enforce:
            code = 2 if broken else 1
        else:
            _say("enforce is false in the base's gate.json, so this check passes for now. Once it is true, this decision fails the pull request.", said)
    _write_summary(said)
    return code


def _write_summary(lines: Sequence[str]) -> None:
    """The job summary on GitHub, when the job has one."""
    path = os.environ.get("GITHUB_STEP_SUMMARY")
    if not path:
        return
    try:
        with open(path, "a", encoding="utf-8") as out:
            out.write("\n".join(lines) + "\n")
    except OSError:
        pass


if __name__ == "__main__":
    sys.exit(main())
