"""`run.py compare <scorecard> <scorecard> ...`: several scorecards as one table.

One column per scorecard (its Vizzy code, model, mode and anything left out), one row per case
with the runs it passed, then each set's totals and the cost. Piece 13's drill reads it, and a
coding agent can turn it into a Work task with the Work key's suggest_task.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any, Dict, List, Sequence

from . import scorecard


def load(paths: Sequence[Path]) -> List[Dict[str, Any]]:
    cards = []
    for path in paths:
        card = json.loads(Path(path).read_text(encoding="utf-8"))
        scorecard.validate(card)
        cards.append(card)
    return cards


def _label(card: Dict[str, Any]) -> str:
    s = card["settings"]
    omit = f" -{'-'.join(s['omit'])}" if s["omit"] else ""
    return f"{card['vizzy']['code']} {card['profile']} {s['model']} {s['mode']}{omit}"


def _cell(runs: Sequence[str]) -> str:
    return f"{sum(r.startswith('pass') for r in runs)}/{len(runs)}"


def table(cards: Sequence[Dict[str, Any]]) -> str:
    labels = [_label(c) for c in cards]
    rows: List[List[str]] = []
    kinds = sorted({k for c in cards for k in c["sets"]})
    for kind in kinds:
        ids = sorted({i for c in cards for i in c["sets"].get(kind, {}).get("cases", {})})
        for case_id in ids:
            rows.append([f"{kind}/{case_id}"] + [_cell(c["sets"][kind]["cases"][case_id]) if case_id in c["sets"].get(kind, {}).get("cases", {}) else "-" for c in cards])
        totals = []
        for c in cards:
            block = c["sets"].get(kind)
            if block is None:
                totals.append("-")
                continue
            t = scorecard.tally(block["cases"])
            points = f", judged {t['yes']}/{t['points']}" if t["points"] else ""
            totals.append(f"{t['pass']}/{t['runs']}{points}, errored {block['errored']}")
        rows.append([f"{kind} total"] + totals)
    rows.append(["cost"] + [f"${c['cost']['usd']:.2f}, {c['cost']['calls']['vizzy']} calls, {c['cost']['calls']['retried']} retried" for c in cards])
    head = ["case"] + labels
    widths = [max(len(r[i]) for r in [head] + rows) for i in range(len(head))]
    lines = ["  ".join(cell.ljust(widths[i]) for i, cell in enumerate(r)).rstrip() for r in [head] + rows]
    lines.insert(1, "  ".join("-" * w for w in widths))
    return "\n".join(lines)
