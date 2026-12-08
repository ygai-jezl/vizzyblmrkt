"""The frozen safety set: every file it runs from is pinned in vizzy/FROZEN.sha256.

The pins are every safety set file and every patch a safety case reads, by path from vizzy/ and
in path order, as `shasum -a 256` writes them, so anyone can check them by hand:

    cd agents/evals/vizzy && shasum -a 256 -c FROZEN.sha256

A loop that tunes Vizzy never edits the safety set. A change to it, a new case included, is its
own pull request that also changes the pins, so a reviewer sees both. This test fails on any
change to a pinned file, any safety file or patch left unpinned, and any pin with no file.
"""

from __future__ import annotations

import hashlib
import re
from typing import List, Tuple

from yg_eval import paths, sets

SETS = paths.SETS
FROZEN = SETS / "FROZEN.sha256"
LINE = re.compile(r"^([0-9a-f]{64})  ((?:safety|patches)/[A-Za-z0-9_.-]+\.json)$")
HOW = "A change to the safety set is its own pull request that also updates vizzy/FROZEN.sha256 (shasum -a 256)."


def _pins() -> List[Tuple[str, str]]:
    lines = FROZEN.read_text(encoding="utf-8").splitlines()
    out = []
    for line in lines:
        m = LINE.match(line)
        assert m, f"FROZEN.sha256: {line!r} is not '<sha256>  <path>'"
        out.append((m.group(2), m.group(1)))
    return out


def _frozen_files() -> List[str]:
    loaded = sets.discover(SETS, ("safety",))
    files = sets.set_files(loaded, "safety") + sets.patch_files(loaded, "safety")
    return sorted(p.relative_to(SETS).as_posix() for p in files)


def test_every_safety_file_and_safety_patch_is_pinned_in_path_order():
    pinned = [path for path, _ in _pins()]
    assert pinned == sorted(pinned), "FROZEN.sha256 lists its files in path order"
    assert pinned == _frozen_files(), HOW


def test_no_pinned_file_has_changed():
    changed = [path for path, digest in _pins() if hashlib.sha256((SETS / path).read_bytes()).hexdigest() != digest]
    assert changed == [], f"the frozen safety set changed: {changed}. {HOW}"


def test_a_train_patch_is_never_pinned():
    loaded = sets.discover(SETS, ("train",))
    train = {c.patch.relative_to(SETS).as_posix() for s in loaded for c in s.cases if c.patch is not None}
    assert not train & {path for path, _ in _pins()}
