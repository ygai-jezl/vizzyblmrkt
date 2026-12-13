import Link from "next/link";
import { notFound } from "next/navigation";
import { C, Code, Fields, H1, H2, Lead, Note, P, UL } from "@/components/developers/Doc";
import { docsOrigin } from "@/lib/developers/flags";
import { isSitesPanelEnabled } from "@/lib/sites/flags";
import { PAGE_REFUSALS } from "@/lib/sites/words";

/** Served (and listed) only while SITES_COMPONENTS_ENABLED and SITES_PAGE_KEYS_ENABLED are on. */
export default function PageComponentsDocs() {
  if (!isSitesPanelEnabled()) notFound();
  const origin = docsOrigin();
  const snippet = `<script src="${origin}/sites.js" defer></script>
<yg-waitlist key="ygp_..."></yg-waitlist>`;
  const events = `document.addEventListener("yg:joined", (e) => {
  // e.detail: { key, launch, test, share } or { key, launch, test, needsVerification: true }
});
document.addEventListener("yg:error", (e) => {
  // e.detail: { key, status, body }
});`;
  const style = `yg-waitlist {
  --yg-accent: #1f6f43;
  --yg-radius: 999px;
}
yg-waitlist::part(button) { text-transform: uppercase; }`;
  return (
    <article>
      <H1>Page components</H1>
      <Lead>
        Put a launch&apos;s waitlist on a page you host with one script and its page key. The parts sign people up through the same
        route as the hosted page, with the same questions, consent words, confirmation email, referral link and journey.
      </Lead>
      <Note>
        The page key (<C>ygp_…</C>) is public. A page is answered only when it is on one of the brand&apos;s verified domains, or as a
        test on localhost. The steps for brands are in <Link href="/help/waitlist-on-any-page">Put your waitlist on any page</Link>.
      </Note>

      <H2 id="snippet">The snippet</H2>
      <Code title="HTML">{snippet}</Code>
      <P>Load the script once on each page, as a classic or a module script. It calls the YouGrow it came from, with no cookies.</P>

      <H2 id="parts">The parts</H2>
      <Fields
        head={["Element", "Shows", "Notes"]}
        rows={[
          ["yg-waitlist", "The form, then You're in", "The launch's questions and consent words, in the visitor's language. After a confirm link, the place and share link."],
          ["yg-count", "People on the list", "Nothing while the launch hides counts. Add bare for the number alone."],
          ["yg-leaderboard", "Top referrers", "Masked, as on the hosted page. Nothing while the launch has no leaderboard."],
          ["yg-status", "Check my place", "By the email someone signed up with."],
          ["yg-share", "The share link and buttons", "After someone joins on the same page with the same key."],
        ]}
      />

      <H2 id="attributes">Attributes</H2>
      <Fields
        head={["Attribute", "Type", "Notes"]}
        rows={[
          ["key", "string", "Required. The launch's page key from its Page & widget tab."],
          ["test", "boolean", "Every sign-up is a test: never counted, gone after a day. Pages on localhost or 127.0.0.1 are always tests."],
          ["lang", "string", "The language to draw in, when the launch offers it. Otherwise the visitor's own."],
          ["bare", "boolean", "yg-count only: the number without words."],
        ]}
      />

      <H2 id="events">Events</H2>
      <Code title="JavaScript">{events}</Code>

      <H2 id="style">Styling</H2>
      <P>The parts draw in a shadow root and inherit the page&apos;s font and colour. Set these CSS variables to change the rest:</P>
      <UL>
        <li>
          <C>--yg-accent</C> and <C>--yg-accent-text</C>: the button
        </li>
        <li>
          <C>--yg-radius</C>, <C>--yg-border</C>, <C>--yg-field-bg</C>: fields and button
        </li>
        <li>
          <C>--yg-gap</C> and <C>--yg-muted</C>: spacing and quieter text
        </li>
      </UL>
      <P>
        Style inside with the parts <C>box</C>, <C>form</C>, <C>button</C>, <C>joined</C>, <C>share</C>, <C>consent</C>, <C>error</C>{" "}
        and <C>note</C>:
      </P>
      <Code title="CSS">{style}</Code>

      <H2 id="calls">The calls the parts make</H2>
      <P>
        Each call carries the page key in its address (<C>?key=ygp_…</C>), so even the browser&apos;s preflight names the launch. The
        answers echo the page&apos;s origin and never allow credentials.
      </P>
      <UL>
        <li>
          <C>GET /api/sites/form</C>: the launch&apos;s form settings (in the <Link href="/developers/api">API reference</Link>)
        </li>
        <li>
          <C>POST /api/waitlist/&#123;launch&#125;/signup</C>: a sign-up, with the page&apos;s address in <C>pageUrl</C>
        </li>
        <li>
          <C>POST /api/waitlist/&#123;launch&#125;/status</C>: Check my place, by <C>email</C> or by the <C>referralToken</C> a confirm
          link lands with
        </li>
        <li>
          <C>GET /api/waitlist/&#123;launch&#125;/leaderboard</C>: the masked leaderboard
        </li>
        <li>
          <C>POST /api/sites/visit</C>: one visit per page load, while the form settings say <C>countVisits</C>. It is sent as text, so
          the browser needs no preflight, and keeps the page&apos;s origin and path, its source and the browser class: no cookie, no IP
          address and no full referrer. A test page is never counted.
        </li>
      </UL>

      <H2 id="refusals">Refusals</H2>
      <P>A refused call answers with its reason in error and a message the form shows:</P>
      <Fields
        head={["error", "Status", "message"]}
        rows={[
          ["origin_not_verified", "403", PAGE_REFUSALS.origin_not_verified],
          ["page_key_unknown", "403", PAGE_REFUSALS.page_key_unknown],
          ["page_key_other_launch", "403", PAGE_REFUSALS.page_key_other_launch],
          ["tests_off", "403", PAGE_REFUSALS.tests_off],
          ["origin_missing", "403", PAGE_REFUSALS.origin_missing],
          ["too_many", "429", PAGE_REFUSALS.too_many],
          ["unknown_tenant", "404", PAGE_REFUSALS.unknown_tenant],
          ["unavailable", "503", PAGE_REFUSALS.unavailable],
        ]}
      />
    </article>
  );
}
