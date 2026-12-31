import { NextResponse } from "next/server";
import { WORKSPACE_NOT_SET_UP_MESSAGE } from "./accessDenied";
import type { AdminAccess } from "./session";

/** The door's answers that let nobody in, apart from a stopped brand's, which also ends the session here. */
export type DoorRefusal = Exclude<AdminAccess, "ready" | "needs_refresh" | "name_your_brand" | object>;

const STATUS: Record<DoorRefusal, number> = {
  forbidden: 403,
  not_set_up: 403,
  email_not_verified: 403,
  google_only: 403,
  link_closed: 403,
  // The browser's sign-in can't be used again: it signs out of Firebase, then in once more.
  sign_in_again: 409,
  address_updated: 409,
  // Something couldn't be read, so nobody gets in on a guess: try again.
  brand_unreadable: 503,
  link_unreadable: 503,
};

/** How each route that asks the door says no, for src/lib/auth/clientSession.ts to read. */
export function doorRefusal(access: DoorRefusal): NextResponse {
  const body =
    access === "forbidden" ? { error: "access_denied" } : access === "not_set_up" ? { error: "workspace_not_set_up", message: WORKSPACE_NOT_SET_UP_MESSAGE } : { error: access };
  return NextResponse.json(body, { status: STATUS[access] });
}
