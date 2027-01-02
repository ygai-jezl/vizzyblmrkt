import { H1, H2, Lead, P, Pairs, UL } from "@/components/developers/Doc";
import { BeforeAndUnlocks, Checks, Messages, Meta, NextPage, Open, Steps } from "@/components/help/blocks";
import type { HelpBodyProps } from "@/lib/help/pages";
import { COPY_KINDS } from "@/lib/pressReleases/copy";
import { PRESS_RELEASE } from "@/lib/pressReleases/kind";
import { RELEASE_LIMITS as L } from "@/lib/pressReleases/types";
import { RELEASE_CHECK_WORDS as CHECK, RELEASE_COPY_WORDS as COPY, RELEASE_GAPS, RELEASE_KIND_WORDS, RELEASE_PAGE_WORDS as W } from "@/lib/pressReleases/words";

/**
 * /help/write-a-press-release (PRESS_RELEASES_ENABLED, Work task 116): from a brand's news to a press
 * release an admin has approved, and copying it into another service. Every label is quoted from
 * src/lib/pressReleases/words.ts, as the screens show them. Its bike shop is made up. Client safe: the
 * How to drawer loads it.
 */
export default function WriteAPressReleaseHelp({ ideaWords }: HelpBodyProps = {}) {
  return (
    <article>
      <H1>Write a press release</H1>
      <Lead>
        Tell YouGrow your news and it writes the press release. You check every word, an admin approves it, and you copy it into any press release
        service.
      </Lead>
      <Meta items={["About 20 minutes for your first one", "Anyone on your team writes, an admin approves", "Whenever you have news"]} />

      <BeforeAndUnlocks
        before={
          <>
            <li>Your news: what happened, where and when</li>
            <li>Somebody to quote, and somebody a journalist can reach</li>
            <li>
              A programme to start it in (<Open href="/help/programmes-and-knowledge">Programmes and knowledge</Open>)
            </li>
          </>
        }
        unlocks={
          <>
            <li>A press release to paste into a service, an email or your own site</li>
            <li>A quicker next one: your press contact and the lines about you are kept</li>
          </>
        }
      />

      <H2 id="start">Start one</H2>
      <Steps>
        <li>
          Open your programme, then <strong>Drafts</strong>. If the wizard isn&apos;t open, press <strong>+ New workflow</strong>. Give it a name your
          team will know.
        </li>
        <li>
          Under <strong>Scope</strong>, type your news in the <strong>Spark</strong> box. One line will do for now.
        </li>
        <li>
          Under <strong>Topology</strong>, pick <strong>{PRESS_RELEASE}</strong> as the <strong>Hub channel</strong>, then press{" "}
          <strong>Build workflow</strong>. It opens on a page of its own.
        </li>
        <li>
          Under <strong>{W.news}</strong>, add what is missing and press <strong>{W.write}</strong>. It can take a minute, and it uses AI credits. To
          start from an empty page, press <strong>{W.byHand}</strong>.
        </li>
      </Steps>
      <P>
        Or ask Vizzy in the chat: &quot;Write a press release. From 3 February our repair van stops in 12 villages with no bike shop.&quot;
      </P>

      <H2 id="news">Say what the news is</H2>
      <P>YouGrow writes from this and from what it knows about your brand. The more you say here, the less there is to fill in later.</P>
      <UL>
        <li>What happened, where, and on which day.</li>
        <li>Who can speak about it: their full name, and what they do.</li>
        <li>The numbers it should give, such as a price.</li>
      </UL>
      <P>
        For example: &quot;From 3 February a repair van stops in 12 villages near Hexley that have no bike shop. A service costs £35. Ida Marsh, our
        founder, can speak about it.&quot;
      </P>

      <H2 id="finish">Finish it</H2>
      <P>
        You see the release as a journalist will read it. Click any words to change them where they stand: the headline, the day, a paragraph, a
        quote or the name under it. It saves by itself as you type, and <strong>{W.undo}</strong> takes back any change, one the AI made too.
      </P>
      <P>
        What YouGrow doesn&apos;t know, it leaves as a gap in square brackets, such as <strong>{RELEASE_GAPS.web}</strong>. Beside your words,{" "}
        <strong>{W.checks}</strong> keeps the list:
      </P>
      <Pairs
        head={["On the list", "What it means"]}
        rows={[
          ["A dashed circle", "To do first: a part with no words, a gap to fill in, or a quote nobody has agreed to. Press the line to go there."],
          ["An eye", "Worth a look. It is yours to take or leave, and it never stops you."],
          ["A tick", "Checked, and fine."],
        ]}
      />
      <P>It looks for:</P>
      <UL>
        <li>
          A number the AI wrote that you didn&apos;t give it, or that only an angle it suggested had. Check it, then press <strong>{W.right}</strong>.
        </li>
        <li>Words that read like an advert, and exclamation marks.</li>
        <li>A first line whose day has passed.</li>
        <li>A headline over {L.headline} characters, which some services refuse.</li>
        <li>A link that can count as spam.</li>
        <li>News about money from investors. Check that with a lawyer before it goes out.</li>
      </UL>
      <P>
        It can look for advert words, numbers in words and money from investors in English only. In any other language it asks you to read the release
        through for all three.
      </P>

      <H2 id="quotes">Quote people who agreed</H2>
      <P>
        YouGrow may suggest a quote. It only gives one to somebody you named, or leaves a gap for the name. It stays a{" "}
        <strong>{W.suggested}</strong>, and nobody can approve the release, until that person has agreed to it.
      </P>
      <Steps>
        <li>Send the person the exact words, and change what they would say differently.</li>
        <li>
          When they agree, tick <strong>{W.hasAgreed("Ida Marsh")}</strong>.
        </li>
      </Steps>
      <P>
        From then on the quote stays word for word, even when you press <strong>{W.again}</strong> or ask Vizzy for a change. Change it yourself and the
        tick comes off, so ask the person again.
      </P>

      <H2 id="contact">Say who you are, and who to ask</H2>
      <UL>
        <li>
          <strong>{W.contact}</strong>: an admin gives a name, and an email address or a phone number. It is kept once for your brand, and every copy
          of every press release ends with it. The AI and Vizzy never see it.
        </li>
        <li>
          <strong>{W.about("your company")}</strong>: a few lines about you. Once an admin approves a release, your next one starts with them.
        </li>
      </UL>

      <H2 id="approve">Approve it</H2>
      <P>
        An admin presses <strong>{W.approve}</strong> once nothing is left to do. Vizzy can&apos;t approve a press release, or say that somebody
        agreed to a quote. Change the words after that, and they need approving again. Admins also find a release that is waiting for them in{" "}
        <Open href="/help/review-and-approvals">Review</Open>.
      </P>

      <H2 id="copy">Copy it into another service</H2>
      <Steps>
        <li>
          Press <strong>{COPY.open}</strong>, then pick one under <strong>{COPY.as}</strong>.
        </li>
        <li>
          Read what gets copied, press <strong>{COPY.copy}</strong>, and paste it where you need it.
        </li>
      </Steps>
      <Pairs head={[COPY.as, "When to use it"]} rows={COPY_KINDS.map((kind) => [COPY.kinds[kind].name, COPY.kinds[kind].hint])} />
      <P>
        YouGrow can&apos;t publish a press release for you yet, so you send it out from the service you paste it into. A copy made before an admin
        approves it starts with &quot;{COPY.draft}&quot;, so nobody takes it for the final one.
      </P>

      <H2 id="vizzy">Change it from the chat</H2>
      <P>
        With the release open, ask Vizzy: &quot;make the first paragraph shorter&quot;, or &quot;add that booking opens on Monday&quot;. Vizzy changes
        that and leaves the rest word for word. Quotes people agreed to, and the lines about your company, only change on the page. The new words show
        there by themselves, and <strong>{W.undo}</strong> brings back the ones you had. A change uses AI credits too.
      </P>

      <H2 id="together">When two people change it</H2>
      <P>
        If someone else saves the release while you have it open, or an admin approves it, nothing of yours goes over theirs. You&apos;re asked which
        one to keep: <strong>{W.useTheirs}</strong> or <strong>{W.keepMine}</strong>. After {W.useTheirs}, {W.undo} brings yours back.
      </P>

      <H2 id="check">Check it worked</H2>
      <Checks>
        <li>
          The release says <strong>{W.approved}</strong> at the top.
        </li>
        <li>The copy has no square brackets, and doesn&apos;t start with &quot;{COPY.draft}&quot;.</li>
        <li>It ends with somebody a journalist can reach.</li>
      </Checks>

      <H2 id="messages">If you see this</H2>
      <Messages
        rows={[
          [W.notWritten, `The AI took too long, or gave nothing that could be used. Your news is kept. Press ${W.write} or ${W.again} once more.`],
          [W.noAnswer, `The connection dropped before YouGrow could say how it went. Press ${W.lookAgain}. If it worked, the page shows it, and ${W.undo} still brings back the words you had.`],
          [W.leaveWriting, `Stay until it is done. Then ${W.undo} can bring back the words you had.`],
          [W.changed, "Pick one. Undo brings the other back if you picked theirs."],
          [W.approvedWhile, `If your change can wait, press ${W.useTheirs}. If it can't, press ${W.keepMine} and ask for a new approval.`],
          [W.noRoom, "Make it shorter. Journalists read the first paragraph, and seldom more than a page."],
          [CHECK.contact, `Ask an admin to fill in ${W.contact}, under your words.`],
          [W.contactNeeds, "A name alone is no use to a journalist. Add one way to reach that person."],
          [RELEASE_KIND_WORDS.notIncluded, "Ask whoever runs your copy of YouGrow. Press releases can be open to some brands before others."],
          [W.off, "Ask whoever runs your copy of YouGrow. What you wrote is kept, and an admin can still take the press contact out."],
        ]}
      />

      <NextPage slug="write-a-press-release" ideaWords={ideaWords} />
    </article>
  );
}
