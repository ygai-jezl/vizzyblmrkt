/**
 * Press releases (Work task 116): written in YouGrow, approved by an admin, and copied into any
 * press release service. Off unless "true" (listed in the switch list, turned on per deployment).
 * Off: Create, the API and Vizzy refuse one as they refuse any kind they don't know, and nothing on
 * screen mentions them.
 */
export function isPressReleasesEnabled(): boolean {
  return process.env.PRESS_RELEASES_ENABLED === "true";
}
