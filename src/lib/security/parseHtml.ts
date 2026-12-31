import { parse, type HTMLElement, type Options } from "node-html-parser";

/**
 * The one way in to the HTML parser. It steps through a page with two patterns that every read on
 * this server shares, and forgets where they were only when it reaches the end. A read stopped half
 * way (withinTime), or one that throws, leaves them pointing into that page, and the next page
 * would be read from there: another brand's article with no words, a news page with no posts. So a
 * read that didn't finish is remembered, and the next one puts both patterns back first.
 */
let finished = true;

/** Read to its end, a page puts back the pattern it steps through. The first puts back the tags' own, the second also gets as far as the attributes'. */
function putBack(): void {
  parse("<i id='a'></i>");
  parse("<i id='a'></i>");
}

/** A page of HTML as a tree. */
export function parseHtml(html: string, options?: Partial<Options>): HTMLElement {
  if (!finished) putBack();
  finished = false;
  const root = parse(html, options);
  finished = true;
  return root;
}
