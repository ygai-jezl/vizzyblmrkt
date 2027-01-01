import { z } from "zod";
import { RELEASE_LIMITS } from "@/lib/pressReleases/types";

/** What a press contact's parts may be at most. */
export const PRESS_CONTACT_LIMITS = { name: 120, email: 254, phone: 40 } as const;
const L = PRESS_CONTACT_LIMITS;

const line = (max: number) => z.string().transform((s) => s.replace(/\s+/g, " ").trim()).pipe(z.string().max(max));

/** The person a journalist can reach. A name, and a way to reach them: an email address, a phone number or both. */
export const PressContactSchema = z
  .object({
    name: line(L.name).pipe(z.string().min(1)),
    email: line(L.email).pipe(z.union([z.literal(""), z.string().email()])).default(""),
    phone: line(L.phone).default(""),
  })
  .refine((c) => Boolean(c.email || c.phone), "Needs an email address or a phone number");
export type PressContact = z.infer<typeof PressContactSchema>;

/**
 * What every press release of a brand ends with, kept once for them all (PRESS_RELEASES_ENABLED,
 * Work task 116): one record per brand in `press_details`, in its region.
 */
export const PressDetailsSchema = z.object({
  id: z.string(),
  tenantId: z.string(),
  /** The About of the last release an admin approved. The next one starts with it. */
  about: z.string().max(RELEASE_LIMITS.about).catch(""),
  /** Null: nobody is named, and no copy of any release names anybody. */
  contact: PressContactSchema.nullable().catch(null),
  updatedAt: z.string(),
});
export type PressDetails = z.infer<typeof PressDetailsSchema>;
