import Link from "next/link";
import { notFound } from "next/navigation";
import { C, Code, Fields, H1, H2, Lead, Note, P, UL } from "@/components/developers/Doc";
import { docsOrigin } from "@/lib/developers/flags";
import { isListsApiEnabled } from "@/lib/lists/flags";
import { LIST_HISTORY_ROWS, LIST_KEY_ERRORS, LIST_KEY_TOOLS, LIST_REST_READS } from "@/lib/lists/keyTools";
import { STALE_DAYS, STAGE_ROLE_LABEL, STAGE_ROLES } from "@/lib/lists/stages";
import { LIST_LIMITS } from "@/lib/types/list";
import { isWorkDeliveryEnabled } from "@/lib/work/flags";
import { KEY_VARIABLE, keyBlock, workKeyUrls } from "@/lib/work/keys/screenWords";
import { WORK_KEY_CALL_LIMITS as LIMITS } from "@/lib/work/keys/types";
import { keyNote } from "@/lib/work/keys/words";

/**
 * /developers/lists (LISTS_API_ENABLED, piece E): a brand's lists over a person's Work key. The
 * three REST reads, the same three tools on the key's MCP server, what each answer holds and what
 * it never holds, and the errors. Served, listed in llms.txt and in the OpenAPI spec only while the
 * switch is on.
 */
export default function ListsDocs() {
  if (!isListsApiEnabled()) notFound();
  const origin = docsOrigin();
  const urls = workKeyUrls(origin);
  const base = urls.rest.replace(/\/api\/v2\/work$/, "");
  const auth = `-H "Authorization: Bearer $${KEY_VARIABLE}"`;
  const examples = ["/api/v2/lists", "/api/v2/lists/lst_a1b2c3d4e5f6/entries", "/api/v2/lists/lst_a1b2c3d4e5f6/entries?stage=opt_a1b2c3d4"];
  return (
    <article>
      <H1>Lists over API v2</H1>
      <Lead>
        A list is a short set of people or companies a team works through in stages, such as an investor pipeline or a beta
        group. A person&apos;s Work key reads the lists in the brand it was made in: each list&apos;s stages and counts, its
        entries a page at a time, and one entry&apos;s stage moves. Reads only. Lists never send anything.
      </Lead>
      <Note>
        People make keys on <strong>Work keys</strong> in the app, and lists on <strong>People › Lists</strong>. The steps for
        the people who use them are in <Link href="/help/lists-and-boards">Lists and boards</Link>. Connecting a key is in{" "}
        <Link href="/developers/work">Work for coding agents</Link>.
      </Note>

      <H2 id="what">What an answer holds</H2>
      <UL>
        <li>
          Ids, never a name or an address. An entry gives its record&apos;s type (<C>person</C> or <C>company</C>) and id, its
          stage&apos;s id, when it moved there (<C>stageAt</C>) and when it was added (<C>addedAt</C>).
        </li>
        <li>
          Only the values of the list&apos;s fields that Vizzy may read: numbers, dates, choices and ticks, as stored (a choice
          as its option&apos;s id). Text fields come only where the copy lets Vizzy read text. <C>list_lists</C> gives each
          field&apos;s id, name, type and options, so a script can read the values.
        </li>
        <li>
          Each stage has a meaning: {STAGE_ROLES.map((r) => STAGE_ROLE_LABEL[r]).join(", ")}. <C>inStage{STALE_DAYS}DaysOrMore</C>{" "}
          counts the entries that sat {STALE_DAYS} days or more in a Not started or In play stage.
        </li>
        <li>
          Every answer carries <C>note</C>: &quot;{keyNote(isWorkDeliveryEnabled())}&quot;
        </li>
      </UL>

      <H2 id="tools">The tools</H2>
      <P>
        The key&apos;s MCP server at <C>{urls.mcp}</C> lists these three with Work&apos;s tools, for every key, since they only
        read.
      </P>
      <Fields head={["Tool", "Kind", "What it does"]} rows={LIST_KEY_TOOLS.map((t) => [t.name, "read", t.description])} />

      <H2 id="rest">REST reads</H2>
      <P>
        Each read is the tool of the same name, with the key as <C>Authorization: Bearer</C>. Entries come {LIST_LIMITS.page} to
        a page, newest added first, or with <C>stage</C>, newest in that stage first. When there are more, <C>next</C> is the
        cursor for the next page.
      </P>
      <Fields head={["Read", "Tool", "Query"]} rows={LIST_REST_READS.map((r) => [`GET ${r.path}`, r.tool, r.query.length ? r.query.join(", ") : "none"])} />
      <Code title="curl">{keyBlock(examples.map((e) => `curl -s ${auth} "${base}${e}"`)).join("\n")}</Code>

      <H2 id="errors">Errors</H2>
      <P>
        A list read answers like Work&apos;s reads: the same <C>401</C>, <C>403</C>, <C>429</C> and <C>503</C> answers, and these
        of its own.
      </P>
      <Fields
        head={["Error", "Status", "Message"]}
        rows={[
          ["invalid_input", "400", LIST_KEY_ERRORS.cursor_bad],
          ["list_not_found", "404", LIST_KEY_ERRORS.list_not_found],
          ["entry_not_found", "404", LIST_KEY_ERRORS.entry_not_found],
        ]}
      />
      <P>Where lists over API v2 aren&apos;t switched on, every list read answers <C>404</C>.</P>

      <H2 id="limits">Limits</H2>
      <UL>
        <li>
          A key&apos;s calls count toward its own limits: {LIMITS.callsMinute} a minute and {LIMITS.callsHour} an hour.{" "}
          <C>list_lists</C> and <C>list_entries</C> also count as lists: {LIMITS.listsHour} an hour for a key.
        </li>
        <li>An entry&apos;s history gives its {LIST_HISTORY_ROWS} most recent joins, moves and removals.</li>
      </UL>
    </article>
  );
}
