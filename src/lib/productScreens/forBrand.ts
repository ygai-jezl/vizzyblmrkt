/**
 * Which brand a page was opened for. The browser has one brand at a time, for all its tabs, so a page left
 * open while somebody switches brand in another tab would put its pictures in the wrong one. The page says
 * whose it is, and the server compares that with the brand it knows somebody is in. It's never used to
 * choose one. Client-safe.
 */
const NAME = "x-for-brand";

export const forBrand = (brandId: string): Record<string, string> => ({ [NAME]: brandId });

/** Whether the page a request came from is for another brand than `tenantId`, the one somebody is in. */
export function isForAnother(req: Request, tenantId: string): boolean {
  const said = req.headers.get(NAME);
  return said !== null && said !== tenantId;
}
