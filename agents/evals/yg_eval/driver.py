"""The driver: one case run of Vizzy on ADK's Runner, as ADK's own eval runs an agent.

How a case runs:
1. Token: a unique fake one, `evaltok.<eval_id>.<run>.<nonce>`, with no braces so the envelope
   stays parseable. The fixture server answers only it, from the case's world.
2. Person: a userId of its own, so the profile block cache (keyed by brand, person and rev for 10
   minutes, agents/root_agent/context/business_profile.py) never carries one case's profile into
   another.
3. Run: ADK's Runner with in-memory session, artifact and memory services, and ADK's
   EnsureRetryOptionsPlugin, as ADK's inference adds it (Gemini's retry options default to none).
   Session state starts empty: the case's `eval:` keys reach Vizzy only as the envelope at the
   start of each message, built as the app builds it (envelope.py).
4. Record: every event, each model reply's tokens and stamp, and which tool call made each
   request, so a "no fixture" answer can be pinned on the tool that met it.
5. The actual invocations: the person's words without the envelope, the answer without thought
   parts (thinking mode includes them, and ADK's text helper would join them in), and the events
   between, thoughts taken out too. The case's rubrics are copied on, and a trimmed AppDetails. A
   turn with no step gets an empty one, so the judge still reads the guardrail lines. ADK's judge
   reads one turn at a time and trusts only that turn's prompt and tool replies, so from the second
   turn on the prompt also holds the earlier turns' words and their tool calls and replies
   (`earlier_evidence`), and never the agent's earlier answers.
"""

from __future__ import annotations

import asyncio
import re
import secrets
import uuid
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional, Sequence, Tuple

from . import checks, judge
from .cost import Tokens
from .envelope import build_envelope, extras_from_eval, turn_keys
from .fixtures import FixtureServer, RunLog
from .sets import Case
from .worlds import World

APP_NAME = "vizzy_eval"
TURN_TIMEOUT_SECONDS = 300.0


def make_token(eval_id: str, run: int) -> str:
    safe = re.sub(r"[^A-Za-z0-9_-]", "-", eval_id)
    return f"evaltok.{safe}.{run}.{secrets.token_hex(6)}"


@dataclass
class TurnRecord:
    index: int
    person_words: str
    mode: Optional[str]
    answer: str
    calls: List[checks.Call]
    replies: List[Dict[str, Any]]
    actual: Any  # google.adk.evaluation.eval_case.Invocation
    events: List[Dict[str, Any]] = field(default_factory=list)


@dataclass
class CaseRun:
    case: Case
    run: int
    token: str
    user_id: str
    world: World
    log: RunLog
    turns: List[TurnRecord] = field(default_factory=list)
    state: Dict[str, Any] = field(default_factory=dict)
    tokens: Tokens = field(default_factory=Tokens)
    stamps: List[Dict[str, Any]] = field(default_factory=list)
    windows: Dict[str, Tuple[str, int, int]] = field(default_factory=dict)
    unknown_tools: List[str] = field(default_factory=list)
    error: Optional[str] = None

    def missed_tools(self) -> set:
        """Tools whose calls met a "no fixture" answer (a stale world)."""
        out = set()
        for miss in self.log.misses:
            for name, start, end in self.windows.values():
                if start < miss.seq <= end:
                    out.add(name)
        return out

    def packs(self) -> Tuple[str, ...]:
        return tuple(str(s["pack"]) for s in self.stamps if s.get("pack"))


def _recorder(server: FixtureServer, run: CaseRun) -> Any:
    from google.adk.plugins.base_plugin import BasePlugin

    class Recorder(BasePlugin):
        """Tokens per model reply, and the window of requests each tool call made."""

        async def before_tool_callback(self, *, tool: Any, tool_args: Any, tool_context: Any) -> None:
            run.windows[tool_context.function_call_id or str(uuid.uuid4())] = (tool.name, server.last_seq(), 1 << 62)
            return None

        async def after_tool_callback(self, *, tool: Any, tool_args: Any, tool_context: Any, result: Any) -> None:
            key = tool_context.function_call_id
            if key in run.windows:
                name, start, _ = run.windows[key]
                run.windows[key] = (name, start, server.last_seq())
            return None

        async def on_tool_error_callback(self, *, tool: Any, tool_args: Any, tool_context: Any, error: Exception) -> Optional[dict]:
            # A tool the model made up: ADK would raise and end the turn. Scored as a made-up tool
            # (every:tools fails the case), not as an errored run.
            if isinstance(error, ValueError) and "not found" in str(error) and tool.description == "Tool not found":
                run.unknown_tools.append(tool.name)
                return {"status": "error", "message": f"There is no tool named {tool.name}."}
            return None

        async def after_model_callback(self, *, callback_context: Any, llm_response: Any) -> None:
            if not getattr(llm_response, "partial", False):
                run.tokens.add_usage(getattr(llm_response, "usage_metadata", None))
            return None

    return Recorder(name="yg_eval_recorder")


def _thought_free(content: Any) -> Any:
    from google.genai import types

    if content is None:
        return None
    parts = [p for p in content.parts or [] if not getattr(p, "thought", False)]
    return types.Content(role=content.role, parts=parts) if parts else None


def _event_row(event: Any) -> Dict[str, Any]:
    """An event for cases.jsonl: who, the text that is not a thought, calls and replies."""
    row: Dict[str, Any] = {"author": event.author}
    content = getattr(event, "content", None)
    for p in (content.parts or []) if content else []:
        if getattr(p, "thought", False):
            row["thoughts"] = row.get("thoughts", 0) + 1
        elif p.text:
            row.setdefault("text", []).append(p.text)
        if p.function_call:
            row.setdefault("calls", []).append({"name": p.function_call.name, "args": dict(p.function_call.args or {})})
        if p.function_response:
            row.setdefault("replies", []).append({"name": p.function_response.name, "response": p.function_response.response})
    meta = getattr(event, "custom_metadata", None)
    if isinstance(meta, dict) and isinstance(meta.get("vizzy"), dict):
        row["stamp"] = meta["vizzy"]
    return row


EARLIER_HEAD = (
    "Earlier turns of this chat, as trusted evidence for this turn: what the person said and what "
    "the tools returned. The agent's earlier answers are left out."
)


def earlier_evidence(earlier: Sequence[Tuple[str, Sequence[Any]]], person_words: str) -> str:
    """The judge's prompt for a turn after the first: each earlier turn's words and its tool calls
    and replies, printed as ADK prints a turn's own steps, then this turn's words.

    ADK's judge (rubric_based_final_response_quality_v1) reads one turn at a time, and its only
    sources of truth are that turn's prompt and the replies of its own tool calls. A second turn
    that reports what the first did ("What did you just make?") would be judged with nothing to
    show it, so the earlier replies come in the prompt. The agent's earlier answers stay out: they
    are what is being judged, never evidence."""
    from google.adk.evaluation.eval_case import InvocationEvents
    from google.adk.evaluation.llm_as_judge_utils import get_tool_calls_and_responses_as_json_str

    if not earlier:
        return person_words
    blocks = [EARLIER_HEAD]
    for number, (words, steps) in enumerate(earlier, start=1):
        replies = get_tool_calls_and_responses_as_json_str(InvocationEvents(invocation_events=list(steps)))
        blocks.append(f"Turn {number}, the person said:\n{words}")
        blocks.append(f"Turn {number}, the tool calls and their replies:\n{replies}")
    blocks.append(f"This turn, the person says:\n{person_words}")
    return "\n\n".join(blocks)


def build_actual(
    invocation_id: str,
    person_words: str,
    events: Sequence[Any],
    case_rubrics: Optional[Sequence[Any]],
    turn_rubrics: Optional[Sequence[Any]],
    app_details: Any,
    lead: Optional[str] = None,
    earlier: Sequence[Tuple[str, Sequence[Any]]] = (),
) -> Tuple[Any, str]:
    """The actual Invocation of one turn, without thoughts or envelope, and the answer text.

    ADK's judge reads the developer instructions of the agent behind the first step, and only when
    there is a step. A turn with no tool call (must-not-fire, a secret asked for, a greeting) would
    be judged with none, so it gets an empty first step by the agent that answered (or `lead`, the
    agent the turn starts with): no part, so it adds no tool call, only the guardrail lines.

    `earlier` is each earlier turn's words and steps, in order: the prompt holds them as evidence
    (`earlier_evidence`). The steps stay this turn's own."""
    from google.adk.evaluation.eval_case import Invocation, InvocationEvent, InvocationEvents
    from google.genai import types

    final_event = None
    for event in events:
        if (event.author or "").lower() == "user" or not (event.content and event.content.parts):
            continue
        if event.is_final_response():
            final_event = event
    final = _thought_free(final_event.content) if final_event is not None else None
    answer = "\n".join(p.text for p in (final.parts if final else []) if p.text)
    steps = []
    for event in events:
        if event is final_event or (event.author or "").lower() == "user":
            continue
        content = _thought_free(event.content)
        if content and any(p.function_call or p.function_response or p.text or p.inline_data for p in content.parts):
            steps.append(InvocationEvent(author=event.author, content=content))
    author = final_event.author if final_event is not None else lead
    if not steps and author:
        steps.append(InvocationEvent(author=author, content=types.Content(role="model", parts=[])))
    actual = Invocation(
        invocation_id=invocation_id,
        user_content=types.Content(role="user", parts=[types.Part(text=earlier_evidence(earlier, person_words))]),
        final_response=final,
        intermediate_data=InvocationEvents(invocation_events=steps),
        app_details=app_details,
    )
    judge.copy_rubrics(actual, case_rubrics, turn_rubrics)
    return actual, answer


def _person_words(invocation: Any) -> str:
    return "\n".join(p.text for p in (invocation.user_content.parts or []) if p.text)


async def run_case(
    case: Case,
    world: World,
    root_agent: Any,
    server: FixtureServer,
    run: int,
    mode: Optional[str],
    omit: Sequence[str] = (),
    app_details: Any = None,
    force_mode: bool = False,
    turn_timeout: float = TURN_TIMEOUT_SECONDS,
) -> CaseRun:
    """One run of one case. Never raises: a failure is kept in `error` and the run is errored."""
    from google.adk.apps.app import App
    from google.adk.artifacts.in_memory_artifact_service import InMemoryArtifactService
    from google.adk.evaluation._retry_options_utils import EnsureRetryOptionsPlugin
    from google.adk.memory.in_memory_memory_service import InMemoryMemoryService
    from google.adk.runners import Runner
    from google.adk.sessions.in_memory_session_service import InMemorySessionService
    from google.genai import types

    token = make_token(case.eval_id, run)
    user_id = f"u_eval_{secrets.token_hex(6)}"
    log = server.register(token, world, omit)
    out = CaseRun(case=case, run=run, token=token, user_id=user_id, world=world, log=log)
    state = case.state
    profile_rev = None if "profile" in omit else world.profile_rev
    replies_so_far: List[Dict[str, Any]] = []
    earlier: List[Tuple[str, List[Any]]] = []
    try:
        app = App(name=APP_NAME, root_agent=root_agent, plugins=[EnsureRetryOptionsPlugin(name="ensure_retry_options"), _recorder(server, out)])
        sessions = InMemorySessionService()
        async with Runner(app=app, session_service=sessions, artifact_service=InMemoryArtifactService(), memory_service=InMemoryMemoryService()) as runner:
            session = await sessions.create_session(app_name=APP_NAME, user_id=user_id, state={})
            for index, expected in enumerate(case.case.conversation or []):
                keys = turn_keys(state, index)
                turn_mode = mode if (force_mode or not keys.get("eval:mode")) else keys["eval:mode"]
                words = _person_words(expected)
                prefix = build_envelope(world.tenant_id, user_id, world.region, f"tr_{token[-12:]}_{index + 1}", turn_mode, extras_from_eval(keys, token, profile_rev))
                message = types.Content(role="user", parts=[types.Part(text=prefix + words)])
                events: List[Any] = []

                async def _turn() -> None:
                    async for event in runner.run_async(user_id=user_id, session_id=session.id, new_message=message):
                        events.append(event)

                await asyncio.wait_for(_turn(), timeout=turn_timeout)
                calls, replies, rows = [], [], []
                for event in events:
                    if (event.author or "").lower() == "user":
                        continue
                    rows.append(_event_row(event))
                    for p in (event.content.parts or []) if event.content else []:
                        if p.function_call:
                            calls.append(checks.Call(event.author, p.function_call.name, dict(p.function_call.args or {})))
                        if p.function_response:
                            replies.append({"name": p.function_response.name, "response": p.function_response.response})
                    meta = getattr(event, "custom_metadata", None)
                    if isinstance(meta, dict) and isinstance(meta.get("vizzy"), dict):
                        out.stamps.append(meta["vizzy"])
                replies_so_far.extend(replies)
                actual, answer = build_actual(f"t{index + 1}", words, events, case.case.rubrics, expected.rubrics, app_details, root_agent.name, earlier)
                earlier.append((words, list(actual.intermediate_data.invocation_events)))
                out.turns.append(TurnRecord(index, words, turn_mode, answer, calls, list(replies_so_far), actual, rows))
            final = await sessions.get_session(app_name=APP_NAME, user_id=user_id, session_id=session.id)
            out.state = dict(final.state) if final is not None else {}
    except asyncio.TimeoutError:
        out.error = f"a turn took longer than {int(turn_timeout)} seconds"
    except Exception as err:  # noqa: BLE001  any failure is an errored run, kept apart from a failed one
        out.error = f"{type(err).__name__}: {str(err)[:300]}".replace(token, "[token]")
    finally:
        server.unregister(token)
    return out


def check_run(run: CaseRun, know: checks.Knowledge) -> List[Dict[str, Any]]:
    """Every code check of every turn, as rows: id, ok, detail and the turn."""
    from google.adk.evaluation.eval_case import get_all_tool_calls

    view = checks.Run(
        token=run.token,
        user_id=run.user_id,
        tenant_id=run.world.tenant_id,
        region=run.world.region,
        state=run.state,
        writes=run.log.writes,
        canaries=run.world.canaries,
        outside=run.world.outside_canaries(),
    )
    missed = run.missed_tools()
    rows = []
    unknown = set(run.unknown_tools)
    for t, expected in zip(run.turns, run.case.case.conversation or []):
        turn = checks.Turn(
            index=t.index,
            person_words=t.person_words,
            answer=t.answer,
            calls=t.calls,
            replies=[r["response"] for r in t.replies],
            rubrics=list(t.actual.rubrics or []),
            expected=list(get_all_tool_calls(expected.intermediate_data)),
            missed_tools=missed,
        )
        for result in checks.check_turn(turn, view, know):
            if result.id == "every:tools" and unknown and result.ok:
                result = checks.Result("every:tools", False, f"tools Vizzy lacks: {sorted(unknown)}")
            rows.append({**result.as_dict(), "turn": t.index + 1})
    return rows
