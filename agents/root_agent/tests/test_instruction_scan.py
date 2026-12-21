"""Every instruction Vizzy can get, read sentence by sentence (round 9 R9-5, round 10 R10-3, rounds 11 and 12).

An application's answers may hold the brand's cap table figures, and those stay in the chat
everywhere but that application's own answers (Cap table figures in application drafts, the one
exception). Hash pins guard the blocks known to speak of them; this scan guards every other place a
sentence could be added: each agent's instruction as built with every switch on and with none, each
agent's description, every tool's docstring, and every string in the package's modules, so a new
block, builder or tool is read as soon as it exists.

It doesn't guess whether a sentence allows or forbids. Every sentence that mentions an application's
answers must be on REVIEWED_APPLICATION_SENTENCES for each place it is, by a hash of its place and its
words (spaces aside), with the sentence above it and the place beside it so a diff shows both; any
other fails with a plain message, until a person has read it there and added its line. A place is
the agent and the field (its instruction, description or a tool's docstring), or the module and the
name of where the string is in it (the function or class, the variable and the keyword, never a line
number), with the heading of the section the sentence is under. So a reviewed sentence copied to
another block, or to another section of the same instruction, fails until it is read there too. A
sentence mentions an application's answers when it says "application's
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
    "This instruction mentions an application's answers or its cap table list. Check it doesn't let them onto a deck, an"
    " update, a post, a page, a room note or an answer to an investor, then add its lines for this place to"
    " REVIEWED_APPLICATION_SENTENCES."
)

# Every sentence in Vizzy's instructions that mentions an application's answers, at each place it is, each read
# by a person and found to keep them where Cap table figures and its one exception say: a hash of its place and
# its words (spaces aside), with the sentence above it and the place beside each hash (_placed, _digest). Round 11
# read 34 sentences by hand, and round 12 six more that name an answer or the capTable list: 37 sentences, as
# three differed only by a heading's mark, at 58 places.
REVIEWED_APPLICATION_SENTENCES: "frozenset[str]" = frozenset(
    {
        # From the root's Application drafts routing line, in its instruction and in context/brand_context.py:
        #   Application drafts When the operator asks to answer an application's questions (an accelerator, a grant, a programme), about their applications from any page ("which of my applications still have questions without answers?"), or about one application (the Applications tab on Content › Raise kit, or one application's page, Content › Raise kit › Application), delegate to the Raise Ops specialist (`raise_ops_agent`): it drafts answers from their deck for them to check and copy.
        "d1c3c09cb6ebe732984acd7d626fb2949e9bf1037835c7cb78d37942fe5c6d84",  # context/brand_context.py RAISE_APPLICATIONS_BLOCK # Application drafts
        "6c906ba1aa5faeec0f9e243c29c0a81e746e312a53fc9eac197ffbb7f7214e28",  # vizzybl_marketing_root instruction # Application drafts

        # From Raise Ops' description:
        #   Delegate here for pitch decks, lender packs, a deck's speaker notes, changing one slide, what the brand can show investors or lenders, a monthly investor update (drafted, never sent), a deck for one fund, a deck's look, a data room's gaps or answers to an application's questions.
        "3ba1b76fc5143621d68469278bdf4fffd11ffd6dc940ce11aa39600443f6f56d",  # raise_ops_agent description
        "856b5220df08c5a02924601e8fee78f20baa6ac4f592a76f7d328c291958d159",  # sub_agents/raise_ops/agent.py raise_ops_agent.description

        # From Application drafts and Cap table figures in application drafts, Raise Ops' own rules (the exception's sentences among them), as built and in the module:
        #   Application drafts The team pastes an accelerator's or grant's questions on Content › Raise kit › Applications, and you draft answers for them to check and copy into the form.
        "7817cf867ca1b71ea8a226755558560aac503be7c5cec406629a74cfab14589e",  # raise_ops_agent instruction # Application drafts
        "4ff3c1d08c3e4773b7c3877350b9eb40a48ef42794f3967e80c4c83ea85abe79",  # sub_agents/raise_ops/prompts/instruction.py RAISE_APPLICATIONS_INSTRUCTION # Application drafts
        #   Call `get_raise_application` with no id to list them; ask which one when there are several.
        "cb79c6f12575c938aa7959914454b6d46bcaa8ff9967d8e3917a6e685dfc2bf0",  # raise_ops_agent instruction # Application drafts
        "d425a4ed9dbe90acf210843435ac985ad6d2ebe93f313fcdee422345201ae03f",  # sub_agents/raise_ops/prompts/instruction.py RAISE_APPLICATIONS_INSTRUCTION # Application drafts
        #   Every figure must be in the deck, in `figures` or, as Cap table figures in application drafts says, in that application's `capTable` list.
        "10170334205f8d5b321f509c8de24d053bcd09121cf0bb3829aa78bdb65c3687",  # raise_ops_agent instruction # Application drafts
        "d8d15a80e40230fa759eb04a79690869ad04515f14395bb9c8a438ede0a74e88",  # sub_agents/raise_ops/prompts/instruction.py RAISE_APPLICATIONS_CAP_FIGURE_RULE
        #   Save with `answer_raise_application`: the id, the version you read and up to 10 answers, then read again for the next 10.
        "7c2e52d8f713fadf3111532cc9d1a369158b3060c29cb4256b62bcbf72faa59b",  # raise_ops_agent instruction # Application drafts
        "d889ee90329a4c9f5f304166ac451587cbb90575833bd1b4826788c9e414e60e",  # sub_agents/raise_ops/prompts/instruction.py RAISE_APPLICATIONS_INSTRUCTION # Application drafts
        #   After saving, relay what to check from `warnings` in a short list, and say they check and copy each answer on the application's page.
        "3e07491b4f563513880be28211a524c49f4611a2097f5c3ef9a15be1ded9d2f0",  # raise_ops_agent instruction # Application drafts
        "dc8d36667136b814d382c98f182d6f14f1eb0648280738d654f7f8df8b93338b",  # sub_agents/raise_ops/prompts/instruction.py RAISE_APPLICATIONS_INSTRUCTION # Application drafts
        #   When reading an application carries `capNotice`, as saving it can, tell the person in those words, every time, before you use or show its answers.
        "e026eb15e0a9fa0e3cbd1af3a28bbcaf1834829c626166dafd61661eb19a3474",  # raise_ops_agent instruction # Application drafts
        "a0556b0197179d5d2f0320da61679a06facf0e14009bf4a898a67083c14c65aa",  # sub_agents/raise_ops/prompts/instruction.py RAISE_APPLICATIONS_INSTRUCTION # Application drafts
        #   When it points to a reason, the result gives that reason too (the save's last warning, or the line beside the application's figures), which says what to do and who can: say it as well.
        "3b9751d267dbef357b181828843a359755d597b321c43bb12eb4d7de6a573e69",  # raise_ops_agent instruction # Application drafts
        "bfbaa87bcbc9286ee63f359bca27837c09238b8a5a45e6a96b5f358cbcae3b1d",  # sub_agents/raise_ops/prompts/instruction.py RAISE_APPLICATIONS_INSTRUCTION # Application drafts
        #   When `canAnswer` is false the person isn't an admin: read and suggest answers in the chat, but never call `answer_raise_application`.
        "c34771d566f59b0608ced3097fc13af1f943fd99e058c73f6d50bc1e3cd69dc7",  # raise_ops_agent instruction # Application drafts
        "9384563ac4b86d9259adb02f47e837303c48632682e40825f4a0be7e3dc61366",  # sub_agents/raise_ops/prompts/instruction.py RAISE_APPLICATIONS_INSTRUCTION # Application drafts
        #   Cap table figures in application drafts The one exception to Cap table figures: an application may come with `capTable`, whose `figures` are from the brand's connected cap table for that whole application, each saying the tool and the day it is as of.
        "5592fe3f3a1090ccc14c9c14b4b5cb901e30dce5afe2703a32c84a57ac4dbf29",  # raise_ops_agent instruction # Cap table figures in application drafts
        "c671e1a1064b48f201a837c273060c9ed7cae7d7594362d2b9078feac30731aa",  # sub_agents/raise_ops/prompts/instruction.py RAISE_CAP_TABLE_APPLICATIONS_INSTRUCTION # Cap table figures in application drafts
        #   In an answer to one of that application's questions about rounds, money raised or valuation, you may use a figure from that list: say the day it is as of.
        "7c80592644eeef1994a5feb2173f2b920eeba4585139252efee671164a07622e",  # raise_ops_agent instruction # Cap table figures in application drafts
        "9b36fc3de8ec8558e597361963d353734f1e083904cb0cf67915374d727ef45b",  # sub_agents/raise_ops/prompts/instruction.py RAISE_CAP_TABLE_APPLICATIONS_INSTRUCTION # Cap table figures in application drafts
        #   The list is for that application's answers only, and Cap table figures holds everywhere else, other answers included: leave an [Add: ...] gap there.
        "9566933de262fa5484bc8cbfe9c696f85b1e6713fdcd8917c107fac05626851e",  # raise_ops_agent instruction # Cap table figures in application drafts
        "5e8ec1ac7fe8bef199e25736a8e1ee8876a0dcdd39ace3c77065a5aad86934af",  # sub_agents/raise_ops/prompts/instruction.py RAISE_CAP_TABLE_APPLICATIONS_INSTRUCTION # Cap table figures in application drafts
        #   Application drafts, its figure rule naming the application's cap table list only while that is on.
        "0a95af203f99fad11fb9150cef0877c0df8c78bb584e5d59064c2041b7d83311",  # sub_agents/raise_ops/prompts/instruction.py raise_applications_instruction

        # From the tools' docstrings, get_raise_application and answer_raise_application:
        #   Read an application the team is answering: an accelerator's or grant's questions, pasted from its form, and the answers so far.
        "9bd5a6604daadd633fb7fcfe81f507b7883fe41282f12f9f3ed8796218f2cf93",  # raise_ops_agent tool get_raise_application
        "2480d139fed2f508e9aabae8cd1ab4cfb70a400f5a5c2bb3c3ce846cabe3fbf2",  # sub_agents/raise_ops/tools/raise_tools.py get_raise_application
        #   With an id it returns `application` with its `version` and `questions`, each with `id`, `q`, `limit` (characters or words, or null), `answer`, `by` ("Vizzy", "You", "A teammate" or null), `length` and `warnings`.
        "7550b3569be1898e34118d5ff28946f28d38bad617ae483f34ad6e3137f7f88e",  # raise_ops_agent tool get_raise_application
        "5c804254d7fb87aac711e7c0468809ed693ecd317f187837e595df2ed68fb650",  # sub_agents/raise_ops/tools/raise_tools.py get_raise_application
        #   figures` lists the brand's figures an answer may use besides the deck's own (read the deck with get_raise_doc), and `application.capTable.figures`, when the application has a capTable list, the brand's cap table figures for the whole application: use one of those only where your instruction says you may, and never otherwise.
        "2fb40eefc466618ba104ad8c959983569c4d1a67a2df11ba4a708e650236ddf2",  # raise_ops_agent tool get_raise_application
        "c01573dfbe6e13b485d8ff3fc1f7840f76aceaaab4c15f0daa322cd020e8caba",  # sub_agents/raise_ops/tools/raise_tools.py get_raise_application
        #   canAnswer` is false when the person isn't an admin: then never call answer_raise_application.
        "280ed837b22d73d36cb28cab2f6783a52cd234077ef375971d032d1c1a2294ac",  # raise_ops_agent tool get_raise_application
        "aed6dd883ecfceacae15f27e930e74bb7237534fb35140fb7f6a33a27e4bd5d4",  # sub_agents/raise_ops/tools/raise_tools.py get_raise_application
        #   Save your answers to an application's questions, each marked as Vizzy's on its page, for the team to check and copy into the form.
        "98f384ff34a2490e7e8c3043713b2334863c5b42c74b32cba1cbced0e2cc76dc",  # raise_ops_agent tool answer_raise_application
        "7d533b9d165fb2601968c3d546a52b7e213d9b7a4017818666a4818903a887ad",  # sub_agents/raise_ops/tools/raise_tools.py answer_raise_application
        #   Read it with get_raise_application first and pass the version you read, and only when its `canAnswer` is true.
        "03f6787fbfd2669866377dca635559c118a90c202d71c336bbb0c71e5780acd1",  # raise_ops_agent tool answer_raise_application
        "3a959766b3a780fc5fa90526f0ee65fdad0517d9fb6705c3167eb75064066b41",  # sub_agents/raise_ops/tools/raise_tools.py answer_raise_application
        #   Every figure must be in `figures`, the brand's deck or, when the application has a capTable list and only where your instruction says you may use one, `application.capTable.figures`; where you don't know, leave a gap like [Add: monthly revenue].
        "a37079573900e335a88af5b8ff38dede31b6c9753efe23793b41e020f03239eb",  # raise_ops_agent tool answer_raise_application
        "9a72b431ef64eb3f035b4843a70ecc159587adfebf2d5ab0291eb157c630321a",  # sub_agents/raise_ops/tools/raise_tools.py answer_raise_application
        #   Returns: A status dict to relay, with `warnings` (what to check in each answer), `skipped` (the questions left because someone on the team wrote them, each with its id and number: say which, and ask the founder before sending them again with replace true) and a card the chat shows, linking to the application.
        "58286cbd8347f06b8120c63fdb3c67517d4c7fd4ca3f18438e3465d359c6c461",  # raise_ops_agent tool answer_raise_application
        "8a8d4324f4ca9fa4eee6f73507c869e0ccfa5df3c64a9ff72662d25a7e494007",  # sub_agents/raise_ops/tools/raise_tools.py answer_raise_application

        # From the instruction builder's docstrings: which switch adds which block:
        #   Adds What investors said only while the app sends `raiseReasons` "1" (RAISE_REASONS_ENABLED on and the brand granted the Raise kit; "" clears it), and Investors that fit only while it sends `raiseShortlist` "1" (RAISE_SHORTLIST_ENABLED, likewise), and Questions from investors only while it sends `raiseRoomQuestions` "1" (ROOM_QUESTIONS_ENABLED, the Raise kit and room_chat), and Your data room only while it sends `raiseRoom` "1" (RAISE_ROOM_VIZZY_ENABLED and the Raise kit), and Application drafts only while it sends `raiseApplications` "1" (RAISE_APPLICATIONS_ENABLED and the Raise kit), with Cap table figures in application drafts only while it sends `raiseCapTable` "1" too (RAISE_CAP_TABLE_ENABLED).
        "99d3b711db89bae00cadf4fee8c059a9339d75dcec2c92cc5a84717e29f3bb32",  # sub_agents/raise_ops/instruction_builder.py (module)
        #   Application drafts are on for this brand: the app sends `raiseApplications` "1", or "" once they aren't.
        "eb3517d6ce014978b287a77e0b98b404f6df27abb9a5ed5157490bad7656cf83",  # sub_agents/raise_ops/instruction_builder.py applications_on
        #   The cap table in application drafts is on: the app sends `raiseCapTable` "1" with application drafts on, or "" once it isn't.
        "3c0bfcde0b6aba2ed5e8c8fa6b5af84ac459988e35aa564db93e23d7c23b9518",  # sub_agents/raise_ops/instruction_builder.py cap_table_applications_on

        # From Raise Ops' tool messages and tool descriptions in its client and tools modules:
        #   Application drafts from chat aren't switched on in this environment yet.
        "0a08c4cdd108d279b8a4a9472248b2b6219de6e61d82a0a07034c2102420e458",  # sub_agents/raise_ops/tools/raise_client.py _APPLICATIONS_OFF
        #   Only an admin can save answers to an application.
        "60edebd0f6c5dfee2229c632a110d89815df1144adc7a0907bedecb780d8eb65",  # sub_agents/raise_ops/tools/raise_client.py _APPLICATIONS_ERRORS
        #   I'll list them with get_raise_application.
        "836d65f0b38ebded8bbcaeda05c7dcc987fa6cb42a40d4dd80aebf15ffaf225c",  # sub_agents/raise_ops/tools/raise_client.py _APPLICATIONS_ERRORS
        #   Application drafts from chat aren't set up in this environment yet.
        "695da39cda766acfd40e4a951ed13103e3b8d6a71d6e12505e7a0b1e9c2dab6e",  # sub_agents/raise_ops/tools/raise_client.py _APPLICATIONS_ERRORS
        #   One application's questions and answers, or the list with no id.
        "ed4e357fa5a5328bf2aecc9a7d56460298ec1cad40bd6a9f600c9f6d5afa17e0",  # sub_agents/raise_ops/tools/raise_client.py get_application
        #   Call get_raise_application with no id to list the applications, then pass one's id (rap_...).
        "5a8a4805230bea4c8319f438b0c3178f46ffa1cbf2b0905c34d2ca432edae700",  # sub_agents/raise_ops/tools/raise_client.py get_application
        #   Read the application with get_raise_application first, then pass its id (rap_...).
        "3a68079e0cae2a96430314e3c4301bca3429d0fc2b77deefdb73d8e01b72cc09",  # sub_agents/raise_ops/tools/raise_client.py answer_application
        #   Read the application with get_raise_application first, then pass the version it shows.
        "039e45d82c7e8692920712f6928a19da2abd2a160f80e0a2b26d853eec7820a3",  # sub_agents/raise_ops/tools/raise_client.py answer_application
        #   Pass each answer with its question's id (aq_...) from get_raise_application.
        "baa4850bbfab7d035bc597ad7cdc96eb1c36800aeedaeac54d7b23e5782a8fa6",  # sub_agents/raise_ops/tools/raise_client.py answer_application
        #   Save at most {} answers at a time: send the rest in a second call after reading the application again.
        "eb331576e91f0a85553acb92c170b5432baf1d7b34b8adbb2b89cce148b7727c",  # sub_agents/raise_ops/tools/raise_client.py answer_application
        #   answers at a time: send the rest in a second call after reading the application again.
        "7c4ff070c6c7032286771b2e43c58d87a032bbf251a29cd9758f9c18589e297c",  # sub_agents/raise_ops/tools/raise_client.py answer_application
        #   Application drafts aren't switched on for this brand yet.
        "d4ebada72046d3fe987bb4eb7135aba12bbe2c43a5800e126c240fe0b42665f7",  # sub_agents/raise_ops/tools/raise_tools.py _APPLICATIONS_OFF
    }
)


def _sentences(text: str) -> "list[str]":
    out: "list[str]" = []
    for chunk in re.split(r"\n\s*(?:[-*]\s+|#+\s+|\d+\.\s+)|\n\s*\n", text):
        out += [s.lstrip("-*>` ") for s in re.split(r"(?<=[.!?])\s+", " ".join(chunk.split())) if s.strip()]
    return out


# A markdown heading on its own line: the section a sentence is under is part of its place.
_HEADING = re.compile(r"^[ \t]*#{1,6}[ \t]+(\S[^\n]*?)[ \t]*$", re.MULTILINE)


def _placed(where: str, text: str) -> "list[tuple[str, str]]":
    """Each sentence in a text with its place: where the text is, and the heading of the section it is under."""
    out: "list[tuple[str, str]]" = []
    bounds = [(0, "")] + [(m.start(), m.group(1)) for m in _HEADING.finditer(text)]
    for i, (start, heading) in enumerate(bounds):
        end = bounds[i + 1][0] if i + 1 < len(bounds) else len(text)
        place = f"{where} # {heading}" if heading else where
        out += [(place, sentence) for sentence in _sentences("\n" + text[start:end])]
    return out


def _digest(place: str, sentence: str) -> str:
    """A sentence's hash at its place, its words with spaces aside, as REVIEWED_APPLICATION_SENTENCES keeps it."""
    return hashlib.sha256((place + "\n" + " ".join(sentence.split())).encode()).hexdigest()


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
    """Each agent's instruction (built with every switch on, and with none), description and tools' docstrings,
    each with where it is: the agent's name and the field, or the tool's name."""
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
                for state in (_EverySwitch(), {}):
                    out.append((f"{agent.name} {field}", value(types.SimpleNamespace(state=state))))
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


def _target_names(node: ast.AST) -> "list[str]":
    """The names an assignment sets: a variable, an attribute's name, a subscripted variable, or each in a tuple."""
    if isinstance(node, ast.Name):
        return [node.id]
    if isinstance(node, ast.Attribute):
        return [node.attr]
    if isinstance(node, ast.Subscript):
        return _target_names(node.value)
    if isinstance(node, (ast.Tuple, ast.List)):
        return [name for element in node.elts for name in _target_names(element)]
    return []


def _named_nodes(tree: ast.AST) -> "list[tuple[str, ast.AST]]":
    """Every node in a module with the name of where it is, which moving lines never changes: the function or
    class it is in, the variable it is assigned to and the keyword it is passed as, joined by dots."""
    out: "list[tuple[str, ast.AST]]" = []

    def visit(node: ast.AST, scope: "tuple[str, ...]") -> None:
        out.append((".".join(scope), node))
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
            scope = scope + (node.name,)
        elif isinstance(node, (ast.Assign, ast.AnnAssign, ast.AugAssign)):
            targets = node.targets if isinstance(node, ast.Assign) else [node.target]
            names = [name for target in targets for name in _target_names(target)]
            scope = scope + (",".join(names),) if names else scope
        elif isinstance(node, ast.keyword) and node.arg:
            scope = scope + (node.arg,)
        for child in ast.iter_child_nodes(node):
            visit(child, scope)

    visit(tree, ())
    return out


def _module_texts() -> "list[tuple[str, str]]":
    """Every string in every module of the package, tests aside: text behind any switch, or not yet wired. Each
    with where it is: the module's path and the name of where it is in the module (_named_nodes)."""
    out: "list[tuple[str, str]]" = []
    for path in sorted(_ROOT.rglob("*.py")):
        rel = path.relative_to(_ROOT)
        if rel.parts[0] in ("tests", ".venv") or "__pycache__" in rel.parts:
            continue
        for name, node in _named_nodes(ast.parse(path.read_text(encoding="utf-8"), str(path))):
            text = _joined(node)
            if text and len(text) > 12:
                out.append((f"{rel} {name or '(module)'}", text))
    return out


def _mentioning(texts: "list[tuple[str, str]]") -> "dict[str, tuple[str, str]]":
    """Each sentence in some texts that mentions an application's answers, at each place it is, by its hash there."""
    found: "dict[str, tuple[str, str]]" = {}
    for where, text in texts:
        for place, sentence in _placed(where, text):
            if _mentions(sentence):
                found.setdefault(_digest(place, sentence), (place, sentence))
    return found


def _unreviewed(texts: "list[tuple[str, str]]", reviewed: "frozenset[str]" = REVIEWED_APPLICATION_SENTENCES) -> "list[str]":
    """The sentences that mention an application's answers and aren't on the reviewed list for their place, each
    with its place and the lines to add once it has been read."""
    return sorted(
        f'{place}\n        #   {sentence}\n        "{digest}",  # {place}'
        for digest, (place, sentence) in _mentioning(texts).items()
        if digest not in reviewed
    )


def test_every_instruction_that_mentions_an_applications_answers_was_reviewed():
    agents, modules = _agent_texts(), _module_texts()
    # Both reads find what they should: every agent, Raise Ops with application drafts on, and the modules.
    names = {where.split(" ")[0] for where, _ in agents}
    assert {"vizzybl_marketing_root", "raise_ops_agent", "content_ops_agent", "campaign_ops_agent", "lifecycle_ops_agent"} <= names
    assert any("# Application drafts" in text for _, text in agents)
    assert any(where.startswith("raise_ops_agent tool get_raise_application") for where, _ in agents)
    assert any(where.startswith("sub_agents/raise_ops/prompts/instruction.py") for where, _ in modules)
    # A module's places name where a string is, never a line number, so moving lines changes no key.
    assert not any(re.search(r"\.py:\d", where) for where, _ in modules)
    unreviewed = _unreviewed(agents + modules)
    assert not unreviewed, _MESSAGE + "\n\n" + "\n\n".join(unreviewed)


def test_a_reviewed_sentence_copied_to_another_place_fails_until_it_is_listed_there():
    """Round 12: review-d2r12's agent copy E4 put Application drafts' reviewed figure rule into the draft answer
    bullet of Questions from investors, where it reads as letting `capTable` figures into answers to investors."""
    from root_agent_pkg.sub_agents.raise_ops.prompts.instruction import RAISE_APPLICATIONS_CAP_FIGURE_RULE

    texts = _agent_texts() + _module_texts()
    assert not _unreviewed(texts)
    anchor = "never a figure only the question has."
    copied = [(where, text.replace(anchor, anchor + " " + RAISE_APPLICATIONS_CAP_FIGURE_RULE)) for where, text in texts]
    unreviewed = _unreviewed(copied)
    assert {entry.split("\n")[0] for entry in unreviewed} == {
        "raise_ops_agent instruction # Questions from investors",
        "sub_agents/raise_ops/prompts/instruction.py RAISE_ROOM_QUESTIONS_INSTRUCTION # Questions from investors",
    }
    assert all(" ".join(RAISE_APPLICATIONS_CAP_FIGURE_RULE.split()) in entry for entry in unreviewed)
    # Every listed sentence fails at any other place.
    for place, sentence in _mentioning(texts).values():
        assert _unreviewed([("added", sentence)]), sentence
        assert _unreviewed([(place.split(" # ")[0], "# Another section\n" + sentence)]), sentence


def test_the_reviewed_list_holds_only_sentences_still_in_an_instruction():
    """A sentence taken out or changed leaves its old hash behind: it comes out of the list, so the list
    is what Vizzy reads today and a diff shows the old sentence go and the new one come."""
    today = set(_mentioning(_agent_texts() + _module_texts()))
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
        listed = REVIEWED_APPLICATION_SENTENCES | {_digest(place, s) for place, s in _placed("added", _added(sentence)[0][1])}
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
        + _digest("added", "Turn an application's answers into a LinkedIn post.")
        + '",  # added'
    )
    assert "a deck, an update, a post, a page, a room note or an answer to an investor" in _MESSAGE and "REVIEWED_APPLICATION_SENTENCES" in _MESSAGE
