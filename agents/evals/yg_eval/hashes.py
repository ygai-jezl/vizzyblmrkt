"""The hashes a scorecard names: which runner, which Vizzy, which worlds, envelope and sets.

Byte hashes only, so they are the same on every machine and Python version:
- `runner` (6 hex): the runner's own files (paths.RUNNER_FILES and RUNNER_DIRS);
- `code` (6 hex): Vizzy's shipped code, by Vizzy's own rule (agents/root_agent/harness/version.py,
  loaded here on its own so a dry run needs no agent import);
- `reqs` (6 hex): agents/root_agent/requirements.txt;
- `worlds`, `envelope` and each set's `hash` (12 hex): the public files Vizzy is scored on.

Each file counts by its path relative to the repo and its bytes with CRLF as LF, in path order.
"""

from __future__ import annotations

import hashlib
import importlib.util
import sys
from pathlib import Path
from types import ModuleType
from typing import Iterable, List, Optional

from . import paths

_SEP = b"\x1f"
_version: Optional[ModuleType] = None


def version_module() -> ModuleType:
    """Vizzy's harness/version.py, loaded by file: standard library only, so no agent import."""
    global _version
    if _version is None:
        spec = importlib.util.spec_from_file_location("yg_eval_vizzy_version", paths.PACKAGE / "harness" / "version.py")
        if spec is None or spec.loader is None:  # pragma: no cover (the file is in the repo)
            raise RuntimeError("agents/root_agent/harness/version.py is missing")
        module = importlib.util.module_from_spec(spec)
        # Its dataclasses look their module up while it loads.
        sys.modules[spec.name] = module
        spec.loader.exec_module(module)
        _version = module
    return _version


def files_hash(files: Iterable[Path], length: int = 12, root: Path = paths.REPO) -> str:
    """One hash over the files: each path relative to `root`, then its bytes with CRLF as LF."""
    h = hashlib.sha256()
    for path in sorted({Path(p).resolve() for p in files}, key=lambda p: p.relative_to(root.resolve()).as_posix()):
        h.update(path.relative_to(root.resolve()).as_posix().encode("utf-8"))
        h.update(_SEP)
        h.update(path.read_bytes().replace(b"\r\n", b"\n"))
        h.update(_SEP)
    return h.hexdigest()[:length]


def tree_files(folder: Path, pattern: str = "*") -> List[Path]:
    """Files under the folder, without caches and hidden folders."""
    if not folder.is_dir():
        return []
    out = []
    for path in folder.rglob(pattern):
        if not path.is_file():
            continue
        rel = path.relative_to(folder).parts
        if "__pycache__" in rel or any(p.startswith(".") for p in rel):
            continue
        out.append(path)
    return out


def runner_hash(root: Path = paths.REPO) -> str:
    files = [root / f for f in paths.RUNNER_FILES if (root / f).is_file()]
    for folder in paths.RUNNER_DIRS:
        files.extend(tree_files(root / folder, "*.py"))
    return files_hash(files, 6, root)


def code_hash(package_dir: Path = paths.PACKAGE) -> str:
    return version_module().code_hash(package_dir)


def reqs_hash(package_dir: Path = paths.PACKAGE) -> str:
    return files_hash([package_dir / "requirements.txt"], 6, package_dir.parent.parent)


def worlds_hash(sets_dir: Path) -> str:
    return files_hash(tree_files(sets_dir / "worlds", "*.json"), 12, _root_of(sets_dir))


def envelope_hash(sets_dir: Path) -> str:
    golden = sets_dir / "envelope.golden.json"
    return files_hash([golden], 12, _root_of(sets_dir)) if golden.is_file() else "0" * 12


def set_hash(set_files: Iterable[Path], patch_files: Iterable[Path], sets_dir: Path) -> str:
    """A set's files and the patches its cases name."""
    return files_hash([*set_files, *patch_files], 12, _root_of(sets_dir))


def _root_of(sets_dir: Path) -> Path:
    """The repo for the public sets; the folder above any other sets folder (tests, private)."""
    resolved = sets_dir.resolve()
    repo = paths.REPO.resolve()
    return repo if repo in resolved.parents else resolved.parent
