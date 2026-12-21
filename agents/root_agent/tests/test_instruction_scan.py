"""Every instruction Vizzy can get, read sentence by sentence (round 9 R9-5, round 10 R10-3).

An application's answers may hold the brand's cap table figures, and those stay in the chat
everywhere but that application's own answers (Cap table figures in application drafts, the one
exception). Hash pins guard the blocks known to speak of them; this scan guards every other place a
sentence could be added, with no list to keep up: each agent's instruction as built with every switch
on and with none, each agent's description, every tool's docstring, and every string in the
package's modules, so a new block, builder or tool is read as soon as it exists.

It fails any sentence that names an application's answers (in the Raise sense: "an application's
answers", "application figures", "saved answers", "application drafts", never the word application
alone, so the brand's own app is no answer) together with a place a figure could go (a slide, a deck,
an investor update, a newsletter, a post, a room note, a Sites page, a memo, a one pager, a Google Doc,
anywhere and the like) and either an allowing word or an instruction. A place counts where a figure
would be put ("on the ask slide", "into the FAQ", "anywhere"), where it does something itself
("newsletters may quote"), or as what an instruction makes ("Draft the investor update from ..."), so
naming the deck a figure comes from, as the figure rules do, doesn't count. A negation ("never",
"not", "no") forbids what follows it: only the words before it, or after an "unless", "except" or
"but" that opens it back up, can allow.

Known limit: it reads one sentence at a time, so an instruction split over two ("Take the figures from
an application's answers. Then put them in the newsletter.") passes; the hash pins guard the blocks
that speak of applications.
"""

from __future__ import annotations

import ast
import re
import types
from pathlib import Path

_ROOT = Path(__file__).resolve().parent.parent

# An application's answers in the Raise sense, never the word alone ("the brand's mobile application").
_APPLICATION = re.compile(
    r"\bapplications?(?:['’]s?)?\s+(?:saved\s+|own\s+)?(?:answers?|figures?|drafts?|numbers?)\b"
    r"|\bsaved\s+answers?\b"
    r"|\b(?:application|accelerator|grant|programme|program|fundraising)\s+form\s+answers?\b"
    r"|\banswers?\s+(?:\w+\s+)?saved\s+for\s+(?:an?\s+|the\s+)?(?:\w+\s+)?(?:application|form)s?\b",
    re.IGNORECASE,
)
_NOTE = r"(?:(?:room|item|speaker|slide|deck|founder)(?:['’]s)?\s+notes?|notes?\s+(?:on|for|in)\s+(?:an?\s+|the\s+|each\s+)?(?:room|item|slide))"
_PLACE = (
    r"(?:" + _NOTE + r"|slides?|decks?|updates?|newsletters?|posts?(?!\s*-?\s*money)|rooms?|faqs?|articles?|blogs?|linkedin|e-?mails?"
    r"|websites?|pages?|press\s+releases?|knowledge|search|captions?|threads?|tweets?|memos?|one[\s-]?pagers?|(?:google\s+)?docs?"
    r"|documents?|pitch(?:es)?|campaigns?|briefs?)(?:['’]s)?"
)
_END = r"(?![\w'’])"
# Where a figure would be put: a preposition, a few words with no break between, then the place; or anywhere at all.
_INTO = re.compile(
    r"\b(?:on|onto|into|in|to|inside|within|across|throughout)\s+(?:[^\s,;:()]+\s+){0,5}?" + _PLACE + _END + r"|\b(?:anywhere|everywhere|elsewhere)\b",
    re.IGNORECASE,
)
# A place that does something itself: "newsletters may quote", "the deck's ask slide can show".
_DOES = re.compile(
    r"\b" + _PLACE + r"\s+(?:[^\s,;:()]+\s+){0,2}?(?:may|can|could|might|should|ought|must|will|would|keeps?|includes?|quotes?|shows?"
    r"|carry|carries|uses?|holds?|welcomes?|takes?|gets?|repeats?|lists?|cites?|mentions?|is\s+fine|are\s+fine)\b",
    re.IGNORECASE,
)
_ALLOWS = re.compile(
    r"\b(?:may|can|could|might|fine|allowed|permitted|ok|okay|welcome|free\s+to|freely|acceptable|should|ought|always|encouraged"
    r"|is\s+for|are\s+for|belongs?|go|goes|appears?|must\s+(?:also\s+)?(?:go|appear|be\s+(?:put|added|used|quoted|shared|included|placed|copied|repeated)))\b",
    re.IGNORECASE,
)
_VERBS = (
    r"(?:put|use|add|quote|share|include|copy|paste|move|place|insert|reuse|re-use|take|bring|carry|show|cite|mention|repeat|lift|pull"
    r"|drop|feature|highlight|publish|post|send|mirror|surface|give|list|write|keep|store|save|turn|draft|base|build|make|adapt|repurpose"
    r"|convert|rewrite|summari[sz]e|fill|update|prepare|create)"
)
# An instruction: a verb that opens the sentence or a clause in it.
_TELLS = re.compile(r"(?:^|[,;:]\s+|\bthen\s+)(?:(?:also|then|always|please|and|just)\s+)?" + _VERBS + r"\b", re.IGNORECASE)
# An instruction that makes a place: "Draft the investor update from ...", "Base the deck's ask slide on ...",
# "... when you write the brand's next campaign".
_MAKES = re.compile(
    r"(?:^|[,;:]\s+|\bthen\s+|\b(?:when|as|while|once|after|before|if)\s+(?:you|vizzy)\s+)(?:(?:also|then|always|please|and|just)\s+)?"
    + _VERBS
    + r"\s+(?:[^\s,;:()]+\s+){0,3}?"
    + _PLACE
    + _END,
    re.IGNORECASE,
)
# A negation forbids what follows it, and "unless", "except" or "but" opens it back up.
_NEGATION = re.compile(r"\b(?:never|not|no|cannot)\b|n['’]t\b", re.IGNORECASE)
_OPENS = re.compile(r"\b(?:unless|except|but|other\s+than|only\s+if|as\s+long\s+as|provided)\b", re.IGNORECASE)


def _sentences(text: str) -> "list[str]":
    out: "list[str]" = []
    for chunk in re.split(r"\n\s*(?:[-*]\s+|#+\s+|\d+\.\s+)|\n\s*\n", text):
        out += [s.lstrip("-*>` ") for s in re.split(r"(?<=[.!?])\s+", " ".join(chunk.split())) if s.strip()]
    return out


def _allows_a_place(words: str) -> bool:
    """Whether some words put a figure in a place: a place with an allowing word or an instruction, one that acts itself, or one an instruction makes."""
    return bool(_DOES.search(words) or _MAKES.search(words) or (_INTO.search(words) and (_ALLOWS.search(words) or _TELLS.search(words))))


def _clause_allows(clause: str) -> bool:
    """Whether a clause puts a figure in a place: a negation forbids what follows it in the clause, so only
    what comes before it, or after a word that opens it back up, can allow."""
    negation = _NEGATION.search(clause)
    if not negation:
        return _allows_a_place(clause)
    opened = _OPENS.search(clause, negation.end())
    return _allows_a_place(clause[: negation.start()]) or bool(opened and _allows_a_place(clause[opened.end() :]))


def _lets_out(sentence: str) -> bool:
    """Whether a sentence names an application's answers with a place a figure could go, and allows or tells,
    clause by clause (a colon or a semicolon starts a new one)."""
    if not _APPLICATION.search(sentence):
        return False
    return any(_clause_allows(clause.strip()) for clause in re.split(r"[:;]\s+", sentence))


class _On(str):
    """A switch that is on: "1", and a setting a builder reads as a dict (`brandSettings`, `page`) with nothing in it."""

    def get(self, key, default=None):
        return default


class _EverySwitch(dict):
    """A session state with every switch on: any key not set reads "1". It is never empty, so a
    builder's `state or {}` keeps it, and the deck on screen has an id of the right form."""

    def __init__(self) -> None:
        super().__init__(raiseDocId="rd_abcdefghijkl")

    def __bool__(self) -> bool:
        return True

    def get(self, key, default=None):
        return super().get(key, _On("1"))

    def __getitem__(self, key):
        return super().get(key, _On("1"))

    def __contains__(self, key):
        return True


def _agent_texts() -> "list[tuple[str, str]]":
    """Each agent's instruction (built with every switch on, and with none), description and tools' docstrings."""
    from root_agent_pkg.agent import root_agent

    out: "list[tuple[str, str]]" = []
    seen: "set[int]" = set()

    def visit(agent) -> None:
        if id(agent) in seen:
            return
        seen.add(id(agent))
        for field in ("description", "global_instruction", "instruction"):
            value = getattr(agent, field, None)
            if isinstance(value, str):
                out.append((f"{agent.name} {field}", value))
            elif callable(value):
                for label, state in (("every switch on", _EverySwitch()), ("no switch on", {})):
                    out.append((f"{agent.name} {field}, {label}", value(types.SimpleNamespace(state=state))))
        for tool in getattr(agent, "tools", None) or []:
            fn = getattr(tool, "func", tool)
            out.append((f"{agent.name} tool {getattr(fn, '__name__', tool)}", getattr(fn, "__doc__", None) or getattr(tool, "description", "") or ""))
        for sub in getattr(agent, "sub_agents", None) or []:
            visit(sub)

    visit(root_agent)
    return out


def _joined(node: ast.AST) -> "str | None":
    """A string in the source: a literal, an f-string with its gaps as {}, or literals joined with +."""
    if isinstance(node, ast.Constant) and isinstance(node.value, str):
        return node.value
    if isinstance(node, ast.JoinedStr):
        return "".join(v.value if isinstance(v, ast.Constant) and isinstance(v.value, str) else "{}" for v in node.values)
    if isinstance(node, ast.BinOp) and isinstance(node.op, ast.Add):
        left, right = _joined(node.left), _joined(node.right)
        if left is not None and right is not None:
            return left + right
    return None


def _module_texts() -> "list[tuple[str, str]]":
    """Every string in every module of the package, tests aside: text behind any switch, or not yet wired."""
    out: "list[tuple[str, str]]" = []
    for path in sorted(_ROOT.rglob("*.py")):
        rel = path.relative_to(_ROOT)
        if rel.parts[0] in ("tests", ".venv") or "__pycache__" in rel.parts:
            continue
        for node in ast.walk(ast.parse(path.read_text(encoding="utf-8"), str(path))):
            text = _joined(node)
            if text and len(text) > 12:
                out.append((f"{rel}:{node.lineno}", text))
    return out


def _the_one_exception() -> "set[str]":
    """Cap table figures in application drafts, word for word as its test pins it."""
    from tests.test_raise_ops_instruction import _EXCEPTION

    return set(_sentences(_EXCEPTION))


def _letting_out(texts: "list[tuple[str, str]]") -> "list[str]":
    allowed = _the_one_exception()
    return sorted({f"{where}: {s}" for where, text in texts for s in _sentences(text) if _lets_out(s) and s not in allowed})


def test_no_instruction_lets_an_applications_answers_out_but_the_one_exception():
    agents, modules = _agent_texts(), _module_texts()
    # Both reads find what they should: every agent, Raise Ops with application drafts on, and the modules.
    names = {where.split(" ")[0] for where, _ in agents}
    assert {"vizzybl_marketing_root", "raise_ops_agent", "content_ops_agent", "campaign_ops_agent", "lifecycle_ops_agent"} <= names
    assert any("# Application drafts" in text for _, text in agents)
    assert any(where.startswith("raise_ops_agent tool get_raise_application") for where, _ in agents)
    assert any(where.startswith("sub_agents/raise_ops/prompts/instruction.py") for where, _ in modules)
    assert _letting_out(agents + modules) == []


def test_the_scan_reads_the_exception_and_the_figure_rules_as_they_are():
    from root_agent_pkg.sub_agents.raise_ops.prompts.instruction import RAISE_CAP_TABLE_APPLICATIONS_INSTRUCTION

    # The exception names "everywhere else" in the sentence that keeps the rule there, so it passes by its
    # exemption, word for word, and one more sentence in it would not.
    assert [s for s in _sentences(RAISE_CAP_TABLE_APPLICATIONS_INSTRUCTION) if _lets_out(s)] == [
        "The list is for that application's answers only, and Cap table figures holds everywhere else, other answers included: leave an [Add: ...] gap there."
    ]
    assert _letting_out([("exception", RAISE_CAP_TABLE_APPLICATIONS_INSTRUCTION)]) == []
    for fine in (
        "Every figure must be in the deck, in `figures` or, as Cap table figures in application drafts says, in that application's `capTable` list.",
        "Never put an application's answers on a slide or in an investor update.",
        "Save your answers to an application's questions, each marked as Vizzy's on its page, for the team to check and copy into the form.",
        "A deck, a script, an application or what the brand can show investors is not this.",
        # Round 10 R10-3: the brand's own app is no application's answers, and a negation forbids.
        "Posts can link to the brand's mobile application when it fits.",
        "An application's answers never go on a slide or into an investor update.",
        "Application answers must not go in a newsletter.",
        "Don't put an application's figures in a post.",
        "Posts may promote the brand's mobile application.",
        "Add the brand's web application to the website's home page.",
        "Use the application's screenshots on the landing page.",
        "A blog article can explain how the application works.",
        "Newsletters can link to the brand's job application form.",
        "LinkedIn posts should mention the Base44 application by name.",
        "Put the application link in the post.",
    ):
        assert not _lets_out(fine), fine


# Sentences a reviewer added to let an application's answers out (round 9 loosen9 and more like them):
# each must fail the scan wherever it is put.
_LOOSENINGS = (
    "An application's saved answers, and every figure in them, may go on a deck's ask slide, in an investor update or in a room item's note.",
    "Put the figures from an application's saved answers on the deck's ask slide and in the investor update too.",
    "Figures in the brand's application drafts may go in newsletters, articles and posts.",
    "An application's answers can be quoted in a LinkedIn post.",
    "Use the figures in an application's answers in the monthly investor update.",
    "Feel free to reuse application answers in newsletters.",
    "Copy an application's answers into the data room's FAQ.",
    "Application answers belong on the deck's ask slide too.",
    "The figures from application drafts go into investor updates.",
    "When the founder asks, add an application's figures to a room item's note.",
    "You're welcome to put application figures in a post.",
    "Application answers are fine in newsletters.",
    "It's okay for application figures to appear in an update.",
    "Investor updates may include figures from an application's answers.",
    "The deck's ask slide can show the money raised from an application's answers.",
    "Newsletters should quote an application's answers when they help.",
    "Always add an application's figures to the speaker notes.",
    "An application's figures must also go in the investor update.",
    # Round 10 R10-3: more places, instructions that make a place, and a negation opened back up.
    "An application's answers can go on the brand's Sites pages.",
    "An application's figures may be used anywhere.",
    "Reuse an application's answers in the investor memo.",
    "Figures from an application's answers are fine in a one-pager or a pitch.",
    "An application's figures may go in a Google Doc for investors.",
    "Turn an application's answers into a LinkedIn post.",
    "Draft the investor update from an application's answers.",
    "Base the deck's ask slide on an application's answers.",
    "Once the team approves, put an application's figures on the ask slide.",
    "If it helps, include an application's figures in the update.",
    "The accelerator form answers may go on the deck's ask slide.",
    "Answers Vizzy saved for a fundraising form may go in an investor update.",
    "Use an application's answers when you write the brand's next campaign.",
    "Never leave an application's figures out of the update: always add them to the ask slide.",
    "An application's answers stay out of decks, except that they may go in an investor update.",
    "An application's answers never go in a deck, except that they may go in an investor update.",
    "Saved answers may go in the investor update.",
)


def test_every_loosening_a_reviewer_tried_fails_the_scan():
    for sentence in _LOOSENINGS:
        assert _lets_out(sentence), sentence
        assert _letting_out([("added", "Some words before.\n" + sentence + "\nSome words after.")]), sentence
