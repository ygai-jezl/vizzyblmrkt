/** The page where a post's carousel is made by hand. Client-safe. */
export const carouselHref = (workspaceId: string, planId: string, nodeId: string): string => `/admin/workspace/${workspaceId}/create/${planId}/carousel?post=${encodeURIComponent(nodeId)}`;
