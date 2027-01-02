import { afterEach, describe, expect, it, vi } from "vitest";
import { IntakeSchema, planFromIntake } from "./intake";
import { textMark } from "@/lib/content/blog/brief";

const intake = (over: Record<string, unknown> = {}) =>
  IntakeSchema.parse({
    name: "Weekly plate",
    strategy: { objective: "newsletter_signups" },
    scope: { topics: ["audience", "audience", "not-a-topic"], spark: "15-minute dinners" },
    knowledge: {},
    topology: { hubChannel: "newsletter", spokeChannels: ["linkedin", "x", "linkedin", "newsletter", "standalone", "fax"] },
    ...over,
  });

describe("content plan intake", () => {
  it("keeps only real topics and real, non-hub spoke channels, once each", () => {
    const plan = planFromIntake(intake());
    expect(plan.scope.topics).toEqual(["audience"]);
    expect(plan.topology.spokeChannels).toEqual(["linkedin", "x"]);
    expect(plan).toMatchObject({ status: "draft", graph: { nodes: [], edges: [] } });
  });

  it("keeps the product a newsletter takes What's new from, only for a newsletter hub and with the switch on", () => {
    expect(planFromIntake(intake({ whatsNewFrom: "pcn_app" }))).not.toHaveProperty("whatsNewFrom");
    vi.stubEnv("NEWSLETTER_WHATS_NEW_ENABLED", "true");
    expect(planFromIntake(intake({ whatsNewFrom: "pcn_app" })).whatsNewFrom).toBe("pcn_app");
    expect(planFromIntake(intake({ whatsNewFrom: null }))).not.toHaveProperty("whatsNewFrom");
    expect(planFromIntake(intake({ whatsNewFrom: "pcn_app", topology: { hubChannel: "blog", spokeChannels: [] } }))).not.toHaveProperty("whatsNewFrom");
    expect(planFromIntake(intake({ whatsNewFrom: "pcn_app", strategy: { objective: "email_sequence" } }))).not.toHaveProperty("whatsNewFrom");
    expect(IntakeSchema.safeParse({ ...intake(), whatsNewFrom: "../other" }).success).toBe(false);
    vi.unstubAllEnvs();
  });

  it("takes a LinkedIn post on its own only while carousels are on, and gives it nothing around it", () => {
    const post = { topology: { hubChannel: "linkedin", spokeChannels: ["x", "linkedin"], languages: ["fr"] }, whatsNewFrom: "pcn_app", blog: { primaryQuestion: "Why 4am?" } };
    // Off: refused as any word that isn't a hub channel is.
    expect(IntakeSchema.safeParse({ ...intake(), ...post }).error?.issues.map((i) => i.path.join("."))).toEqual(["topology.hubChannel"]);
    vi.stubEnv("CAROUSELS_ENABLED", "true");
    vi.stubEnv("NEWSLETTER_WHATS_NEW_ENABLED", "true");
    const plan = planFromIntake(intake(post));
    expect(plan.topology).toEqual({ hubChannel: "linkedin", spokeChannels: [] });
    expect(plan).not.toHaveProperty("blog");
    expect(plan).not.toHaveProperty("whatsNewFrom");
    // An email sequence has no hub, so it is never one post.
    expect(planFromIntake(intake({ ...post, strategy: { objective: "email_sequence" } })).topology.hubChannel).toBe("newsletter");
    vi.unstubAllEnvs();
  });

  it("takes a press release only while they are on, and gives it nothing around it", () => {
    const release = { topology: { hubChannel: "press_release", spokeChannels: ["x", "linkedin"], languages: ["fr"] }, whatsNewFrom: "pcn_app", blog: { primaryQuestion: "Which villages?" } };
    // Off: refused just as a word that means nothing here is, whatever else is on.
    vi.stubEnv("CAROUSELS_ENABLED", "true");
    const refused = (hubChannel: string) => IntakeSchema.safeParse({ ...intake(), topology: { hubChannel } }).error?.issues.map((i) => i.path.join("."));
    expect([refused("press_release"), refused("fax")]).toEqual([["topology.hubChannel"], ["topology.hubChannel"]]);
    vi.stubEnv("PRESS_RELEASES_ENABLED", "true");
    vi.stubEnv("NEWSLETTER_WHATS_NEW_ENABLED", "true");
    const plan = planFromIntake(intake(release));
    expect(plan.topology).toEqual({ hubChannel: "press_release", spokeChannels: [] });
    expect(plan).not.toHaveProperty("blog");
    expect(plan).not.toHaveProperty("whatsNewFrom");
    // Its news is the person's own, unless it is an angle a model suggested and nobody has edited.
    const byWhom = (over: object) => planFromIntake(intake({ ...release, scope: { spark: "A van for 12 villages." }, ...over })).graph?.nodes.map((n) => n.newsBy);
    expect([byWhom({}), byWhom({ newsSuggested: true }), byWhom({ newsSuggested: true, topology: { hubChannel: "newsletter" } })]).toEqual([[undefined], ["agent"], []]);
    // An email sequence has no hub, so it is never a press release.
    expect(planFromIntake(intake({ ...release, strategy: { objective: "email_sequence" } })).topology.hubChannel).toBe("newsletter");
    vi.unstubAllEnvs();
  });

  it("defaults an email sequence to a welcome sequence, and drops the type otherwise", () => {
    expect(planFromIntake(intake({ strategy: { objective: "email_sequence" } })).strategy.sequenceType).toBe("welcome");
    expect(planFromIntake(intake({ strategy: { objective: "newsletter_signups", sequenceType: "win_back" } })).strategy.sequenceType).toBeNull();
  });

  it("starts a blog hub's brief from what the operator already knows, and only for a blog", () => {
    const blog = { primaryQuestion: "  How do I track my brand in AI answers? ", buyerQuestions: "Which engines?" };
    const plan = planFromIntake(intake({ topology: { hubChannel: "blog", spokeChannels: ["linkedin"] }, blog }));
    expect(plan.blog).toMatchObject({
      primaryQuestion: "How do I track my brand in AI answers?",
      buyerQuestions: "Which engines?",
      questions: [],
      researchedAt: null,
    });
    // Nothing typed → no brief yet (research starts one); not a blog hub → never a brief.
    expect(planFromIntake(intake({ topology: { hubChannel: "blog", spokeChannels: [] } }))).not.toHaveProperty("blog");
    expect(planFromIntake(intake({ blog }))).not.toHaveProperty("blog");
    expect(IntakeSchema.safeParse({ ...intake(), blog: { primaryQuestion: "x".repeat(301) } }).success).toBe(false);
  });

  describe("with a brand map", () => {
    afterEach(() => vi.unstubAllEnvs());
    const blogHub = (blog: Record<string, unknown>) => intake({ topology: { hubChannel: "blog", spokeChannels: [] }, blog });

    it("starts the brief for the buying situation chosen, or none, only while situations are on", () => {
      vi.stubEnv("BRAND_MAP_ENABLED", "true");
      vi.stubEnv("CREATE_BLOG_BRAND_MAP_ENABLED", "true");
      expect(planFromIntake(blogHub({ primaryQuestion: "Why?", situationId: "sit_aaaaaaaa" })).blog).not.toHaveProperty("situationId");
      vi.stubEnv("BRAND_MAP_SCALE_ENABLED", "true");
      vi.stubEnv("BRAND_MAP_SITUATIONS_ENABLED", "true");
      expect(planFromIntake(blogHub({ primaryQuestion: "Why?", situationId: "sit_aaaaaaaa" })).blog).toMatchObject({ situationId: "sit_aaaaaaaa" });
      expect(planFromIntake(blogHub({ situationId: null })).blog).toMatchObject({ situationId: null });
      expect(IntakeSchema.safeParse({ ...intake(), blog: { situationId: "sub_aaaaaaaa" } }).success).toBe(false);
    });

    it("starts the brief on the subject and question chosen, or on none", () => {
      vi.stubEnv("BRAND_MAP_ENABLED", "true");
      vi.stubEnv("CREATE_BLOG_BRAND_MAP_ENABLED", "true");
      expect(planFromIntake(blogHub({ primaryQuestion: "How is it measured?", subjectId: "sub_aaaaaaaa", questionId: "q_bbbbbbbb" })).blog).toMatchObject({
        primaryQuestion: "How is it measured?",
        subjectId: "sub_aaaaaaaa",
        primaryRef: "q_bbbbbbbb",
      });
      // "None of these" is a choice of its own; leaving it means research picks one.
      expect(planFromIntake(blogHub({ subjectId: null })).blog).toMatchObject({ subjectId: null });
      expect(planFromIntake(blogHub({ primaryQuestion: "Why?" })).blog).not.toHaveProperty("subjectId");
      expect(IntakeSchema.safeParse({ ...intake(), blog: { subjectId: "../../x" } }).success).toBe(false);
      expect(IntakeSchema.safeParse({ ...intake(), blog: { questionId: "sub_aaaaaaaa" } }).success).toBe(false);
    });

    it("leaves them off while articles are not written from the map", () => {
      const plan = planFromIntake(blogHub({ primaryQuestion: "Why?", subjectId: "sub_aaaaaaaa", questionId: "q_bbbbbbbb" }));
      expect(plan.blog).not.toHaveProperty("subjectId");
      expect(plan.blog).not.toHaveProperty("primaryRef");
      expect(planFromIntake(blogHub({ subjectId: null }))).not.toHaveProperty("blog");
    });
  });

  it("puts the numbers and words of the competitors' it started from on the brief, read leniently", () => {
    const blog = (theirFigures: unknown) => ({ primaryQuestion: "Why do clinics lose patients?", buyerQuestions: "Why do 73% of clinics lose patients?", theirFigures, suggested: ["Why do 73% of clinics lose patients?", 7], runId: "not a run" });
    const topology = { hubChannel: "blog", spokeChannels: [] };
    vi.stubEnv("CONTENT_THEIR_FIGURES_ENABLED", "true");
    const brief = planFromIntake(intake({ topology, blog: blog(["73", "a lot", 40]) })).blog!;
    expect(brief.theirFigures).toEqual(["73"]);
    // Kept as marks of the words, never the words.
    expect(brief.suggested).toEqual([textMark("Why do 73% of clinics lose patients?")]);
    // The run id is the route's to read, never the brief's.
    expect(brief).not.toHaveProperty("runId");
    expect(planFromIntake(intake({ topology, blog: blog("73") })).blog).not.toHaveProperty("theirFigures");
    expect(planFromIntake(intake({ topology, blog: blog([]) })).blog).not.toHaveProperty("theirFigures");
    // Off: nothing new is kept.
    vi.stubEnv("CONTENT_THEIR_FIGURES_ENABLED", "false");
    const off = planFromIntake(intake({ topology, blog: blog(["73"]) })).blog!;
    expect(off).not.toHaveProperty("theirFigures");
    expect(off).not.toHaveProperty("suggested");
  });

  it("rejects hub URLs that aren't http(s)", () => {
    expect(IntakeSchema.safeParse({ ...intake(), strategy: { objective: "product_launch", hubUrl: "javascript:alert(1)" } }).success).toBe(false);
  });
});

describe("an article's languages from Create (PAGE_LANGUAGES_ENABLED)", () => {
  it("keeps a blog article's chosen languages, [] included, and nothing for other hubs", () => {
    expect(planFromIntake(intake({ topology: { hubChannel: "blog", spokeChannels: [], languages: ["fr", "de", "fr"] } })).topology.languages).toEqual(["fr", "de"]);
    expect(planFromIntake(intake({ topology: { hubChannel: "blog", spokeChannels: [], languages: [] } })).topology.languages).toEqual([]);
    expect(planFromIntake(intake({ topology: { hubChannel: "blog", spokeChannels: [] } })).topology).not.toHaveProperty("languages");
    expect(planFromIntake(intake({ topology: { hubChannel: "newsletter", spokeChannels: [], languages: ["fr"] } })).topology).not.toHaveProperty("languages");
  });
});
