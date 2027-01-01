import { handleChangeSignupLinks, handleListSignupLinks } from "@/lib/signupLinks/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Sign-up links for the people who run this copy (SIGNUP_LINKS_ENABLED): see src/lib/signupLinks/admin.ts. */
export async function GET(req: Request) {
  return handleListSignupLinks(req);
}

export async function POST(req: Request) {
  return handleChangeSignupLinks(req);
}
