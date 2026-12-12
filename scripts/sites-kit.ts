import { readFileSync, writeFileSync } from "node:fs";
import { buildKit, generatedModule, KIT_GENERATED, KIT_SOURCE } from "./lib/sitesKit";

// npm run sites:kit: compile the waitlist parts into the script /sites.js serves.
const js = buildKit(readFileSync(KIT_SOURCE, "utf8"));
writeFileSync(KIT_GENERATED, generatedModule(js));
console.log(`Wrote ${KIT_GENERATED} (${js.length.toLocaleString("en")} characters).`);
