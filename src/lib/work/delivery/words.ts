/**
 * The words of Work's delivery line (ADR-0038): every message the task page, the open row, the
 * list, the Log and Connections show about it, kept in one place so the help page (work.tsx
 * #delivery and #messages) can quote each one exactly. Pure, with no imports, so the Connections
 * panel can use them without Work's other modules.
 */

export const DELIVERY_WORDS = {
  title: "Delivery",
  checkNow: "Check now",
  checking: "Checking…",
  checkNowHint: "Reads this task's pull requests on GitHub now. Work also reads them about every 10 minutes.",
  appMissing: "This copy's GitHub App doesn't ask for pull request reads yet. Its owner adds them on GitHub.",
  waitingForGitHub: "Waiting for GitHub. An admin can see why.",
  notInstalled: "This repository isn't on this brand's GitHub App list. Connect again in Settings › Connections.",
  classic: "Switch to the read only GitHub App to see delivery.",
  noApp: "Connect GitHub with the read only App in Settings › Connections to see delivery.",
  gitlab: "Work follows GitHub pull requests. This merge request stays a link.",
  notFound: "GitHub can't find this pull request. Check its number and repository.",
  error: "GitHub didn't answer. Work tries again within the hour, or press Check now.",
  notReadYet: "Not read from GitHub yet. Work reads it within about 10 minutes, or press Check now.",
  closed: "Closed on GitHub without merging.",
  commitUnknown: "This copy doesn't know which commit it runs.",
  commitNotOnGitHub: "GitHub doesn't know the commit this copy runs, so Work can't tell whether this pull request is here.",
  noOwnRepo: "To see where this runs, set LOOPS_SOURCE_REPO to this copy's GitHub repo, as owner/name.",
  compareOff: "GitHub won't compare commits in this repository without code access, so the line stops at Merged.",
  otherRepo: "This pull request is in another repository, not the one this copy runs, so its line ends at Merged.",
  notYet: "Not in this copy yet",
  notASwitch: "Not a switch in this copy. Check the name.",
  onHere: "On here",
  onForSome: "On here, for brands that have it",
  offHere: "Off here",
  checksWaiting: "Checks need someone to approve them on GitHub.",
  left: "The code running here no longer has this pull request.",
  noPlan: "No plan linked",
  planAsked: "Waiting for an OK",
  noMeasure: "No measure",
  switchesTitle: "Switches",
  accepted: "Work's delivery line reads pull requests, checks and commit statuses on GitHub, read only.",
  reviewOnGitHub: "Review on GitHub",
} as const;

/** A GitHub owner hasn't accepted the delivery reads on the installation yet. */
export function permissionLine(account: string | null | undefined): string {
  return account
    ? `Waiting for a GitHub owner of ${account} to accept read access to pull requests, checks and commit statuses. Knowledge keeps working.`
    : "Waiting for a GitHub owner to accept read access to pull requests, checks and commit statuses. Knowledge keeps working.";
}

/** A pull request whose description doesn't name its task (the template's `Work task:` line). */
export function stampLine(ref: number): string {
  return `This pull request doesn't name this task. Add the line Work task: ${ref} to its description.`;
}

/** GitHub asked YouGrow to slow down, until a time in the brand's zone ("14:20"). */
export function slowDownLine(time: string): string {
  return `GitHub asked YouGrow to slow down. It tries again at ${time}.`;
}

/** When the line was last read from GitHub, from minutes ago to a day. */
export function checkedLine(at: string, now: Date, day: (iso: string) => string): string {
  const minutes = Math.max(0, Math.floor((now.getTime() - Date.parse(at)) / 60_000));
  if (minutes < 1) return "Checked on GitHub just now.";
  if (minutes < 60) return `Checked on GitHub ${minutes === 1 ? "1 minute" : `${minutes} minutes`} ago.`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `Checked on GitHub ${hours === 1 ? "1 hour" : `${hours} hours`} ago.`;
  return `Checked on GitHub on ${day(at)}.`;
}

/** This copy's own repository and commit, for owners and admins: from `.build-commit` or git at build time. */
export function copyLine(o: { repo: string; commit: string; branch: string | null; from: "file" | "git" | "none" }): string {
  const where = o.from === "file" ? " It reads that from .build-commit." : o.from === "git" ? " It read that from git when it was built." : "";
  return `This copy runs ${o.repo} at commit ${o.commit.slice(0, 7)}${o.branch ? ` on ${o.branch}` : ""}.${where}`;
}
