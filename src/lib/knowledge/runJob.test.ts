import { describe, it, expect, afterEach, vi } from "vitest";
import {
  buildProductMapRunRequest,
  buildRunJobRequest,
  ingestionJobResourceName,
  isIngestionJobConfigured,
  triggerIngestionJob,
  triggerScreensJob,
  type IngestionJobVars,
} from "./runJob";

const vars: IngestionJobVars = {
  ticketId: "tkt_1",
  tenantId: "ten_A",
  ownerKind: "workspace",
  ownerId: "ws1",
  region: "eu",
  source: "github",
  sourceUri: "https://github.com/org/repo",
  ref: "main",
  topic: "systems",
  tags: [],
};

afterEach(() => vi.unstubAllEnvs());

// @google-cloud/run, recording when it loads and how many clients are made.
const cloudRun = vi.hoisted(() => ({ loads: 0, made: 0, runJob: vi.fn(async () => [{}]) }));
vi.mock("@google-cloud/run", () => {
  cloudRun.loads++;
  return {
    JobsClient: class {
      runJob = cloudRun.runJob;
      constructor() {
        cloudRun.made++;
      }
    },
  };
});

describe("runJob configuration", () => {
  it("isIngestionJobConfigured needs both project and job name", () => {
    vi.stubEnv("GOOGLE_CLOUD_PROJECT", "proj");
    vi.stubEnv("KNOWLEDGE_JOB_NAME", "");
    expect(isIngestionJobConfigured()).toBe(false);
    vi.stubEnv("KNOWLEDGE_JOB_NAME", "knowledge-scraper");
    expect(isIngestionJobConfigured()).toBe(true);
  });

  it("builds the resource name from project + location + name", () => {
    vi.stubEnv("GOOGLE_CLOUD_PROJECT", "proj");
    vi.stubEnv("KNOWLEDGE_JOB_NAME", "knowledge-scraper");
    vi.stubEnv("KNOWLEDGE_JOB_LOCATION", "us-central1");
    expect(ingestionJobResourceName()).toBe(
      "projects/proj/locations/us-central1/jobs/knowledge-scraper",
    );
  });
});

describe("buildRunJobRequest", () => {
  it("packs all ticket coordinates into containerOverrides env", () => {
    vi.stubEnv("GOOGLE_CLOUD_PROJECT", "proj");
    vi.stubEnv("KNOWLEDGE_JOB_NAME", "knowledge-scraper");
    const req = buildRunJobRequest(vars);
    const env = req.overrides.containerOverrides[0]!.env;
    const get = (n: string) => env.find((e) => e.name === n)?.value;
    expect(get("TICKET_ID")).toBe("tkt_1");
    expect(get("TENANT_ID")).toBe("ten_A");
    expect(get("OWNER_KIND")).toBe("workspace");
    expect(get("OWNER_ID")).toBe("ws1");
    expect(get("REGION")).toBe("eu");
    expect(get("INGEST_SOURCE")).toBe("github");
    expect(get("SOURCE_URI")).toBe("https://github.com/org/repo");
    expect(get("INGEST_REF")).toBe("main");
    expect(get("TOPIC")).toBe("systems");
  });

  it("omits INGEST_REF when no ref is given", () => {
    vi.stubEnv("GOOGLE_CLOUD_PROJECT", "proj");
    vi.stubEnv("KNOWLEDGE_JOB_NAME", "knowledge-scraper");
    const req = buildRunJobRequest({ ...vars, ref: null });
    expect(req.overrides.containerOverrides[0]!.env.some((e) => e.name === "INGEST_REF")).toBe(false);
  });

  it("emits INCLUDE_GLOBS as JSON when globs are provided, omits it otherwise", () => {
    vi.stubEnv("GOOGLE_CLOUD_PROJECT", "proj");
    vi.stubEnv("KNOWLEDGE_JOB_NAME", "knowledge-scraper");
    const withGlobs = buildRunJobRequest({ ...vars, includeGlobs: ["src/**", "docs/*.md"] });
    const glob = withGlobs.overrides.containerOverrides[0]!.env.find((e) => e.name === "INCLUDE_GLOBS");
    expect(glob).toBeTruthy();
    expect(JSON.parse(glob!.value)).toEqual(["src/**", "docs/*.md"]);

    const none = buildRunJobRequest({ ...vars, includeGlobs: null });
    expect(none.overrides.containerOverrides[0]!.env.some((e) => e.name === "INCLUDE_GLOBS")).toBe(false);

    const withTags = buildRunJobRequest({ ...vars, tags: ["a", "b"] });
    const tg = withTags.overrides.containerOverrides[0]!.env.find((e) => e.name === "TAGS");
    expect(JSON.parse(tg!.value)).toEqual(["a", "b"]);
    // vars.tags is [] → TAGS omitted.
    expect(none.overrides.containerOverrides[0]!.env.some((e) => e.name === "TAGS")).toBe(false);
  });
});

describe("the usage meter on a scrape job", () => {
  it("tells the job to count its embedding tokens only while the meter is on", () => {
    vi.stubEnv("GOOGLE_CLOUD_PROJECT", "proj");
    vi.stubEnv("KNOWLEDGE_JOB_NAME", "knowledge-scraper");
    const on = buildRunJobRequest({ ...vars, usageMeter: true });
    expect(on.overrides.containerOverrides[0]!.env.find((e) => e.name === "USAGE_METER_ENABLED")?.value).toBe("true");
    // Off, nothing is sent, so an older job image sees nothing new.
    for (const v of [vars, { ...vars, usageMeter: false }]) {
      expect(buildRunJobRequest(v).overrides.containerOverrides[0]!.env.some((e) => e.name === "USAGE_METER_ENABLED")).toBe(false);
    }
  });
});

describe("the copy's own Git token", () => {
  it("is allowed on the main brand's runs only, and on nobody's when the copy names no main brand", () => {
    vi.stubEnv("GOOGLE_CLOUD_PROJECT", "proj");
    vi.stubEnv("KNOWLEDGE_JOB_NAME", "knowledge-scraper");
    const sent = (tenantId: string) =>
      [buildRunJobRequest({ ...vars, tenantId }), buildProductMapRunRequest({ analysisId: "ra_1", tenantId, region: "eu" })].map(
        (r) => r.overrides.containerOverrides[0]!.env.find((e) => e.name === "USE_COPY_GIT_TOKEN")?.value,
      );
    vi.stubEnv("ADMIN_BOOTSTRAP_TENANT_ID", "ten_main");
    expect(sent("ten_main")).toEqual(["true", "true"]);
    expect(sent("ten_A")).toEqual([undefined, undefined]);
    vi.stubEnv("ADMIN_BOOTSTRAP_TENANT_ID", "");
    expect(sent("ten_main")).toEqual([undefined, undefined]);
  });
});

describe("a source read as one page", () => {
  it("caps this run at one page, through the setting the worker has always read", () => {
    vi.stubEnv("GOOGLE_CLOUD_PROJECT", "proj");
    vi.stubEnv("KNOWLEDGE_JOB_NAME", "knowledge-scraper");
    const page = { ...vars, source: "docs_url" as const, sourceUri: "https://research.example.org/report" };
    const one = buildRunJobRequest({ ...page, onePage: true });
    expect(one.overrides.containerOverrides[0]!.env.find((e) => e.name === "KNOWLEDGE_MAX_PAGES")?.value).toBe("1");
    // Otherwise the job keeps its own cap — nothing is sent.
    for (const v of [page, { ...page, onePage: false }]) {
      expect(buildRunJobRequest(v).overrides.containerOverrides[0]!.env.some((e) => e.name === "KNOWLEDGE_MAX_PAGES")).toBe(false);
    }
  });
});

describe("triggerIngestionJob", () => {
  it("calls the injected runner with the built request", async () => {
    vi.stubEnv("GOOGLE_CLOUD_PROJECT", "proj");
    vi.stubEnv("KNOWLEDGE_JOB_NAME", "knowledge-scraper");
    const runJob = vi.fn().mockResolvedValue([{}]);
    await triggerIngestionJob(vars, { runJob });
    expect(runJob).toHaveBeenCalledTimes(1);
    expect(runJob.mock.calls[0]![0].name).toContain("/jobs/knowledge-scraper");
  });
});

describe("a picture of a public page", () => {
  it("goes to the same job as its own kind of run, told the page and where to put each file", async () => {
    vi.stubEnv("GOOGLE_CLOUD_PROJECT", "example-project");
    vi.stubEnv("KNOWLEDGE_JOB_NAME", "knowledge-scraper");
    const run = vi.fn(async () => undefined);
    const putAt = { computer: "https://storage.googleapis.com/1", phone: "https://storage.googleapis.com/2", result: "https://storage.googleapis.com/3" };
    await triggerScreensJob({ url: "https://stillpoint.example/", putAt }, { runJob: run });
    const [[{ name, overrides }]] = run.mock.calls as unknown as [[{ name: string; overrides: { containerOverrides: { env: object[] }[] } }]];
    expect(name).toBe("projects/example-project/locations/us-central1/jobs/knowledge-scraper");
    expect(overrides.containerOverrides[0]!.env).toEqual([
      { name: "JOB_KIND", value: "screens" },
      { name: "PAGE_URL", value: "https://stillpoint.example/" },
      { name: "PUT_AT", value: JSON.stringify(putAt) },
    ]);
  });
});

describe("the Cloud Run client", () => {
  it("loads only when a job starts with no runner given, and is made once", async () => {
    vi.stubEnv("GOOGLE_CLOUD_PROJECT", "proj");
    vi.stubEnv("KNOWLEDGE_JOB_NAME", "knowledge-scraper");
    expect(cloudRun.loads).toBe(0);
    await triggerIngestionJob(vars, { runJob: vi.fn().mockResolvedValue([{}]) });
    expect(cloudRun.loads).toBe(0);

    await Promise.all([triggerIngestionJob(vars), triggerIngestionJob({ ...vars, ticketId: "tkt_2" })]);
    expect(cloudRun.loads).toBe(1);
    expect(cloudRun.made).toBe(1);
    expect(cloudRun.runJob).toHaveBeenCalledTimes(2);
    expect((cloudRun.runJob.mock.calls[0] as unknown as [{ name: string }])[0].name).toContain("/jobs/knowledge-scraper");
  });
});
