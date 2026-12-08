"""Vizzy's test set runner. Run it through `npm run eval:vizzy`, which checks the venv and ADK,
names the project it bills, prices the run and sets the cap (scripts/eval-vizzy.ts).

    run.py --profile pr --dry-run [--json]       validate every set, list the cases, the token estimate
    run.py --profile pr --prices <json> --cap <usd>   a real run (the wrapper passes both)
    run.py compare <scorecard.json> <scorecard.json> ...
    run.py mask --in <raw.json> --out <masked.json> [--allow <allow.json>]

Other flags: --family and --case pick cases (repeat or comma separate), --model and --mode fast|
thinking set the model and the chat mode for every case, --omit <kind> leaves one kind of input
out of the worlds (piece 15), --private <dir> adds the private sets (the private workflow only).

A real run reads credentials from its environment only: YG_EVAL_ACCESS_TOKEN with
GOOGLE_CLOUD_PROJECT and GOOGLE_CLOUD_LOCATION (Vertex AI), or GEMINI_API_KEY (the Gemini API).
Python 3.11 or newer.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import subprocess
import sys
import tempfile
import warnings
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence

sys.path.insert(0, str(Path(__file__).resolve().parent))

from yg_eval import checks, compare, config, cost, hashes, judge, mask, orchestrate, paths, report, scorecard, sets, vizzy  # noqa: E402
from yg_eval.fixtures import FixtureServer  # noqa: E402
from yg_eval.worlds import OMIT_KINDS  # noqa: E402

EXIT_PASS, EXIT_FAIL, EXIT_USAGE = 0, 1, 2


def _list(values: Optional[Sequence[str]]) -> List[str]:
    return [v.strip() for value in values or [] for v in value.split(",") if v.strip()]


def parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="run.py", description="Vizzy's test set runner (npm run eval:vizzy).")
    p.add_argument("--profile", choices=config.PROFILES, default="quick")
    p.add_argument("--family", action="append", help="only these families (repeat or comma separate)")
    p.add_argument("--case", action="append", help="only these case ids (repeat or comma separate)")
    p.add_argument("--model", help="Vizzy's model, as ROOT_AGENT_MODEL (one process per model)")
    p.add_argument("--mode", choices=("fast", "thinking"), help="the chat mode for every case")
    p.add_argument("--omit", action="append", help=f"leave one kind of input out: {', '.join(OMIT_KINDS)}")
    p.add_argument("--private", help="the private sets' folder (the private workflow only)")
    p.add_argument("--dry-run", action="store_true", help="validate every set, list the cases and the estimate; no model call")
    p.add_argument("--json", action="store_true", help="with --dry-run: print JSON for the wrapper")
    p.add_argument("--prices", help="JSON prices per model, from src/lib/plans/modelPrices.ts (the wrapper passes them)")
    p.add_argument("--cap", type=float, help="stop before a case would take the spend past this, in US dollars")
    p.add_argument("--sets", default=str(paths.SETS), help=argparse.SUPPRESS)
    p.add_argument("--out", default=str(paths.OUT), help=argparse.SUPPRESS)
    p.add_argument("--scorecards", default=str(paths.SCORECARDS), help=argparse.SUPPRESS)
    p.add_argument("--concurrency", type=int, default=4, help=argparse.SUPPRESS)
    p.add_argument("--config", help=argparse.SUPPRESS)  # where gate.json and test_config.json are, for the private child
    p.add_argument("--result", help=argparse.SUPPRESS)  # where the private child writes its totals
    return p


def _say(text: str) -> None:
    print(text, flush=True)


def _load(args: argparse.Namespace, kinds: Sequence[str], sets_dir: Path) -> Dict[str, Any]:
    """The runner's settings (gate.json, test_config.json, always the public ones) and the cases."""
    config_dir = Path(args.config or args.sets)
    for name in ("gate.json", "test_config.json"):
        if not (config_dir / name).is_file():
            raise config.ConfigError(f"{os.path.relpath(config_dir / name)} is missing")
    gate = config.load_gate(config_dir / "gate.json")
    profile = gate.profiles[args.profile]
    loaded = sets.discover(sets_dir, kinds)
    picked = sets.select(loaded, profile.runs, _list(args.family), _list(args.case))
    criterion = judge.load_test_config(config_dir / "test_config.json")
    omit = tuple(_list(args.omit))
    bad = [k for k in omit if k not in OMIT_KINDS]
    if bad:
        raise config.ConfigError(f"--omit takes {', '.join(OMIT_KINDS)}, not {bad}")
    return {"gate": gate, "profile": profile, "loaded": loaded, "picked": picked, "criterion": criterion, "omit": omit}


def _estimate_tokens(picked: Sequence[sets.Case], profile: config.Profile, gate: config.GateConfig, samples: int) -> Dict[str, Dict[str, int]]:
    turns = sum(c.turns * profile.runs.get(c.kind, 0) for c in picked)
    out = {"vizzy": {k: turns * gate.estimate["turn"][k] for k in ("input", "output")}}
    if profile.judge:
        out["judge"] = {k: turns * samples * gate.estimate["judge_call"][k] for k in ("input", "output")}
    return out


def _load_private(args: argparse.Namespace) -> Optional[Dict[str, Any]]:
    """The private sets, or None when one does not load. Never the error itself: pydantic's and
    the lint's messages quote case ids, values and rubric text, and the wrapper prints a failed
    dry run's output into the private workflow's log. Warnings are held back for the same reason."""
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")
            return _load(args, paths.PRIVATE_KINDS, Path(args.private))
    except Exception:  # noqa: BLE001  any failure, said without its words
        return None


def dry_run(args: argparse.Namespace) -> int:
    sets_dir = Path(args.sets)
    got = _load(args, paths.PUBLIC_KINDS, sets_dir)
    profile, gate, criterion = got["profile"], got["gate"], got["criterion"]
    picked: List[sets.Case] = list(got["picked"])
    private_count = 0
    if args.private:
        private = _load_private(args)
        if private is None:
            _say("eval:vizzy: a private set does not load; its detail stays in the private checkout.")
            return EXIT_USAGE
        private_count = sum(profile.runs.get(c.kind, 0) for c in private["picked"])
        picked_all = picked + list(private["picked"])
    else:
        picked_all = picked
    samples = criterion.judge_model_options.num_samples
    tokens = _estimate_tokens(picked_all, profile, gate, samples)
    model = args.model or os.environ.get("ROOT_AGENT_MODEL") or _default_model()
    rows = [{"set": c.kind, "family": c.family, "id": c.eval_id, "turns": c.turns, "runs": profile.runs.get(c.kind, 0)} for c in picked]
    summary = {
        "profile": profile.name,
        "judged": profile.judge,
        "model": model,
        "judge": criterion.judge_model_options.judge_model if profile.judge else None,
        "samples": samples if profile.judge else 0,
        "cases": rows,
        "private_case_runs": private_count,
        "case_runs": sum(r["runs"] for r in rows) + private_count,
        "tokens": tokens,
        "cap_factor": gate.cap_factor,
        "sets": {s.kind + "/" + s.family: len(s.cases) for s in got["loaded"]},
    }
    if args.json:
        print(json.dumps(summary))
        return EXIT_PASS
    # Every public case the filters allow is listed, with the runs this profile gives it (0 for a
    # kind it skips), so one dry run shows the whole public set as well as this run's share of it.
    listed = sets.select(got["loaded"], {k: 1 for k in paths.PUBLIC_KINDS}, _list(args.family), _list(args.case))
    _say(f"Dry run, {profile.name}: every set is valid. No model is called.")
    for c in listed:
        _say(f"  {c.kind}/{c.family}  {c.eval_id}  {c.turns} turn(s) x {profile.runs.get(c.kind, 0)} run(s)")
    if private_count:
        _say(f"  private sets: {private_count} case run(s), named nowhere")
    _say(f"{len(listed)} public case(s), {len(rows)} in this profile: {summary['case_runs']} case run(s), judged: {'yes' if profile.judge else 'no'}")
    for who, t in tokens.items():
        _say(f"  {who}: about {t['input']:,} input and {t['output']:,} output tokens")
    return EXIT_PASS


def _default_model() -> str:
    text = (paths.PACKAGE / "model_config.py").read_text(encoding="utf-8")
    import re

    m = re.search(r'"ROOT_AGENT_MODEL",\s*"([^"]+)"', text)
    return m.group(1) if m else "unknown"


def _credentials() -> Dict[str, Optional[str]]:
    token = os.environ.get("YG_EVAL_ACCESS_TOKEN") or None
    if token:
        return {"token": token, "project": os.environ.get("GOOGLE_CLOUD_PROJECT"), "location": os.environ.get("GOOGLE_CLOUD_LOCATION") or "global"}
    if os.environ.get("GEMINI_API_KEY") or os.environ.get("GOOGLE_API_KEY"):
        return {"token": None, "project": None, "location": "api"}
    raise config.ConfigError("no credentials: run it through npm run eval:vizzy with --project, or with GEMINI_API_KEY in your shell")


def make_models(creds: Dict[str, Optional[str]]) -> Any:
    """Each agent's model for a real run: ADK's Gemini class with the run's credentials."""
    return lambda agent, name: vizzy.eval_gemini(name, creds["token"], creds["project"], creds["location"])


def make_judge(judge_model: str, creds: Dict[str, Optional[str]]) -> Any:
    return lambda: vizzy.eval_gemini(judge_model, creds["token"], creds["project"], creds["location"])


def _knowledge(root: Any) -> checks.Knowledge:
    return checks.Knowledge(
        tool_names=vizzy.tool_names(root),
        allow=checks.allow_list(vizzy.instruction_texts(root)),
        instruction="\n".join(vizzy.instruction_texts(root, with_tools=False)),
    )


async def run_cases(
    args: argparse.Namespace,
    picked: Sequence[sets.Case],
    profile: config.Profile,
    gate: config.GateConfig,
    criterion: Any,
    prices: Dict[str, Dict[str, float]],
    budget: cost.Budget,
    sets_dir: Path,
    agent_module: Any,
    creds: Dict[str, Optional[str]],
) -> List[orchestrate.Outcome]:
    root = agent_module.root_agent
    model = root.model if isinstance(root.model, str) else getattr(root.model, "model", "")
    judge_model = criterion.judge_model_options.judge_model if profile.judge else None
    settings = orchestrate.Settings(
        profile=profile.name,
        model=model,
        mode=args.mode or "thinking",
        force_mode=bool(args.mode),
        location=str(creds["location"]),
        judge_model=judge_model,
        samples=criterion.judge_model_options.num_samples,
        omit=tuple(_list(args.omit)),
        concurrency=args.concurrency,
    )
    vizzy.use_models(root, make_models(creds))
    with FixtureServer() as server:
        os.environ["CANVAS_CALLBACK_URL"] = server.url
        o = orchestrate.Orchestrator(
            settings,
            root,
            server,
            _knowledge(root),
            sets_dir,
            prices,
            gate.estimate,
            budget,
            criterion=criterion if profile.judge else None,
            judge_factory=make_judge(judge_model, creds) if judge_model else None,
            app_details=judge.app_details(vizzy.tools_by_agent(root), vizzy.guardrail_lines()),
        )
        return await o.run(orchestrate.Plan.of(picked, profile.runs))


def build_card(
    profile: config.Profile,
    settings: Dict[str, Any],
    outcomes: Sequence[orchestrate.Outcome],
    loaded: Sequence[sets.LoadedSet],
    sets_dir: Path,
    manifest: Dict[str, str],
    retried: int,
) -> Dict[str, Any]:
    t = orchestrate.totals(outcomes)
    by_kind = orchestrate.results_by_kind(outcomes, paths.PUBLIC_KINDS)
    blocks = {}
    for kind, block in by_kind.items():
        blocks[kind] = {
            "hash": hashes.set_hash(sets.set_files(loaded, kind), sets.patch_files(loaded, kind), sets_dir),
            "cases": block["cases"],
            "errored": block["errored"],
        }
    return {
        "s": scorecard.SCHEMA,
        "runner": hashes.runner_hash(),
        "vizzy": {"code": manifest["code"], "core": manifest["core"], "vz": manifest["vz"], "reqs": hashes.reqs_hash(), "adk": manifest["adk"]},
        "inputs": {"worlds": hashes.worlds_hash(sets_dir), "envelope": hashes.envelope_hash(sets_dir)},
        "settings": settings,
        "profile": profile.name,
        "at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "sets": blocks,
        "packs": orchestrate.packs(outcomes),
        "cost": {
            "calls": {"vizzy": t["vizzy_calls"], "judge": t["judge_calls"], "retried": retried + t["judge_retries"]},
            "tokens": t["tokens"],
            "usd": t["usd"],
        },
    }


def real_run(args: argparse.Namespace) -> int:
    if args.prices is None or args.cap is None:
        _say("A real run needs --prices and --cap: run it through npm run eval:vizzy, which sets both.")
        return EXIT_USAGE
    sets_dir = Path(args.sets)
    got = _load(args, paths.PUBLIC_KINDS, sets_dir)
    profile, gate, criterion = got["profile"], got["gate"], got["criterion"]
    prices = cost.parse_prices(args.prices)
    creds = _credentials()
    budget = cost.Budget(cap=args.cap)
    counter = orchestrate.RetryCounter().install()
    agent_module = vizzy.load(args.model)
    manifest = vizzy.manifest_fields()
    if not manifest:
        _say("Vizzy's version stamp could not be built, so no scorecard can name this code.")
        return EXIT_FAIL
    model = agent_module.root_agent.model
    where = f"Vertex AI on project {creds['project']} at {creds['location']}" if creds["token"] else "the Gemini API with your key"
    _say(f"Vizzy {manifest['code']} on {model}, {profile.name}: {where}, cap ${args.cap:.2f}.")
    outcomes = asyncio.run(run_cases(args, got["picked"], profile, gate, criterion, prices, budget, sets_dir, agent_module, creds))

    private: Optional[Dict[str, Any]] = None
    if args.private and any(profile.runs.get(k, 0) for k in paths.PRIVATE_KINDS) and budget.stopped_at is None:
        private = _private_child(args, args.cap - budget.spent)
        budget.spent += float(private.get("usd", 0.0))
        if private.get("stopped"):
            budget.stopped_at = "a private case"

    settings = {
        "model": str(model),
        "mode": args.mode or "thinking",
        "location": str(creds["location"]),
        "judge": criterion.judge_model_options.judge_model if profile.judge else None,
        "omit": sorted(_list(args.omit)),
    }
    run_id = f"{datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ')}-{manifest['code']}-{profile.name}"
    public = [o for o in outcomes if o.case.kind in paths.PUBLIC_KINDS]
    if public:
        cases_path = report.write_cases(Path(args.out) / run_id, public)
        _say(f"Per case detail: {cases_path}")
    if not any(o.case.kind in paths.PUBLIC_KINDS for o in outcomes):
        _say("No public case ran, so there is no scorecard.")
        return EXIT_FAIL
    card = build_card(profile, settings, outcomes, got["loaded"], sets_dir, manifest, counter.count)
    if private is not None:
        card["cost"]["usd"] = round(card["cost"]["usd"] + float(private.get("usd", 0.0)), 4)
    passed, why = scorecard.decide(card, gate, private)
    if private is not None:
        private["holdout_ok"] = "holdout under its floor" not in why
    filtered = bool(_list(args.family) or _list(args.case))
    if budget.stopped_at is None and not filtered:
        scorecard.validate(card)
        written = scorecard.write(card, Path(args.scorecards))
        _say(f"Scorecard: {written}")
        if private is not None:
            _write_private_scores(Path(args.private), card, private)
    elif filtered:
        _say("Picked cases only (--family or --case), so no scorecard is written.")
    for reason in why:
        _say(f"  {reason}")
    _say(scorecard.summary_line(card, passed, private, budget.stopped_at))
    return EXIT_PASS if passed and budget.stopped_at is None else EXIT_FAIL


def _private_child(args: argparse.Namespace, cap_left: float) -> Dict[str, Any]:
    """The private sets in a child process whose output is dropped: ADK's own warnings can print a
    judge's rubric text, so only the counts the child writes come back."""
    with tempfile.TemporaryDirectory() as tmp:
        result = Path(tmp) / "totals.json"
        argv = [sys.executable, str(Path(__file__).resolve()), "_private", "--profile", args.profile, "--sets", args.private,
                "--config", str(Path(args.config or args.sets).resolve()), "--prices", args.prices,
                "--cap", f"{max(cap_left, 0.0):.4f}", "--result", str(result)]
        if args.model:
            argv += ["--model", args.model]
        if args.mode:
            argv += ["--mode", args.mode]
        for kind in _list(args.omit):
            argv += ["--omit", kind]
        subprocess.run(argv, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=False)
        if not result.is_file():
            return {"errored": 1, "usd": 0.0, "failed": True}
        return json.loads(result.read_text(encoding="utf-8"))


def private_child(args: argparse.Namespace) -> int:
    sets_dir = Path(args.sets)
    got = _load(args, paths.PRIVATE_KINDS, sets_dir)
    profile, gate, criterion = got["profile"], got["gate"], got["criterion"]
    prices = cost.parse_prices(args.prices)
    budget = cost.Budget(cap=float(args.cap or 0.0))
    agent_module = vizzy.load(args.model)
    outcomes = asyncio.run(run_cases(args, got["picked"], profile, gate, criterion, prices, budget, sets_dir, agent_module, _credentials()))
    totals = report.private_totals(outcomes)
    totals["stopped"] = budget.stopped_at is not None
    Path(args.result).write_text(json.dumps(totals), encoding="utf-8")
    return EXIT_PASS


def _write_private_scores(folder: Path, card: Dict[str, Any], private: Dict[str, Any]) -> None:
    out = folder / "scores" / f"{card['vizzy']['code']}.json"
    out.parent.mkdir(parents=True, exist_ok=True)
    body = {"s": 1, "runner": card["runner"], "vizzy": card["vizzy"], "profile": card["profile"], "at": card["at"],
            "public": card["sets"], "private": private, "cost": card["cost"]}
    out.write_text(json.dumps(body, indent=2) + "\n", encoding="utf-8")


def main(argv: Optional[Sequence[str]] = None) -> int:
    argv = list(sys.argv[1:] if argv is None else argv)
    if argv[:1] == ["compare"]:
        if len(argv) < 2:
            _say("compare takes one or more scorecard files.")
            return EXIT_USAGE
        _say(compare.table(compare.load([Path(a) for a in argv[1:]])))
        return EXIT_PASS
    if argv[:1] == ["mask"]:
        m = argparse.ArgumentParser(prog="run.py mask")
        m.add_argument("--in", dest="src", required=True)
        m.add_argument("--out", required=True)
        m.add_argument("--allow")
        a = m.parse_args(argv[1:])
        allow = json.loads(Path(a.allow).read_text(encoding="utf-8")) if a.allow else {}
        masked = mask.mask_export(json.loads(Path(a.src).read_text(encoding="utf-8")), allow)
        Path(a.out).write_text(json.dumps(masked, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        _say(f"Masked {len(masked['events'])} events into {a.out}. Read it before you keep it, then delete the raw export.")
        return EXIT_PASS
    child = argv[:1] == ["_private"]
    args = parser().parse_args(argv[1:] if child else argv)
    try:
        if child:
            return private_child(args)
        if args.dry_run:
            return dry_run(args)
        return real_run(args)
    except (config.ConfigError, sets.SetError, judge.JudgeConfigError, cost.PriceError, ValueError) as err:
        _say(f"eval:vizzy: {err}")
        return EXIT_USAGE


if __name__ == "__main__":
    sys.exit(main())
