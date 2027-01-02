import { H2, Lead, P, Pairs, UL } from "@/components/developers/Doc";
import { BeforeAndUnlocks, Checks, Messages, Meta, NextPage, Open, Steps } from "@/components/help/blocks";
import { BRAND_SKILL_LIMITS as L } from "@/lib/types/brandSkill";
import { isCarouselsEnabled } from "@/lib/carousel/flags";
import { STORY_SLIDES } from "@/lib/carousel/edit";
import { EDITOR_WORDS } from "@/lib/carousel/words";
import { isBrandSkillsWritersEnabled } from "@/lib/brandSkills/flags";
import { DRAFT_SKILLS_COPY } from "@/components/admin/workspace/create/draftSkillsWords";
import { isPressReleasesEnabled } from "@/lib/pressReleases/flags";
import { INTRO_WORDS } from "@/lib/raise/said/words";
import { OUTLINE_SKILL_CHANGED, OUTLINE_SKILL_REFUSED } from "@/lib/content/blog/outlineView";
import type { HelpBodyProps } from "@/lib/help/pages";

/**
 * /help/skills (BRAND_SKILLS_ENABLED, Work task 59): write a skill, bring one from Claude, turn it
 * on, how Vizzy uses it and what it never does. With BRAND_SKILLS_WRITERS_ENABLED (`skillsWriters`:
 * the drawer passes the server's), the writers that follow one too, with CAROUSELS_ENABLED
 * (`carousels`) the one that writes a carousel, and with press releases on (PRESS_RELEASES_ENABLED,
 * `pressReleases`) that they go by the skills for articles. Client safe: the How to drawer loads it.
 */
export default function SkillsHelp({ ideaWords, skillsWriters = isBrandSkillsWritersEnabled(), carousels = isCarouselsEnabled(), pressReleases = isPressReleasesEnabled() }: HelpBodyProps = {}) {
  const words = L.MAX_WORDS_ON.toLocaleString("en");
  return (
    <>
      <h1 className="text-3xl font-semibold tracking-tight">Skills</h1>
      <Lead>Write down how your team does a job, once, and Vizzy follows it when that job comes up. Already have skills in Claude? Bring them with you.</Lead>
      <Meta items={["10 minutes", "Anyone in the brand", "An admin turns one on"]} />

      <BeforeAndUnlocks
        before={
          <>
            <li>One job your team does the same way each time</li>
            <li>An admin, to turn the skill on</li>
          </>
        }
        unlocks={
          <>
            <li>Vizzy does that job your way, without being told again</li>
            <li>A line under each answer that names the skill it used</li>
            {skillsWriters ? <li>Articles, posts, newsletters, emails, journeys and first intros to investors written that way too, once you tick their job</li> : null}
          </>
        }
      />

      <H2 id="what">What to put in a skill</H2>
      <P>
        A skill is for one job. What is always true about your brand, such as its tone or the words you never use, goes in{" "}
        <Open href="/help/your-brand#voice">Brand voice</Open>, which everything YouGrow writes follows.
      </P>
      <Pairs
        head={["Your business", "A skill it might have"]}
        rows={[
          ["A plant shop", "Restock post. Use when a plant is back in stock. Say the plant and its pot size first, then the price, then one care tip. Never say how many are left."],
          ["A clinic", "Reply to a booking question. Use when someone asks about times or costs. Give the opening hours, link to the booking page, and never give medical advice."],
          ["A software company", "Release note. Use when a feature ships. Start with what people can do now, then where to find it. No version numbers."],
        ]}
      />

      <H2 id="write">Write a skill</H2>
      <Steps>
        <li>
          Open <Open href="/admin/brand-kit/skills">Brand › Skills</Open> and press <strong>Write a skill</strong>.
        </li>
        <li>
          Give it a <strong>Name</strong> and fill in <strong>Use when</strong>. Vizzy picks a skill by these words, so say when it fits, and
          when it doesn&apos;t.
        </li>
        <li>
          Write the <strong>Instructions</strong> as you would for a new teammate: the steps, what good looks like, and what to leave out.
        </li>
        {skillsWriters ? (
          <li>
            Tick the <strong>Jobs it is for</strong> if YouGrow&apos;s <Open href="/help/skills#writers">writers</Open> should follow it as well as Vizzy.
          </li>
        ) : null}
        <li>
          Press <strong>Save</strong>. It starts off. If you aren&apos;t an admin, it waits for one.
        </li>
      </Steps>

      <H2 id="claude">Bring a skill from Claude</H2>
      <P>YouGrow reads the same SKILL.md files that Claude does, so a skill you made there can come across with the files that belong to it.</P>
      <Steps>
        <li>
          In Claude, open your skills (under Customize or Plugins), open the skill, press the <strong>...</strong> button and pick Download.
          In Claude Code, a skill is a folder: make a .zip of the folder that holds SKILL.md.
        </li>
        <li>
          In YouGrow, open <Open href="/admin/brand-kit/skills/import">Brand › Skills › Import a skill</Open> and choose the .zip, .skill or
          SKILL.md, or paste its words.
        </li>
        <li>
          Read what the check says, and fix <strong>Use when</strong> if it doesn&apos;t say when your team would want it.
        </li>
        <li>
          Save it. It always comes in switched off, and what you brought stays as version 1.
        </li>
      </Steps>
      <Pairs
        head={["The check says", "What it means"]}
        rows={[
          ["Ready", "Nothing in it looks like it needs a tool or a missing file."],
          ["Needs a look", "Some lines mention tools or files Vizzy may not have. Read them, or press Ask Vizzy to adapt it for a draft that works here."],
          ["Can't fully run", "It comes with scripts. They are kept for export and never run. Vizzy follows the rest."],
        ]}
      />

      <H2 id="turn-on">Turn it on or off</H2>
      <P>
        Only an admin can. Open the skill, read it, and press <strong>Turn on version 1</strong>, or whichever version is newest. Up to{" "}
        {L.MAX_ON} skills can be on at once, each up to {words} words. If someone changes a skill that is on, the version in use stays until an admin
        turns on the new one.
      </P>
      <P>
        To stop using one, press <strong>Turn off</strong>. It leaves Vizzy&apos;s list on the next message. A chat that already used it may still
        follow it, so start a new one.
      </P>

      <H2 id="vizzy">How Vizzy uses it</H2>
      <P>
        On each message Vizzy sees the name and <strong>Use when</strong> of the skills that are on. When your ask clearly fits one, it reads
        that skill and follows it, at most two in one answer. You can also ask for one by name: &quot;use Restock post for the
        monstera&quot;.
      </P>
      <UL>
        <li>What you ask for comes first. If you ask for something else than the skill says, you get what you asked for.</li>
        <li>A skill never gives Vizzy a new power, and never skips a confirmation, even when its words say to.</li>
        <li>In a chat, Vizzy never sees a draft of a skill, a version that isn&apos;t on, a script, or characters you can&apos;t see.</li>
        <li>
          {skillsWriters ? (
            <>
              Some <Open href="/help/skills#writers">writers</Open> follow skills too. When Vizzy hands one of them the job, it leaves the skill to that writer and tells you which one the
              draft followed. The writers behind pages and decks follow your Brand voice and what Vizzy passes on.
            </>
          ) : (
            "Only Vizzy reads skills today. The writers behind articles, posts, journeys, pages and decks follow your Brand voice and what Vizzy passes on."
          )}
        </li>
      </UL>
      <P>
        An answer that used one says <strong>Used:</strong> and its name. If it wasn&apos;t right for that ask, you can press{" "}
        <strong>Not for this</strong>. That is optional, and it doesn&apos;t change the skill: to change when Vizzy picks it, edit its{" "}
        <strong>Use when</strong>. YouGrow keeps which skill and version an answer {skillsWriters ? "or a draft " : ""}used, how long {skillsWriters ? "it" : "the answer"} took, how much AI it used and any Not for this,
        without your words or who you are. There is no end date on these for now, and they stay if you remove the skill.
      </P>

      {skillsWriters ? (
        <>
          <H2 id="writers">How your writers follow it</H2>
          <P>
            Tick a job on the skill, and the writer for that job follows it whenever it fits what is being written: when you press{" "}
            <strong>Generate</strong>, when Vizzy starts the piece and when the autopilot does. With no job ticked, only Vizzy uses the skill.
          </P>
          <Pairs
            head={["Tick", "What follows it"]}
            rows={[
              ["Articles", pressReleases ? "Blog articles, from the outline on, and press releases" : "Blog articles, from the outline on"],
              ["Posts", `Social posts, teasers and promos in a content workflow${carousels ? ", and the carousel on a LinkedIn post" : ""}`],
              ["Newsletters", "Newsletter issues"],
              ["Emails", "Emails in a content workflow, one-off emails to a waitlist, invites, and each email in a journey"],
              ["Investors and funding", "The first intro to an investor. Follow-ups, updates and decks don't follow skills yet"],
              ["Pages, Replies, Planning", "Only Vizzy, for now"],
            ]}
          />
          <UL>
            <li>Your brief comes first, then the skill, then what YouGrow learned from your earlier edits.</li>
            <li>A skill never makes a writer invent a figure or skip a source, even when its words say to.</li>
            <li>
              In a journey, YouGrow checks every email at once, and each follows only the skills that fit it. A skill for reminders leaves the welcome
              email alone.
            </li>
            <li>
              An intro to an investor can offer or ask for a length of time you wrote in the skill, such as 6 weeks of updates or 20 minutes. Any other
              figure has to be on your deck, such as months of runway or hours you save a customer. Your valuation and other terms stay out, even when
              the skill has them.
            </li>
            <li>
              A draft follows at most two skills, and {L.MAX_WORDS_IN_A_DRAFT.toLocaleString("en")} words in all with the text files they name. A skill
              is never cut short: if two are too long together, the one that fits best is used, and the line under the draft says so.
            </li>
            <li>
              A skill can set how long an article is, unless your brief does. Either way the most is {L.MAX_ARTICLE_WORDS.toLocaleString("en")} words.
            </li>
            <li>Writers have no tools and never run scripts, so they skip any line that needs one.</li>
          </UL>
          <P>
            Under the draft, <strong>Used:</strong> names the skill. If it wasn&apos;t right for that piece, press <strong>Not for this</strong>, then{" "}
            <strong>Regenerate</strong>: the skill stays off that piece from then on, and nothing else changes. Turn a skill off or change it, and the
            next draft follows what is on then. Drafts already written stay as they are.
          </P>
          <P>
            A one-off email, a journey and an intro have the same line. A journey&apos;s says how many of its emails followed each skill. There,{" "}
            <strong>Not for this</strong> leaves the skill out of the next draft of it you ask for on that page: press <strong>Draft copy options</strong> for an
            email, <strong>Generate</strong> for a journey or <strong>Draft it again</strong> for an intro.
          </P>
          {carousels ? (
            <P>
              A carousel has a line of its own, on the post under <strong>{EDITOR_WORDS.card}</strong>. YouGrow picks its skills apart from the
              post&apos;s, so one can be for carousels only: say so in <strong>Use when</strong>. What a skill says to open with goes on the first
              slide, and what it says to end with goes on the last. <strong>Not for this</strong> there is about the slides only: then ask Vizzy
              to make the carousel again. Whatever a skill says, Vizzy writes {STORY_SLIDES.least} to {STORY_SLIDES.most} slides and no emoji.
            </P>
          ) : null}
          <P>
            An article&apos;s outline follows the skill too. Press <strong>Not for this</strong> on the article, change the skill or turn it off, and
            YouGrow makes a new outline the next time you press Generate. An outline your team changed stays as you left it.
          </P>
        </>
      ) : null}

      <H2 id="export">Take it with you</H2>
      <P>
        Press <strong>Export</strong> on a skill for a .zip in the same open shape, with every file it came with, scripts too. It opens in Claude and
        other tools that use SKILL.md.
      </P>

      <H2 id="check">Check it worked</H2>
      <Checks>
        <li>The skill says its version is on in Brand › Skills</li>
        <li>Ask Vizzy for that job in a new chat. The answer follows the skill, and says Used: with its name under it</li>
        <li>Ask for something close that it isn&apos;t for. The line shouldn&apos;t be there</li>
        {skillsWriters ? <li>Press Generate on a piece it fits. Used: and its name show under the draft</li> : null}
      </Checks>

      <H2 id="messages">Messages</H2>
      <Messages
        rows={[
          ["Someone saved a newer version while you had this open. Copy anything you want to keep, then reload the page.", "Two people changed the skill at once. Nothing was lost: reload, then add your words to the newest version."],
          ["There is no SKILL.md in it, so it isn't a skill.", "Make the .zip from the folder that holds SKILL.md, or bring the SKILL.md on its own."],
          ["Only an admin can do that.", "Ask an admin of the brand to turn the skill on or off."],
          ["That wasn't kept. Try again.", skillsWriters ? "Your Not for this didn't reach YouGrow. Press it again. On an answer from Vizzy you can also leave it: nothing depends on it." : "Your Not for this didn't reach YouGrow. Press it again, or leave it: nothing depends on it."],
          ...(skillsWriters
            ? ([
                [DRAFT_SKILLS_COPY.unread(), "The check took too long or didn't work. The draft is complete, just not written with a skill. On an email, a journey or an intro it names the button to press there."],
                [DRAFT_SKILLS_COPY.unreadIn(2, 7), "In a journey, the check worked for the other emails. Every email is complete. Generate the journey again to try those too."],
                [INTRO_WORDS.skillStopped("Investor intro"), "On an intro to an investor. The skill's own wording may ask for one of these. Change the skill, or write the intro from the short one."],
                [OUTLINE_SKILL_REFUSED, "On an article's outline, after a Not for this. Do nothing and the next draft plans again without the skill. Change the outline to keep it."],
                [OUTLINE_SKILL_CHANGED, "On an article's outline. Do nothing and the next draft plans again with the skills that are on now. Change the outline to keep it."],
              ] as Array<[string, string]>)
            : []),
        ]}
      />
      <P>Does Vizzy say it couldn&apos;t read the brand&apos;s skills? It carried on without them. Send your message again.</P>

      <NextPage slug="skills" ideaWords={ideaWords} />
    </>
  );
}
