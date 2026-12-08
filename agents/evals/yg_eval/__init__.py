"""yg_eval: the runner for Vizzy's test set (agents/evals/run.py, called by npm run eval:vizzy).

Four seams, so later pieces can reuse them:
- the target: Vizzy in this process, on ADK's Runner with in-memory services (driver.py);
- the world: what each app route answers for a made-up brand (worlds.py, served by fixtures.py);
- the sets: ADK EvalSet files with our own `YG_` code checks (sets.py, checks.py);
- the scorecard: closed JSON, one per Vizzy version and setting (scorecard.py).

The data boundary is part of the world seam: a world here is made-up fixture data. A world read
from a real brand is a different thing. It would be read through forTenant with a server-made
context in the brand's region, run on a model endpoint in the brand's own region and project,
asked for each run, and scored only into the private repo, never into the public scorecards.

Nothing in this package calls a model by itself: the driver takes the model it is given, and the
tests give it scripted ones. Python 3.11 or newer, with ADK 2.2.0 (agents/root_agent/requirements.txt).
"""
