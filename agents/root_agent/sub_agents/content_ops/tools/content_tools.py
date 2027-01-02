"""Content Ops FunctionTools — thin ADK wrappers over content_client.

IMPORTANT (same as the other sub-agents' tools): ADK resolves the parameter
annotations at runtime to find and strip the injected `tool_context`, so
`ToolContext` must be a real runtime import and this module must NOT use
`from __future__ import annotations`. The pure logic lives in content_client.py.
"""

from typing import List, Optional

from google.adk.tools import ToolContext

from ....callbacks.context_envelope import person_words
from . import content_client as client


def _state(tool_context: ToolContext) -> dict:
    return getattr(tool_context, "state", None) or {}


def get_content_context(tool_context: ToolContext) -> dict:
    """List the brand's content programmes (the one on screen first), their templates
    and recent plans, and the values a plan's intake accepts. Call this before drafting.
    Where blog articles are written from a brand map, `brandMap` lists its subjects and
    their questions (with each one's state when `statesKnown` is true: answered, in
    progress or open), for a blog article's subject_id and question_id. A large map
    (`atAnySize`) lists only the open questions of the buying `situations` the brand
    focuses on, each question with its situationId.

    Returns:
        {"programmes": [...], "brandMap"?: {...}, "allowed": {"objectives", "hubChannels", "spokeChannels", "topics", ...}}
    """
    return client.get_context(_state(tool_context))


def draft_content_plan(
    name: str,
    objective: str,
    spark: str,
    tool_context: ToolContext,
    hub_channel: str = "newsletter",
    spoke_channels: Optional[List[str]] = None,
    topics: Optional[List[str]] = None,
    hub_url: str = "",
    sequence_type: str = "",
    workspace_id: str = "",
    primary_question: str = "",
    buyer_questions: str = "",
    subject_id: str = "",
    question_id: str = "",
    situation_id: str = "",
    hero_style: str = "",
) -> dict:
    """Draft a content plan in a programme and save it as a DRAFT.

    The server lays out the pieces (a hub plus promo and spoke posts, or an email
    sequence) and writes the hub (or the emails) in the brand voice. Nothing is
    approved, scheduled or published. Where it is switched on, a blog hub is
    researched first (the questions buyers ask, the brand's own pages to link to,
    third-party sources checked on the page), written as an answer-first article
    with its sources, and fact-checked; the result's message says what was done.

    Args:
        name: A short plan name.
        objective: One of the allowed objectives from get_content_context.
        spark: The operator's idea, in their words. For a press release, the news: everything
            they said about it, and nothing they didn't.
        hub_channel: "newsletter" or "blog". Only when get_content_context lists it in
            allowed.hubChannels: "linkedin" for one LinkedIn post on its own, or
            "press_release" for one press release, with no other pieces.
        spoke_channels: Social channels to post on (allowed ids only).
        topics: Up to three allowed topic ids.
        hub_url: Only if the operator gave a link for people to land on.
        sequence_type: Only for the email_sequence objective.
        workspace_id: The programme. If empty, the programme on screen is used.
        primary_question: Blog hub only. The question the article answers, worded as a
            buyer would ask it. Leave empty and research finds it.
        buyer_questions: Blog hub only. Anything the operator said buyers ask, in
            their words. Leave empty if they said nothing.
        subject_id: Blog hub only, with a brandMap from get_content_context. The id of
            the subject the article is for, or "none" for none of them. Leave empty and
            research picks one.
        question_id: Blog hub only, with a brandMap. The id of the map question the
            article answers ("write this next"); set primary_question to its text too.
        situation_id: Blog hub only, with a brandMap that lists situations. The id of the
            buying situation the article is for (the article opens by meeting its reader
            there), or "none". Leave empty and research picks one.
        hero_style: Blog hub only, and only when the operator asked for a particular
            look for this article's hero image ("make the hero a photo"): one of
            product_noir, headline_card, data_story, type_poster, illustration, editorial_photo, soft_3d, paper_collage, natural_photo, product_still_life, brand_character, split_card or line_art. It applies to this article only. Leave empty for the brand's
            style.

    Returns:
        A status dict to relay (includes a card the chat shows with an Open link).
    """
    intake = client.build_intake(
        name, objective, spark, hub_channel, spoke_channels, topics, hub_url, sequence_type,
        primary_question, buyer_questions, subject_id, question_id, situation_id,
    )
    return client.draft_plan(_state(tool_context), workspace_id, intake, spark, hero_style)


def get_content_plan(tool_context: ToolContext, plan_id: str = "", workspace_id: str = "") -> dict:
    """Read a plan's pieces (ids, types, statuses and copy) before rewriting any.

    Where the brand keeps AI drafts, each piece also has an `edit` block: when its AI draft was
    written and by whom, and how a person changed it before approving it (share of words
    changed, sections added or cut, figures and links changed, times written again). The
    `meanings` say what each number means. Use it to answer "how much did we change this
    draft?"; it never changes anything. Where the brand keeps approved emails and hub pieces
    as examples, `followedExamples` names the approved pieces (workspaceId, planId, pieceId)
    the writer followed for that draft; read one with this tool to answer "what did you base
    this on?".

    A press release comes whole, with a `release` block: what is left `toDo` before an admin can
    approve it, and what is worth a `look`.

    Args:
        plan_id: The plan. If empty, the plan on screen is used.
        workspace_id: Its programme. If empty, the programme on screen is used.
    """
    return client.get_plan(_state(tool_context), workspace_id, plan_id)


def rewrite_content_nodes(
    node_ids: List[str],
    instructions: str,
    tool_context: ToolContext,
    plan_id: str = "",
    workspace_id: str = "",
) -> dict:
    """Rewrite chosen pieces of a plan from the operator's instruction (a DRAFT change).

    Pieces a person approved or scheduled can't be changed, and social pieces wait
    until the hub is approved; the tool says which, so you can tell the operator.

    In a press release only what the instruction asks for changes, and the message says what did.
    An approved one may be changed, which takes its approval off.

    Args:
        node_ids: The piece ids, from get_content_plan.
        instructions: What to change, in the operator's words.
        plan_id: The plan. If empty, the plan on screen is used.
        workspace_id: Its programme. If empty, the programme on screen is used.
    """
    return client.rewrite_nodes(_state(tool_context), workspace_id, plan_id, node_ids, instructions)


def draft_carousel(
    ask: str,
    tool_context: ToolContext,
    plan_id: str = "",
    post_id: str = "",
    workspace_id: str = "",
    start_again: bool = False,
) -> dict:
    """Make the carousel of one LinkedIn post: slides people swipe through, kept as a DRAFT.

    The server writes the slides from the post, in the brand's voice and look, shows the
    brand's own screenshots cropped to what matters, and looks each slide over. It takes one
    to two minutes. Nothing is approved, scheduled or posted: a person looks through the slides
    and approves the post. The post needs words first: with no post yet, draft one with
    draft_content_plan (hub_channel "linkedin"), then call this with the planId it gives.

    Args:
        ask: What the operator wants the carousel to say or show, in their words.
        plan_id: The plan that holds the post. If empty, the plan on screen is used.
        post_id: The post's piece id, only when the plan has more than one LinkedIn post.
        workspace_id: Its programme. If empty, the programme on screen is used.
        start_again: True only when the operator asked to start the carousel again in their own
            message this turn. The slides it has are replaced.

    Returns:
        A status dict to relay (includes a card the chat shows with an Open link).
    """
    if start_again and not client.person_asked_to_start_again(person_words(tool_context)):
        # Without it, a post that has no slides yet still gets its first ones.
        start_again = False
    return client.draft_carousel(_state(tool_context), workspace_id, plan_id, post_id, ask, start_again)


def change_carousel(
    change: str,
    slide: int,
    tool_context: ToolContext,
    ask: str = "",
    to: int = 0,
    slide_kind: str = "",
    screenshot: str = "",
    plan_id: str = "",
    post_id: str = "",
    workspace_id: str = "",
) -> dict:
    """Change one slide of a LinkedIn post's carousel (a DRAFT change); the others stay as they are.

    A carousel whose post a person approved or scheduled can't be changed. Call it once for each
    slide to change, one after another. Slide numbers come from get_content_plan or the last
    result, and move when a slide is added, removed or moved.

    Args:
        change: "words" (write the slide again), "picture" (show another part, or another
            screenshot), "add", "remove" or "move".
        slide: The slide's number, from 1. For "add", the slide the new one comes after (0 = first).
        ask: What should change, in the operator's words. Needed for words, picture and add.
        to: Only for "move": the number the slide should have.
        slide_kind: Only for "add": cover, screens, phone, numbers, words or close.
        screenshot: The name of one of the brand's screenshots to show, when the operator named
            one. If the result says it couldn't tell which, it lists the names.
        plan_id: The plan that holds the post. If empty, the plan on screen is used.
        post_id: The post's piece id, only when the plan has more than one LinkedIn post.
        workspace_id: Its programme. If empty, the programme on screen is used.
    """
    return client.change_carousel(
        _state(tool_context), workspace_id, plan_id, post_id, change, slide, ask, to, slide_kind, screenshot
    )
