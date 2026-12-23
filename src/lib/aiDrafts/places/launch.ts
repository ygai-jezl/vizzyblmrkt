import { toPlainText } from "@/lib/search/text";
import type { JourneyGraph } from "@/lib/types/journey";
import type { DraftPart } from "@/lib/types/aiDraft";
import { flowOrder } from "./order";

/**
 * A launch's welcome emails on the original journey engine as parts (Work task 56): each email's
 * subject and body, each test variant's, each wait and condition, in the journey's order. A launch
 * on the new engine reads as a product journey (lifecycleDraftParts). Pure.
 */
export function launchGraphParts(graph: JourneyGraph): DraftPart[] {
  const parts: DraftPart[] = [];
  for (const node of flowOrder(graph.nodes, graph.edges)) {
    if (node.type === "email") {
      const key = `email:${node.id}`;
      parts.push({ key: `${key}:subject`, kind: "subject", text: node.data.subject ?? "" });
      parts.push({ key: `${key}:body`, kind: "body", text: toPlainText(node.data.body ?? "", "html") });
      for (const v of node.data.abTest?.variants ?? []) {
        parts.push({ key: `${key}:${v.variantId}:subject`, kind: "variant_subject", text: v.subject });
        parts.push({ key: `${key}:${v.variantId}:body`, kind: "variant_body", text: toPlainText(v.body, "html") });
      }
    } else if (node.type === "wait") {
      parts.push({ key: `wait:${node.id}`, kind: "wait", text: `${node.data.waitHours ?? 0} hours` });
    } else if (node.type === "condition") {
      parts.push({ key: `condition:${node.id}`, kind: "condition", text: JSON.stringify(node.data.branches ?? []) });
    }
  }
  return parts;
}
