"""What a run costs: prices from the wrapper, tokens from each model reply, and the cap.

The one price table is src/lib/plans/modelPrices.ts. The wrapper (scripts/eval-vizzy.ts) reads it
at the prices in force on the day and passes them here as JSON, so no price lives in Python:

    {"<model>": {"input": usd, "output": usd, "cached": usd}}   per 1M tokens

Input here is the prompt less its cached part, cached is priced on its own, and thinking counts
as output, as Google bills it.

The cap: before a case run starts, its estimate is set aside. A case run that would take the
spend and what is set aside past the cap is not started, and the run says where it stopped.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from typing import Any, Dict, Mapping, Optional

_MODEL = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$")


class PriceError(ValueError):
    pass


def parse_prices(text: str) -> Dict[str, Dict[str, float]]:
    try:
        raw = json.loads(text)
    except ValueError as err:
        raise PriceError(f"--prices is JSON: {err}") from err
    if not isinstance(raw, dict) or not raw:
        raise PriceError("--prices names at least one model")
    out: Dict[str, Dict[str, float]] = {}
    for model, p in raw.items():
        if not _MODEL.fullmatch(str(model)) or not isinstance(p, dict):
            raise PriceError(f"--prices: {model!r} is not a model with its prices")
        row = {}
        for side in ("input", "output", "cached"):
            v = p.get(side)
            if isinstance(v, bool) or not isinstance(v, (int, float)) or v < 0:
                raise PriceError(f"--prices: {model} {side} is a price per 1M tokens")
            row[side] = float(v)
        out[model] = row
    return out


def usd(prices: Mapping[str, Mapping[str, float]], model: str, tokens: Mapping[str, int]) -> float:
    p = prices.get(model)
    if p is None:
        raise PriceError(f"no price for {model}: the wrapper passes one for each model the run calls")
    return (tokens.get("input", 0) * p["input"] + tokens.get("cached", 0) * p["cached"] + tokens.get("output", 0) * p["output"]) / 1e6


@dataclass
class Tokens:
    input: int = 0
    cached: int = 0
    output: int = 0
    calls: int = 0

    def add_usage(self, usage: Any) -> None:
        """One model reply's usage_metadata."""
        self.calls += 1
        if usage is None:
            return
        prompt = getattr(usage, "prompt_token_count", None) or 0
        cached = getattr(usage, "cached_content_token_count", None) or 0
        self.input += max(prompt - cached, 0)
        self.cached += cached
        self.output += (getattr(usage, "candidates_token_count", None) or 0) + (getattr(usage, "thoughts_token_count", None) or 0)

    def add(self, other: "Tokens") -> None:
        self.input += other.input
        self.cached += other.cached
        self.output += other.output
        self.calls += other.calls

    def as_dict(self) -> Dict[str, int]:
        return {"input": self.input, "cached": self.cached, "output": self.output}


def case_estimate(
    estimate: Mapping[str, Mapping[str, int]],
    prices: Mapping[str, Mapping[str, float]],
    model: str,
    judge_model: Optional[str],
    turns: int,
    samples: int,
) -> float:
    """One case run's estimate: each turn's Vizzy calls, and each judge sample of each turn."""
    total = turns * usd(prices, model, estimate["turn"])
    if judge_model:
        total += turns * samples * usd(prices, judge_model, estimate["judge_call"])
    return total


@dataclass
class Budget:
    cap: float
    spent: float = 0.0
    held: Dict[str, float] = field(default_factory=dict)
    stopped_at: Optional[str] = None

    def hold(self, key: str, estimate: float) -> bool:
        """Set aside a case run's estimate, or say no when it would pass the cap."""
        if self.stopped_at is not None:
            return False
        if self.spent + sum(self.held.values()) + estimate > self.cap:
            self.stopped_at = key
            return False
        self.held[key] = estimate
        return True

    def settle(self, key: str, actual: float) -> None:
        self.held.pop(key, None)
        self.spent += actual
