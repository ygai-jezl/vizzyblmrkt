# Scorecards

What `npm run eval:vizzy` scored, one file per Vizzy version and setting, on the public sets only:

```
<code>/<profile>.<model>.<mode>.json                 for example b7e402/pr.gemini-3.8-flash.thinking.json
<code>/<profile>.<model>.<mode>.omit-<kinds>.json    a run that left a kind of input out (--omit)
```

- `<code>` is Vizzy's code hash: every shipped `.py` file in `agents/root_agent` but `tests/`
  (`agents/root_agent/harness/version.py`). Each reply Vizzy stamps carries the same `code`, so a
  stamp finds its scores here.
- The runner writes one only for a whole run of a profile: never with `--family` or `--case`, and
  never when the run stopped at its cap. A later run of the same profile and setting replaces it.
- Train and safety only. The sealed holdout's scores never come here.
- The shape is closed JSON, described in [../README.md](../README.md#the-scorecard). It lists each
  case's result per run and never a pass flag.

## Which pull requests carry one

The "Vizzy test set gate" job runs `agents/evals/gate.py` as the base commit holds it and looks in
`<the head's code>/` here:

- **A change to what Vizzy is or reads** (a shipped `.py` file in `agents/root_agent`, its
  `requirements.txt`, a world or the envelope) needs a `pr` scorecard made with dev's runner. Rebase
  onto `dev` first, then run `npm run eval:vizzy -- --profile pr --project <dev project id>` and
  commit what it writes. A rebase that changes Vizzy needs a new run.
- **A change to the runner or the sets** needs a `pr` scorecard made with the branch's own runner on
  its own code. It starts a new baseline.
- **Both in one pull request** fails: split it into a runner PR and a Vizzy PR.

The gate checks that the scorecard names the head's code, `requirements.txt` and the ADK it pins,
worlds, envelope and set files, the default model in `agents/root_agent/model_config.py` and no inputs left out, then
recomputes pass from its results and the base's `vizzy/gate.json`.

## Never by hand

A scorecard is the record of a run. The gate can tell that one names this exact code, these
inputs and dev's runner, but not that the run happened, so a maintainer runs a contributor's `pr`
profile again after reading the diff and compares the two.
