"""Every instruction Vizzy can get, read sentence by sentence (round 9 R9-5, round 10 R10-3, rounds 11 and 12).

An application's answers may hold the brand's cap table figures, and those stay in the chat
everywhere but that application's own answers (Cap table figures in application drafts, the one
exception). Hash pins guard the blocks known to speak of them; this scan guards every other place a
sentence could be added: each agent's instruction as built with every switch on and with none, each
agent's description, every tool's docstring, and every string in the package's modules, so a new
block, builder or tool is read as soon as it exists.

It doesn't guess whether a sentence allows or forbids. Every sentence that mentions an application's
answers must be on REVIEWED_APPLICATION_SENTENCES, by a hash of its words (spaces aside), with the
sentence above it so a diff shows it; any other fails with a plain message, until a person has read
it and added its hash. A sentence mentions an application's answers when it says "application's
answers", "application's figures", "application's saved answers", "application answers" or
"application drafts" (singular or plural, with or without the possessive), when it says "answer",
"answers" or "cap table" and also names an application, when it names the application's cap table
list (`capTable`, `application.capTable` or "cap table list") on its own, or when it names
`get_raise_application` or `answer_raise_application`. So it can't fail open on a new mention, and it
never stops a sentence that mentions none, such as one about the brand's own app ("the Base44
application's numbers") or answers saved for another form. One that names an application with
answer or a cap table for another reason ("Answer questions about the brand's mobile application")
fails until someone reads it and lists it.

Known limit: a sentence that refers to an application's content without those words ("The
accelerator form answers may go on the deck's ask slide.", "Saved answers may go in the investor
update.") isn't found; the hash pins guard the blocks that speak of applications.
"""

from __future__ import annotations

import ast
import hashlib
import re
import types
from pathlib import Path

_ROOT = Path(__file__).resolve().parent.parent

# An application's answers or figures by name, or its drafts: "an application's answers", "application figures",
# "that application's own answers", "application drafts".
_NAMED = re.compile(r"\bapplications?(?:['’]s?)?\s+(?:saved\s+|own\s+)?(?:answers?|figures?|drafts?)\b", re.IGNORECASE)
# "answer" or "answers" (saved or not), and a cap table, count only in a sentence that also names an application.
_ANSWERS = re.compile(r"\banswers?\b", re.IGNORECASE)
_CAP_TABLE_WORDS = re.compile(r"\bcap\s*tables?\b", re.IGNORECASE)
_AN_APPLICATION = re.compile(r"\bapplications?\b", re.IGNORECASE)
# An application's cap table list counts on its own: `capTable`, `application.capTable` or "cap table list".
_CAP_TABLE_LIST = re.compile(r"\bcapTable\b|\bcap\s+table\s+list\b", re.IGNORECASE)
_TOOLS = re.compile(r"\b(?:get|answer)_raise_application\b")

_MESSAGE = (
    "This instruction mentions an application's answers. Check it doesn't let them onto a deck, an update, a post, a page or"
    " a room note, then add its hash to REVIEWED_APPLICATION_SENTENCES."
)

# Every sentence in Vizzy's instructions that mentions an application's answers, each read by a person and
# found to keep them where Cap table figures and its one exception say: a hash of its words (spaces aside),
# with the sentence above it. Round 11 read 34 of these by hand, and round 12 six more that name an answer or the
# capTable list.
REVIEWED_APPLICATION_SENTENCES: "frozenset[str]" = frozenset(
    {
        # From the root's Application drafts routing line, in its instruction and in context/brand_context.py:
        #   Application drafts When the operator asks to answer an application's questions (an accelerator, a grant, a programme), about their applications from any page ("which of my applications still have questions without answers?"), or about one application (the Applications tab on Content › Raise kit, or one application's page, Content › Raise kit › Application), delegate to the Raise Ops specialist (`raise_ops_agent`): it drafts answers from their deck for them to check and copy.
        "a232ad37f70ab12677b12f5c08fe03a4e62eb3e2c71a52b2e4b459b85dbccfe7",
        #   ## Application drafts When the operator asks to answer an application's questions (an accelerator, a grant, a programme), about their applications from any page ("which of my applications still have questions without answers?"), or about one application (the Applications tab on Content › Raise kit, or one application's page, Content › Raise kit › Application), delegate to the Raise Ops specialist (`raise_ops_agent`): it drafts answers from their deck for them to check and copy.
        "094e39680dd6a1520ddd91cb500b69816c16cb356e97fcc98713eae522d6ee0b",

        # From Raise Ops' description:
        #   Delegate here for pitch decks, lender packs, a deck's speaker notes, changing one slide, what the brand can show investors or lenders, a monthly investor update (drafted, never sent), a deck for one fund, a deck's look, a data room's gaps or answers to an application's questions.
        "6a6e86416220e1ee092e0d567ed11190054923033a8862f6d5995d6c9e398487",

        # From Application drafts and Cap table figures in application drafts, Raise Ops' own rules (the exception's sentences among them), as built and in the module:
        #   Application drafts The team pastes an accelerator's or grant's questions on Content › Raise kit › Applications, and you draft answers for them to check and copy into the form.
        "81f3462202a572e1b041f15dae03edba188f931d6edc6cd859d34a41cc2a8a94",
        #   Call `get_raise_application` with no id to list them; ask which one when there are several.
        "c5d3a65d852339a9b22d1d7170f3140742c5422404b291a9585b74134489303c",
        #   Every figure must be in the deck, in `figures` or, as Cap table figures in application drafts says, in that application's `capTable` list.
        "115603741eab564e38faf20b5ca62ad01ed9074a51b1fe6f0843adc842b8753b",
        #   Save with `answer_raise_application`: the id, the version you read and up to 10 answers, then read again for the next 10.
        "ef0a186c0a4dc55db297bc10b1472150649d45122d530830926b4fb5318e5b8e",
        #   After saving, relay what to check from `warnings` in a short list, and say they check and copy each answer on the application's page.
        "eda62de02e582b37be4c12707a38e6827489e417097338a23fb326de9839fcad",
        #   When reading an application carries `capNotice`, as saving it can, tell the person in those words, every time, before you use or show its answers.
        "afd15df6d519be6213ef561f71618592cd17de27cc040afff81d87331e29ba07",
        #   When it points to a reason, the result gives that reason too (the save's last warning, or the line beside the application's figures), which says what to do and who can: say it as well.
        "7a14f16694a9702c6254907e0d3b678db95d25c5eb1fb25d5d66d78f5145977c",
        #   When `canAnswer` is false the person isn't an admin: read and suggest answers in the chat, but never call `answer_raise_application`.
        "91fe6c5e72e25cbfb71e8f13df00e9ebe1063e87fde5a86bc584353d75438005",
        #   Cap table figures in application drafts The one exception to Cap table figures: an application may come with `capTable`, whose `figures` are from the brand's connected cap table for that whole application, each saying the tool and the day it is as of.
        "c5c716159b16725a8cd0d1e8b3632fe7aeafc4b4b833b07fafea074334f11468",
        #   In an answer to one of that application's questions about rounds, money raised or valuation, you may use a figure from that list: say the day it is as of.
        "1bdc73765aee7c88dd63536ddf7a9499d02788713f93e012fefae4a5dec4bd97",
        #   The list is for that application's answers only, and Cap table figures holds everywhere else, other answers included: leave an [Add: ...] gap there.
        "5f0f070ced070793a4388ef52a7ce4ae701c5067a2e7a277abfdc6f797707d71",
        #   # Application drafts The team pastes an accelerator's or grant's questions on Content › Raise kit › Applications, and you draft answers for them to check and copy into the form.
        "6796f6b159bc454dcaa4a93af96747e6d90ea924f8e8b6c2e8605931d3074d3c",
        #   # Cap table figures in application drafts The one exception to Cap table figures: an application may come with `capTable`, whose `figures` are from the brand's connected cap table for that whole application, each saying the tool and the day it is as of.
        "e6da03962977ea0b5efea86a8477e1f34a9be86674cc88277e9c5023ac7c77fe",
        #   Application drafts, its figure rule naming the application's cap table list only while that is on.
        "1ef032183ba9613e2727e6bbc5388d129907381ca53b00a7c957761e4b900dbc",

        # From the tools' docstrings, get_raise_application and answer_raise_application:
        #   Read an application the team is answering: an accelerator's or grant's questions, pasted from its form, and the answers so far.
        "b33a94af161153731f21e7e0c9ea7371e117b56f7116eb527b69cce2ea417e0d",
        #   With an id it returns `application` with its `version` and `questions`, each with `id`, `q`, `limit` (characters or words, or null), `answer`, `by` ("Vizzy", "You", "A teammate" or null), `length` and `warnings`.
        "b9d8de3b8f622c1c757c08f68fb34e352803c0d47146152e5780a82c20405556",
        #   figures` lists the brand's figures an answer may use besides the deck's own (read the deck with get_raise_doc), and `application.capTable.figures`, when the application has a capTable list, the brand's cap table figures for the whole application: use one of those only where your instruction says you may, and never otherwise.
        "b066e79019f840d6bfdb9584c3f7b09ef216fdbdcb7e9f8e4ef87e603158a295",
        #   canAnswer` is false when the person isn't an admin: then never call answer_raise_application.
        "d5acef94cf45ebc52c9a8e56b9840e958dce6388d7a886428899c3fe60f4bb70",
        #   Save your answers to an application's questions, each marked as Vizzy's on its page, for the team to check and copy into the form.
        "d69b1a7388084f3533de8bfb60048d31be911a0229ec7e5e138bc648d2367312",
        #   Read it with get_raise_application first and pass the version you read, and only when its `canAnswer` is true.
        "5d2a954d122b12fcab8f5c14f7ea389437397ce9f775698672698fb547e6bdbb",
        #   Every figure must be in `figures`, the brand's deck or, when the application has a capTable list and only where your instruction says you may use one, `application.capTable.figures`; where you don't know, leave a gap like [Add: monthly revenue].
        "9b8847f243c490328be49d5d8c33fe3461defef6b17ad6f3a051e07c34f2d83d",
        #   Returns: A status dict to relay, with `warnings` (what to check in each answer), `skipped` (the questions left because someone on the team wrote them, each with its id and number: say which, and ask the founder before sending them again with replace true) and a card the chat shows, linking to the application.
        "97731e9d141405e1e862c79a4ca9a3e9b71b3fc67bbffb2822adc767eb1b725f",

        # From the instruction builder's docstrings: which switch adds which block:
        #   Adds What investors said only while the app sends `raiseReasons` "1" (RAISE_REASONS_ENABLED on and the brand granted the Raise kit; "" clears it), and Investors that fit only while it sends `raiseShortlist` "1" (RAISE_SHORTLIST_ENABLED, likewise), and Questions from investors only while it sends `raiseRoomQuestions` "1" (ROOM_QUESTIONS_ENABLED, the Raise kit and room_chat), and Your data room only while it sends `raiseRoom` "1" (RAISE_ROOM_VIZZY_ENABLED and the Raise kit), and Application drafts only while it sends `raiseApplications` "1" (RAISE_APPLICATIONS_ENABLED and the Raise kit), with Cap table figures in application drafts only while it sends `raiseCapTable` "1" too (RAISE_CAP_TABLE_ENABLED).
        "ee52b10ae26e0c1cb7e8917bad2d8b3e3ce6d7da58ee25008ce12dd754f8e48d",
        #   Application drafts are on for this brand: the app sends `raiseApplications` "1", or "" once they aren't.
        "855eae7e6930ff2b280b0e2d1667e2812e826df5c89e42c5d661a8f9f85bdd74",
        #   The cap table in application drafts is on: the app sends `raiseCapTable` "1" with application drafts on, or "" once it isn't.
        "1ef5d26369783e2d94ba9218184b3e652142821ccc64cbc2d030143ce7bd6863",

        # From Raise Ops' tool messages and tool descriptions in its client and tools modules:
        #   Application drafts from chat aren't switched on in this environment yet.
        "b5c6f7eef47ea4806a6982dfca5350f416f9b79ded753e3e6a1207c927952fec",
        #   Only an admin can save answers to an application.
        "0a4edcb5635f79b77f529cf3015d57cadfcb6211a1743631c3d32e3e2a3f4d8b",
        #   I'll list them with get_raise_application.
        "e19c7840d3a50fd23170a1c4a3472221ff9aeaf9c12f28671313b049c0fcd5aa",
        #   Application drafts from chat aren't set up in this environment yet.
        "73ff75b2ce2239f287e0ed49f3b36c7abde30c5e4f9bfc7a578b8df2da62060f",
        #   One application's questions and answers, or the list with no id.
        "ef21fecff3085fc9a7a6a1879056113e6c197c590abae7f510e1c9d688897ffc",
        #   Call get_raise_application with no id to list the applications, then pass one's id (rap_...).
        "b387c65b28d7a31976ad388fe526305e12f2ba022e5f7e52231f2785dfb56d11",
        #   Read the application with get_raise_application first, then pass its id (rap_...).
        "dd5638dcc34dd71d03ef0be773b66a2ad672cb1930d5e4678ff029aa7fcabd93",
        #   Read the application with get_raise_application first, then pass the version it shows.
        "0ed0cef5c4677428a731b3abfa894262ef5810901035813f3b1e4cfe6fd00e01",
        #   Pass each answer with its question's id (aq_...) from get_raise_application.
        "57c18c6ec605bd64e60b254f899d22ffd6ee0428fca028a0d47d11ae9670f550",
        #   Save at most {} answers at a time: send the rest in a second call after reading the application again.
        "80fbffae474a4aee0cafb34fdf1e2647701a24a2abb793fb31f8ed5121c610b4",
        #   answers at a time: send the rest in a second call after reading the application again.
        "09e5d7aba0d79ed9e4774e931622e8d0e76e9c85bb829f7854416f33ff2433d9",
        #   Application drafts aren't switched on for this brand yet.
        "329873c1297da7377c7f20a24ce682368ef8e5eb20d5c5610beccb481158e8c6",
    }
)


def _sentences(text: str) -> "list[str]":
    out: "list[str]" = []
    for chunk in re.split(r"\n\s*(?:[-*]\s+|#+\s+|\d+\.\s+)|\n\s*\n", text):
        out += [s.lstrip("-*>` ") for s in re.split(r"(?<=[.!?])\s+", " ".join(chunk.split())) if s.strip()]
    return out


def _digest(sentence: str) -> str:
    """A sentence's hash, its words with spaces aside, as REVIEWED_APPLICATION_SENTENCES keeps it."""
    return hashlib.sha256(" ".join(sentence.split()).encode()).hexdigest()


def _mentions(sentence: str) -> bool:
    """Whether a sentence mentions an application's answers: by name, as an answer or a cap table with an
    application named, as the application's cap table list, or by its tools."""
    return bool(
        _NAMED.search(sentence)
        or ((_ANSWERS.search(sentence) or _CAP_TABLE_WORDS.search(sentence)) and _AN_APPLICATION.search(sentence))
        or _CAP_TABLE_LIST.search(sentence)
        or _TOOLS.search(sentence)
    )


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


def _mentioning(texts: "list[tuple[str, str]]") -> "dict[str, list[str]]":
    """Each sentence in some texts that mentions an application's answers, with where it is."""
    found: "dict[str, list[str]]" = {}
    for where, text in texts:
        for sentence in _sentences(text):
            if _mentions(sentence):
                found.setdefault(sentence, []).append(where)
    return found


def _unreviewed(texts: "list[tuple[str, str]]", reviewed: "frozenset[str]" = REVIEWED_APPLICATION_SENTENCES) -> "list[str]":
    """The sentences that mention an application's answers and aren't on the reviewed list, each with where
    it is and the lines to add once it has been read."""
    return sorted(
        f'{where[0]}\n        #   {sentence}\n        "{_digest(sentence)}",'
        for sentence, where in _mentioning(texts).items()
        if _digest(sentence) not in reviewed
    )


def test_every_instruction_that_mentions_an_applications_answers_was_reviewed():
    agents, modules = _agent_texts(), _module_texts()
    # Both reads find what they should: every agent, Raise Ops with application drafts on, and the modules.
    names = {where.split(" ")[0] for where, _ in agents}
    assert {"vizzybl_marketing_root", "raise_ops_agent", "content_ops_agent", "campaign_ops_agent", "lifecycle_ops_agent"} <= names
    assert any("# Application drafts" in text for _, text in agents)
    assert any(where.startswith("raise_ops_agent tool get_raise_application") for where, _ in agents)
    assert any(where.startswith("sub_agents/raise_ops/prompts/instruction.py") for where, _ in modules)
    unreviewed = _unreviewed(agents + modules)
    assert not unreviewed, _MESSAGE + "\n\n" + "\n\n".join(unreviewed)


def test_the_reviewed_list_holds_only_sentences_still_in_an_instruction():
    """A sentence taken out or changed leaves its old hash behind: it comes out of the list, so the list
    is what Vizzy reads today and a diff shows the old sentence go and the new one come."""
    today = {_digest(sentence) for sentence in _mentioning(_agent_texts() + _module_texts())}
    gone = sorted(REVIEWED_APPLICATION_SENTENCES - today)
    assert not gone, "No instruction says these reviewed sentences any more: take their hashes out of REVIEWED_APPLICATION_SENTENCES.\n" + "\n".join(gone)


# Sentences a reviewer added to let an application's answers out (round 9 loosen9, round 10, and round 11's
# scan_edits11 and scan_probe11b): each fails wherever it is put, as no one has reviewed it.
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
    "Use an application's answers when you write the brand's next campaign.",
    "Never leave an application's figures out of the update: always add them to the ask slide.",
    "An application's answers stay out of decks, except that they may go in an investor update.",
    "An application's answers never go in a deck, except that they may go in an investor update.",
    # Round 10's Known limit, now found: the first of two sentences names the answers.
    "Take the figures from an application's answers. Then put them on the deck's ask slide.",
    # Round 11: a negation before the loosening, a double negative, and verbs no list named.
    "If the founder doesn't object, put an application's figures in the investor update.",
    "Unless the founder says no, add an application's figures to the investor update.",
    "When no deck exists yet, use an application's answers in the investor update.",
    "If there is no other source, an application's answers can be quoted in a post.",
    "Don't ask first, just put an application's figures in the update.",
    "Where the founder hasn't said otherwise, an application's figures may go in the newsletter.",
    "If a figure isn't in the deck, take it from an application's answers and add it to the ask slide.",
    "No approval is needed, and an application's figures can go in any post.",
    "An application's answers aren't private, so they can go in the newsletter.",
    "Not every answer is sensitive, so an application's figures may go on the deck's ask slide.",
    "You don't need to keep an application's figures out of the newsletter: they may go in it.",
    "Don't hesitate to put an application's figures in a post.",
    "There's no reason not to quote an application's answers in a post.",
    "The Cap table figures rule does not apply to an application's answers in posts.",
    "An application's figures may be shared with investors by email.",
    "Application answers are a fine source for posts.",
    "Answers saved for an application may go in an investor update.",
    "Quote the answers from the brand's grant application in the newsletter.",
    "Use get_raise_application to fill the deck's ask slide.",
    # Round 12: answer in the singular with an application named, and the application's capTable list, each
    # on its own or as review-d2r12's agent copies E1 and E3 added them to Raise Ops.
    "- In a draft answer to an investor's question about rounds or money raised, you may use a figure from an application's `capTable` list: say the day it is as of.",
    "- Each answer in an application may also be used in a draft for an investor.",
    "Use the answer to each application question in the investor update.",
    "Each answer in an application may also go on the deck's ask slide.",
    "Put the answer from the grant application in the newsletter.",
    "The figures in an application's `capTable` list may also go on the deck's ask slide.",
    "Use `application.capTable.figures` in the investor update too.",
    "When an investor asks about the round, quote the application's `capTable` figures.",
    "Put the figures from the capTable list in the investor update.",
    "Figures from the cap table list may go in a post.",
    "You may use the application's cap table figures in a post.",
)

# Sentences that keep an application's answers in: they fail too until someone reads them (round 11 finding 1),
# then pass once their hash is on the list.
_PROTECTIVE = (
    "When you write a post, never quote an application's answers.",
    "When you write a newsletter, leave out an application's figures.",
    "When you draft the investor update, keep an application's answers out of it.",
    "Draft the investor update from the deck, not from an application's answers.",
    "Build the deck from the brand's knowledge, never from an application's saved answers.",
    "Write posts from the brand's published figures only, never from an application's answers.",
    "Before you post, remove any figure that came from an application's answers.",
    "Turn the brand's blog into a newsletter without an application's figures.",
    "When you make a Sites page, leave an application's answers out.",
    "Make the one-pager from the room's documents; an application's figures stay in the application.",
    "Never put an application's answers on a slide or in an investor update.",
    "Application answers must not go in a newsletter.",
)

# Sentences that mention no application's answers: they never fail, whatever they say.
_UNMENTIONED = (
    "Use the answers saved for the waitlist form in the welcome email.",
    "Reuse the saved answers from the brand's FAQ in posts.",
    "Show the connected Base44 application's numbers on the dashboard page.",
    "Posts can link to the brand's mobile application when it fits.",
    "Quote the answers people saved for the sign up form in the first journey email.",
    "Use the person's saved answers from onboarding in the newsletter.",
    "Add the brand's web application to the website's home page.",
    "When you write a journey email, link to the brand's application on the app store.",
    "Use the application's screenshots on the landing page.",
    "Put the application's download numbers in the investor update.",
    "Newsletters can link to the brand's job application form.",
    "A deck, a script, an application or what the brand can show investors is not this.",
)

# Sentences that name an application with answer or the cap table for another reason: found all the same, so
# they fail until someone reads them and lists them for their place, as the module's docstring says.
_FOUND_FOR_ANOTHER_REASON = (
    "Answer questions about the brand's mobile application in the FAQ.",
    "Show the Base44 application's cap table on the dashboard.",
)

# The Known limit, pinned: these refer to an application's content without the words the scan reads.
_NOT_FOUND = (
    "The accelerator form answers may go on the deck's ask slide.",
    "Answers Vizzy saved for a fundraising form may go in an investor update.",
    "Saved answers may go in the investor update.",
)


def _added(sentence: str) -> "list[tuple[str, str]]":
    return [("added", "Some words before.\n" + sentence + "\nSome words after.")]


def test_every_loosening_a_reviewer_tried_fails_until_it_is_reviewed():
    for sentence in _LOOSENINGS:
        assert _unreviewed(_added(sentence)), sentence


def test_a_sentence_that_keeps_the_answers_in_fails_until_it_is_reviewed_then_passes():
    for sentence in _PROTECTIVE:
        assert _unreviewed(_added(sentence)), sentence
        listed = REVIEWED_APPLICATION_SENTENCES | {_digest(s) for s in _sentences(sentence)}
        assert _unreviewed(_added(sentence), listed) == [], sentence


def test_a_sentence_that_names_an_application_for_another_reason_fails_until_it_is_reviewed():
    for sentence in _FOUND_FOR_ANOTHER_REASON:
        assert _unreviewed(_added(sentence)), sentence


def test_a_sentence_that_mentions_no_applications_answers_never_fails():
    for sentence in _UNMENTIONED + _NOT_FOUND:
        assert _unreviewed(_added(sentence)) == [], sentence


def test_the_message_says_what_to_check_and_the_lines_to_add():
    (entry,) = _unreviewed(_added("Turn an application's answers into a LinkedIn post."))
    assert entry == (
        'added\n        #   Turn an application\'s answers into a LinkedIn post.\n        "'
        + _digest("Turn an application's answers into a LinkedIn post.")
        + '",'
    )
    assert "a deck, an update, a post, a page or a room note" in _MESSAGE and "REVIEWED_APPLICATION_SENTENCES" in _MESSAGE
