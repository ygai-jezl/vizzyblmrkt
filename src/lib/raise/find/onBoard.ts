/** A firm's name as two of them are compared. */
export const firmKey = (name: string): string => name.trim().toLowerCase();

/**
 * The firms no one on the board stands for. Someone there can name a firm in their Firm field and not
 * be linked to it in Companies (a list pasted before the firm was added), so that firm isn't asked for
 * again. Where two firms found share a name, the name can't say which, so only the link counts. Pure
 * and client safe: the board already holds its cards, and Vizzy's tool compares the same way.
 */
export function withNobody<T extends { name: string; sameName?: true }>(firms: readonly T[], onBoard: ReadonlyArray<string | null | undefined>): T[] {
  const named = new Set(onBoard.flatMap((firm) => (firm ? [firmKey(firm)] : [])));
  return firms.filter((f) => f.sameName || !named.has(firmKey(f.name)));
}
