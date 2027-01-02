# The YouGrow ontology

Generated from `src/lib/ontology/registry.ts`, `src/lib/brands/deletePlan.ts` and `src/lib/loops/registry.ts`. Don't edit this file: change one of those, then run `npm run ontology:doc`.

Every kind of thing YouGrow knows about, built or planned: where it is kept, whether it holds the brand's people, how it is erased and exported, how it is found, and how its numbers reach an agent. Each place it is kept says what becomes of it when its brand is deleted. The spine runs from an idea to its signals, an optional product, customers and support, with rails beside it. A new collection or file store needs an entry in the registry: `src/lib/ontology/coverage.test.ts` fails until it has one. The Learning section at the end lists every place YouGrow makes a choice for a brand, and how that choice learns or why it doesn't.

143 types: 125 built and 18 planned.

On rows, `personId` means the `ct_` id of a person record (`src/lib/ontology/person.ts`). Events share one envelope (`src/lib/ontology/events.ts`).

## Idea

Spine step 1. A hypothesis, its site and its waitlist.

### Idea (`idea`)

A business idea being tested: a hypothesis with its waitlist, its questions and its emails. Called a launch in the app; the data stays in `campaigns`. With LAUNCH_IDEAS_ENABLED it carries `idea`: a hypothesis, a status with who set it and when, an outcome, the product it was handed off to, and Just a list for a newsletter or sign-up list that isn't an idea. The states are its status, set by an admin; closing the waitlist (`archivedAt`) is separate, and a parked or killed idea only offers it. Its `strategy` holds its goal, and who it's for and its tone only when a person picked them (`strategyPicks`); until then `ideaAudience` reads the people on the brand map, or its sentence about the brand, and never keeps them here. With IDEA_OFFER_ENABLED it also carries `idea.offer`: what it is, who it's for and what it costs in the founder's own words, what counts as a yes and the steps after the waitlist (both for the team only), and each word that needs proof with what proves it, who answered (a user id) and when. With IDEA_SIGNALS_ENABLED each step can name what it counts (the people it invited into the app, or an action one of the brand's products sends), and `idea.counts` keeps up to 50 counts somebody typed in, with who (a user id) and when. Nothing counted is kept: how far people got is worked out as it is read (`src/lib/ideas/steps.ts`), from the sign-ups, the invites and the product's people. A question on its form keeps an id and its earlier words, so its answers still add up when somebody rewords it. Status and hand-off changes are record.field_changed events (`sys.idea.status`, `sys.idea.product`) on `idea:<campaignId>`.

- Status: built
- Home: the brand's region
- Personal: no
- Stores:
  - `campaigns`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. Goes with its brand.
  - `translations`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. Its launch page's words in other languages. Goes with its brand.
- Links: `signup` through signups.campaignId (many); `site_key` through launch_site_keys, by launch id; `page_key` through launch_page_keys, by launch id; `test_signup` through test_signups.campaignId (many); `launch_page` through launch_pages.campaignId (many); `launch_journey` through journeys.campaignId; `broadcast` through broadcasts.campaignId (many); `invite` through invites.campaignId (many); `knowledge` through campaigns/{campaignId}/knowledge_bases (many); `product` through idea.productConnectionId once handed off, and idea.offer.then[].counts.connectionId for what its steps count (many); `ontology_event` through subjectKey idea:<campaignId> (many)
- Events: `record.field_changed`
- States: `exploring`, `testing`, `validated`, `launched`, `parked`, `killed`
- Erase:
  - `deleteLaunch` in `src/lib/tenant/launchDeletion.ts`, on deleting a launch
- Export: none. The brand's own settings, with no one's personal data.
- Search: none. Found by name on the Launches screen; what it sends is searched as broadcasts and journey emails. Its hypothesis and outcome are not searched and have no agent path until piece C puts ideas on the brand index.
- Numbers: `ideaWaitlisted`, `ideaVerified`, `ideaInvited`, `stepPeople`, `stepFromWaitlist`, `yesWanted`, `answeredPeople`, `pickedPeople`, through `get_ideas`
- Made by: `translation`, `confirm_by_region`, `idea_offer`, `idea_start_words`, `idea_yes_step` (see Learning)

### Site key (`site_key`)

The key a brand's own site uses to send sign-ups to one launch, sealed, with its lookup in the control plane.

- Status: built
- Home: the brand's region
- Personal: no
- Stores:
  - `launch_site_keys`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. Goes with its brand.
  - `launch_keys`, control plane Firestore, in `src/lib/tenant/launchKeys.ts`. The lookup from key id to brand, no secret. Goes with its brand.
- Links: `idea` through the launch id
- Erase:
  - `deleteLaunch` in `src/lib/tenant/launchDeletion.ts`, on deleting a launch
  - `deleteLaunchKey` in `src/lib/tenant/launchKeys.ts`, on removing the record
- Export: none. A sealed secret, never exported.
- Search: none. A secret, never searched.
- Numbers: none. No numbers an agent reads.

### Page key (`page_key`)

The public key a page on a brand's own site carries so the waitlist parts from /sites.js sign people up to one launch (SITES_PAGE_KEYS_ENABLED). Not a secret: a page is answered only on the brand's verified web routing domains. Its lookup from key to brand and launch is in the control plane.

- Status: built
- Home: the brand's region
- Personal: no
- Stores:
  - `launch_page_keys`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. Goes with its brand.
  - `page_keys`, control plane Firestore, in `src/lib/tenant/pageKeys.ts`. The lookup from page key to brand and launch, no personal data. Goes with its brand.
- Links: `idea` through the launch id
- Erase:
  - `deleteLaunch` in `src/lib/tenant/launchDeletion.ts`, on deleting a launch
  - `deletePageKey` in `src/lib/tenant/pageKeys.ts`, on removing the record
- Export: none. A setting with no one's personal data.
- Search: none. A setting a page carries, never searched.
- Numbers: none. No numbers an agent reads.

### Test sign-up (`test_signup`)

Someone trying a launch's waitlist parts on their own computer, or from a part marked test (SITES_TEST_SIGNUPS_ENABLED): what they typed into the test form, kept apart from sign-ups so nothing counts it, with no person record, consent record, referral credit, sync or journey, and gone a day after it was made.

- Status: built
- Home: the brand's region
- Personal: yes, the brand's people
- Stores:
  - `test_signups`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. One document per launch and address, for a day: the address or phone, names and answers typed into a test form, the page it came from, a `test.` confirm token, and ttlAt for the time to live; read by id, and by equality on the confirm token or the referral token. Goes with its brand.
- Links: `idea` through test_signups.campaignId
- Erase:
  - `deleteLaunch` in `src/lib/tenant/launchDeletion.ts`, on deleting a launch
  - `createTestSignup` in `src/lib/sites/testSignups.ts`, on retention (each test goes a day after it was made, through the time to live on ttlAt)
  - Gap: a person's erase doesn't reach a test sign-up: it is gone a day after it was made, through the time to live on test_signups.ttlAt once infra/lifecycle/setup.sh's ttl step has run on each regional database, and reads treat it as gone after a day even before that
- Export: gap. A test sign-up is never exported: it lasts a day and is never a real sign-up.
- Search: none. A test lasts a day and is never searched.
- Numbers: none. A test is never counted anywhere.

### Launch page (`launch_page`)

A page of the brand's own that carries a launch's waitlist (SITES_VISITS_ENABLED, SITES_PAGES_ENABLED): found by its first counted visit on one of the brand's verified domains, or added with Connect a page and checked each day. Keeps the page's address (origin and path) and when it was seen and checked, never the page's words or anything about the people who visit it.

- Status: built
- Home: the brand's region
- Personal: no
- Stores:
  - `launch_pages`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. One document per page per launch (`lp:<launch id>:<page key>`): the address, how it was found, first and last visit, and the last check; read by equality on campaignId, and on connected for the daily check. Goes with its brand.
- Links: `idea` through launch_pages.campaignId
- Erase:
  - `deleteLaunch` in `src/lib/tenant/launchDeletion.ts`, on deleting a launch
  - `removePage` in `src/lib/sites/launchPages.ts`, on removing the record
- Export: none. A page's address, with no one's personal data.
- Search: none. A page's address, never searched.
- Numbers: none. Its visits are counted with the form views (widget_view_days), by page.

### Idea page (`site_page`)

The page YouGrow draws at an idea's own address from blocks (SITES_PUBLISH_ENABLED, src/lib/sites/pages/service.ts): Hero, Waitlist, Count, Proof, FAQ and Footer, made from the idea's own words, with a draft and a pointer to its live version. The full editor (SITES_FULL_EDITOR_ENABLED) arranges them and adds Problem, How it works, Benefits, Leaderboard and Status check, each at most once, the Hero first and the Footer last; a Leaderboard's rows are read when the page is drawn and never kept on it. A page has its own look, one of the six: it starts in the brand's look, and the editor (SITES_EDITOR_ENABLED) changes it for this page alone, never the brand's. Not a kind of launch page: those are the brand's own pages that carry the waitlist, found by visits, while this one is drawn by YouGrow, with drafts and versions. Its words are the brand's, about the idea; no one who visits it is kept on it.

- Status: built
- Home: the brand's region
- Personal: no
- Stores:
  - `site_pages`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. One document per idea, with the idea's id: the draft's blocks and its own look, saved by the editor as the brand works and refused when it changed since, the checks it last ran, and the live version's number; read by id. Goes with its brand.
- Links: `idea` through site_pages.campaignId
- Erase:
  - `deleteLaunch` in `src/lib/tenant/launchDeletion.ts`, on deleting a launch
- Export: none. The brand's own words for a page, with no one's personal data.
- Search: `page`
- Numbers: none. Its visits are counted on the idea's address as the hosted page (widget_view_days).
- Made by: `page_first_draft`, `page_checks`, `site_write`, `page_draft_floor`, `canvas.site_page` (see Learning)

### Idea page version (`site_page_version`)

One published version of an idea's page (SITES_PUBLISH_ENABLED): the blocks and look as they went live, the checks they passed, and who published it and when. Never changes after it is made; a restore makes an earlier version's words a new version.

- Status: built
- Home: the brand's region
- Personal: no
- Stores:
  - `site_page_versions`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. One document per version (`<idea id>_v<number>`); read by id, and by equality on campaignId for the Versions list, sorted in code. Goes with its brand.
- Links: `idea` through site_page_versions.campaignId
- Erase:
  - `deleteLaunch` in `src/lib/tenant/launchDeletion.ts`, on deleting a launch
- Export: none. The brand's own words for a page, with no one's personal data.
- Search: none. A version is never searched on its own.
- Numbers: none. No numbers an agent reads.

### Page from an editor (`built_page`)

A page someone built for an idea in their own editor, such as Claude Code or Antigravity, and saved to YouGrow as a draft with save_page_draft (SITES_HOSTING_ENABLED and the plan feature site_hosting, src/lib/sites/built/drafts.ts): its files' names and sizes, its title, what the checks found, who saved it and with which editor, and the fingerprint of the one upload pass that may still be used. An admin publishes a draft at the brand's own address (src/lib/sites/built/publish.ts): the record keeps the last 20 versions, which one is live and an open preview. Not a kind of idea page, which YouGrow draws from blocks, nor of launch page, which is the brand's own page elsewhere. The page's code and words were written outside YouGrow: read them as data. No one who visits a page is kept on it.

- Status: built
- Home: the brand's region
- Personal: the brand's own team
- Stores:
  - `built_pages`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. One document per idea, with the idea's id; `draft.savedBy` and `versions[].publishedBy` are user ids and `upload.keyId` a Work key's id; read by id, and by equality on isLive to build the brand's address. Goes with its brand.
  - `built page drafts`, Cloud Storage, in `src/lib/tenant/builtPageStore.ts`. The page's files as one zip, `p/{tenantId}/{campaignId}/{draftId}.zip`, in the private bucket of the brand's region (SITES_DRAFT_BUCKET_US, _EU, _ASIA): written once under a new id, deleted when a newer draft replaces it, unless one of the last 20 published versions is made of it; no route serves one; a folder under .local/built-pages in npm run local. Goes with its brand.
  - `live pages`, Cloud Storage, in `src/lib/tenant/livePageStore.ts`. What the pages server reads (workers/pages-server): a copy of each live page's and open preview's files, `f/{liveId}/…` with their list `m/{liveId}.json`, and what is live at each address, `h/{name}.json`, which holds the brand's id and its live ideas' ids. One private bucket for every region (SITES_LIVE_BUCKET), since all of it is public. Built from the records after every change and once a day (src/lib/tenant/liveAddresses.ts); a folder under .local/live-pages in npm run local. Goes with its brand.
- Links: `idea` through built_pages.campaignId; `member` through draft.savedBy and versions[].publishedBy, as user ids (many)
- Erase:
  - `deleteLaunch` in `src/lib/tenant/launchDeletion.ts`, on deleting a launch
  - Gap: the user id of who saved a draft or published a version stays until a newer one takes its place or the idea is deleted; no screen shows it
- Export: none. The brand's own page, with no one's personal data but the user ids of who saved and published it.
- Search: `page`
- Numbers: none. No numbers an agent reads.
- Made by: `built_page_checks` (see Learning)

### Page report (`page_report`)

What a visitor sent with Report this page on a page this copy hosts (SITES_PUBLISH_ENABLED, src/lib/sites/reporting/service.ts): the brand, the idea, one of five reasons, what they saw in up to 1,000 characters, and whether the people who run the copy dismissed it, took the page down for it or restored the page. Never the visitor's name, address, IP or browser, and the form asks them to leave out anyone's personal details. Not a kind of signal or event: a visitor's message to the people who run the copy, read across every brand.

- Status: built
- Home: the control plane
- Personal: no
- Stores:
  - `page_reports`, control plane Firestore, in `src/lib/tenant/pageReports.ts`. One document per report, with a random id; read by id, by state newest first for the lists (index page_reports: state, createdAt desc), and by equality on brand, idea and state; residency gap: every brand's reports sit in the control plane, in the United States, so the people who run the copy read them in one place. Goes with its brand.
- Links: `idea` through page_reports.tenantId and campaignId
- States: `open`, `dismissed`, `taken_down`, `restored`
- Erase:
  - `deleteLaunch` in `src/lib/tenant/launchDeletion.ts`, on deleting a launch
  - `deletePageReportsFor` in `src/lib/tenant/pageReports.ts`, on removing the record
  - Gap: the one report a page was taken down for stays after its idea is deleted, as long as the take down does: the page is restored from it, and then it goes too
- Export: none. A visitor's message to the people who run the copy, about a brand's page, with no one's personal data kept.
- Search: none. Read only by the people who run the copy, on Page reports.
- Numbers: none. Review counts the open ones for the people who run the copy; never a number for a brand.

### Page take down (`page_takedown`)

An idea's page taken down by the people who run this copy after a report (SITES_PUBLISH_ENABLED): while it stands the idea's address says the page isn't available, its sign-ups and reports answer 410, and Publish and Restore are refused. Keeps the reason, the report it came from, when, and who took it down (a user id). Not a state of the idea page: the brand can't change it, and the public address reads it before anything else.

- Status: built
- Home: the control plane
- Personal: no
- Stores:
  - `page_takedowns`, control plane Firestore, in `src/lib/tenant/pageTakedowns.ts`. One document per idea (`<brand id>~<idea id>`); read by id, kept 30 seconds on each server; residency gap: every brand's take downs sit in the control plane, in the United States, since the public address reads them before it knows the brand's region. Goes with its brand.
- Links: `idea` through page_takedowns.tenantId and campaignId; `page_report` through page_takedowns.reportId
- Erase:
  - `decidePageReport` in `src/lib/tenant/pageReports.ts`, on removing the record (the people who run this copy restore the page)
  - Gap: it stays when its idea is deleted, or the brand could bring the page back by making the idea again
- Export: none. A decision by the people who run the copy, with no one's personal data.
- Search: none. A decision, never searched.
- Numbers: none. No numbers an agent reads.

### Sign-up (`signup`)

One person joining one launch's waitlist: their address or phone, answers (each with its question's id, and a price as an amount in its currency), referral and consent, and their voice chat with AI's summary of it where the launch reads chats with AI. With CONSENT_WORDING_ENABLED (piece F3) it keeps what they agreed to as version ids until they confirm, never the words: the words its form showed (`consentTextVersion`), the offers box's when ticked (`consentOffersVersion`), and for a sign-up from the brand's own form the version that form named, as sent (`consentFormVersion`). An identity of a person.

- Status: built
- Home: the brand's region
- Personal: yes, the brand's people
- Stores:
  - `signups`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. Goes with its brand.
  - `signups`, BigQuery, in `extensions/fsbq-signups-us.env`. Dataset waitlist_us, mirrored from Firestore by the firestore-bigquery-export extension; a deleted document's versions are anonymised there twice a day (BQ_ANONYMISE_DELETED_ENABLED, ADR-0036). Kept when its brand is deleted. BigQuery's copy of its sign-ups and email events. A sweep takes out who they were about within two days, while BQ_ANONYMISE_DELETED_ENABLED is on.
  - `signups`, BigQuery, in `extensions/fsbq-signups-eu.env`. Dataset waitlist_eu, mirrored from Firestore by the firestore-bigquery-export extension; a deleted document's versions are anonymised there twice a day (BQ_ANONYMISE_DELETED_ENABLED, ADR-0036). Kept when its brand is deleted. BigQuery's copy of its sign-ups and email events. A sweep takes out who they were about within two days, while BQ_ANONYMISE_DELETED_ENABLED is on.
  - `signups`, BigQuery, in `extensions/fsbq-signups-asia.env`. Dataset waitlist_asia, mirrored from Firestore by the firestore-bigquery-export extension; a deleted document's versions are anonymised there twice a day (BQ_ANONYMISE_DELETED_ENABLED, ADR-0036). Kept when its brand is deleted. BigQuery's copy of its sign-ups and email events. A sweep takes out who they were about within two days, while BQ_ANONYMISE_DELETED_ENABLED is on.
  - `search_docs` at `brands/{tenantId}/search_docs`, the brand's regional search database, in `src/lib/tenant/searchIndex.ts`. A voice chat's AI summary and topics, never what was said, as the people kind voice_chat, found by admins only (SEARCH_KIND_VOICE_CHAT_ENABLED, ADR-0032). Goes with its brand.
- Links: `idea` through campaignId; `person` through contacts.campaigns[].signupId; `scheduled_post` through utm.content, when it is the post's linkTag (LINK_TAGS_ENABLED, read by src/lib/linkTags/names.ts); `broadcast` through utm.content, when it is the broadcast's linkTag; `launch_journey` through utm.content, a code made from the journey and its email step, kept nowhere else; `lifecycle_journey` through utm.content, a code made from the journey and its email step, kept nowhere else
- Events: `signup.joined`, `signup.confirmed`, `signup.referred`, `signup.left`
- States: `unverified`, `verified_active`, `offboarded`, `deleted`
- Erase:
  - `processContactEraseJob` in `src/lib/crm/eraseWorker.ts`, on a person's erase or export (and their chat's summary leaves brand search, forced, whatever any switch says)
  - `removeLaunchVoiceChats` in `src/lib/voiceInsights/searchKind.ts`, on deleting a launch (the launch's chat summaries leave brand search before its sign-ups go, forced)
  - `deleteLaunch` in `src/lib/tenant/launchDeletion.ts`, on deleting a launch
  - `removeFromIndex` in `src/lib/search/indexer.ts`, on removing the record (the scheduled check removes a chat's summary once it is gone, or while SEARCH_KIND_VOICE_CHAT_ENABLED is off or the brand lacks voice_insights)
  - `runBqAnonymiseLane` in `src/lib/analytics/anonymise.ts`, on retention (BQ_ANONYMISE_DELETED_ENABLED is on: twice a day, every version of a document deleted from Firestore by any path more than 25 hours before is anonymised in the BigQuery changelog mirror, within BigQuery, keeping an allowlist of fields under one random token; earlier versions stay in BigQuery's 2 day time travel and 7 day fail safe)
- Export:
  - `exportWholePerson` in `src/lib/audience/personExport.ts`, on a person's erase or export (AUDIENCE_ONE_VIEW_ENABLED is on)
- Search: `voice_chat`
- Numbers: gap. People counts per launch and product reach Vizzy through get_counts with no meanings (`src/lib/audience/agentCounts.ts`).
- Made by: `waitlist_rank`, `waitlist_voice`, `voice_insights` (see Learning)

### What people said (`voice_theme`)

Themes across one launch's sign-up voice chats (VOICE_INSIGHTS_THEMES_ENABLED, ADR-0032): up to 8 labels in AI's words, each with how many people and which sign-ups, rebuilt from the chats' AI summaries every 10 new ones, never from what people said, with no quotes and no names. One record per launch. Everyone on the team sees the labels and counts on the launch; admins open a theme to its people.

- Status: built
- Home: the brand's region
- Personal: yes, the brand's people
- Stores:
  - `voice_themes`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. One record per launch (`vt_<campaignId>`), written only through `src/lib/voiceInsights/themeRecords.ts` and `themes.ts`: labels, counts and up to 500 sign-up ids a theme, and how many erases touched it (a count of no one, so a build never puts an erased sign-up back). Goes with its brand.
- Links: `idea` through campaignId; `signup` through each theme's signupIds (many)
- Erase:
  - `stripSignupFromThemes` in `src/lib/voiceInsights/themeRecords.ts`, on a person's erase or export (the person's erase takes each of their sign-ups out of its launch's themes, and a theme left with nobody goes)
  - `deleteLaunch` in `src/lib/tenant/launchDeletion.ts`, on deleting a launch
- Export:
  - `exportWholePerson` in `src/lib/audience/personExport.ts`, on a person's erase or export (AUDIENCE_ONE_VIEW_ENABLED is on: the themes that hold one of their sign-ups, by label)
- Search: none. Labels in AI's words across many people, read on the launch's card; a person's own summary is the voice_chat search kind.
- Numbers: none. Counts of people per theme show on the launch's card; no agent reads them.
- Made by: `voice_insights` (see Learning)

### Invite (`invite`)

An invite from a launch's waitlist into the product: one per person per launch, holding a hash of the address, never the address.

- Status: built
- Home: the brand's region
- Personal: yes, the brand's people
- Stores:
  - `invites`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. Goes with its brand.
- Links: `signup` through signupId; `product_user` through productUserId; `invite_wave` through waveId
- Events: `signup.invited`
- Erase:
  - `processContactEraseJob` in `src/lib/crm/eraseWorker.ts`, on a person's erase or export
  - `eraseProductUserHistory` in `src/lib/connect/erase.ts`, on a product user's erase or export (keeps the invite and drops its link to the product user)
  - `deleteLaunch` in `src/lib/tenant/launchDeletion.ts`, on deleting a launch
- Export:
  - `exportWholePerson` in `src/lib/audience/personExport.ts`, on a person's erase or export (AUDIENCE_ONE_VIEW_ENABLED is on)
- Search: none. People's words wait for the data processing agreement to cover a new store of personal data.
- Numbers: none. Invite counts show on the launch's Invite screen; no agent reads them yet.

### Invite wave (`invite_wave`)

A batch of invites a launch sends together.

- Status: built
- Home: the brand's region
- Personal: no
- Stores:
  - `invite_waves`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. Goes with its brand.
- Links: `idea` through campaignId
- Erase:
  - `deleteLaunch` in `src/lib/tenant/launchDeletion.ts`, on deleting a launch
  - `removeWave` in `src/lib/invites/adminApi.ts`, on removing the record
- Export: none. The brand's own work, with no one's personal data.
- Search: none. A batch setting, not text.
- Numbers: none. No numbers an agent reads.
- Made by: `canvas.invite_wave`, `email_copy`, `waitlist_rank` (see Learning)

### Launch email journey (`launch_journey`)

The older email sequence a launch sends its sign-ups, one per launch, drawn on the Journey Canvas.

- Status: built
- Home: the brand's region
- Personal: no
- Stores:
  - `journeys`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. Goes with its brand.
- Links: `idea` through campaignId
- Erase:
  - `deleteLaunch` in `src/lib/tenant/launchDeletion.ts`, on deleting a launch
- Export: none. The brand's own work, with no one's personal data.
- Search: none. The older launch sequences are not read into search; journeys on the lifecycle engine are.
- Numbers: none. Its emails are counted as email sends.
- Made by: `canvas.journey`, `journeys`, `edit_mode`, `ab_winner`, `email_copy`, `email_hero` (see Learning)

## Signals

Spine step 2. What happened, credited to an idea where there is one.

### Email send (`email_send`)

One email sent to one person, and everything that happened to it: delivery, opens, clicks, bounces, complaints and unsubscribes. A journey email also keeps the hour it went and the product's insight it carried, by id, with RULE_RESULTS_KEPT_ENABLED on.

- Status: built
- Home: the brand's region
- Personal: yes, the brand's people
- Stores:
  - `email_sends`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. Goes with its brand.
- Links: `signup` through signupId (a sign-up id, or a product user id for product journeys); `idea` through campaignId; `enrolment` through enrolmentId
- Events: `email.sent`, `email.delivered`, `email.opened`, `email.clicked`, `email.bounced`, `email.soft_bounced`, `email.complained`, `email.rejected`, `email.unsubscribed`
- Person fields: `signupId` (written with the row), `personId` (written with the row)
- Erase:
  - `processContactEraseJob` in `src/lib/crm/eraseWorker.ts`, on a person's erase or export
  - `eraseProductUserHistory` in `src/lib/connect/erase.ts`, on a product user's erase or export
  - Gap: deleting a launch removes its sign-ups but leaves their rows here
  - Gap: while AUDIENCE_ONE_VIEW_ENABLED is off a person's erase keeps their product users, so a product user's rows keep that person's personId until the product user is erased (src/lib/crm/eraseWorker.ts step 2)
- Export:
  - `exportWholePerson` in `src/lib/audience/personExport.ts`, on a person's erase or export (AUDIENCE_ONE_VIEW_ENABLED is on)
  - `exportPerson` in `src/lib/audience/personExport.ts`, on a product user's erase or export
- Search: none. People's words wait for the data processing agreement to cover a new store of personal data.
- Numbers: `sends`, `delivered`, `people`, `deliveryRate`, `uniqueOpens`, `uniqueClicks`, `openRate`, `clickRate`, `totalOpens`, `totalClicks`, `hardBounces`, `softBounces`, `deferrals`, `complaints`, `unsubscribes`, through `get_email_results`
- Made by: `send_time`, `ab_split`, `lifecycle_lines`, `insight_pick` (see Learning)

### Email event (`email_event`)

One kind of thing that happened to an email for one person (sent, opened, clicked, bounced and so on), counted once, from the email provider's webhooks.

- Status: built
- Home: the brand's region
- Personal: yes, the brand's people
- Stores:
  - `email_events`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. Goes with its brand.
  - `email_events`, BigQuery, in `extensions/fsbq-email-events-us.env`. Dataset waitlist_us, mirrored from Firestore by the firestore-bigquery-export extension; a deleted document's versions are anonymised there twice a day (BQ_ANONYMISE_DELETED_ENABLED, ADR-0036). Kept when its brand is deleted. BigQuery's copy of its sign-ups and email events. A sweep takes out who they were about within two days, while BQ_ANONYMISE_DELETED_ENABLED is on.
  - `email_events`, BigQuery, in `extensions/fsbq-email-events-eu.env`. Dataset waitlist_eu, mirrored from Firestore by the firestore-bigquery-export extension; a deleted document's versions are anonymised there twice a day (BQ_ANONYMISE_DELETED_ENABLED, ADR-0036). Kept when its brand is deleted. BigQuery's copy of its sign-ups and email events. A sweep takes out who they were about within two days, while BQ_ANONYMISE_DELETED_ENABLED is on.
  - `email_events`, BigQuery, in `extensions/fsbq-email-events-asia.env`. Dataset waitlist_asia, mirrored from Firestore by the firestore-bigquery-export extension; a deleted document's versions are anonymised there twice a day (BQ_ANONYMISE_DELETED_ENABLED, ADR-0036). Kept when its brand is deleted. BigQuery's copy of its sign-ups and email events. A sweep takes out who they were about within two days, while BQ_ANONYMISE_DELETED_ENABLED is on.
- Links: `email_send` through the same journey, step, person and arm; `idea` through campaignId
- Events: `email.sent`, `email.opened`, `email.clicked`, `email.bounced`, `email.soft_bounced`, `email.complained`, `email.rejected`, `email.unsubscribed`
- Person fields: `signupId` (written with the row), `personId` (written with the row)
- Erase:
  - `processContactEraseJob` in `src/lib/crm/eraseWorker.ts`, on a person's erase or export
  - `eraseProductUserHistory` in `src/lib/connect/erase.ts`, on a product user's erase or export
  - `runBqAnonymiseLane` in `src/lib/analytics/anonymise.ts`, on retention (BQ_ANONYMISE_DELETED_ENABLED is on: twice a day, every version of a document deleted from Firestore by any path more than 25 hours before is anonymised in the BigQuery changelog mirror, within BigQuery, keeping an allowlist of fields under one random token; earlier versions stay in BigQuery's 2 day time travel and 7 day fail safe)
  - Gap: deleting a launch removes its sign-ups but leaves their rows here
  - Gap: while AUDIENCE_ONE_VIEW_ENABLED is off a person's erase keeps their product users, so a product user's rows keep that person's personId until the product user is erased (src/lib/crm/eraseWorker.ts step 2)
- Export:
  - `exportWholePerson` in `src/lib/audience/personExport.ts`, on a person's erase or export (AUDIENCE_ONE_VIEW_ENABLED is on)
  - `exportPerson` in `src/lib/audience/personExport.ts`, on a product user's erase or export
- Search: none. People's words wait for the data processing agreement to cover a new store of personal data.
- Numbers: `sends`, `uniqueOpens`, `uniqueClicks`, `openRate`, `clickRate`, `hardBounces`, `softBounces`, `complaints`, `unsubscribes`, through `get_email_results`

### Form view (`widget_view`)

Views of a launch's sign-up form: counts per launch per day, and one row per view in BigQuery with the referrer and campaign tags, never a person. With SITES_VISITS_ENABLED each is a visit to a page that carries the waitlist (the hosted page, the parts or the embed), counted by page and by source, and its BigQuery row keeps the page's address (origin and path), its kind and its source.

- Status: built
- Home: the brand's region
- Personal: no
- Stores:
  - `widget_view_days`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. Goes with its brand.
  - `widget_views`, BigQuery, in `src/lib/analytics/bigquery.ts`. One table per region's dataset. Goes with its brand.
- Links: `idea` through campaignId
- Erase: none. Counts and page views with no person.
- Export: none. Counts and page views with no person.
- Search: none. Numbers, not text.
- Numbers: `pageVisits`, `pageSignups`, `pageSignupRate`, `pageSourceShare`, through `get_page_results`

### Product event count (`product_event_day`)

Accepted product events per connection per day by name, kept after the events themselves expire.

- Status: built
- Home: the brand's region
- Personal: no
- Stores:
  - `product_event_days`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. Goes with its brand.
- Links: `product` through connectionId
- Erase: none. Counts by event name with no person.
- Export: none. Counts by event name with no person.
- Search: none. Numbers, not text.
- Numbers: gap. Product event counts have no meanings yet (semantic layer).

### Brand signal (`brand_signal`)

Outside numbers about the brand: Google's results for each of its questions, read through DataForSEO.

- Status: built
- Home: the brand's region
- Personal: no
- Stores:
  - `brand_signals`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. Goes with its brand.
- Links: `brand_question` through the question it was searched for
- Erase: none. Public search results.
- Export: none. Public search results.
- Search: `research`
- Numbers: `googlePosition`, `peopleAlsoAsk`, `aiOverviewSources`, through `get_brand_context`
- Made by: `get_from_google`, `autopilot` (see Learning)

### Social engagement (`social_event`)

A reply, mention, like or message on one of the brand's social accounts, from the person who made it.

- Status: built
- Home: the brand's region
- Personal: yes, the brand's people
- Stores:
  - `social_events`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. Goes with its brand.
- Links: `social_profile` through platform and userId
- Events: `social.engaged`
- Erase: gap. A person's erase does not reach social engagement rows (`social_events`).
- Export: gap. A person's export does not include social engagement rows (`social_events`).
- Search: none. People's words wait for the data processing agreement to cover a new store of personal data.
- Numbers: none. Not counted for agents yet.

### Post results (`post_result`)

How each published post did: impressions, reactions, comments, shares and clicks, read from the social platform over its first days.

- Status: built
- Home: the brand's region
- Personal: no
- Stores:
  - `post_performance`, the brand's regional Firestore, in `src/lib/tenant/postPerformance.ts`. Goes with its brand.
- Links: `scheduled_post` through the post it measures
- Erase: none. The brand's own post statistics.
- Export: none. The brand's own post statistics.
- Search: none. Numbers; the post's text is searched as a post.
- Numbers: `impressions`, `likes`, `comments`, `shares`, `reposts`, `quotes`, `bookmarks`, `clicks`, `engagementRate`, `linkedinEngagement`, `publishedAt`, `posts`, through `get_post_results`
- Made by: `content_write`, `pattern_holdout` (see Learning)

### Weeks of the one number (`result_week`)

The one number a brand wants more of, counted for one week: its sign-ups, the payments a tool took, or something people do in its app or on its site, with what went out that week by its title and how much of the number came from each. One row for each number in each week, so a new choice leaves what the old one counted. A row can wait up to two days for a tool that couldn't be read; once it is kept it never changes, and one whose tool never answered names the tool and holds no number.

- Status: built
- Home: the brand's region
- Personal: no
- Stores:
  - `result_weeks`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. Each by an id made of its week and its number; written only through `src/lib/tenant/resultWeeks.ts`, where a kept row never changes. Goes with its brand.
- Links: `scheduled_post` through the posts that went out that week, by id (many); `broadcast` through the newsletters sent that week, by id (many); `content_plan` through the articles that went live that week or brought some of the number, by id (many); `lifecycle_journey` through the journeys whose emails went out that week, by id (many); `data_connection` through number.connectionId, when the number is payments or an action on the brand's site; `product` through number.connectionId, when the number is something an app does
- Erase:
  - `eraseResultWeeks` in `src/lib/tenant/resultWeeks.ts`, on removing the record (Disconnect deletes the weeks counted from that tool, and Change property those of the account it read before, whatever any switch says; the others are counts of the brand's own records, with no one's data, kept with the brand)
- Export: none. The brand's own work, with no one's personal data.
- Search: none. Numbers; the posts, newsletters and articles are searched as themselves.
- Numbers: `waitlistSignups`, `paymentsTaken`, `conversions`, `ga4Actions`, `cameFromIt`, `notTraced`, through `get_insights_summary`

### Trending topics (`trending_topic`)

What is being talked about in the brand's area, found with Google Search grounding: one latest set per brand.

- Status: built
- Home: the brand's region
- Personal: no
- Stores:
  - `trending_topics`, the brand's regional Firestore, in `src/lib/tenant/trendingTopics.ts`. Goes with its brand.
- Erase: none. Public topics, overwritten each time.
- Export: none. Public topics.
- Search: none. Refreshed often and read by the writer directly.
- Numbers: none. No numbers an agent reads.
- Made by: `trending` (see Learning)

### Competitor (`competitor`)

A competitor the brand watches: their sitemap's pages, their news posts, monthly changes, the findings from articles read in full (with COMPETITOR_COVERAGE_ENABLED, up to 8 main points of each in our words, with no figures), and the strategy group a person put it in. What they write is worked out from those findings when asked, never stored.

- Status: built
- Home: the brand's region
- Personal: no
- Stores:
  - `competitors`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. Goes with its brand.
  - `competitor_pages`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. Goes with its brand.
  - `competitor_posts`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. Goes with its brand.
  - `competitor_changes`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. Goes with its brand.
  - `competitor_articles`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. Findings and short quotes, never the article's text. Goes with its brand.
- Links: `brand_strategy` through its group, shown under Who you compete with, and its articles, which Propose and Against your competitors read
- Erase:
  - `removeCompetitor` in `src/lib/competitors/store.ts`, on removing the record
  - `removeArticles` in `src/lib/competitors/articles.ts`, on removing the record
- Export: none. Public pages about another business.
- Search: `competitor`
- Numbers: none. No numbers an agent reads.
- Made by: `competitor_site`, `competitor_analysis`, `competitor_articles`, `competitor_profile` (see Learning)

### Publisher (`publisher`)

A big independent site writing about the brand's field that the brand watches (PUBLISHERS_ENABLED), kept apart from its competitors and never put on the brand map: the address a person gave, the feed we read every day, the addresses of the posts already counted (one string) and those still waiting to be matched, and for each day the title and address of every new post, the publishers that carried it and up to 3 of the brand map's subjects it is about (none yet while it waits), with counters per publisher kept in the same write. A busy day spills into up to 3 more documents. Never a post's text. Each day document carries an expireAt, 121 days on, for a later time to live policy as a backstop, and the brand's state (its clean up marker, when its publishers next need work, and the subjects that keep failing to embed) is kept beside its days. With PUBLISHER_ARTICLES_ENABLED, the posts on the brand's subjects are read in full within the plan's reads, and for each we keep the question it answers, up to 8 of its main points in our words, its figures (its own research or quoted, with the page it names), its links and who it names: never its text, never under competitors, and in brand search only under its own kind, found when named.

- Status: built
- Home: the brand's region
- Personal: no
- Stores:
  - `publishers`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. Goes with its brand.
  - `publisher_days`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. Titles and addresses of public posts, never their text, with counters per publisher; and one state record per brand (pd_<tenantId>_state): its clean up marker, when its publishers next need work, the subjects that keep failing to embed, the days whose posts on your subjects were all read, the publisher reads made each month, whether the reads have anything to do, and the publishers whose articles are still to remove. Goes with its brand.
  - `publisher_articles`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. The posts on your subjects read in full (PUBLISHER_ARTICLES_ENABLED): findings and short quotes, never the article's text. Goes with its brand.
- Erase:
  - `removePublisher` in `src/lib/publishers/store.ts`, on removing the record (the publisher goes; its posts stay in their days, never counted again)
  - `removePublisherArticles` in `src/lib/publishers/articleIndex.ts`, on removing the record (with the publisher: the articles read from it, and their entries in brand search)
  - `cleanArticlesLeft` in `src/lib/publishers/articleIndex.ts`, on removing the record (the daily clean up, for a publisher whose articles couldn't be removed when it was stopped)
  - `cleanOldDays` in `src/lib/publishers/days.ts`, on retention (each day's documents go once the day is 120 days old, from the brand's clean up marker, also for a brand that lost the grant)
- Export: none. Public posts by another site.
- Search: `publisher`
- Numbers: gap. Posts per publisher and per subject reach Vizzy through get_publishers with no meanings yet (semantic layer).
- Made by: `publisher_titles`, `publisher_site`, `publisher_articles` (see Learning)

### Press signals (`press_signals`)

What the press tells the brand (PUBLISHERS_ENABLED), one record per brand: the independent sites we suggest it watch (PUBLISHER_SUGGEST_ENABLED), at most 10, worked out again once a week, soon after its sources change and every day while none are found, from the pages AI answers cite for its monitored prompts, the sites in Google's top 10 or AI Overview for at least 3 of its questions, and the sites it marked Not a competitor, each with its name, the address to watch and its evidence lines with their counts; the newest 50 sites a person dismissed, with when, never suggested again; and a short key of its sources at the last save (a hash of the ids of the connections AI answers are read from and the sites marked Not a competitor), so a change is noticed in the brand's next turn. Its own site, its competitors (watched, or kept by a person on its strategy), the publishers it watches and big platforms are left out. A week whose AI answers couldn't be read keeps the AI answers evidence of the last full run, for up to 3 weeks, and is tried again a day later (3 times in a row, then weekly); one whose brand strategy couldn't be read keeps last week's suggestions and is tried again the same way; and a run that failed waits a day. Public sites and counts only.

- Status: built
- Home: the brand's region
- Personal: no
- Stores:
  - `press_signals`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. One document per brand, ps_<tenantId>; public sites, names and counts. Goes with its brand.
- Links: `publisher` through a suggestion becomes a publisher when an admin presses Watch (many)
- Erase:
  - `dismissSuggestion` in `src/lib/publishers/pressSignals.ts`, on removing the record (a dismissed site leaves the suggestions and stays on the dismissed list, its newest 50)
  - `saveSuggestions` in `src/lib/publishers/pressSignals.ts`, on retention (each run's suggestions replace the last run's)
- Export: none. Public sites and counts.
- Search: none. At most 10 sites, read whole by the Publishers tab and get_publishers.
- Numbers: gap. The counts behind each suggestion reach Vizzy as words through get_publishers, with no meanings yet (semantic layer).
- Made by: `publisher_suggest` (see Learning)

### Data connection (`data_connection`)

A brand's link to an outside source of numbers, such as a Cloudflare zone, a Search Console site, a Google Analytics property or an AI answers tool's brand, or to an admin's own files (Google Drive and Slides), or to a tool that finds investors (Fund Momentum): which connector, how it signs in, its health, who may read it live, and its secrets (a pasted token or MCP server key, or a Google sign in's access and refresh tokens), sealed with the brand, connection and slot bound in. A files connection gives no numbers: its account is the signer's Google id and its label their Google address, its owner is the one admin who opens its Picker, a Google Sheet they pick on Find investors is read through it 50 rows at a time and neither the file nor its rows are kept on it or in its log (RAISE_BRIEF_ENABLED), and Disconnect and the purge clear that stored Google id and address (its account and label), never its own id. Its own id is a hash of its brand, connector and Google account, never the Google id itself, so a brand holds one per Google account and a sign in for it later connects that record again. A connection that finds investors gives firms when an admin searches, or Vizzy for one: it gives no numbers, and no firm or filter is kept on it or in its log. A shared connection keeps no secret, only the Google address made for it. It may also be a part its organisation gave it (Connectors 3): then `source` names the organisation's connection and the region it is kept in, it keeps no secret and no address, and its token is read through the organisation's. Each change goes into an activity log kept 90 days.

- Status: built
- Home: the brand's region
- Personal: the brand's own team
- Stores:
  - `data_connections`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. One record per connection, written only through `src/lib/tenant/dataConnections.ts`; its secrets are sealed and never leave the server. Goes with its brand.
  - `data_connection_activity`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. Each change to a connection and who made it, by user id; a live read's row also keeps what was asked and the days read, never a number or a page; written with its change, never queried, deleted 90 days on by a time to live on ttlAt. Goes with its brand.
  - `data_connection_states`, the brand's regional Firestore, in `src/lib/tenant/dataConnectionStates.ts`. A sign in under way, with Google or to a vendor's MCP server: the brand, the admin's user id and the connector, and for an MCP server the issuer, endpoints, client and resource found at the start, read by id, valid 10 minutes, claimed once and deleted, and removed by a time to live on ttlAt. Goes with its brand.
  - `connector_oauth_clients`, control plane Firestore, in `src/lib/tenant/connectorOAuthClients.ts`. The public OAuth client this copy registered on the spot with an MCP server's authorization server, one per connector, issuer and redirect address, shared by every brand: no secret and no brand data, read by id, registered again after 90 days. Not any brand's. It belongs to this copy of YouGrow, not to any brand.
  - `connection_parts`, the brand's regional Firestore, in `src/lib/tenant/settingsLog.ts`. The parts a brand's organisation gives it (Connectors 3), as its `connections:shared` setting: one document per brand, id from settingsDocId, one item per part (the organisation's connection and its region, the brand record, the part, who gave it by user id), archived when the part ends, never removed; written with its settings version in the same transaction as the brand record, by `src/lib/tenant/organisationConnections.ts` only. Goes with its brand.
- Links: `brand` through tenantId; `settings_version` through the connections:shared subject, one version per part given, changed or ended (many); `member` through ownerUid, and by on each activity row; `connector_manifest` through connectorId; `organisation_connection` through source, on a part its organisation gave it
- States: `connected`, `disconnected`
- Erase:
  - `disconnect` in `src/lib/connectors/service.ts`, on removing the record (an admin's Disconnect removes the sealed secrets, and on a files connection the stored Google id and address, its account and label (forgetSigner); the record stays under its own id, marked disconnected)
  - `deleteConnectionAddress` in `src/lib/connectors/service.ts`, on removing the record (a shared connection's Google address is deleted at Google on Disconnect and on the purge, which retries a failed delete)
  - `purgeDataConnection` in `src/lib/tenant/dataConnections.ts`, on removing the record (an operator purge removes the secrets, the recent list and the activity, and on a files connection the stored Google id and address, its account and label; the record stays under its own id)
  - `ACTIVITY_KEEP_DAYS` in `src/lib/tenant/dataConnections.ts`, on retention (activity rows go 90 days on, through the TTL on ttlAt)
  - `consumeConnectionState` in `src/lib/tenant/dataConnectionStates.ts`, on retention (a sign in state is deleted once used, and by the TTL on ttlAt 10 minutes after it was made)
  - Gap: a team member's user id in ownerUid and in by stays after they leave the brand, as settings history does
  - Gap: a files connection keeps its signer's Google id and address while it is connected, also after that admin leaves the brand, until an admin disconnects it
  - Gap: a files connection's own id is derived from its brand and the Google account it signed in with, so someone who already knows both (the brand's id and that person's Google id, which Drive shows on any file they share) can recognise whose account it is; the id stays on the record after Disconnect and the purge
- Export: none. A sealed secret and its settings, never exported.
- Search: none. Credentials and settings, never searched.
- Numbers: `cfRequests`, `cfPageViews`, `cfVisits`, `cfUniqueVisitors`, `searchClicks`, `searchImpressions`, `searchCtr`, `searchPosition`, `merged`, `ga4Sessions`, `ga4ActiveUsers`, `ga4Views`, `ga4KeyEvents`, `aiShareOfVoice`, `aiMentions`, `aiRank`, `aiSentiment`, `promptEngines`, `promptBrandMentions`, `promptCompetitors`, `promptCitations`, `aiCitations`, `aiCitationShare`, `capFullyDiluted`, `capAuthorizedShares`, `capPoolReserved`, `capPoolAvailable`, `capFmvPerShare`, `capCashRaised`, `capCashRaisedEntries`, `capPostMoney`, `capConvertiblesInvested`, `capNotesOutstanding`, `capSafeCount`, `customerChurn`, `netRevenueRetention`, through `read_connected_live`

### Organisation connection (`organisation_connection`)

An organisation's own link to an outside source of numbers (Connectors 3, ADR-0015): one Google sign in, one Google address made for the organisation, or one pasted token, whose owners give each of the organisation's brands one part of it (a site, a property or a zone). Kept in the regional database of the brand it was connected from, and never moved; its parts can go to the organisation's brands in any region. It holds the sealed secrets, with the organisation, connection and slot bound in, its health, pause and collect hold, the owner who signed in, and for each part the brand's id and region, the part and the brand record's id: what the sign in reads for each brand, never what was collected. Each part is a data connection in its brand's own region, where everything collected stays. Written only through `src/lib/tenant/organisationConnections.ts`; each change goes into an activity log kept 90 days.

- Status: built
- Home: the region of the brand it was connected or added from (or that it names), serving the organisation's brands in any region
- Personal: the brand's own team
- Stores:
  - `organisation_connections`, the brand's regional Firestore, in `src/lib/tenant/organisationConnections.ts`. One record per organisation connection, read by id and by equality on organisationId (with connectorId) or status, in every provisioned region; its secrets are sealed and never leave the server; residency gap: kept in the region of the brand it was connected from, which may not be the region of every brand it serves: only the sign in (its token, read into server memory) and each part's brand id, region and name cross; collected numbers stay in each brand's region. Goes with its brand, but for what other brands in its organisation still have.
  - `organisation_connection_activity`, the brand's regional Firestore, in `src/lib/tenant/organisationConnections.ts`. Each change to an organisation connection and who made it, by user id, and the brand a part change is about; written with its change, never queried, deleted 90 days on by a time to live on ttlAt. Goes with its brand, but for what other brands in its organisation still have.
- Links: `organisation` through organisationId; `data_connection` through parts[].useId, each brand record pointing back with source (many); `brand` through parts[].tenantId, and connectedFromTenantId (many); `member` through createdBy, signerUid, givenBy and endedBy, and by on each activity row (many); `connector_manifest` through connectorId
- States: `connected`, `disconnected`
- Erase:
  - `disconnectOrganisationConnection` in `src/lib/connectors/organisation.ts`, on removing the record (Disconnect at the organisation empties the sealed secrets, ends every brand's part and erases what it collected in that brand's region, and deletes its Google address; the record stays, marked disconnected)
  - `purgeOrganisations` in `src/lib/connectors/purge.ts`, on removing the record (the organisation purge (`connectors-purge --organisation <orgId|all>`) removes the secrets, the recent list, the parts, the activity and leftover addresses in every region, whatever any switch says)
  - `purgeOrganisationConnection` in `src/lib/tenant/organisationConnections.ts`, on removing the record (the purge's last step for one record)
  - `sweepOrganisationConnections` in `src/lib/connectors/organisation.ts`, on retention (the lane disconnects the connections of an organisation that is gone or has no brands left, and every move or reused organisation id does too)
  - `ORGANISATION_CONNECTION_ACTIVITY` in `src/lib/tenant/organisationConnections.ts`, on retention (activity rows go 90 days on, through the TTL on ttlAt)
  - Gap: an owner's user id in createdBy, signerUid, givenBy and by stays after they stop being an owner, as settings history does
- Export: none. A sealed secret and the parts it serves, never exported.
- Search: none. Credentials and settings, never searched.
- Numbers: none. Its parts' numbers are each brand's data connection's.

### Connector stream (`connector_stream`)

Data collected from a connected source once a day, as its manifest's stream and its collect block describe it: Search Console's search numbers, Google Analytics' traffic, Cloudflare's zone totals and an AI answers tool's daily share of voice. Every collected stream is about the brand's own site, never a person: a personal stream is never collected, and is read live only while the copy reads personal data from connectors.

- Status: built
- Home: the brand's region
- Personal: no
- Stores:
  - `metric_snapshots`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. A stream has no store of its own: its collected days are the metric snapshots its connection writes. Goes with its brand.
- Links: `connector_manifest` through the manifest; `data_connection` through connectionId on each snapshot
- Erase: none. No store of its own: its collected days go with the metric snapshots.
- Export: none. Numbers about the brand's own site, with no person.
- Search: none. Found on its connector's Listing.
- Numbers: none. Its numbers become metric snapshots.

### Metric snapshot (`metric_snapshot`)

A connected source's numbers for one day, or for the 28 or 90 days to its last collected day, collected once a day and kept 90 days in the brand's region (ADR-0012). Each number is keyed by its meaning, with the provider's own day and time zone and how final it is. Rows are keyed by day, page path, landing page or search: Search Console's topic rows hold the words people searched and the brand's page paths, Google's aggregates over everyone who searched (decision 37), not only numbers; the top 200 searches of the 28 days go into brand search as research, found only by those who may read the connection (ADR-0013).

- Status: built
- Home: the brand's region
- Personal: no
- Stores:
  - `metric_snapshots`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. One doc per connection, generation, stream, grouping and day, plus the rolled 28 and 90 day docs and Search Console's planning docs, each by a fixed id and at most 500 rows; written only through `src/lib/connectors/snapshots.ts`, read by id (Vizzy's collected numbers through `src/lib/connectors/numbers.ts`), deleted 90 days on by a time to live on ttlAt. Goes with its brand.
- Links: `connector_stream` through the stream it was read from; `data_connection` through connectionId, and the generation it was read under
- Erase:
  - `eraseConnectionData` in `src/lib/connectors/erase.ts`, on removing the record (Disconnect erases every snapshot of the connection and Change property its old generation, whatever any switch says, and both remove a Search Console connection's searches from brand search with indexing forced on; a pending erase is retried by the lane whenever CONNECTORS_ENABLED is on)
  - `purgeConnections` in `src/lib/connectors/purge.ts`, on removing the record (the operator purge erases them, and the searches in brand search, with every switch off)
  - `sweepBrand` in `src/lib/search/sweep.ts`, on removing the record (with CONNECTORS_SEARCH_TEXT_ENABLED off the feeder lists no searches, so the scheduled check removes them from brand search)
  - `dropAgedDay` in `src/lib/connectors/snapshots.ts`, on retention (writing a day deletes the day 90 days before it, by id; the time to live on ttlAt is the backstop)
- Export: none. Numbers about the brand's own site and Google's aggregates, not about a person.
- Search: `research`
- Numbers: `searchClicks`, `searchImpressions`, `searchCtr`, `searchPosition`, `merged`, `ga4Sessions`, `ga4ActiveUsers`, `ga4Views`, `ga4KeyEvents`, `cfRequests`, `cfPageViews`, `cfVisits`, `cfUniqueVisitors`, `aiShareOfVoice`, `aiMentions`, `aiRank`, `aiSentiment`, `rowsDropped`, `lagDays`, `nearbySearches`, through `get_connected_numbers`

### Suggestion from your numbers (`data_signal`)

What a brand's collected Search Console numbers suggest (Connectors 2 group 4, CONNECTOR_SIGNALS_ENABLED): a search with clearly more impressions than the 14 days before, a page with clearly fewer clicks than the 28 days before, or a brand map question whose search sits just off Google's first page. One row per connection, rule and key, from connections both members and Vizzy may read; it indexes its agent action, where the decision lives (Plan an article to acted, Dismiss to declined). It holds the search's words or the page's path, Google's aggregates (decision 37), never a person.

- Status: built
- Home: the brand's region
- Personal: no
- Stores:
  - `data_signals`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. One row per connection, generation, rule and key, by a fixed `dsg_` id; written only through `src/lib/connectors/signals/store.ts`, read by id or by equality on the connection; blanked on dismiss, plan or stale; deleted 30 days on by a time to live on ttlAt. Goes with its brand.
- Links: `data_connection` through connectionId, and the generation it was detected under; `agent_action` through agentActionId, the suggestion where its decision lives; `brand_question` through the question it is about or proposed; `metric_snapshot` through the collected days it was detected from (many)
- Erase:
  - `eraseConnectionData` in `src/lib/connectors/erase.ts`, on removing the record (Disconnect deletes every row of the connection and Change property its old generation's, declines their open suggestions as stale with values cleared, and removes the undecided brand map questions they proposed, whatever any switch says)
  - `purgeConnections` in `src/lib/connectors/purge.ts`, on removing the record (the operator purge does the same with every switch off)
  - `expireConnectorSignals` in `src/lib/connectors/signals/reconcile.ts`, on retention (the lane declines suggestions 30 days old and withdraws the questions they proposed, whenever CONNECTORS_ENABLED is on; the time to live on ttlAt removes the rows)
- Export: none. Suggestions about the brand's own site from Google's aggregates, not about a person.
- Search: none. Derived suggestions, found on Review and the brand map.
- Numbers: `searchClicks`, `searchImpressions`, `searchPosition`, `ga4Sessions`, through `get_number_suggestions`
- Made by: `rising_search`, `losing_page`, `within_reach` (see Learning)

## Product

Spine step 3, and optional: the idea built and connected. Its users are identities of people.

### Product (`product`)

A product connected to the brand: its keys, endpoints, catalog and what has arrived from it so far.

- Status: built
- Home: the brand's region
- Personal: no
- Stores:
  - `product_connections`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. Goes with its brand.
  - `connection_keys`, control plane Firestore, in `src/lib/tenant/connectionKeys.ts`. The lookup from key id to brand, no secret. Goes with its brand.
  - `connection_diagnostics`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. Event names, trait keys, recent rejections, how many of each month's accounts are deleted, and since when each step and event has been arriving. Goes with its brand.
- Links: `product_user` through connectionId (many); `catalog` through the connection's catalog; `repo_map` through connectionId (many); `whats_new_draft` through connectionId, its What's new drafts (whatsNew holds the product's setting) (many); `idea` through campaigns.idea.productConnectionId, the ideas handed off to it (many)
- Erase:
  - `deleteConnectionKey` in `src/lib/tenant/connectionKeys.ts`, on removing the record (when the connection's key is replaced or removed)
- Export: none. The brand's own settings.
- Search: none. Found on the Connections screen; its product map is searched as repo_map.
- Numbers: gap. People counts per launch and product reach Vizzy through get_counts with no meanings (`src/lib/audience/agentCounts.ts`).
- Made by: `built_with` (see Learning)

### Catalog (`catalog`)

What a product says about its users: traits, facts, steps and event names. The live catalog sits on the connection, and every earlier version is kept whole for undo, with who saved it as a user id.

- Status: built
- Home: the brand's region
- Personal: the brand's own team
- Stores:
  - `catalog_revisions`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. Every version is kept; `savedBy` is the saver's user id, never an address, shown by name only while they are on the team. Goes with its brand.
- Links: `product` through connectionId; `member` through savedBy
- Erase: gap. No path removes a team member's user id in `savedBy` when they leave the team; it stays an id and shows as Former team member.
- Export: gap. Team member ids in `savedBy` stay as ids, with no export by team member.
- Search: none. Read by Vizzy through the connection, not searched.
- Numbers: none. No numbers an agent reads.

### Product map (`repo_map`)

What Vizzy learned from a product's code, read only: its screens, entities and steps, proposed as a catalog. For an app built with Base44 or Lovable, that builder's AI can propose one too, used only on Learn from repo: what a person keeps goes into the catalog.

- Status: built
- Home: the brand's region
- Personal: no
- Stores:
  - `repo_analyses`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. Goes with its brand.
  - `repo_analyses`, the brand's regional Firestore, in `workers/knowledge-scraper/src/productMap/run.ts`. Written by the knowledge scraper job. Goes with its brand.
- Links: `product` through connectionId
- Erase: none. The brand's own product, described from its code.
- Export: none. The brand's own work, with no one's personal data.
- Search: `repo_map`
- Numbers: none. No numbers an agent reads.
- Made by: `product_map` (see Learning)

### What's new draft (`whats_new_draft`)

A product's What's new section drafted from the pull requests merged into its repos (NEWSLETTER_WHATS_NEW_ENABLED): each pull request's title, labels, link, what it was sorted as and why, with at most 240 cleaned characters that back it, and the lines written from them, as the AI left them and as a person changed them. Never a description, a diff, a file name or who wrote a pull request. The newest 26 are kept for each product.

- Status: built
- Home: the brand's region
- Personal: the brand's own team
- Stores:
  - `whats_new_drafts`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. `createdBy`, `updatedBy`, `approvedBy` and `declinedBy` are user ids, or vizzy. Goes with its brand.
- Links: `product` through connectionId; `member` through createdBy, approvedBy
- Erase: gap. No path removes a team member's user id from a draft when they leave the team; a product keeps only its newest 26 drafts, so it goes with them.
- Export: gap. Team member ids on a draft stay as ids, with no export by team member.
- Search: `whats_new`
- Numbers: none. No numbers an agent reads.
- Made by: `whats_new`, `whats_new_presort`, `whats_new_pulls` (see Learning)

### Product user (`product_user`)

One user of a connected product, built from what the product sends: their address, traits, facts and stage. An identity of a person.

- Status: built
- Home: the brand's region
- Personal: yes, the brand's people
- Stores:
  - `product_users`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. Goes with its brand.
- Links: `product` through connectionId; `person` through contacts.products[].productUserId
- Events: `product.identified`, `product.erased`
- States: `active`, `deleted`
- Erase:
  - `eraseProductUser` in `src/lib/connect/erase.ts`, on a product user's erase or export
  - `processContactEraseJob` in `src/lib/crm/eraseWorker.ts`, on a person's erase or export (AUDIENCE_ONE_VIEW_ENABLED is on: their user in every product is erased too)
  - `TOMBSTONE_TTL_MS` in `src/lib/connect/profile.ts`, on retention (the erased user's tombstone goes 30 days later)
- Export:
  - `exportPerson` in `src/lib/audience/personExport.ts`, on a product user's erase or export
  - `exportWholePerson` in `src/lib/audience/personExport.ts`, on a person's erase or export (AUDIENCE_ONE_VIEW_ENABLED is on)
- Search: none. People's words wait for the data processing agreement to cover a new store of personal data.
- Numbers: gap. People counts per launch and product reach Vizzy through get_counts with no meanings (`src/lib/audience/agentCounts.ts`).

### Product event (`product_event`)

One identify or track message a product sent about one of its users, kept 90 days for the debugger and journeys.

- Status: built
- Home: the brand's region
- Personal: yes, the brand's people
- Stores:
  - `product_events`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. Goes with its brand.
- Links: `product_user` through productUserId; `product` through connectionId
- Events: `product.identified`, `product.tracked`, `product.erased`
- Person fields: `productUserId` (written with the row), `personId` (written with the row)
- Erase:
  - `eraseProductUserHistory` in `src/lib/connect/erase.ts`, on a product user's erase or export
  - `processContactEraseJob` in `src/lib/crm/eraseWorker.ts`, on a person's erase or export (AUDIENCE_ONE_VIEW_ENABLED is on: their user in every product is erased too)
  - `EVENT_TTL_MS` in `src/lib/connect/ingest.ts`, on retention (each event goes 90 days after it arrives)
  - Gap: while AUDIENCE_ONE_VIEW_ENABLED is off a person's erase keeps their product users, so a product user's rows keep that person's personId until the product user is erased (src/lib/crm/eraseWorker.ts step 2)
- Export:
  - `exportPerson` in `src/lib/audience/personExport.ts`, on a product user's erase or export
  - `exportWholePerson` in `src/lib/audience/personExport.ts`, on a person's erase or export (AUDIENCE_ONE_VIEW_ENABLED is on)
- Search: none. People's words wait for the data processing agreement to cover a new store of personal data.
- Numbers: gap. Product event counts have no meanings yet (semantic layer).

### Product webhook (`product_webhook`)

A signed message waiting to go to a product, such as a user's email preference change or a suppression, retried until it expires.

- Status: built
- Home: the brand's region
- Personal: yes, the brand's people
- Stores:
  - `lifecycle_webhooks`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. Carries the product's own user id, never an address. Goes with its brand.
- Links: `product` through connectionId
- Erase: gap. A product user's erase leaves webhooks still waiting to go; each expires after its retries.
- Export: gap. Not in a person's export: a webhook only carries a change on its way to the product.
- Search: none. People's words wait for the data processing agreement to cover a new store of personal data.
- Numbers: none. No numbers an agent reads.

### Group (`group`)

A workspace, team or household inside a product, as a shared record with members and fields.

- Status: planned, in G
- Home: the brand's region
- Personal: yes, the brand's people
- Links: `person` through members (many)
- Erase: gap. Planned: piece G erases and exports a person's memberships with them.
- Export: gap. Planned: piece G erases and exports a person's memberships with them.
- Search: none. People's words wait for the data processing agreement to cover a new store of personal data.
- Numbers: none. Planned: piece G decides it with the store.

## Customers

Spine step 4. The people the brand grows with, and how it reaches them.

### Person (`person`)

One human, once per brand: every sign-up, product user and address they came through, joined on one record. Its id is the `ct_` id a row's `personId` means.

- Status: built
- Home: the brand's region
- Personal: yes, the brand's people
- Stores:
  - `contacts`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. With who added them by hand or from a pasted list and when, and where they were found (`addedBy.source`: the list's own name, or for someone added at a firm a connected tool found, that tool and the day, RAISE_FOUND_FIRMS_ENABLED), the deck and version an investor was first sent (raiseFirstSent, Which looks land), and the intro an admin is drafting to them (with whoever Route in named when it was drafted, the deck's numbers it was written from, RAISE_STALE_INTROS_ENABLED, Vizzy's draft's loop stamp, RAISE_MESSAGE_HISTORY_ENABLED, and the brand skills it followed, BRAND_SKILLS_WRITERS_ENABLED) and the newest 10 intros sent, each beside the words YouGrow offered (raiseIntro, RAISE_INTRO_KEEP_ENABLED; read beside person_messages once RAISE_MESSAGE_HISTORY_ENABLED is on), and when the person's messages started being kept and whether nothing went to them before (raiseMessages), in their export and erased with them. Goes with its brand.
- Links: `signup` through campaigns[].signupId (many); `product_user` through products[].productUserId (many); `company` through companyId
- Events: `record.merged`, `record.repointed`, `record.created`, `consent.recorded`, `record.field_changed`
- Erase:
  - `processContactEraseJob` in `src/lib/crm/eraseWorker.ts`, on a person's erase or export
  - `eraseProductUser` in `src/lib/connect/erase.ts`, on a product user's erase or export (a record that only came from products goes with its last product user, field values and all)
  - `forgetLeftBehindPeople` in `src/lib/ontology/erase.ts`, on a product user's erase or export (a person the product user left behind on a move (their pu: person, an earlier address), kept while it held field values, goes with its history when nothing else keeps it)
  - Gap: a record that only came from products is kept when it holds field values its person can't take: its product was revoked, or, after a new address or a join to an address, the new record had its own value for that field or no room for it, or moving them failed on every one of the job's tries; it stays out of Everyone until the team erases it or the product user's erase takes it
  - Gap: a person left behind on an address change while ONTOLOGY_PERSON_IDS_ENABLED was off has no move for the product user's erase to find; fields need that switch, so values are only left behind while it is on
- Export:
  - `exportWholePerson` in `src/lib/audience/personExport.ts`, on a person's erase or export (AUDIENCE_ONE_VIEW_ENABLED is on)
- Search: none. People's words wait for the data processing agreement to cover a new store of personal data.
- Numbers: gap. People counts per launch and product reach Vizzy through get_counts with no meanings (`src/lib/audience/agentCounts.ts`).

### Company (`company`)

A business people work at, or a firm an admin added from a pasted list, from a Google Sheet they picked on Find investors (read as a pasted list is, RAISE_BRIEF_ENABLED) or from a connected tool's search for investors, by its web address, with how many of the brand's people are there, and the brand's own company fields (`fields.<fieldId>`), which can hold what the team knows about the people there. One added from a pasted list keeps who added it and where the list is from, and one from a tool's search who added it, the tool and the day (`addedBy`): for 30 days after that the investor board names it while nobody there is on the board, worked out each time and kept nowhere (RAISE_FOUND_FIRMS_ENABLED). One on a list pasted from the investor board or Find investors is marked as an investor (`investor`), and Find investors works out which of them fit what the brand is raising each time it opens (RAISE_BRIEF_ENABLED).

- Status: built
- Home: the brand's region
- Personal: yes, the brand's people
- Stores:
  - `companies`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. Goes with its brand.
- Links: `person` through contacts.companyId (many)
- Events: `record.created`, `record.field_changed`
- Erase:
  - `processContactEraseJob` in `src/lib/crm/eraseWorker.ts`, on a person's erase or export (the company, its field values and its history go when its last person is erased)
  - `removeCompany` in `src/lib/crm/companyRemove.ts`, on removing the record (an admin removes a company with no people from its page, with its field values and its history (RAISE_PASTE_ENABLED))
  - Gap: erasing one person keeps their company's field values while others still work there
- Export: gap. A person's export leaves out their company's own field values.
- Search: none. Found on the Companies tab; joins brand search with people once the data processing agreement covers it.
- Numbers: none. No numbers an agent reads.
- Made by: `enrichment`, `paste_columns` (see Learning)

### Opt out (`email_suppression`)

An unsubscribe, spam complaint or hard bounce that stops every send to an address, across the brand.

- Status: built
- Home: the brand's region
- Personal: yes, the brand's people
- Stores:
  - `email_suppressions`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. Goes with its brand.
- Links: `person` through the address, hashed in the id
- Events: `email.unsubscribed`, `email.complained`, `email.bounced`
- Erase:
  - `scrubSuppressionEmails` in `src/lib/connect/erase.ts`, on a person's erase or export (blanks the address; the row stays so the opt out keeps holding)
  - `scrubSuppressionEmails` in `src/lib/connect/erase.ts`, on a product user's erase or export (blanks the address; the row stays so the opt out keeps holding)
- Export:
  - `exportWholePerson` in `src/lib/audience/personExport.ts`, on a person's erase or export (AUDIENCE_ONE_VIEW_ENABLED is on)
  - `exportPerson` in `src/lib/audience/personExport.ts`, on a product user's erase or export
- Search: none. People's words wait for the data processing agreement to cover a new store of personal data.
- Numbers: none. Counted from email events.

### Engaged social profile (`social_profile`)

A social profile that engaged with the brand's posts: handle, name, bio and how often, on the Engaged tab.

- Status: built
- Home: the brand's region
- Personal: yes, the brand's people
- Stores:
  - `social_engaged`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. Goes with its brand.
- Links: `social_event` through platform and userId (many)
- Events: `social.engaged`
- Erase: gap. A person's erase does not reach engaged social profiles (`social_engaged`).
- Export: gap. A person's export does not include engaged social profiles (`social_engaged`).
- Search: none. People's words wait for the data processing agreement to cover a new store of personal data.
- Numbers: none. Not counted for agents yet.

### Journey (`lifecycle_journey`)

An email journey on the lifecycle engine, for a product's users or a launch's waitlist: the draft, its published versions and its daily send counters.

- Status: built
- Home: the brand's region
- Personal: no
- Stores:
  - `lifecycle_journeys`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. Goes with its brand.
  - `lifecycle_versions`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. Published versions never change. Goes with its brand.
  - `lifecycle_counters`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. Goes with its brand.
  - `translations`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. Its emails in other languages, each with a draft and the approved words. Goes with its brand.
- Links: `enrolment` through journeyId (many); `product` through connectionId; `idea` through campaignId, for a waitlist journey
- Erase:
  - `deleteLaunch` in `src/lib/tenant/launchDeletion.ts`, on deleting a launch (a launch's waitlist journey goes with it)
  - `COUNTER_TTL_MS` in `src/lib/lifecycle/enrol.ts`, on retention (daily counters go after 40 days)
- Export: none. The brand's own work, with no one's personal data.
- Search: `journey_email`
- Numbers: `sends`, `delivered`, `people`, `deliveryRate`, `uniqueOpens`, `uniqueClicks`, `openRate`, `clickRate`, `totalOpens`, `totalClicks`, `hardBounces`, `softBounces`, `deferrals`, `complaints`, `unsubscribes`, through `get_email_results`
- Made by: `journeys`, `canvas.lifecycle`, `canvas.journey_style`, `edit_mode`, `journey_shape`, `ab_winner`, `translation` (see Learning)

### Journey enrolment (`enrolment`)

One person's way through one journey: where they are, what they were sent and when they left, with each email's hour and insight while RULE_RESULTS_KEPT_ENABLED is on.

- Status: built
- Home: the brand's region
- Personal: yes, the brand's people
- Stores:
  - `lifecycle_enrolments`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. Product journeys, and the runner's queue. Goes with its brand.
  - `waitlist_enrolments`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. Waitlist journeys on the lifecycle engine. Goes with its brand.
- Links: `lifecycle_journey` through journeyId; `product_user` through productUserId; `signup` through signupId
- Events: `journey.entered`, `journey.completed`, `journey.exited`
- States: `active`, `completed`, `exited`
- Person fields: `productUserId` (written with the row), `signupId` (written with the row), `personId` (written with the row)
- Erase:
  - `eraseProductUserHistory` in `src/lib/connect/erase.ts`, on a product user's erase or export
  - `processContactEraseJob` in `src/lib/crm/eraseWorker.ts`, on a person's erase or export
  - `deleteLaunch` in `src/lib/tenant/launchDeletion.ts`, on deleting a launch
  - Gap: while AUDIENCE_ONE_VIEW_ENABLED is off a person's erase keeps their product users, so a product user's rows keep that person's personId until the product user is erased (src/lib/crm/eraseWorker.ts step 2)
- Export:
  - `exportPerson` in `src/lib/audience/personExport.ts`, on a product user's erase or export
  - `exportWholePerson` in `src/lib/audience/personExport.ts`, on a person's erase or export (AUDIENCE_ONE_VIEW_ENABLED is on)
- Search: none. People's words wait for the data processing agreement to cover a new store of personal data.
- Numbers: none. Journey numbers are counted from email sends.
- Made by: `journey_next_step`, `send_time`, `ab_split`, `insight_pick` (see Learning)

### AI line (`ai_line`)

A line Vizzy wrote for one person's email from their facts, waiting for (or past) a team member's approval.

- Status: built
- Home: the brand's region
- Personal: yes, the brand's people
- Stores:
  - `lifecycle_drafts`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. Holds the person's facts and a preview of the email. Goes with its brand.
- Links: `product_user` through productUserId
- Erase:
  - `eraseProductUserHistory` in `src/lib/connect/erase.ts`, on a product user's erase or export
  - `processContactEraseJob` in `src/lib/crm/eraseWorker.ts`, on a person's erase or export (AUDIENCE_ONE_VIEW_ENABLED is on: their user in every product is erased too)
  - `DRAFT_TTL_MS` in `src/lib/lifecycle/drafts.ts`, on retention (each line goes 90 days after its send)
- Export:
  - `exportPerson` in `src/lib/audience/personExport.ts`, on a product user's erase or export
  - `exportWholePerson` in `src/lib/audience/personExport.ts`, on a person's erase or export (AUDIENCE_ONE_VIEW_ENABLED is on)
- Search: none. People's words wait for the data processing agreement to cover a new store of personal data.
- Numbers: none. No numbers an agent reads.
- Made by: `lifecycle_lines`, `insight_pick` (see Learning)

### Person plan (`person_plan`)

A plan for one product user, in the team's words, drafted by Vizzy and approved by a team member.

- Status: built
- Home: the brand's region
- Personal: yes, the brand's people
- Stores:
  - `person_plans`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. Goes with its brand.
- Links: `product_user` through productUserId
- Events: `person_plan.drafted`, `person_plan.approved`
- Person fields: `productUserId` (written with the row), `personId` (written with the row)
- Erase:
  - `eraseProductUserHistory` in `src/lib/connect/erase.ts`, on a product user's erase or export
  - `processContactEraseJob` in `src/lib/crm/eraseWorker.ts`, on a person's erase or export (AUDIENCE_ONE_VIEW_ENABLED is on: their user in every product is erased too)
  - Gap: while AUDIENCE_ONE_VIEW_ENABLED is off a person's erase keeps their product users, so a product user's rows keep that person's personId until the product user is erased (src/lib/crm/eraseWorker.ts step 2)
- Export:
  - `exportPerson` in `src/lib/audience/personExport.ts`, on a product user's erase or export
  - `exportWholePerson` in `src/lib/audience/personExport.ts`, on a person's erase or export (AUDIENCE_ONE_VIEW_ENABLED is on)
- Search: none. People's words wait for the data processing agreement to cover a new store of personal data.
- Numbers: none. No numbers an agent reads.
- Made by: `canvas.person_plan` (see Learning)

### Person message (`person_message`)

A message the team sent one person themselves and recorded with I sent it on their page (RAISE_MESSAGE_HISTORY_ENABLED): how it went (by email or on LinkedIn), the deck version that went with it, and, when the Intro panel had a draft, the words sent beside the words YouGrow offered for them (Vizzy's, or the short plain start) and whether they differ. One with no draft keeps only that it went. When their record showed nothing sent before the first one kept (no Last touch, Deck sent, stage past the first or intro kept on the contact, marked on the contact as raiseMessages), the oldest is their first message and the rest are follow-ups, worked out when read; otherwise none is called the first. YouGrow never sends one; it is the team's own record of what they sent, shown on the Intro panel, on the person's timeline and in Vizzy's read of the person (admins only, with their name, address and introducer taken out).

- Status: built
- Home: the brand's region
- Personal: yes, the brand's people
- Stores:
  - `person_messages`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. One document per message: the person id, the channel, the words sent and the words offered (a subject of at most 200 characters, a body of at most 4,000 and a privacy line of at most 400), whether Vizzy wrote the words offered and whether they were changed, whether its draft was a follow-up (RAISE_FOLLOWUP_DRAFTS_ENABLED), whether it asked whoever Route in named for the intro (never who), the deck's id and version, the offered draft's loop stamp (LOOPS_ENABLED), the brand skills that draft followed and their versions (BRAND_SKILLS_WRITERS_ENABLED), when, and the team member's user id; read by equality on personId, newest first in memory (at most 500), for their page, their timeline, Vizzy, their export and their erase; written only by recordPersonMessage (src/lib/tenant/personMessages.ts) in one transaction with the contact, which clears the draft it came from; moved inside joinIntoContact's transaction when a paste joins a LinkedIn only record into the one with their email (movePersonMessages after it moves any written as it ran, and erases them if both records went), and by movePersonMessages when the person_repoint job moves a record left behind, each with the new record's raiseMessages and the intros kept on the old contact (joinHistory, whole only when both sides were or showed no contact); a record holding messages is kept by a sync, out of Everyone, as one in a list is; the intros kept on the contact before stay there and are read beside these. Goes with its brand.
- Links: `person` through personId: the person the message went to; `raise_doc` through docId and n: the deck version that went with it
- Person fields: `personId` (written with the row)
- Erase:
  - `processContactEraseJob` in `src/lib/crm/eraseWorker.ts`, on a person's erase or export
  - `forgetGonePersonHistory` in `src/lib/ontology/erase.ts`, on a product user's erase or export (the person goes with their last product user, or a record they left behind goes: their messages go with their history)
  - Gap: a message keeps the team member's user id (`by`), and a team member's erase leaves it there until the person's erase
  - Gap: a message on a record left behind that is still someone in People (in Everyone) stays with that record, as its list entries do, rather than moving to the person they are now, and goes with that record's erase
  - Gap: Vizzy's reads of the person are kept in that Vizzy chat's history, which goes VIZZY_CHAT_DAYS days on (180 by default) like any chat, not with the person's erase
- Export:
  - `exportWholePerson` in `src/lib/audience/personExport.ts`, on a person's erase or export (AUDIENCE_ONE_VIEW_ENABLED is on)
- Search: none. The team's own messages to an investor are read on that person's page and by Vizzy for that person, not in brand search.
- Numbers: none. No numbers an agent reads.
- Made by: `raise_intro`, `raise_follow_up` (see Learning)

### Person move (`person_move`)

A product user who moved to another person: merged when one known only by their own record gave an address, repointed when their address changed or went. Their rows follow, moved by the person_repoint job, and so do the team's field values on a record the move left behind (the new record's own values win) and what the data room keeps by their id: their private link, their questions, Ask the room switched off for them and the Papermark items they opened (until the next check asks Papermark again). Ids only.

- Status: built
- Home: the brand's region
- Personal: yes, the brand's people
- Stores:
  - `person_moves`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. Pending until the job has moved their rows, then done, or dropped when the product user can no longer be a person (erased, or their product revoked); the event fields never change. Goes with its brand.
- Links: `product_user` through productUserId; `person` through personId and fromPersonId; `product` through connectionId
- Events: `record.merged`, `record.repointed`
- States: `pending`, `done`, `dropped`
- Person fields: `personId` (written with the row), `fromPersonId` (written with the row), `productUserId` (written with the row)
- Erase:
  - `eraseProductUserHistory` in `src/lib/connect/erase.ts`, on a product user's erase or export
  - `processContactEraseJob` in `src/lib/crm/eraseWorker.ts`, on a person's erase or export (moves to or from the person, by personId and fromPersonId)
- Export:
  - `exportPerson` in `src/lib/audience/personExport.ts`, on a product user's erase or export
  - `exportWholePerson` in `src/lib/audience/personExport.ts`, on a person's erase or export (AUDIENCE_ONE_VIEW_ENABLED is on)
- Search: none. People's words wait for the data processing agreement to cover a new store of personal data.
- Numbers: none. No numbers an agent reads.

### Event history (`ontology_event`)

One row per thing that happened to a person, company, idea or agent action and has no other home: a record created, a field changed with its values before and after, consent recorded, and each step of an agent action. A person's timeline is every row carrying their personId. Append only: a row changes only when its person is repointed or an erased field's values are blanked, and goes when its subject is erased. Email, product, journey and sign-up moments stay in their own stores and are read beside it. Kept until erased, with no time to live.

- Status: built
- Home: the brand's region
- Personal: yes, the brand's people
- Stores:
  - `ontology_events`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. Written only through `src/lib/tenant/ontologyEvents.ts` and `src/lib/tenant/agentActions.ts`; field changes hold personal values. Goes with its brand.
- Links: `person` through personId, and the subject when it is a person; `company` through the subject, when it is a company; `idea` through the subject, when it is an idea; `agent_action` through agentActionId
- Events: `record.created`, `record.field_changed`, `record.list_added`, `record.list_removed`, `consent.recorded`, `agent.proposed`, `agent.approved`, `agent.acted`, `agent.undone`, `agent.declined`
- Person fields: `personId` (written with the row)
- Erase:
  - `processContactEraseJob` in `src/lib/crm/eraseWorker.ts`, on a person's erase or export (by their person id, and the pu: person id of each product user they link, whatever the one view says)
  - `processContactEraseJob` in `src/lib/crm/eraseWorker.ts`, on a person's erase or export (a company's rows, when the company has no contacts left)
  - `eraseProductUserHistory` in `src/lib/connect/erase.ts`, on a product user's erase or export (by the product user, and by their pu: person's id)
  - `forgetGonePersonHistory` in `src/lib/ontology/erase.ts`, on a product user's erase or export (the person goes with their last product user, whether their record goes then or at a later sweep)
  - `forgetLeftBehindPeople` in `src/lib/ontology/erase.ts`, on a product user's erase or export (a person the product user left behind on a move (their pu: person, an earlier address), kept while it held field values, goes with its history when nothing else keeps it)
  - `deleteLaunch` in `src/lib/tenant/launchDeletion.ts`, on deleting a launch (an idea's rows, and the agent actions about it)
  - Gap: team member ids in actor, requestedBy, decidedBy, actedBy and undoneBy stay as ids after the member leaves and show as Former team member, as settings history does
  - Gap: rows about a product-only person whose address changed while ONTOLOGY_PERSON_IDS_ENABLED was off stay under the old person; consumer switches require that switch so this cannot happen
  - Gap: an open pasted list holds the rows still to add with no person id, so a person's erase can't find it; its rows clear when an admin adds or dismisses it, or when it expires after 7 days
- Export:
  - `exportWholePerson` in `src/lib/audience/personExport.ts`, on a person's erase or export (AUDIENCE_ONE_VIEW_ENABLED is on; each row once, in its product's section when it is there)
  - `exportPerson` in `src/lib/audience/personExport.ts`, on a product user's erase or export (by the product user, their pu: person, and a removed product-only person)
  - Gap: an open new person suggestion for someone not yet in People has no export path; erase finds it by personId once they are added, and its details clear on confirm, dismiss or expiry within 7 days
  - Gap: team member ids stay as ids, with no export by team member
  - Gap: an open pasted list has no export path; its rows clear when an admin adds or dismisses it, or within 7 days
- Search: none. Personal data, kept out of brand search until the data processing agreement covers it.
- Numbers: none. A history of changes, not a brand number.

### Field (`custom_field`)

A field the brand adds to people or companies, of one of twelve types, managed in Settings › Data model. One list per object is a setting kept in the settings log, so every change is a version; a field is archived, never deleted, and its type is fixed once made. Values sit on the person or company under `fields.<fieldId>`, written only by `src/lib/tenant/recordFieldWrites.ts`, each change a record.field_changed event. Fields from sign-up questions, the catalog and enrichment are shown beside them, read only and never stored. Values that reach Vizzy (`vizzyReadsField`): a person's select, multi select, status, checkbox, number, currency and date fields, and text fields an admin ticked ‘Vizzy can read this field’ while AUDIENCE_VIZZY_TEXT_FIELDS_ENABLED is on, scrubbed of their name and address and cut to 500 characters; never email, phone, link or team member values. A company's by the same rule (`vizzyReadsCompanyField`) only while VIZZY_COMPANY_FIELDS_ENABLED is on, read only, its text with addresses, phone numbers and the names of the people linked to it taken out.

- Status: built
- Home: the brand's region
- Personal: the brand's own team
- Stores:
  - `record_field_lists`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. One document per brand and object (subjects fields:person and fields:company) with its `rev`, written only with its settings version (`src/lib/tenant/settingsLog.ts`); `createdBy`, `archivedBy` and `erasedBy` hold user ids, never an address; under 200 KB. Goes with its brand.
  - `field_erase_jobs`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. An owner's count and erase of an archived field's values (SETTINGS_ERASE_ENABLED), one per brand, object and field with a fixed id, written by `src/lib/settings/eraseArchived.ts`: ids, counts, a cursor and times, and who started it as a user id; never a value; no TTL. Goes with its brand.
- Links: `settings_version` through its subject, one version per change of the list (many); `person` through contacts.fields.<fieldId> (many); `company` through companies.fields.<fieldId> (many); `ontology_event` through fieldId, one row per change of a value (many)
- Erase:
  - `runFieldErase` in `src/lib/settings/eraseArchived.ts`, on an owner erasing an archived field's values (an owner with an admin row erases an archived field's values 30 days after its archive, with SETTINGS_ERASE_ENABLED: values and field tags off each person or company, blanked in the event history and agent actions; the definition stays, archived, with erasedAt)
  - Gap: a field is archived, never deleted, and a team member's user id in createdBy, archivedBy or erasedBy stays an id when they leave
  - Gap: an erased value can still sit in piece C's view rows until C extends the erase, and in Vizzy's chat sessions and the per person Memory Bank where Vizzy read it before
- Export: gap. Team member ids stay as ids, with no export by team member; a person's export names each field of theirs with its label.
- Search: none. A field's values are found with its person.
- Numbers: `pipelinePeople`, `stagePeople`, `passedPeople`, `reasonPasses`, `noReasonPasses`, `quietPeople`, `nextStepPastPeople`, `overduePeople`, `openFollowUps`, `oldNumberDrafts`, `quietAfterDays`, through `get_raise_pipeline`

### Consent purpose (`consent_purpose`)

What a person can agree to. The starting purposes are marketing email, product email and transactional, in CONSENT_PURPOSES (`src/lib/ontology/consent.ts`); support replies count as transactional. Piece F adds the settings.

- Status: planned, in F
- Home: the brand's region
- Personal: no
- Erase: none. Planned: piece F decides it with the store.
- Export: none. Planned: piece F decides it with the store.
- Search: none. A short fixed list.
- Numbers: none. Planned: piece F decides it with the store.

### Consent record (`consent_record`)

One person's consent for one purpose in one place (all of the brand's marketing, one idea's emails, or one product's journeys), and the stops beside it: their own unsubscribe from everything or a spam report (marketing and product email), an admin's Withdraw (marketing email only) and a product's one-click (one category). Kept on the person as `contacts.consents`, at most 200 keys, and written only by `src/lib/tenant/consent.ts` (CONSENT_RECORD_ENABLED). Each change is a consent.recorded event, the proof: the place, basis, source, the words' version and ids in refs (sign-up, connection, email send), never an address, an IP address or a browser. Nothing is deleted when someone changes their mind: a stop blocks every place granted before it, and agreeing again turns on only the place agreed. `decide` in `src/lib/ontology/consent.ts` is the rule; with CONSENT_CHECK_ENABLED (piece F2) every send asks it through `mayEmail` in `src/lib/email/consentCheck.ts`, with the address's opt-out rows read beside it as the safety net, and each skip keeps its reason. Piece B's hand entries are part of it. With CONSENT_WORDING_ENABLED (piece F3) a sign-up's grant keeps the version of the words its form or the Confirm page showed (`textVersion`) and, for a sign-up from the brand's own form, the version that form named or none (`formVersion`); a ticked offers box is its own grant for all of the brand's marketing with the box's version. Versions are ids, never the words: the Proof looks the words up in the settings log's `consent:wording`.

- Status: built
- Home: the brand's region
- Personal: yes, the brand's people
- Stores:
  - `contacts`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. `consents` on the person: one entry per `purpose|place` and the `stop|...` keys, each with its event id; written only by `src/lib/tenant/consent.ts`, newest change per key. Goes with its brand.
  - `ontology_events`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. Its consent.recorded rows, the proof, written in the same transaction as the record; a team member's user id when one recorded it, ids only in refs. Goes with its brand.
- Links: `person` through contacts.consents, and personId on each event; `consent_purpose` through purpose; `ontology_event` through eventId, its consent.recorded events (many); `signup` through refs.signupId; `email_suppression` through the address's own block, read beside it; `settings_version` through textVersion and formVersion, a version of consent:wording (piece F3)
- Events: `consent.recorded`
- Erase:
  - `processContactEraseJob` in `src/lib/crm/eraseWorker.ts`, on a person's erase or export (the record goes with their person record and every consent.recorded row by their person id; the hashed opt-out row stays so the address is never emailed again)
  - `eraseProductUser` in `src/lib/connect/erase.ts`, on a product user's erase or export (their product's entry and its one-click stops leave their person's record, and that product's consent.recorded rows (filed under the product user) go with their history; the hashed opt-out rows stay)
  - Gap: a team member's user id in recordedBy stays an id after they leave and shows as Former team member
- Export:
  - `exportWholePerson` in `src/lib/audience/personExport.ts`, on a person's erase or export (AUDIENCE_ONE_VIEW_ENABLED is on: the record on the person, and every consent.recorded row in their events)
- Search: none. People's words wait for the data processing agreement to cover a new store of personal data.
- Numbers: gap. With the check on, get_audience_counts gives each launch's canEmail and the confirms before a send count who gets it, both from the record; no meaning names it yet.

### View (`view`)

A saved filter, sort and set of columns over People (CRM_VIEWS_ENABLED): up to 10 filters joined by all or any, 10 columns and one sort, read in memory up to 5,000 people a view. Team views (Everyone on the team) are the settings subject views:person, saved by admins and kept in the settings log, archived and never removed, and listed in Settings › History, where an admin restores one view at a time; Only me views belong to one team member, are not logged, never in History, and are deleted for real. A saved view never keeps typed words (text and email domain filters work while looking, decision 3), so neither store holds the values of the brand's people; both hold team members' user ids.

- Status: built
- Home: the brand's region
- Personal: the brand's own team
- Stores:
  - `saved_views`, the brand's regional Firestore, in `src/lib/tenant/settingsLog.ts`. The team's views, as the `views:person` setting: one document per brand, id from settingsDocId, one item per view (its id `viw_...`, name, filters, columns and sort, version, and who made, changed or archived it by user id), archived and never removed, written only with its settings version; caps 50 in use, 200 in all, under 200 KB, one view under 2 KB. Goes with its brand.
  - `member_views`, the brand's regional Firestore, in `src/lib/tenant/memberViews.ts`. One team member's Only me views: one document per brand and member, id `mv_` and a hash of both, with the member's user id and a rev checked in one transaction; not logged, a view is deleted for real; 50 a member. Goes with its brand.
- Links: `settings_version` through subject views:person, one version per team save (many); `custom_field` through the field ids its filters, columns and sort name (many); `member` through createdBy, changedBy and archivedBy on a team view, and member_views.userId (many)
- Erase: gap. Neither store holds a person's values, so a person's erase has nothing here; a team member's user id stays an id after they leave and shows as Former team member, and their member_views document stays, seen by nobody, as the field lists' user ids do.
- Export: gap. Neither store holds a person's values, so a person's export has nothing here; team member ids stay as ids, with no export by team member.
- Search: none. A saved query, found by name in the Views menu and through get_view_counts.
- Numbers: `viewPeople`, through `get_view_counts`

### List (`list`)

Records in a process with their own stages and fields (LISTS_ENABLED): beta testers, conference contacts, wholesale accounts or event partners, people or companies, fixed once made. Every list of a brand is one item of the settings subject lists, kept in the settings log, archived and never removed, with its stages (each with a role: not started, in play, won or out) and its own fields from People's twelve types; a field's type is fixed. Caps: 50 in use and 200 in all a brand, under 200 KB. An entry is one record in one list, with its stage, when it entered it, its own values, and when and how it was added; its id is a hash of the brand, the list and the record, so a record is in a list once. Joining a list never adds marketing consent, and no email goes to a list. The investor and funding board stays on People fields until it moves into a list with the round.

- Status: built
- Home: the brand's region
- Personal: yes, the brand's people
- Stores:
  - `list_definitions`, the brand's regional Firestore, in `src/lib/tenant/settingsLog.ts`. Every list of the brand, as the `lists` setting: one document per brand, id from settingsDocId, one item per list (its id `lst_...`, name, what it is for, people or companies, stages with their roles, its own fields, the starting point it came from, version, and who made, changed or archived it by user id), archived and never removed, written only with its settings version; caps 50 in use, 200 in all, under 200 KB, one list under 12 KB. Goes with its brand.
  - `list_entries`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. One record in one list, id `le_` and a hash of the brand, the list and the record: its person or company id, stage, stageAt, the list's own values by field id, addedAt, addedBy (ids only) and how; written only by src/lib/tenant/listEntries.ts with its events in one transaction, read through forTenant(ctx).listEntries; no time to live: kept until it is removed, or its person or company is erased. Goes with its brand.
- Links: `person` through list_entries.personId (many); `company` through list_entries.companyId (many); `settings_version` through subject lists, one version per save of any list (many); `member` through createdBy, changedBy and archivedBy on a list, and addedBy on an entry (many); `ontology_event` through record.list_added, record.list_removed and record.field_changed on the record's own subject, with refs {listId, entryId} (many)
- Events: `record.list_added`, `record.list_removed`, `record.field_changed`
- Erase:
  - `processContactEraseJob` in `src/lib/crm/eraseWorker.ts`, on a person's erase or export (their entries by their person id, at the start and again just before the contact goes, whatever any switch says)
  - `processContactEraseJob` in `src/lib/crm/eraseWorker.ts`, on a person's erase or export (a company's entries, when the company has no contacts left)
  - `removeCompany` in `src/lib/crm/companyRemove.ts`, on removing the record (Remove company on a company with no people: its entries go first)
  - `forgetGonePersonHistory` in `src/lib/ontology/erase.ts`, on a product user's erase or export (the person goes with their last product user: their entries go with their history)
  - Gap: a list is archived, never deleted, and a team member's user id in createdBy, changedBy, archivedBy or addedBy stays an id when they leave
  - Gap: an archived list field's values stay on its entries until the entry is removed or its record erased; erasing them after 30 days is a later piece
- Export:
  - `exportWholePerson` in `src/lib/audience/personExport.ts`, on a person's erase or export (AUDIENCE_ONE_VIEW_ENABLED is on: each list's name, the stage's label, when and how they were added, and their values labelled, archived lists marked (listsForExport), whatever LISTS_ENABLED says)
  - Gap: team member ids stay as ids, with no export by team member; a company's entries are read by listsForExport but no company export exists yet
- Search: `list`
- Numbers: `listEntries`, `listStageEntries`, `listStageStale`, through `get_lists`
- Made by: `list_templates`, `canvas.list_draft`, `canvas.list_entries`, `canvas.list_entry` (see Learning)

### Own object (`own_object`)

A kind of record the brand makes itself, such as deals or partners, registered like a core type.

- Status: planned, in I
- Home: the brand's region
- Personal: yes, the brand's people
- Erase: gap. Planned: piece I erases and exports records that point at a person.
- Export: gap. Planned: piece I erases and exports records that point at a person.
- Search: none. People's words wait for the data processing agreement to cover a new store of personal data.
- Numbers: none. Planned: piece I decides it with the store.

### Workflow (`workflow`)

A rule that starts a journey or a step when a field changes, a view gains someone or an idea's status moves.

- Status: planned, in L
- Home: the brand's region
- Personal: no
- Erase: none. Planned: piece L decides it with the store.
- Export: none. Planned: piece L decides it with the store.
- Search: none. Found by name on its own screen.
- Numbers: none. Planned: piece L decides it with the store.

### Import (`import`)

A file of records brought into an object or list, matched on email or domain, where a blank never overwrites.

- Status: planned, in J
- Home: the brand's region
- Personal: yes, the brand's people
- Links: `person` through the people it added or changed (many)
- Erase: gap. Planned: piece J decides how an import's rows are erased with the person.
- Export: gap. Planned: piece J decides how an import's rows are exported with the person.
- Search: none. People's words wait for the data processing agreement to cover a new store of personal data.
- Numbers: none. Planned: piece J decides it with the store.

## Support

Spine step 5. Help after the sale.

### Knowledge (`knowledge`)

Sites, files and repos the brand chose to read, in chunks with embeddings, plus a record of each page and each run. With KNOWLEDGE_GOOGLE_DRIVE_ENABLED also Google Docs, Slides decks and Sheets an admin picked from Google Drive, read by the app itself; their text stays after the Google account is disconnected, until the source is deleted.

- Status: built
- Home: the brand's region
- Personal: no
- Stores:
  - `ingestion_tickets`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. One per run. A Google Drive source (google_drive) also keeps its file as Drive described it: the connection's id, Drive's file id, its name, kind and edit date. The app reads it in the request (src/lib/knowledge/drive.ts), a read past 15 minutes counts as failed and stops counting against the brand's limit, and Refresh reads it again through that connection; its chunks go in through writeKnowledgeChunks, in one transaction that reads this ticket and writes only while it still carries the read's start mark, dropping the chunks an earlier read left over. Goes with its brand.
  - `knowledge_bases` at `campaigns/{campaignId}/knowledge_bases`, the brand's regional Firestore, in `src/lib/tenant/knowledge.ts`. Goes with its brand.
  - `knowledge_bases` at `workspaces/{workspaceId}/knowledge_bases`, the brand's regional Firestore, in `src/lib/tenant/knowledge.ts`. Goes with its brand.
  - `knowledge_pages` at `campaigns/{campaignId}/knowledge_pages`, the brand's regional Firestore, in `src/lib/tenant/knowledge.ts`. Goes with its brand.
  - `knowledge_pages` at `workspaces/{workspaceId}/knowledge_pages`, the brand's regional Firestore, in `src/lib/tenant/knowledge.ts`. Goes with its brand.
  - `knowledge_bases`, the brand's regional Firestore, in `workers/knowledge-scraper/src/pipeline.ts`. The chunks, written by the knowledge scraper job. Goes with its brand.
  - `knowledge_pages`, the brand's regional Firestore, in `workers/knowledge-scraper/src/pipeline.ts`. The page records, written by the knowledge scraper job. Goes with its brand.
  - `ingestion_tickets`, the brand's regional Firestore, in `workers/knowledge-scraper/src/ticket.ts`. The job's progress. Goes with its brand.
- Links: `idea` through campaigns/{campaignId}; `workspace` through workspaces/{workspaceId}; `data_connection` through driveFile.connectionId on a Google Drive source, which Refresh reads with (many)
- Erase:
  - `deleteOwnerKnowledge` in `src/lib/tenant/knowledge.ts`, on removing the record
  - `deleteWorkspace` in `src/lib/admin/workspaces.ts`, on removing the record
  - Gap: deleting a launch leaves its knowledge under `campaigns/{campaignId}`
- Export: none. Pages the brand chose to read, not anyone's personal data.
- Search: `knowledge`
- Numbers: none. No numbers an agent reads.
- Made by: `knowledge` (see Learning)

### Support conversation (`support_conversation`)

A thread from email or an in app chat, linked to the person, group and product, with help from the brand's knowledge.

- Status: planned, in support after the DPA line
- Home: the brand's region
- Personal: yes, the brand's people
- Links: `person` through personId; `knowledge` through the help it drew on (many)
- Erase: gap. Planned: support erases and exports conversations with the person, after the data processing agreement.
- Export: gap. Planned: support erases and exports conversations with the person, after the data processing agreement.
- Search: none. People's words wait for the data processing agreement to cover a new store of personal data.
- Numbers: none. Planned: support decides it with the store.

## Content

A rail beside the spine: the brand's own writing and assets.

### Programme (`workspace`)

A programme of content (a blog, a newsletter, an ebook), holding its plans, clippings, templates and knowledge. With NEWSLETTER_ONE_PER_BRAND_ENABLED, one programme per brand is its newsletter (`kind`, the programme the brand's `newsletterId` names), with its Settings (`newsletter`): the launches whose weekly lists get it and the products whose What's new goes in, by id, and the sections of each issue. Ids only, never people.

- Status: built
- Home: the brand's region
- Personal: no
- Stores:
  - `workspaces`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. Goes with its brand.
- Links: `content_plan` through workspaces/{workspaceId}/content_plans (many); `content_idea` through workspaces/{workspaceId}/idea_items (many); `template` through workspaces/{workspaceId}/templates (many); `broadcast` through broadcasts.newsletterId (many)
- Erase:
  - `deleteWorkspace` in `src/lib/admin/workspaces.ts`, on removing the record
  - Gap: deleting a programme leaves its plans, clippings and templates in their subcollections
- Export: none. The brand's own work, with no one's personal data.
- Search: none. Its plans, clippings and templates are searched one by one.
- Numbers: none. No numbers an agent reads.
- Made by: `newsletter_home` (see Learning)

### Content (`content_plan`)

An article, newsletter, ebook, post or journey email: its plan, drafts and the final text. With COMPETITOR_COVERAGE_ENABLED, an article's brief also keeps what competitors' articles on its question cover, and its meta which of their points it covers. With PUBLISHER_SOURCES_ENABLED, its brief also keeps what the press says on its question (`press`): the points the publisher articles the brand read on it make, in our words with who makes each, their articles, the sources the article may cite, each the original (a publication's own research, or the page it names, read with the figure found on it, never a competitor's or a platform's, though Google, Microsoft and Apple's own docs, help and news pages may be), and the figures left out with why; and its meta which of the press's points it covers (`pressPoints`). With CREATE_BLOG_OUTLINE_ENABLED, its brief also keeps the outline it is written from (`outline`): the question it argues and its answer, its format, a claim per section with which sources, proof or notes back it, and the figures that would make it stronger; and its meta which outline it was written from (`fromOutline`). With BRAND_FIGURES_ENABLED, an outline's section can also rest on one of the brand's own approved figures, and the article's meta keeps the ones it states with each number as written (`ownFigures`). With BRAND_SKILLS_WRITERS_ENABLED, a piece also keeps which of the brand's skills its words were written with, which version and what was left out, and the skills someone said aren't for it (`skills`), and an outline the ones it was planned with. With CAROUSELS_ENABLED, a LinkedIn post also keeps its carousel (`carousel`): what each slide says, which part of which of the brand's pictures it shows and what is covered on them, with a number that goes up on each save. With PRESS_RELEASES_ENABLED, a press release is kept as its parts (`release`): its headline, place, day, paragraphs and About, each quote with the name and role of who said it, and the numbers an AI wrote that nobody gave it, with a number that goes up on each save. Its approval, and the tick that says someone agreed to their quote, hold a team member's user id. Its press contact is never here, but in press_details. Public pages and names, and no one but the people a press release quotes.

- Status: built
- Home: the brand's region
- Personal: the brand's own team
- Stores:
  - `content_plans` at `workspaces/{workspaceId}/content_plans`, the brand's regional Firestore, in `src/lib/tenant/workspaceContent.ts`. Goes with its brand.
  - `translations`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. An article in other languages, with its draft, approved words, address and live check. Goes with its brand.
  - `workspace/{tenantId}/{workspaceId}/{file}`, Cloud Storage, in `src/lib/carousel/files.ts`. A LinkedIn carousel as a PDF, and each of its slides as a picture, private (CAROUSELS_ENABLED); residency gap: one EMAIL_ASSET_BUCKET holds every brand's files, whatever the brand's region. Goes with its brand.
- Links: `workspace` through workspaceId; `publisher` through the press on an article's brief (PUBLISHER_SOURCES_ENABLED) (many)
- Erase:
  - `deleteContentPlan` in `src/lib/tenant/workspaceContent.ts`, on removing the record
  - `removePlanPage` in `src/lib/content/blog/pageActions.ts`, on removing the record
  - `forgetCarouselFiles` in `src/lib/carousel/keptFiles.ts`, on removing the record (its post is taken off the canvas, or its plan or its programme is deleted: the files made of a carousel)
  - `saveRelease` in `src/lib/tenant/workspaceContent.ts`, on removing the record (someone takes a quote out of a press release: the name and role of who said it, from its words)
  - Gap: the user id of who approved a press release, or said a quote was agreed, stays until the release is changed or deleted; it stays an id, and no screen shows whose
  - Gap: a name somebody typed in a press release's news stays on its workflow until the release is written again from news without it, and one in what they asked Vizzy for until the workflow is deleted
- Export: none. The brand's own work; the people a press release quotes are named in it to be published, by choice.
- Search: `article`, `newsletter`, `ebook`, `post`, `journey_email`, `press_release`
- Numbers: none. A post's numbers are post results.
- Made by: `blog_research`, `autopilot_research`, `blog_outline`, `blog_write`, `fact_check`, `seen_notes`, `architect`, `content_write`, `content_email`, `content_hub`, `content_brief`, `content_angle`, `ebook`, `email_layout`, `edit_mode`, `canvas.content_plan`, `blog_refresh`, `autopilot`, `pattern_holdout`, `freshness_clock`, `refresh_due`, `found_live`, `translation`, `competitor_points`, `press_sources`, `newsletter_clippings`, `slide_look`, `slide_checks`, `carousel_write`, `carousel_crops`, `canvas.post_carousel`, `release_checks`, `press_release_write` (see Learning)

### Scrapbook clipping (`content_idea`)

Something the team clipped to write about later: a link, a note or a screenshot, kept in a programme's Scrapbook (once called the Idea Board). Not a business idea, which is `idea`.

- Status: built
- Home: the brand's region
- Personal: no
- Stores:
  - `idea_items` at `workspaces/{workspaceId}/idea_items`, the brand's regional Firestore, in `src/lib/tenant/workspaceContent.ts`. Goes with its brand.
  - `workspace/{tenantId}/{workspaceId}/{file}`, Cloud Storage, in `src/lib/workspace/assetStore.ts`. The screenshots, private; residency gap: one EMAIL_ASSET_BUCKET holds every brand's files, whatever the brand's region. Goes with its brand.
- Links: `workspace` through workspaceId
- Erase:
  - `deleteIdeaItem` in `src/lib/tenant/workspaceContent.ts`, on removing the record
- Export: none. The brand's own work, with no one's personal data.
- Search: `idea_board`
- Numbers: none. No numbers an agent reads.

### Template (`template`)

A reusable shape for content.

- Status: built
- Home: the brand's region
- Personal: no
- Stores:
  - `templates` at `workspaces/{workspaceId}/templates`, the brand's regional Firestore, in `src/lib/tenant/workspaceContent.ts`. Goes with its brand.
- Links: `workspace` through workspaceId
- Erase:
  - `deleteTemplate` in `src/lib/tenant/workspaceContent.ts`, on removing the record
- Export: none. The brand's own work, with no one's personal data.
- Search: `template`
- Numbers: none. No numbers an agent reads.
- Made by: `templates` (see Learning)

### Email template (`email_template`)

A saved email layout a programme reuses.

- Status: built
- Home: the brand's region
- Personal: no
- Stores:
  - `email_templates` at `workspaces/{workspaceId}/email_templates`, the brand's regional Firestore, in `src/lib/tenant/workspaceContent.ts`. Goes with its brand.
- Links: `workspace` through workspaceId
- Erase:
  - `deleteEmailTemplate` in `src/lib/tenant/workspaceContent.ts`, on removing the record
- Export: none. The brand's own work, with no one's personal data.
- Search: none. A layout; the emails made with it are searched.
- Numbers: none. No numbers an agent reads.

### Broadcast (`broadcast`)

A one off email to a launch's waitlist, or an issue of the brand's newsletter, which has no launch (`campaignId` empty) and goes once to everyone on the lists ticked in its Settings.

- Status: built
- Home: the brand's region
- Personal: no
- Stores:
  - `broadcasts`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. `linkTag` is the code in its links' tags, only when at least one was tagged (LINK_TAGS_ENABLED); nothing about who got it. Goes with its brand.
- Links: `idea` through campaignId; `workspace` through newsletterId
- Erase:
  - `deleteLaunch` in `src/lib/tenant/launchDeletion.ts`, on deleting a launch (a launch's broadcasts; an issue of the brand's newsletter has no launch and stays as the record of what the brand sent)
- Export: none. The brand's own work, with no one's personal data.
- Search: `broadcast`
- Numbers: `sends`, `openRate`, `clickRate`, through `get_email_results`
- Made by: `email_copy`, `edit_mode`, `email_hero`, `link_tag_pick` (see Learning)

### Scheduled post (`scheduled_post`)

A social post waiting to go out on one of the brand's accounts, and what happened when it did.

- Status: built
- Home: the brand's region
- Personal: no
- Stores:
  - `campaign_scheduled_posts`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. `linkTag` is the code in its links' tags, only when it went out with at least one tagged (LINK_TAGS_ENABLED). Goes with its brand.
- Links: `content_plan` through the plan it came from; `post_result` through its results
- Erase: none. Kept as the record of what the brand published.
- Export: none. The brand's own work, with no one's personal data.
- Search: none. Its text is searched from its content plan as a post.
- Numbers: none. Its numbers are post results.
- Made by: `content_write`, `spintax_variant`, `auto_plug`, `link_tag_pick`, `carousel` (see Learning)

### What posts and image votes taught (`post_learning`)

What the brand's best posts have in common, for the writer: the top posts, each post's vector for finding near repeats, and the versions of the patterns learned. Where turned on, the same store keeps the workflow emails and hub pieces a person approved, as examples for the email and hub writers. With image style versions on, every version of each image style's look learned from votes too, with the member who changed a look by hand.

- Status: built
- Home: the brand's region
- Personal: the brand's own team
- Stores:
  - `performance_exemplars`, the brand's regional Firestore, in `src/lib/tenant/exemplars.ts`. The best posts, and the approved emails and hub pieces kept as examples. Goes with its brand.
  - `post_perf_vectors`, the brand's regional Firestore, in `src/lib/tenant/postVectors.ts`. Goes with its brand.
  - `learned_pattern_versions`, the brand's regional Firestore, in `src/lib/tenant/patternVersions.ts`. Append only, the source of a revert; image style looks use one channel per style (`image_style.<id>`), and `by` holds the user id of the member who wrote a row by hand. Goes with its brand.
  - `tenants`, control plane Firestore, in `src/lib/tenant/control.ts`. `learnedPostPatterns`, the post patterns in use for each channel; residency gap: the brand record is in the control plane, in the United States, whatever the brand's region. Goes with its brand.
- Links: `post_result` through the posts it learned from (many); `content_plan` through the approved pieces it keeps as examples (many); `image_asset` through evidenceIds, the images a look was learned from (many); `member` through by, on version rows a member wrote
- Erase:
  - `forgetPlanExamples` in `src/lib/content/create/approvedExamples.ts`, on removing the record (an approved example goes with its content plan; the post statistics are the brand's own and stay)
  - `forgetRemovedExamples` in `src/lib/content/create/approvedExamples.ts`, on removing the record (a piece taken off the canvas takes its approved example with it)
  - `forgetWorkspaceExamples` in `src/lib/content/create/approvedExamples.ts`, on removing the record (a deleted programme takes the approved examples of its plans with it)
  - Gap: no path removes a team member's user id in `by` on a version row when they leave the team; it stays an id
- Export: gap. Team member ids in `by` stay as ids, with no export by team member.
- Search: `learned`
- Numbers: none. Its numbers are post results.
- Made by: `post_feedback`, `content_email`, `content_hub`, `loop_learn` (see Learning)

### Generated image (`image_asset`)

An image made for the brand's content, with its prompt and where it is used.

- Status: built
- Home: the brand's region
- Personal: no
- Stores:
  - `image_assets`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. A vote may keep its reason and an optional note of up to 200 characters the team wrote, with no writer kept; both go when the image is deleted. Goes with its brand.
  - `{tenantId}/{campaignId}/{file}`, Cloud Storage, in `src/lib/agents/imageStore.ts`. The image files, served through the email asset proxy; residency gap: one EMAIL_ASSET_BUCKET holds every brand's files, whatever the brand's region. Goes with its brand.
- Links: `content_plan` through where it is used (many)
- Erase:
  - `deleteImageAsset` in `src/lib/admin/brandKit.ts`, on removing the record
- Export: none. The brand's own work, with no one's personal data.
- Search: `image`
- Numbers: `likedShare`, `remadeShare`, through `get_image_style`
- Made by: `blog_hero`, `post_image`, `email_block_image`, `email_hero`, `ebook_image`, `customize_image`, `image_style_pick` (see Learning)

### Brand kit (`brand_kit`)

How the brand looks and sounds: voice, colours, email style, image style and its look for pages and decks on the brand record, plus its logos, fonts, icons, graphics and guideline files, and the pictures its idea pages show (SITES_FULL_EDITOR_ENABLED), which are public and never sent to the image model. The look is one of six, picked on Brand › Look, and is served as CSS variables and a design tokens file. The image style keeps the look learned from thumbs and ratings for each style, used only while image style versions are off, and Vizzy's suggested style waits beside it.

- Status: built
- Home: the brand's region
- Personal: no
- Stores:
  - `brand_logos`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. Goes with its brand.
  - `brand_fonts`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. Goes with its brand.
  - `brand_assets`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. Goes with its brand.
  - `brand/{tenantId}/logos/{file}`, Cloud Storage, in `src/lib/tenant/brandLogo.ts`. Logo files; residency gap: one EMAIL_ASSET_BUCKET holds every brand's files, whatever the brand's region. Goes with its brand.
  - `brand/{tenantId}/fonts/{file}`, Cloud Storage, in `src/lib/tenant/brandFontStore.ts`. Font files; residency gap: one EMAIL_ASSET_BUCKET holds every brand's files, whatever the brand's region. Goes with its brand.
  - `brand/{tenantId}/{category}/{file}`, Cloud Storage, in `src/lib/tenant/brandAssetStore.ts`. Icons, graphics, screenshots added before they were private, email header images and idea page pictures; residency gap: one EMAIL_ASSET_BUCKET holds every brand's files, whatever the brand's region. Goes with its brand.
  - `brand/{tenantId}/private-screenshots/{file}`, Cloud Storage, in `src/lib/tenant/brandAssetStore.ts`. Screenshots, private: only the brand's own team can open one (CAROUSELS_ENABLED); residency gap: one EMAIL_ASSET_BUCKET holds every brand's files, whatever the brand's region. Goes with its brand.
  - `brand/{tenantId}/{file}`, Cloud Storage, in `src/lib/tenant/brandAsset.ts`. Brand guideline files, read only on the server; residency gap: one EMAIL_ASSET_BUCKET holds every brand's files, whatever the brand's region. Goes with its brand.
  - `tenants`, control plane Firestore, in `src/lib/tenant/control.ts`. The looks learned from image votes, `brandKit.learnedImageStyle` and `imageStyle.learned`, used only while IMAGE_STYLE_VERSIONS_ENABLED is off; residency gap: the brand record is in the control plane, in the United States, whatever the brand's region. Goes with its brand.
- Links: `brand` through brandKit, brandVoice, imageStyle (with its learned looks), imageStyleSuggestion and look on the brand record
- Erase:
  - `deleteLogo` in `src/lib/admin/brandLogos.ts`, on removing the record
  - `deleteBrandFont` in `src/lib/admin/brandFonts.ts`, on removing the record
  - `deleteBrandAsset` in `src/lib/admin/brandAssets.ts`, on removing the record
- Export: none. The brand's own work, with no one's personal data.
- Search: `brand_kit`
- Numbers: none. No numbers an agent reads.
- Made by: `brand_voice`, `brand_kit`, `images`, `canvas.email_style`, `canvas.image_style` (see Learning)

### Author (`brand_author`)

A name the brand's articles are written under, with a role, a short bio and a profile page.

- Status: built
- Home: the brand's region
- Personal: the brand's own team
- Stores:
  - `brand_authors`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. Goes with its brand.
- Links: `content_plan` through the articles written under the name (many)
- Erase: gap. No path removes an author when the person leaves the team.
- Export: none. Shown publicly on the brand's articles by choice.
- Search: `brand_kit`
- Numbers: none. No numbers an agent reads.

### Press contact and About (`press_details`)

What every press release of a brand ends with, kept once for them all (PRESS_RELEASES_ENABLED): the About text of the last one an admin approved, and the person a journalist can reach, with a name and an email address, a phone number or both. A release never holds the contact: only its own page shows them, and a copy made there ends with them.

- Status: built
- Home: the brand's region
- Personal: the brand's own team
- Stores:
  - `press_details`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. One document per brand. Goes with its brand.
- Links: `content_plan` through the brand's press releases, which start with its About and whose copies end with both (many)
- Erase:
  - `savePressContact` in `src/lib/pressReleases/details.ts`, on removing the record (an admin takes the contact out, on any press release's page)
- Export: none. Sent to the press with the brand's releases, by choice.
- Search: none. The contact's details are never searched or read by Vizzy, and the About is found in each release that ends with it.
- Numbers: none. No numbers an agent reads.

### Brand map (`brand_map`)

The brand's names and subjects, groups and buying situations that every article is written from, with its pages and runs. Their meaning is kept in brand search (search_index).

- Status: built
- Home: the brand's region
- Personal: no
- Stores:
  - `brand_maps`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. Goes with its brand.
  - `brand_map_pages`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. Goes with its brand.
  - `brand_map_pages`, the brand's regional Firestore, in `src/lib/tenant/brandMapPages.ts`. Goes with its brand.
  - `brand_map_groups`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. Goes with its brand.
  - `brand_map_subjects`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. Goes with its brand.
  - `brand_map_situations`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. Goes with its brand.
  - `brand_map_runs`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. Goes with its brand.
  - `brand_map_groups`, the brand's regional Firestore, in `src/lib/tenant/brandMapRecords.ts`. Paged reads of every record kind. Goes with its brand.
  - `search_docs` at `brands/{tenantId}/search_docs`, the brand's regional search database, in `src/lib/tenant/searchIndex.ts`. Each subject's and buying situation's meaning, with its status, for every brand while SEARCH_FAMILY_INDEX_ENABLED is on; brand_map_vectors is gone (ADR-0025, ADR-0040). Goes with its brand.
- Links: `brand_question` through subject and situation ids (many); `content_plan` through brand_map_pages (many)
- Erase:
  - `removeSubject` in `src/lib/brandMap/records.ts`, on removing the record
  - `removeGroup` in `src/lib/brandMap/records.ts`, on removing the record
  - `removeSituation` in `src/lib/brandMap/situations.ts`, on removing the record
- Export: none. The brand's own work, with no one's personal data.
- Search: `subject`, `situation`
- Numbers: none. No numbers an agent reads.
- Made by: `brand_map_research`, `situations`, `situation_questions`, `canvas.brand_map`, `blog_research`, `autopilot_research`, `judge`, `competitor_topics` (see Learning)

### Question (`brand_question`)

A question the brand's buyers ask, on the brand map, decided or still open.

- Status: built
- Home: the brand's region
- Personal: no
- Stores:
  - `brand_map_questions`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. Goes with its brand.
- Links: `brand_map` through subject and situation ids; `data_connection` through fromConnectionId, on a question a rising Google search proposed
- Erase:
  - `removeQuestion` in `src/lib/brandMap/records.ts`, on removing the record
  - `eraseConnectionData` in `src/lib/connectors/erase.ts`, on removing the record (Disconnect and Change property withdraw the undecided questions a connection's rising searches proposed; decided ones stay)
  - `reconcileProposals` in `src/lib/connectors/signals/reconcile.ts`, on retention (a question a rising search proposed that is still undecided after 30 days is withdrawn)
- Export: none. The brand's own work, with no one's personal data.
- Search: `question`
- Numbers: none. Its outside numbers are brand signals.
- Made by: `brand_map_research`, `situation_questions`, `canvas.brand_map`, `judge`, `rising_search`, `repeat_match` (see Learning)

### Research import (`research_import`)

A research file the brand brought in, read into findings for the brand map.

- Status: built
- Home: the brand's region
- Personal: no
- Stores:
  - `brand_map_imports`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. Goes with its brand.
- Links: `brand_map` through what it found
- Erase:
  - `removeImport` in `src/lib/brandMap/imports.ts`, on removing the record
- Export: none. The brand's own work, with no one's personal data.
- Search: `research`
- Numbers: none. No numbers an agent reads.
- Made by: `brand_map_research` (see Learning)

### Brand strategy (`brand_strategy`)

The brand's strategy, one record per brand, approved by a person: who it's for (audiences and 3 to 5 focus buying situations), who it competes with (in groups, found by the competitor finder or watched), where it wins and where they do (claims, each with its proof or shown as a gap), what it is not, and the quarter's goal. Keeps the draft a person edits, the approved one everything reads, the last 5 approved, the names marked Not a competitor, the stars, ticks, groups and edits people made, the weekly check that sets the approved strategy against what the watched competitors publish, How it went: the last 12 months added up for each focus situation and the rest of the map, each with where its numbers came from, and the month's one suggestion with the ones put off with Not now and why.

- Status: built
- Home: the brand's region
- Personal: no
- Stores:
  - `brand_strategy`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. One document per brand; `by` and decisions hold the admin's email or user id. Goes with its brand.
- Links: `brand_map` through its audiences and identity, and the focus situations it stars on approval; `competitor` through the competitors a person ticked to monitor, or, joined to Competitors, every one the brand watches, live (many)
- Erase:
  - `deleteBrandStrategy` in `src/lib/brandStrategy/store.ts`, on removing the record (an admin presses Start over on the Strategy tab)
- Export: none. The brand's own work, with no one's personal data.
- Search: none. One short record per brand, read whole by the writer, research, Next up and Vizzy.
- Numbers: `focusQuestions`, `focusLiveArticles`, `foundTimes`, `theirArticles`, `theirNewArticles`, `competitorArticles`, `namingArticles`, `focusArticlesLive`, `focusArticlesNew`, `focusTheirArticles`, `focusSearchClicks`, `focusSearchImpressions`, `focusVisits`, `focusKeyActions`, `focusAiCitations`, `siteVisits`, `roadmapDue`, `roadmapDone`, `starsKept`, `starsRemoved`, `claimsEdited`, `picksSkipped`, `checksActed`, `checksDismissed`, `roadmapBehind`, `monthsStalled`, `swapTheirArticles`, `swapResult`, `swapOpenQuestions`, `monthsWithoutProof`, `focusResultNow`, `focusResultBefore`, `restResultNow`, `restResultBefore`, through `get_brand_strategy`
- Made by: `brand_strategy`, `competitor_find`, `strategy_check`, `strategy_month`, `strategy_suggest` (see Learning)

### Content strategy (`content_strategy`)

The brand's plan for the quarter, one record per brand, approved by a person: its decided questions merged by meaning into slots (one article each, with a stage, a kind of page and the live articles that answer it), 3 to 6 pillars with a hub each, a score for each slot and a 12 week roadmap of what to write, refresh or combine. Keeps the draft, the approved plan Next up reads, the last 5 approved in short, and the splits, joins, skips and moves people made.

- Status: built
- Home: the brand's region
- Personal: no
- Stores:
  - `content_strategy`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. One document per brand, question and page ids only; `by` and decisions hold the admin's email or user id. Goes with its brand.
- Links: `brand_strategy` through the approved strategy's focus situations, which its fit scores read; `brand_question` through the question ids each slot merges (many); `content_plan` through the live articles each slot is covered by, and what it refreshes or combines (many)
- Erase:
  - `deleteContentStrategy` in `src/lib/contentStrategy/store.ts`, on removing the record (an admin presses Start over on the Content plan)
- Export: none. The brand's own work, with no one's personal data.
- Search: none. One record per brand, read whole by Next up, the autopilot and Vizzy.
- Numbers: `slotCount`, `liveSlots`, `openSlots`, `questionsInPlan`, `questionsInSlot`, `roadmapSharePercent`, `articlesPerWeek`, `refreshSharePercent`, `targetPercent`, `questionsPercent`, `roadmapPercent`, `fitScore`, `demandScore`, `gapScore`, `depthScore`, `balanceScore`, `slotScore`, through `get_content_strategy`
- Made by: `content_strategy`, `slot_merge`, `roadmap_order` (see Learning)

### Your figure (`brand_figure`)

A total YouGrow counted from what the brand's own product sends, such as how many clinics took a booking in a month, that an admin approved for the brand's articles. Every figure has at least 10 different people behind it and names none of them.

- Status: built
- Home: the brand's region
- Personal: the brand's own team
- Stores:
  - `brand_figures`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. One record per figure and period, at most 20 approved at once; `approvedBy` and `withdrawnBy` are user ids, never an address, and no person of the product is in it. Goes with its brand.
- Links: `product` through connectionId; `content_plan` through the articles that state it (many); `member` through approvedBy and withdrawnBy
- Erase: gap. A withdrawn figure is kept, so an article that states it can be flagged, and no path removes a team member's user id in `approvedBy` or `withdrawnBy` when they leave the team; it stays an id and shows as Former team member.
- Export: gap. Team member ids in `approvedBy` and `withdrawnBy` stay as ids, with no export by team member.
- Search: none. A short list read whole on the product's page, not searched.
- Numbers: `figurePeople`, `figureTimes`, `figureFirstWeek`, through `get_brand_figures`
- Made by: `figures_offered` (see Learning)

### What we've seen note (`brand_note`)

A first hand note from the brand's team about what they have seen, or an open question asked of the team. A note may name a customer.

- Status: built
- Home: the brand's region
- Personal: yes, the brand's people
- Stores:
  - `brand_notes`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. Goes with its brand.
  - `search_docs` at `brands/{tenantId}/search_docs`, the brand's regional search database, in `src/lib/tenant/searchIndex.ts`. Kept notes and the questions asked of the team, with their statuses, never a note that may name a customer (ADR-0025, ADR-0040). Goes with its brand.
- Links: `content_plan` through the articles it informed (many)
- Erase:
  - `removeNote` in `src/lib/brandNotes/store.ts`, on removing the record
  - `removeFromIndex` in `src/lib/search/indexer.ts`, on removing the record (forced, whatever SEARCH_INDEX_ENABLED says, when a note is removed or ticked as naming a customer)
  - Gap: a person's erase does not find notes that name them: notes are free text
- Export: gap. A person's export does not include notes that name them.
- Search: `note`, `question`
- Numbers: none. No numbers an agent reads.
- Made by: `brand_notes`, `seen_notes`, `notes_rest` (see Learning)

### Brand skill (`brand_skill`)

How the brand does one job, written by its team or brought from another assistant with its files: a name, when to use it, the jobs it is for and instructions. An admin turns one version on. Every version is kept unchanged, and going back copies an old one as the newest.

- Status: built
- Home: the brand's region
- Personal: no
- Stores:
  - `brand_skills`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. Goes with its brand.
  - `brand_skill_versions`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. Goes with its brand.
  - `brand_skill_uses`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. One row per skill per Vizzy answer or writer's draft: the skill, its version, a draft's job, the whole answer's or draft's time and tokens, and Not for this; no words and no person, kept with no end date, after the skill is removed too. Goes with its brand.
  - `brand/{tenantId}/skills/{skillId}/{file}`, Cloud Storage, in `src/lib/tenant/brandSkillStore.ts`. Files that came with a skill, scripts included, kept as they came, never run and read only on the server; residency gap: one EMAIL_ASSET_BUCKET holds every brand's files, whatever the brand's region. Goes with its brand.
- Erase:
  - `removeSkill` in `src/lib/brandSkills/store.ts`, on removing the record (the skill's files, then the skill with every version in one transaction)
- Export: none. The brand's own work, with no one's personal data.
- Search: none. A skill is picked by its name and when to use it, never found by search.
- Numbers: none. No numbers an agent reads.
- Made by: `skill_adapt`, `skill_pick` (see Learning)

### What the autopilot learned (`learned`)

What the brand's team kept, skipped and moved while planning, so the autopilot plans the way they do.

- Status: built
- Home: the brand's region
- Personal: no
- Stores:
  - `autopilot_learned`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. Goes with its brand.
- Erase:
  - `removeLearned` in `src/lib/autopilot/learned.ts`, on removing the record
- Export: none. The brand's own work, with no one's personal data.
- Search: `learned`
- Numbers: none. No numbers an agent reads.

### Next up (`next_up`)

The brand's three best next articles, one record per brand, worked out again as things change. With NEXT_UP_KEEP_UP_ENABLED, a pick whose question gets an article moves to its Done lately list (the 10 newest, writing then live), each pick keeps the numbers its chips say, checked again at most hourly, and an emptied list is refilled once a day.

- Status: built
- Home: the brand's region
- Personal: no
- Stores:
  - `next_up`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. Goes with its brand.
- Links: `brand_question` through the questions it picked (many); `content_plan` through Done lately: the article written for each pick that left (many)
- Erase: none. Worked out again each time.
- Export: none. The brand's own work, with no one's personal data.
- Search: none. A short list read by Vizzy through get_next_up.
- Numbers: `repeatSimilarity`, `questionsLeftOut`, `questionsLinkedByMeaning`, `subjectQuestionsAnswered`, `subjectQuestions`, `subjectTheirArticles`, `questionTheirArticles`, through `get_next_up`
- Made by: `next_up`, `next_up_order`, `refresh_share`, `competitor_topics`, `competitor_coverage`, `search_rerank`, `repeat_match`, `ai_answer_match` (see Learning)

### Autopilot run (`autopilot_run`)

One autopilot run: the question it found, how it sorted it and, in Draft mode, what it wrote.

- Status: built
- Home: the brand's region
- Personal: no
- Stores:
  - `autopilot_runs`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. Goes with its brand.
- Links: `content_plan` through the draft it wrote
- Erase: none. Kept as the record of what the autopilot did.
- Export: none. The brand's own work, with no one's personal data.
- Search: none. A record of runs; what they wrote is searched as content.
- Numbers: none. No numbers an agent reads.
- Made by: `autopilot`, `judge`, `autopilot_cadence` (see Learning)

### Live watch (`live_watch`)

Found live's working state: when to look at the brand's site next, which article addresses it checks, and which of the site's pages it already opened.

- Status: built
- Home: the brand's region
- Personal: no
- Stores:
  - `live_watch`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. Goes with its brand.
  - `live_watch_seen`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. The brand's pages already opened, as hashes. Goes with its brand.
- Links: `content_plan` through the articles it checks (many)
- Erase: none. Worked out again each time; what it finds is the article's live mark.
- Export: none. The brand's own work, with no one's personal data.
- Search: none. Working state; what it finds is searched as the article.
- Numbers: none. No numbers an agent reads.

### Freshness watch (`freshness_watch`)

Article freshness's daily record per brand: its live articles' counts by state and by clock, their pages, and the articles due a refresh. With REFRESH_THEIR_POINTS_ENABLED, also when it first and last looked at what competitors published since. With PUBLISHER_REFRESH_ENABLED, also when it first and last looked at what the publishers it watches published since, and which publisher article was compared with which live article. Each article's own clock and state live on the article, with the competitor article that raised it and the newer source the press led to (the original, checked, with the publisher article that led to it).

- Status: built
- Home: the brand's region
- Personal: no
- Stores:
  - `freshness_watch`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. Goes with its brand.
- Links: `content_plan` through the live articles it looks at (many)
- Erase: none. Worked out again each day; each article's freshness is on the article.
- Export: none. The brand's own work, with no one's personal data.
- Search: none. Working state; the articles are searched as themselves.
- Numbers: `articlesDue`, `articlesReviewSoon`, `articlesFresh`, `clockDays`, `liveArticles`, through `list_articles_due`
- Made by: `refresh_due`, `freshness_clock` (see Learning)

### Article versions (`article_version`)

A blog article's last 10 versions: its copy and meta just before Apply, Regenerate or Restore replaced them, for Restore. One record per article.

- Status: built
- Home: the brand's region
- Personal: no
- Stores:
  - `article_versions`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. Goes with its brand.
- Links: `content_plan` through planId
- Erase:
  - `deleteContentPlan` in `src/lib/tenant/workspaceContent.ts`, on removing the record
- Export: none. The brand's own work, with no one's personal data.
- Search: none. Earlier copies of an article; the article itself is searched.
- Numbers: none. No numbers an agent reads.
- Made by: `blog_write`, `blog_refresh` (see Learning)

### AI original (`ai_original`)

The exact copy a writer made for one piece of a content plan (an article, its teaser, promo, posts or emails, or a press release), with the prompt, model and sources that made it and any approved pieces it followed as examples, kept beside the copy a person edits; and for its last 3 approvals, the copy a person approved and how it differs. What the learning loops will learn from a team's edits with. One record per piece.

- Status: built
- Home: the brand's region
- Personal: the brand's own team
- Stores:
  - `ai_originals`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. Goes with its brand.
- Links: `content_plan` through planId
- Erase:
  - `deleteContentPlan` in `src/lib/tenant/workspaceContent.ts`, on removing the record
  - Gap: the name and role of somebody a press release quoted stay in the AI's copy and the last 3 approved ones until the workflow is deleted
- Export: none. Earlier copies of the brand's own work; the people a press release quotes are named in it to be published, by choice.
- Search: none. Earlier copies of a piece; the piece itself is searched.
- Numbers: `draftWordsChanged`, `draftWordsChangedShare`, `draftSectionsAdded`, `draftSectionsCut`, `draftFiguresChanged`, `draftLinksChanged`, `draftRegenerations`, `draftMinutesToApprove`, through `get_content_plan`
- Made by: `blog_write`, `content_write`, `content_hub`, `press_release_write`, `content_email`, `blog_refresh` (see Learning)

### AI draft (`ai_draft`)

What the AI drafted beside what the team finally used (AI_DRAFTS_KEPT_ENABLED): a product journey Generate or Vizzy drafted, a launch's emails Vizzy wrote, an email's layout on a content plan, an eBook chapter, the workflow laid out for a plan, the sources research found for an article and the angle the Create wizard suggested, kept as parts (each email's subject, preview and body, each wait and condition, each layout block, a chapter's title and body, each piece and link, each source and own page by its link, an angle's words) with the stamp its made count used and, for a journey, which of the brand's skills each email followed (BRAND_SKILLS_WRITERS_ENABLED); and for its last 3 final moments (publish, turn on, approve, confirm, first piece scheduled, found live, a plan created, Suggest another), the team's parts and what changed: parts kept, changed, moved, removed and added, words changed, minutes to final, for a chapter the studio chat edits it took, for research what became of each source (kept, cut, removed on the brief, never used, added), and for an angle passed over by Suggest another, that it was declined. With PICKS_KEPT_ENABLED an angle also keeps its question and subject on the brand map and the angle it replaced, each by id, and once Create makes a plan from it, that plan's id. What the learning loops will learn from a team's edits with. One record per drafted thing.

- Status: built
- Home: the brand's region
- Personal: no
- Stores:
  - `ai_drafts`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. Goes with its brand.
- Links: `lifecycle_journey` through journeyId; `idea` through campaignId, for a launch's emails; `content_plan` through planId, for a plan's drafts
- Erase:
  - `deleteLaunch` in `src/lib/tenant/launchDeletion.ts`, on deleting a launch (a launch's drafts go with it, on either journey engine)
  - `deleteContentPlan` in `src/lib/tenant/workspaceContent.ts`, on removing the record (a content plan's drafts go with it)
  - Gap: a product journey is archived, never deleted, so its draft stays as the journey does
  - Gap: a suggested angle is kept before any plan exists, so it goes only with the brand, except one Create made a plan from while PICKS_KEPT_ENABLED was on, which goes with that plan
- Export: none. The brand's own work, with no one's personal data.
- Search: none. Earlier copies of a journey's or a plan's words; the thing itself is searched.
- Numbers: none. Each pair counts kept or edited for its kind, and those counts reach Vizzy through get_learning.
- Made by: `journeys`, `canvas.lifecycle`, `canvas.journey`, `email_layout`, `ebook`, `architect`, `blog_research`, `autopilot_research`, `content_angle` (see Learning)

### Article refresh review (`article_review`)

A live blog article's current or last refresh review: what it found (sources, research, the brand map, Search Console's searches for the page, and with PUBLISHER_REFRESH_ENABLED the newer sources the press led to, each the original) and the changes it proposes for a person to apply. One record per article.

- Status: built
- Home: the brand's region
- Personal: no
- Stores:
  - `article_reviews`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. Goes with its brand.
- Links: `content_plan` through planId
- Erase:
  - `deleteContentPlan` in `src/lib/tenant/workspaceContent.ts`, on removing the record
  - `eraseConnectionData` in `src/lib/connectors/erase.ts`, on removing the record (Disconnect and Change property blank the searches it found in Search Console and the reasons said in its numbers; what it proposed stays)
- Export: none. The brand's own work, with no one's personal data.
- Search: none. Working state; the article is searched as itself.
- Numbers: `changesProposed`, `reviewsLeftThisMonth`, through `review_article`
- Made by: `blog_refresh` (see Learning)

### Refresh record (`refresh_record`)

One per refresh review of a live blog article: why it ran (its clock and reasons), what it proposed, what a person decided, what it cost, and 28 days on, Search Console before and after beside articles left alone. What the clock readout (Which clock works) learns from.

- Status: built
- Home: the brand's region
- Personal: no
- Stores:
  - `refresh_records`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. Goes with its brand.
- Links: `content_plan` through planId
- Erase:
  - `eraseConnectionData` in `src/lib/connectors/erase.ts`, on removing the record (Disconnect and Change property take out Search Console's clicks before and after and the reasons said in its numbers; what a person decided stays, with no copy and no person, for the clock readout)
- Export: none. The brand's own work, with no one's personal data.
- Search: none. Numbers, read through the clock readout.
- Numbers: `refreshes`, `nothingShare`, `proposedAvg`, `acceptedAvg`, `costCentsAvg`, `clickLift`, `resultsNeeded`, `withResults`, `clicksPerDollar`, through `list_articles_due`
- Made by: `blog_refresh`, `freshness_clock` (see Learning)

### Article result (`article_result`)

What a live blog article got from Google in the 90 days after it began, in three parts (days 1 to 28, 29 to 56 and 57 to 90): one from the day it went live, and one from the day its page showed each refresh. Added up from Search Console's daily rows before they go, with where the article came from. Numbers and ids only; nothing learns from them yet.

- Status: built
- Home: the brand's region
- Personal: no
- Stores:
  - `article_results`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. Goes with its brand.
- Links: `content_plan` through planId
- Erase:
  - `deleteContentPlan` in `src/lib/tenant/workspaceContent.ts`, on removing the record
  - `deleteWorkspace` in `src/lib/admin/workspaces.ts`, on removing the record
  - `eraseConnectionData` in `src/lib/connectors/erase.ts`, on removing the record (Disconnect and Change property delete every result added up from that Search Console connection, or from its old site)
- Export: none. The brand's own work, with no one's personal data.
- Search: none. Numbers; the article is searched as itself.
- Numbers: `searchClicks`, `searchImpressions`, `searchPosition`, `daysCollected`, `daysPageCut`, through `list_articles_due`

## Company

A rail beside the spine: the company itself, on the organisation.

### Business fact (`business_fact`)

Something Vizzy heard about the business and an admin kept: a timeline, channel, starting point, constraint or goal, each with the member's own words. It comes from a call on the welcome, or from a later chat, where it waits as an agent action until an admin keeps it. With the four answers on the brand record, it is the brand's profile, which Vizzy reads in every chat.

- Status: built
- Home: the brand's region
- Personal: the brand's own team
- Stores:
  - `business_facts`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. One record per fact, at most 40 per brand; the quote is the member's own words. Goes with its brand.
- Links: `onboarding_conversation` through conversationId; `agent_action` through the chat suggestion it was kept from (its result names the fact)
- Erase:
  - `removeBusinessFact` in `src/lib/onboarding/store.ts`, on removing the record (an admin removes it on Here's what I learned or in Settings)
  - Gap: a person's erase does not find a fact that names them: it is free text
- Export:
  - `listBusinessFacts` in `src/lib/onboarding/store.ts`, on the team member themselves (an admin reads them in Settings, About your business)
- Search: none. A short profile Vizzy reads whole, not searched.
- Numbers: none. No numbers an agent reads.
- Made by: `onboarding`, `vizzy_chat` (see Learning)

### Raise document (`raise_doc`)

A deck for investors or a pack for lenders, one record per deck: its slides, speaker notes (the talk track), number blocks each with its source and date (YouGrow's own counts, a product's, a shared tool's with the connection it came from, or typed by the brand with what it is about and for when), what it still needs (a Need for a number says which item investors or lenders expect, and the tool a person said it lives in, in their words), every kept version with its change note, and Vizzy's own draft of each slide. Numbers are frozen in each version. A draft only: nothing is sent or shared.

- Status: built
- Home: the brand's region
- Personal: yes, the brand's people
- Stores:
  - `raise_docs`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. One document per deck, at most 20 per brand, version 1, the newest 11 and every version marked sent kept whole, each with its look; `createdBy`, `updatedBy` and each version's `by` hold user ids; under 700 KB. With RAISE_SLIDES_EXPORT_ENABLED the deck also keeps its last 20 copies saved as Google Slides (`exports`): the version, the Drive file's id and link, when, and the user id who saved it, never the file, which stays in their Drive when the deck is deleted. With RAISE_SCRIPTS_ENABLED the deck also keeps up to 2 pitch scripts (`scripts`), one of 1 minute and one of 3: the version each was written from, its parts (a closed list of keys, each part's words with the deck's number tokens and the ids of the slides it came from), the deck's number blocks it names frozen as they were then, its word count, the prompt and model that wrote it, how many sentences code took out, when, and `by`, "vizzy" or the user id who asked; writing one replaces that length's and never changes the deck's version, a copy for a fund carries none, and they go with the deck when it is deleted. With RAISE_REASONS_ENABLED also one kind "faq" per brand: the questions investors asked, with counts and answers, never who asked. With RAISE_ROOM_ENABLED also one kind "room" per brand: the data room checklist, each item's status, a link to the file in the brand's own tool, where it lives and a one line note with email addresses taken out, never the file; each item's `by` holds a user id. With CONNECTOR_GOOGLE_DRIVE_ENABLED an item can also keep a file picked from Google Drive, as Drive described it: the connection's id, Drive's file id, its name with email addresses and links taken out, its kind and edit date, and the last check (when, in the trash, gone, no access, or the connection paused, disconnected or signed out, then also what Drive last said and when, and who can open it by kind: anyone, anyone with the link, an organisation, only people added, or unknown; never who by name); a check never changes the item's `at` or `by`, and another link or another tool for where it lives drops the file (clearing where it lives keeps it). With RAISE_ROOM_VIEWS_ENABLED an item in Papermark also keeps the last check of who opened its link, read from a Papermark connection both members and Vizzy may read: when, the link it was about, whether it was found, its totals (views, viewers, seconds; none for a data room link, which it marks as one), and, only while CONNECTOR_PERSONAL_DATA_ENABLED is on, up to 20 of the brand's own people by person id with when they last opened it and for how long, never a name or email (names are read from People when shown), a count of anyone else, whether the check asked who opened it, whether some views named no one (a visitor who typed no email), whether Papermark had more views than one check reads, and whether some times couldn't be read; once personal data goes off, the next read of the Room tab clears all of that (the person ids, the count, and whether it asked, saw views that named no one, went on or missed times) from every item, hidden ones too, a stored check that doesn't read but keeps people included, and in a room that doesn't read too (written as it is, with only that taken off), without calling Papermark; a link to one document inside a data room keeps only that it is one, never totals or people, as Papermark counts views for the data room's own link; beside it, the last check that couldn't finish (when, the link, and whether a read failed, the link wasn't in a list Papermark cut short, or YouGrow couldn't check who is in the brand); a check never changes the item's `at` or `by`, another link, another tool, clearing where it lives or a file picked from Drive drops both, and a person's erase, or the erase of a product user whose person goes with them, takes their id off. With RAISE_ROOM_LINKS_ENABLED the room also keeps each investor's live room link by their person id, its token, when it was made and the user id who made it. With ROOM_CHAT_ENABLED the room also keeps Ask the room's settings (on or off, the brand map lines ticked for investors, a name for hand offs, the person ids it is off for, taken off on a person's erase, when and the user id who changed them). With RAISE_ROOM_STORY_ENABLED the room also keeps one story for the top of every investor's room page (`story`): on or off, the list it was written for, its words in up to 4 parts with email addresses and links taken out, up to 3 of a deck's numbers as they stood in that version (the figure, its name, period and date, and the tool it came from or that a person typed it), the deck's id and version, its language when that isn't English, when, and the user id who saved it; saving one replaces the last, for either list. With RAISE_APPLICATIONS_ENABLED also one kind "application" per accelerator or grant the team applies to, at most 20 per brand: its name, up to 30 questions pasted from the form with each one's length limit, and an answer to each that a person wrote or Vizzy drafted, with who wrote it ("vizzy" or a user id) and when; never anything about the people who read it. Goes with its brand.
  - `room_links`, control plane Firestore, in `src/lib/tenant/roomLinks.ts`. The lookup from a room link's token hash to its brand, region and person id, never the token; the person id follows them when their email comes or changes. Goes with its brand.
- Links: `brand_map` through the identity, audiences and situations a draft read; `brand_strategy` through the claims and competitor groups a draft read; `idea` through launchId on a People on a launch block (a launch is an idea's waitlist) (many); `product` through productId on a product's number block (many); `data_connection` through connectionId on a tool's number block, which a refresh reads again and no other (many); `data_connection` through connectionId on a data room item's file picked from Google Drive, which its checks read with (many)
- Erase:
  - `deleteRaiseDoc` in `src/lib/raise/docs/store.ts`, on removing the record (an admin deletes the deck on Content › Raise kit)
  - `deleteApplication` in `src/lib/raise/applications/store.ts`, on removing the record (an admin deletes an application on Content › Raise kit › Applications)
  - `processContactEraseJob` in `src/lib/crm/eraseWorker.ts`, on a person's erase or export (their data room link, their place on Ask the room's off list, and their id off each data room item's Papermark check)
  - `forgetGonePersonHistory` in `src/lib/ontology/erase.ts`, on a product user's erase or export (the same for their person, when that person goes with the product user)
  - Gap: a team member's erase does not find a team slide that names them: it is free text
  - Gap: the data room (kind room) has no delete or export of its own: an admin clears each item and the story's words, and a team member's erase leaves their user id in an item's or the story's `by`
  - Gap: an investor's room link goes with their erase (processContactEraseJob), and an admin switches one off on their page; the room itself goes only with its brand
- Export:
  - `exportRaiseDoc` in `src/lib/raise/docs/store.ts`, on the team member themselves (an admin downloads the deck's data on its page)
  - `readApplication` in `src/lib/raise/applications/store.ts`, on the team member themselves (anyone on the team copies an application's answers on its page (Copy all))
  - `exportWholePerson` in `src/lib/audience/personExport.ts`, on a person's erase or export (AUDIENCE_ONE_VIEW_ENABLED is on: the data room items whose last Papermark check names them, by name, with when they last opened each and for how long)
- Search: `raise_doc`, `raise_application`
- Numbers: `waitlistSignups`, `signupGrowth`, `launchSignups`, `waitlistPeople`, `reachablePeople`, `siteSignups`, `activeProductUsers`, `productUsers`, `activationRate`, `inviteSignupRate`, `ga4Sessions`, `cfVisits`, `searchClicks`, `ga4KeyEvents`, `mrr`, `monthlyRevenue`, `payingCustomers`, `arr`, `customerChurn`, `netRevenueRetention`, `retainedShare`, `grossMargin`, `netBurn`, `runwayMonths`, `netProfit12m`, `debtRepayments`, `cashFlowForecast`, `salesForecast`, `talkSeconds`, through `get_raise_doc`
- Made by: `raise_write`, `deck_outline`, `room_story_fill`, `canvas.raise_deck`, `canvas.raise_application` (see Learning)

### Room question (`room_question`)

A question an investor or lender asked on their private data room page (Ask the room, ROOM_CHAT_ENABLED), one record per question: their words, what the page showed them word for word, how it ended (answered from the brand's approved materials, passed on to the team, turned down by code with why, or over a cap), the kinds of material the answer rests on (the deck and its slide, the FAQ, the room's item names, the story at the top of the room page, the brand's own description), whether it looked like an attempt to give the chat orders, and the answer's loop stamp. With ROOM_QUESTIONS_ENABLED, also what the team did with it: their own answer (Answer it), shown under the question on that investor's page while the link is theirs, the FAQ question it joined in words they confirmed, a Right or Wrong on an answer it gave, Not now on its Review row, Vizzy's draft for them to check, and which cap stopped it. Kept for the brand's team, never shown to another investor, and gone after VIZZY_CHAT_DAYS days (180 by default).

- Status: built
- Home: the brand's region
- Personal: yes, the brand's people
- Stores:
  - `room_questions`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. One document per question: the person id (moved to the new one when their email comes or changes) and the link's id (from its token, never the token), the question and the reply as shown, at most 500 and 1,200 characters, the outcome, the kinds of source (an FAQ source with its question's id), the trick mark and `ttlAt` for the time to live, the cap it hit (link or brand), and, with ROOM_QUESTIONS_ENABLED, the team's answer (at most 1,200 characters, with who and when), Vizzy's draft (at most 1,200), the FAQ question's id, the Right or Wrong and Not now; read by (tenantId, roomLinkId, createdAt desc) for a room page, by (tenantId, createdAt desc) for Review and the month's counts, by (tenantId, personId, createdAt desc) for their page, and by equality on personId to erase or export, which leaves out the team's marks, Vizzy's draft and who on the team answered. The brand's settings sit on its room doc in raise_docs. Goes with its brand.
  - `room_counters`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. Ask the room's caps, off the room doc: one document per link per day (UTC) and per brand per month, with its period, the link's id and a count, never a person or words; each question takes a slot in a transaction; ttlAt removes a day's counter 3 days on and a month's 40 days on. Goes with its brand.
- Links: `person` through personId: the investor whose room link it was asked on; `raise_doc` through the deck version, the FAQ answers, the room items and the story it was answered from (kinds, slide numbers and FAQ question ids only), and the FAQ question it joined (faqId) (many)
- Person fields: `personId` (written with the row)
- Erase:
  - `processContactEraseJob` in `src/lib/crm/eraseWorker.ts`, on a person's erase or export
  - `forgetGonePersonHistory` in `src/lib/ontology/erase.ts`, on a product user's erase or export (the person goes with their last product user: their questions go with their history)
  - `eraseRoomQuestions` in `src/lib/raise/room/chat/store.ts`, on removing the record (an admin switches the person's room link off and chooses to delete their questions)
  - `saveRoomQuestion` in `src/lib/raise/room/chat/store.ts`, on retention (each question goes VIZZY_CHAT_DAYS days after it was asked (180 by default), through the time to live on ttlAt)
  - Gap: the time to live on room_questions.ttlAt is in infra/lifecycle/setup.sh's ttl step, but each regional database needs that step run: until it is, questions stay until a person's erase
  - Gap: the team's answer, Right or Wrong and Not now keep the team member's user id (`by`), and a team member's erase leaves it there until the question goes
  - Gap: Answer it puts the question into the brand's FAQ (raise_doc) only in words the team member confirms, offered without the person's names, firm, email, link or phone number; those words stay after the person's erase as the brand's own. A question that tried to give orders never goes in, and Vizzy's draft stays on the question until a person sends it
  - Gap: Vizzy's get_room_questions results are kept in that Vizzy chat's history, which goes VIZZY_CHAT_DAYS days on (180 by default) like any chat, not with the person's erase
- Export:
  - `exportWholePerson` in `src/lib/audience/personExport.ts`, on a person's erase or export (AUDIENCE_ONE_VIEW_ENABLED is on)
- Search: none. Questions an investor asked are for the brand's team on the person's page, in Review and for Vizzy's get_room_questions, not brand search.
- Numbers: none. No numbers an agent reads.
- Made by: `room_chat`, `room_decline` (see Learning)

### Investor update (`raise_update`)

A monthly update for the people on the brand's private updates list, one record per update beside the brand's decks: a subject, an opening, up to six number blocks (each with its source and date, and the same number in the update sent last), and three short lists: what went well, what's hard and how readers could help. Sending keeps the email as it went (with no person's address in it), its numbers, its From line and the sign-ups it went to, and a sent update never changes and is never deleted. The list itself is a link only launch whose people confirm by email.

- Status: built
- Home: the brand's region
- Personal: the brand's own team
- Stores:
  - `raise_docs`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. Kind "update" beside the decks, at most 20 drafts per brand and every sent one kept; `createdBy`, `updatedBy` and `sent.by` hold user ids, `sent.to` the sign-up ids it went to, taken off on a person's erase; the kept email holds a placeholder where each person's unsubscribe link goes. Goes with its brand.
- Links: `idea` through the updates list: one launch marked raiseUpdates, link only and Just a list, whose sign-ups are the readers; `data_connection` through connectionId on a tool's number block, which a refresh reads again and no other (many)
- Erase:
  - `deleteUpdate` in `src/lib/raise/updates/store.ts`, on removing the record (an admin deletes a draft on its page)
  - `processContactEraseJob` in `src/lib/crm/eraseWorker.ts`, on a person's erase or export (a person's erase takes their sign-up ids off every sent update's recipients (removeFromSentUpdates); how many it went to stays)
  - Gap: a sent update is kept, as what its readers were told
- Export:
  - `readUpdate` in `src/lib/raise/updates/store.ts`, on the team member themselves (anyone on the team opens the update on its page)
- Search: none. A short monthly email read whole on its page and by Vizzy, not searched.
- Numbers: `waitlistSignups`, `signupGrowth`, `launchSignups`, `waitlistPeople`, `reachablePeople`, `siteSignups`, `activeProductUsers`, `productUsers`, `activationRate`, `inviteSignupRate`, `ga4Sessions`, `cfVisits`, `searchClicks`, `ga4KeyEvents`, `mrr`, `monthlyRevenue`, `payingCustomers`, `arr`, `customerChurn`, `netRevenueRetention`, `retainedShare`, `grossMargin`, `netBurn`, `runwayMonths`, `netProfit12m`, `debtRepayments`, `cashFlowForecast`, `salesForecast`, through `get_raise_update`
- Made by: `raise_write`, `canvas.raise_update` (see Learning)

### Work task (`work_task`)

One task on an organisation's Work list (ADR-0020): anything the business has to do, at any stage of the Path. It holds a title, a description and notes, a status (To do, In progress, Waiting, Done or Dropped), a stage, Must have, the brand it names or none for the whole business, free links, typed links (a pull request, a switch, an idea, a loop line or a plan), the tasks blocking it, one check, how the team will know it worked (with the kind the rule, Vizzy or the weekly retro proposed beside the one chosen), where it came from (a person, an import, a Vizzy suggestion and its evidence, or with the weekly retro on, a card the people who run the copy added from it, whose evidence keeps only task, log row and pull request refs) and its last 20 changes. With the delivery line on (ADR-0038), a task that links a GitHub pull request also keeps what Work read from GitHub about it (its number, title, state, branch, commit ids and check counts, never its description, comments, author or code), where its code is in this copy, and the switches it names as this copy reads them; a title is cleared 30 days after access to its pull request ends. Numbered per organisation by a counter in the control plane. Kept in the regional database of the brand it names, or for a whole business task of the brand it was added from, and never moved; the list reads every provisioned region by organisationId. Written only through `src/lib/tenant/work.ts`, each change with its log row in the same transaction.

- Status: built
- Home: the region of the brand it was connected or added from (or that it names), serving the organisation's brands in any region
- Personal: the brand's own team
- Stores:
  - `work_tasks`, the brand's regional Firestore, in `src/lib/tenant/work.ts`. One record per task, read by id, by (organisationId, open, closedAt) for the list and by equality on organisationId with brandId, ref or hasCheck, in every provisioned region, and by the delivery lane alone across organisations by deliveryNextAt; titles and notes are the team's own words and pull request titles are GitHub's, which Vizzy reads as data and never as instructions; residency gap: a whole business task is kept in the region of the brand it was added from, and its owners read it from a session in any of the organisation's brands, so its words reach a server in another region. Goes with its brand, but for what other brands in its organisation still have.
  - `work_refs`, control plane Firestore, in `src/lib/tenant/workRefs.ts`. One counter per organisation, the next task number and an import's hold while it writes, read by id; no person data. Goes with its brand, but for what other brands in its organisation still have.
  - `delivery_copy`, control plane Firestore, in `src/lib/tenant/deliveryCopy.ts`. One document per backend (its K_SERVICE, or local) for Work's delivery line: the commit this copy was built from, its repo and branch, the switch readings tasks ask about, whether its GitHub App asks for the delivery reads, and the lane's seed cursor per region; no person, brand or organisation data. Not any brand's. It belongs to this copy of YouGrow, not to any brand.
- Links: `organisation` through organisationId; `brand` through brandId (none for a whole business task), and addedFrom; `idea` through ideaId when it became an idea, and its idea typed links (many); `agent_action` through origin.agentActionId, on a task added from a Vizzy suggestion, a coding agent's or a weekly retro card; `work_log` through work_log.taskId: its change, check and decision rows (many); `member` through origin.by, a measure's and a check's setBy, and who on each recent change, as user ids (many); `work_task` through blockedBy, and an after_task check (many); `product` through a Used measure's product event, by its connectionId
- Events: `work.task_added`, `work.task_changed`
- States: `todo`, `in_progress`, `waiting`, `done`, `dropped`
- Erase:
  - `eraseOrganisationWork` in `src/lib/tenant/work.ts`, on removing the record (its organisation goes with its last brand, or an empty organisation id is about to be used again: its tasks and log rows go in every region, and its task counter)
  - `deleteWorkTask` in `src/lib/tenant/work.ts`, on removing the record (an admin or owner deletes one task; its log rows stay with the organisation's history)
  - Gap: member ids in origin, setBy and recent stay as ids after the member leaves, and show as Former team member, as settings history does
- Export: gap. Team member ids in origin, setBy and recent stay as ids, with no export by team member; the team reads its tasks on Work.
- Search: none. Found on Work and by Vizzy's get_work.
- Numbers: gap. The count a measure's check keeps has no meaning of its own yet, so an agent reads it only as the check's sentence.
- Made by: `vizzy_chat`, `work_check_due`, `work_measure_kind`, `work_delivery`, `retro_pick`, `retro_measure` (see Learning)

### Work log (`work_log`)

The organisation's daily log on Work (ADR-0020): what people write each day (a workstream with its state, a note and up to 3 links, and, with WORK_SHIP_PATH_ENABLED on, the step a coding agent says it took towards the people who use the work: its kind, where it went in up to 3 words, and whether an agent or a person took it, all optional), one row for every change to a task with the value before and after, each check marked, moved on or read (Better, Same, Worse or Too soon to tell, with the measure's kind and what Work counted), and each decision recorded on a task (the question, 2 to 4 options, who recommended which and why, the choice and who made it, with approving a plan among them, and, with WORK_SIGNALS_ENABLED on, the reason picked for approving and whether the person said they chose in chat, both optional), each move on a task's delivery line written by the system (a pull request merged or closed, its merge commit's checks settled, its code in or out of this copy, on or off for users, with the pull request's number and the commit, never its title), and with the weekly retro on (LOOPS_RETRO_ENABLED, learning loops step 6) one entry a week in the home organisation, written by the system for the people who run the copy only (what it read, the lines and up to 3 suggestions, how the team took earlier ones and what they led to, with counts across brands under 10 organisations said as fewer than 10, people kept as ids and named when read, and from the repo only pull request numbers, the branch and failing check names), with who wrote it, from which tool (a note or decision saved from a draft of Vizzy's says draft_work_log or draft_work_decision, an entry Carry over logged on Today for a workstream still open from yesterday says work_carry, and a drafted decision keeps Vizzy's pick and reason as its recommendation). Append only: a row is only ever added, apart from its organisation changing when its brand moves to another. Kept in the region of the task or brand it is about, with no time to live, until the organisation's Work is erased. Today, workstreams carried over, tasks that moved and checks due are worked out when the Log is read; the loops read every row as a work event.

- Status: built
- Home: the region of the brand it was connected or added from (or that it names), serving the organisation's brands in any region
- Personal: the brand's own team
- Stores:
  - `work_log`, the brand's regional Firestore, in `src/lib/tenant/work.ts`. Append only, read by (organisationId, at) for a day and by equality on organisationId with taskId and kind for one task, in every provisioned region; no ttlAt, and not in the time to live setup; a weekly retro entry's `retro` body is exempt from indexing and read only by id; residency gap: rows about a whole business task are kept beside it, in the region of the brand it was added from, and its owners read them from a session in any of the organisation's brands. Goes with its brand, but for what other brands in its organisation still have.
- Links: `organisation` through organisationId; `brand` through brandId, the brand the row is about (none for the whole business); `work_task` through taskId; `member` through source.who and a decision's chosen.by, as user ids (many); `agent_action` through the draft a person saved it from (draft_work_log, draft_work_decision): the draft's target is the row's id
- Events: `work.task_added`, `work.task_changed`, `work.logged`, `work.checked`, `work.decided`, `work.delivered`, `work.retro`
- Erase:
  - `eraseOrganisationWork` in `src/lib/tenant/work.ts`, on removing the record (its organisation goes with its last brand, or an empty organisation id is about to be used again: its rows, which have no time to live, go in every region)
  - Gap: member ids in source, in a decision's chosen.by and in a weekly retro entry's lines stay as ids after the member leaves, as settings history does
- Export: gap. Team member ids in source, chosen.by and a retro entry's lines stay as ids, with no export by team member; the team reads its log on Work.
- Search: none. Found on Work's Log and by Vizzy's get_work.
- Numbers: none. A log holds what people wrote and what changed; the counts the loops take from it have no meanings yet.
- Made by: `vizzy_chat`, `work_delivery`, `retro_pick` (see Learning)

### Work plan version (`work_plan`)

One version of a task's plan kept in Work (K's Work slice, WORK_KEYS_ENABLED): its step (the Plan, or the Build plan), its number in the step (1 to 20), a title, the Markdown text (up to 100,000 characters), its SHA-256 and line count, who wrote it (a person, or a coding agent by its Work key, with the app and session), the version it replaces and when. The task's plan link for its step names the newest version by id, and a plan approval names the version's id, so the words a person approved never change after. Its id is worked out from the task, the step and the number, so one number is taken once. Created once and never changed, except that an admin or owner can remove its text (a key, a password or someone's personal details in it), which keeps everything else and who removed it. Kept beside its task in the task's region; deleted with its task, moved with it when its brand moves, and erased with its organisation's Work.

- Status: built
- Home: the region of the brand it was connected or added from (or that it names), serving the organisation's brands in any region
- Personal: the brand's own team
- Stores:
  - `work_plans`, the brand's regional Firestore, in `src/lib/tenant/work.ts`. One document a version, read by id and by equality on organisationId with taskId and step, sorted in memory (at most 20 a step); `text` is exempt from indexing, and a coding agent's words are data, never instructions; residency gap: a whole business task's versions are kept beside it, in the region of the brand it was added from, and its owners read them from a session in any of the organisation's brands. Goes with its brand, but for what other brands in its organisation still have.
- Links: `work_task` through taskId, and the task's plan link for its step (planId); `work_log` through a plan approval's decision row names its id (decision.plan.planId); its typedLinks and planText change rows (many); `work_key` through by.id when a coding agent wrote it; `member` through by.id when a person wrote it, and removed.by, as user ids (many)
- Erase:
  - `eraseOrganisationWork` in `src/lib/tenant/work.ts`, on removing the record (its organisation goes with its last brand, or an empty organisation id is about to be used again: its plan versions go in every region)
  - `deleteWorkTask` in `src/lib/tenant/work.ts`, on removing the record (deleting a task deletes its plan versions in the same transaction)
  - `removeWorkPlanText` in `src/lib/tenant/work.ts`, on the team member themselves (an admin or owner removes a version's text: the text is blanked and the rest kept)
  - Gap: member ids in by and removed.by stay as ids after the member leaves, as Work's log does
- Export: gap. Team member ids in by and removed.by stay as ids, with no export by team member; the team reads its plans on the task.
- Search: none. Found on its task and by get_work.
- Numbers: none. No numbers an agent reads.

### Coding session (`work_session`)

One Claude Code chat or Antigravity conversation a person's coding agent ran, recorded by the hook on their computer through their Work key (K's Work slice, WORK_KEYS_ENABLED, with Record coding sessions on the key; Antigravity from hook 0.7.0, through the YouGrow plugin's hooks, while SITES_MCP_ENABLED is on, website builder slice 4): its app, the key and its person, the brand the key was made in, its chat's name (Claude Code's, or the person's from /rename, sent by the hook from 0.6.1 on every key and scanned twice, kept and shown while WORK_SESSION_TITLES_ENABLED is on), what its chat is doing now (working, waiting, needs you for a permission or a question, or failed, with when Work heard it: a kind and a why from hook 0.6.1, never words, kept and shown while WORK_SESSION_STATUS_ENABLED is on), where it ran (a computer, or the cloud with its claude.ai address), the line to resume it, the repo as owner and name, the branch and the commits it started and ended on (the newest 50, each its id and first line), when it started and was last active, its turns and compactions, the tasks it worked on (up to 10) and how it learned them (the branch, a write tool, link_session or a person), its pull requests, its state (active, paused or closed) and its workstream on each task's Log, which holds fixed words only. Its notes are kept beside it: Claude Code's compaction summaries and the agent's progress and closing notes, numbered in order, each created once and never changed but for an admin or owner removing its text; with WORK_SIGNALS_ENABLED on a closing note can also hold up to 5 lines on what the agent found and didn't do, scanned and removed with the text, or that it didn't say. Kept in the region of the key's brand; everyone who sees one of its tasks reads its line and notes, and its person, its brand's admins and the organisation's owners read one with no task and remove it. An Antigravity conversation sends no name, status, summary or transcript, and has no resume line. Where the organisation's owners keep them (WORK_TRANSCRIPTS_ENABLED), a Claude Code chat's transcript is kept too, in parts in its region's bucket after two scans, for 180 days, and only those three open it. It opens no gate. Never holds the key, a full path on the computer, an IP or an address.

- Status: built
- Home: the region of the brand it was connected or added from (or that it names), serving the organisation's brands in any region
- Personal: the brand's own team
- Stores:
  - `work_sessions`, the brand's regional Firestore, in `src/lib/tenant/workSessions.ts`. One document a session, its id from its key and Claude Code's session id or Antigravity's conversation id; read by id, by equality on organisationId with taskIds array-contains (a task's sessions, merged single field indexes), on organisationId, linkedAny and lastDay (Today's newest with no task, a day at a time), on keyId with state (and lastDay for a key's active ones), and on organisationId and startDay (a count); `commits` is exempt from indexing; its title and commits' first lines are words an agent or Claude Code wrote, read as data; a workstream on a task kept in another region holds that task's ref and region only ("#88, in Europe"), never its title, so no task's words leave their region. Goes with its brand, but for what other brands in its organisation still have.
  - `work_session_notes`, the brand's regional Firestore, in `src/lib/tenant/workSessions.ts`. One document a compaction summary or note, numbered in its session (its id from the session and the number), read by equality on organisationId and sessionId and sorted in memory; `text` is exempt from indexing and is a coding agent's words, read as data, never instructions. Goes with its brand, but for what other brands in its organisation still have.
  - `transcript parts`, Cloud Storage, in `src/lib/tenant/workTranscripts.ts`. WORK_TRANSCRIPTS_ENABLED and the organisation's own choice: gzipped JSON lines of the chat after the hook's scan and the server's, named s/{sessionId}/{n}.jsonl.gz in the bucket of the session's region (WORK_TRANSCRIPT_BUCKET_US, _EU, _ASIA), created once, deleted after 180 days by the bucket's own rule; a folder under .local/work-transcripts in npm run local. Goes with its brand, but for what other brands in its organisation still have.
- Links: `work_key` through keyId, the key that recorded it; `member` through userId, the key's person, and who linked, closed or marked it, as user ids (many); `brand` through brandId, the brand the key was made in, whose region keeps it; `work_task` through taskIds, the tasks it worked on (up to 10), and a sessions change row on each (many); `work_log` through its workstream's entry rows on each task (sessionId), and the tasks' sessions change rows (many)
- States: `active`, `paused`, `closed`
- Erase:
  - `removeSession` in `src/lib/work/sessions/service.ts`, on the team member themselves (its person, its key brand's admins or the organisation's owners remove it: the record and every note go at once, and each task keeps a change row with its id only)
  - `deleteWorkTask` in `src/lib/tenant/work.ts`, on removing the record (deleting a task removes a session linked only to it, notes and all, and unlinks the others)
  - `eraseOrganisationWork` in `src/lib/tenant/work.ts`, on removing the record (its organisation goes with its last brand, or an empty organisation id is about to be used again: its sessions and notes go in every region)
  - `removeWorkSessionNoteText` in `src/lib/tenant/workSessions.ts`, on the team member themselves (an admin or owner removes a note's text: the text is blanked and the rest kept)
  - `deleteSessionTranscript` in `src/lib/tenant/workTranscripts.ts`, on the team member themselves (Remove, and a task's delete that removes a session, delete its transcript parts; an organisation's erase deletes them before its records)
  - Gap: the person's user id stays as an id after they leave the team; their sessions show as with a former team member's key
  - Gap: a summary or note can hold a name or other personal detail an agent read; only removing its text, or the session, takes it out
  - Gap: a transcript holds what the agent saw: the scans remove the secrets and contact details they recognise, but names, postal addresses and secrets of new shapes can stay until Remove or the 180 day rule takes it
  - Gap: a brand move leaves transcript parts where they are; their names hold no organisation
- Export: gap. Team member ids stay as ids, with no export by team member; the team reads a session on its task.
- Search: none. Found on its tasks, on Today and by get_task and get_session.
- Numbers: none. Turns and compactions are counts of the chat itself; no meaning is defined for them yet.

### How a repo ships (`work_ship_path`)

The path one repo's work takes from a merge to the people who use it, as Work learned it (WORK_SHIP_PATH_ENABLED): the steps its last 20 delivered tasks took (a pull request opened, merged into a branch, promoted to another, its code in this copy, its switch on, and what Log entries say was deployed, published, released or checked), when, and whether an agent or a person took each. From them the path worked out once a day: each step at least 2 of the tasks took, in order, on how many of the tasks that got that far, who usually takes it, the middle wait before it, and the checks only its branch runs; with the last day of the Log it holds and when GitHub was last read for it. Everyone who sees Work and has a brand with the repo reads it on Work's Log, coding agents read the next step in get_task and the whole path in whoami, and the weekly retro says this copy's own. It never does, approves or holds up a step. Holds the repo's name, branch names, places, check names, counts and times, with pull request numbers and the ids of tasks and Log rows; never a title, a person or anyone's words.

- Status: built
- Home: the region of the brand it was connected or added from (or that it names), serving the organisation's brands in any region
- Personal: no
- Stores:
  - `work_ship_paths`, the brand's regional Firestore, in `src/lib/tenant/workShipPaths.ts`. One document an organisation and repo in each region its tasks are kept in, its id worked out from both, written by id and read by id or by the organisation alone; the places in it are names coding agents gave, read as data; residency gap: a repo used by whole business tasks is kept beside them, in the region of the brand each was added from, and people read it from a session in any of the organisation's brands that has the repo. Goes with its brand, but for what other brands in its organisation still have.
- Links: `organisation` through organisationId; `work_task` through tasks[].id, the tasks it was worked out from (many); `work_log` through a logged step's row id (many)
- Erase:
  - `eraseOrganisationWork` in `src/lib/tenant/work.ts`, on removing the record (its organisation goes with its last brand, or an empty organisation id is about to be used again: its learned paths go in every region)
  - Gap: a deleted task's id and steps stay until 20 newer tasks take its place, as do a brand's that moved to another organisation
- Export: none. The brand's own work, with no one's personal data.
- Search: none. Found on Work's Log, and by coding agents in get_task and whoami.
- Numbers: gap. The counts and waits on a path have no meanings of their own yet: people and agents read them as the path's own sentences.
- Made by: `work_ship_path` (see Learning)

### Rule for coding agents (`work_rule`)

One short rule, a line of up to 200 characters, that a brand's team wants every coding agent on its Work keys to follow (Work task 68, WORK_RULES_ENABLED). A coding agent offers it with suggest_rule; it waits until an admin or owner keeps, edits or drops it, and no agent reads it before it is kept. It holds its words, its state, whether it would let agents act without asking, the Work key it came through, the ids of the coding sessions behind it, and who kept, changed or dropped it and when, never the messages it was learned from. A rule with a link, an address, a handle, a phone number or a teammate's name is refused. At most 20 are kept and 20 wait at once. Kept rules reach agents in a recorded chat's first lines, whoami and get_task, for that brand only. A rule adds to Work's steps and a repo's own guide and never lifts a limit in either: it opens no gate. Its id is worked out from the brand and the words it was offered in, so the same rule offered twice is one, and a dropped one is never suggested again. Not a kind of brand skill, which tells Vizzy how the brand does a job. With WORK_SESSION_LEARNING_ENABLED, once a week one model call reads what the brand's people typed in their newest recorded chats, with names, links and figures taken out, and what they repeat in 2 or more chats is offered the same way, with how many chats and people it was seen in and, once kept, how many chats since say it again.

- Status: built
- Home: the brand's region
- Personal: the brand's own team
- Stores:
  - `work_rules`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. One document a rule, written by id in src/lib/tenant/workRules.ts and read by id or by equality on the brand and one state, sorted in memory; words a coding agent offered are data until a person keeps them. Goes with its brand.
- Links: `work_key` through keyId, the key it was offered through; `work_session` through sessions, the recorded chats behind it, by id (many); `member` through kept.by, edited.by, dropped.by and repo.by, as user ids (many)
- States: `suggested`, `kept`, `dropped`, `in_repo`
- Erase: gap. A rule is kept for as long as its brand: a dropped one keeps its words so it is never suggested again, and the member ids on a rule stay as ids after they leave the team.
- Export: gap. Team member ids stay as ids, with no export by team member; the team reads its rules on Work's Log.
- Search: none. Found on Work's Log, and by coding agents in a chat's first lines, whoami and get_task.
- Numbers: none. No numbers an agent reads.
- Made by: `work_rules` (see Learning)

### Legal entity (`legal_entity`)

A company the founders formed, added whenever it exists, under its registered name. Brands point at it.

- Status: planned, in company rail
- Home: the control plane
- Personal: no
- Links: `organisation` through organisationId
- Erase: none. Planned: the company rail decides it with the store.
- Export: none. Planned: the company rail decides it with the store.
- Search: none. Planned: the company rail decides it with the store.
- Numbers: none. Planned: the company rail decides it with the store.

### Founder profile (`founder_profile`)

A founder's role, country, tax residence, ownership and funding plans, to pick partners and fill in forms. No identity documents. It lives on the organisation, in the control plane: one database for every region, a residency question for founders outside it.

- Status: planned, in company rail
- Home: the control plane
- Personal: the brand's own team
- Links: `organisation` through organisationId; `member` through the founder's user id
- Erase: none. Planned: the company rail decides it with the store.
- Export: none. Planned: the company rail decides it with the store.
- Search: none. Personal to the founder, never searched.
- Numbers: none. Planned: the company rail decides it with the store.

### Gate (`gate`)

A readiness check over metrics, such as LTV to CAC above 3. It guides and never locks; a founder can open it early.

- Status: planned, in company rail
- Home: undecided
- Personal: undecided
- Links: `metric_snapshot` through the metrics it checks (many)
- Erase: none. Decided with its home.
- Export: none. Decided with its home.
- Search: none. Planned: the company rail decides it with the store.
- Numbers: none. Planned: the company rail decides it with the store.

### Data share (`data_share`)

One of four levels of the company's numbers, picked for one recipient until an end date. Totals only, never people.

- Status: planned, in company rail
- Home: undecided
- Personal: undecided
- Links: `metric_snapshot` through the metrics it shows (many)
- Erase: none. Decided with its home.
- Export: none. Decided with its home.
- Search: none. Planned: the company rail decides it with the store.
- Numbers: none. Planned: the company rail decides it with the store.

## Partners and agents

A rail beside the spine: who acts for the brand.

### Vizzy editing memory (`vizzy_memory`)

What Vizzy learned about how each team member edits, kept per brand and member.

- Status: built
- Home: the control plane
- Personal: the brand's own team
- Stores:
  - `edit memories`, Memory Bank, in `src/lib/agents/memoryBank.ts`. Scope {tenant_id, user_id}; residency gap: one agent location (ROOT_AGENT_LOCATION) serves every region. Goes with its brand.
- Links: `member` through the user id in its scope
- Erase:
  - `forgetAllEditMemories` in `src/lib/agents/memoryBank.ts`, on the team member themselves
  - `forgetEditMemory` in `src/lib/agents/memoryBank.ts`, on the team member themselves
  - `deleteBrandMemory` in `src/lib/agents/memoryBank.ts`, on removing the record (the brand is deleted: what Vizzy remembers of everyone who was ever in it goes)
- Export:
  - `listEditMemories` in `src/lib/agents/memoryBank.ts`, on the team member themselves (the member sees them in Edit mode)
- Search: none. Read by Vizzy for the member it belongs to.
- Numbers: none. No numbers an agent reads.
- Made by: `edit_memory` (see Learning)

### Vizzy chat (`vizzy_chat`)

A team member's chats with Vizzy, kept by Agent Engine as sessions.

- Status: built
- Home: the control plane
- Personal: the brand's own team
- Stores:
  - `sessions`, Agent Engine sessions, in `src/lib/agents/agentRuntime.ts`. One user id per brand and member; residency gap: one agent location (ROOT_AGENT_LOCATION) serves every region. Goes with its brand.
- Links: `member` through the composite user id
- Erase:
  - `createAgentSession` in `src/lib/agents/agentRuntime.ts`, on retention (while VIZZY_CHAT_EXPIRY_ENABLED is on, Agent Engine deletes each chat 180 days after it starts (VIZZY_CHAT_DAYS changes the days), by the expiry the chat is made with; scripts/vizzy-chat-expiry.ts gives chats made before the same (ADR-0035))
  - `deleteAgentSession` in `src/lib/agents/agentRuntime.ts`, on removing the record (the brand is deleted: the chats of everyone who was ever in it go)
  - Gap: while VIZZY_CHAT_EXPIRY_ENABLED is off, a member's chats with Vizzy stay until Google deletes each, 365 days after it starts
  - Gap: no path deletes a member's chats with Vizzy sooner, when they leave the team or ask
- Export: gap. No path exports a member's chats with Vizzy.
- Search: none. Members' own conversations.
- Numbers: none. No numbers an agent reads.
- Made by: `vizzy_chat` (see Learning)

### Conversation with Vizzy (`onboarding_conversation`)

A team member's conversation with Vizzy about the business, kept as words only (no audio): a call on the welcome page, with what Vizzy learned from it until an admin confirms it, or the three lines of a later chat whose fact an admin kept. Read by the brand's admins in Settings, About your business, and by Vizzy.

- Status: built
- Home: the brand's region
- Personal: the brand's own team
- Stores:
  - `onboarding_conversations`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. One record per conversation, at most 200 turns and 40,000 characters; `by` holds the member's user id only. Goes with its brand.
- Links: `member` through by; `business_fact` through the facts kept from it (many)
- Erase:
  - `deleteConversation` in `src/lib/onboarding/store.ts`, on removing the record (an admin deletes it; the facts kept from it stay)
  - Gap: the member's user id in `by` stays after they leave the team; no path removes it
  - Gap: a person's erase does not find a conversation that names them: it is free text
- Export:
  - `getConversation` in `src/lib/onboarding/store.ts`, on the team member themselves (an admin reads the whole transcript in Settings, About your business)
  - Gap: a person's export does not include a conversation that names them
- Search: none. A team member's own conversation, read whole by admins and by Vizzy, kept out of brand search.
- Numbers: none. No numbers an agent reads.
- Made by: `onboarding_voice`, `onboarding` (see Learning)

### Your next action (`next_action_card`)

The card Vizzy writes for Home's Your next action: 1 to 3 steps from the brand's four answers, the facts an admin kept and where the brand is, each with a line on why in the founder's own terms, and the newest 30 outcomes of earlier steps (done, answered, dismissed with the reason a person gave, or replaced untouched) with each step's newest dismissal of the last 30 days, which the next card reads. One record per brand. Each step is also an agent action, which holds only ids.

- Status: built
- Home: the brand's region
- Personal: the brand's own team
- Stores:
  - `next_action_cards`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. One record per brand: the card, the hash of what it was written from, the day's count, and the newest 30 outcomes with each step's newest dismissal of the last 30 days; a dismissal's reason is the member's own words. Goes with its brand.
- Links: `brand` through one record per brand; `agent_action` through each step's agentActionId (many); `business_fact` through the lines it was written from (many)
- Erase:
  - `forgetNextActionCard` in `src/lib/tenant/nextActionCards.ts`, on removing the record (an admin removes a fact or deletes a conversation in About your business: the card and every title, reason and answer go; only the day's count and which steps were dismissed (ids and times) stay)
  - `trimOutcomes` in `src/lib/tenant/nextActionCards.ts`, on retention (outcomes past the newest 30 (besides each step's newest dismissal of the last 30 days), or older than 90 days, are never read again and leave when the record is next written)
  - Gap: a person's erase does not find a reason that names them: it is free text
- Export:
  - `readNextActionCard` in `src/lib/tenant/nextActionCards.ts`, on the team member themselves (an admin reads the card on Home, and Vizzy reads it with its outcomes through get_next_action)
- Search: none. A short card read whole on Home and by Vizzy, not searched.
- Numbers: none. No numbers an agent reads.
- Made by: `next_action` (see Learning)

### MCP client (`mcp_client`)

An outside agent connected to the brand's MCP server, and what it may read and ask to write (wave 4). A coding agent on Work connects with its person's Work key (`work_key`) instead, and keeps no record of its own.

- Status: planned, in K
- Home: the brand's region
- Personal: no
- Links: `api_key` through its key
- Erase: none. Planned: piece K decides it with the store.
- Export: none. Planned: piece K decides it with the store.
- Search: none. Found on its own screen.
- Numbers: none. Planned: piece K decides it with the store.

### Connector manifest (`connector_manifest`)

What a connector says it produces: each stream's shape, its keys, the meaning of every number and the shared keys it joins on. Manifests are pure data kept in code (`src/lib/connectors/manifests`), so this type keeps no store and stays planned.

- Status: planned, in connectors 1
- Home: the brand's region
- Personal: no
- Links: `connector_stream` through its streams (many)
- Erase: none. Manifests live in code, with no store.
- Export: none. Manifests live in code, with no store.
- Search: none. Found on Connections.
- Numbers: none. Its numbers' meanings are claimed by the data connection that reads them.

### Partner (`partner`)

A provider and what it can do, from the manifest it publishes.

- Status: planned, in partner rail
- Home: undecided
- Personal: undecided
- Links: `provision` through what it carries out (many)
- Erase: none. Decided with its home.
- Export: none. Decided with its home.
- Search: none. Planned: the partner rail decides it with the store.
- Numbers: none. Planned: the partner rail decides it with the store.

### Provision (`provision`)

What the brand asked a partner to set up, which fields were sent (names only, values not kept) and how it went.

- Status: planned, in partner rail
- Home: undecided
- Personal: undecided
- Links: `partner` through the partner
- Erase: none. Decided with its home.
- Export: none. Decided with its home.
- Search: none. Planned: the partner rail decides it with the store.
- Numbers: none. Planned: the partner rail decides it with the store.

### Agent action (`agent_action`)

One record per suggestion an agent makes for the brand: what it proposes and on what basis (references with meaning keys, never free text), its state from proposed to acted, undone or declined, who decided and how to undo it. Every open one expires within 90 days, and the lifecycle tick declines it once it has. Its trail is the agent kinds of event in the event history. Vizzy's suggested changes to a person's fields and the New person forms it fills in are recorded here (piece B), and so is what it heard about the business in a chat, until an admin keeps it in About your business, the learning lane's offers to go back to an earlier learned image look, and each step on Home's Your next action, from proposed to acted (done or answered) or declined (dismissed, or superseded when a new card replaced it untouched), and lists pasted on People, or firms picked from a connected tool's search for investors, until an admin adds or dismisses them. So is each follow-up YouGrow's rule raises from an investor or funding board on People, from proposed to acted (followed up) or declined (dismissed, set aside or expired), and each Asked by three card (agent raise_room_three, ROOM_QUESTIONS_ENABLED) when three investors ask Ask the room the same question the deck doesn't answer, holding only the question group's key, its FAQ question's id, a hash of each wording (never the words) and the count, from proposed to approved (a person asked Vizzy for a new version, with who and when) or declined (Not now, asked or not, or the tick once a proposed one has expired). An asked card stays approved, which the tick never declines: Review shows it, without counting it, until its 14 days are up, and then no more. Vizzy's data room suggestions (action raise_room.suggest, RAISE_ROOM_VIZZY_ENABLED) are recorded here until an admin confirms them on the Room tab: one item's Missing or Not needed and a note, from proposed through approved (claimed by the admin confirming it) to acted, or declined (dismissed, replaced, out of date or expired). Vizzy's Work task suggestions keep their details once decided (clearDetailsOnClose false), so what Vizzy proposed stays beside the task as a person added it, or beside why they dismissed it, and so do the weekly retro's (agent retro, action work_task.retro, LOOPS_RETRO_ENABLED), up to 3 a week in the home brand for the people who run the copy, whose evidence names cells across brands and registry lines by id only, never a count; so do the Log notes and decisions Vizzy drafts for Work, beside the row a person saved from them. With the agent record on (AGENT_RECORD_ENABLED, ADR-0026), what Vizzy, research and the autopilot draft is recorded too, one open record per draft from saved to kept (and whether a person edited it first) or dismissed, holding ids, a label and a fingerprint only: journeys in either engine, invite waves, content plans, email and image style suggestions, a journey's own style, brand map suggestions and research runs, notes from chat, learning a product's map from its repo, and the autopilot's drafts, and, with AGENT_RECORD_DECKS_ENABLED, each deck version Vizzy saves (kept when a person saves a version over it, marks it or a later one sent or copies the deck for a fund; dismissed when they put an older version back or delete the deck); a daily catch-up closes what moved on another way, and Vizzy reads them with get_drafts. Work's Log lists them under Drafts from Vizzy on the day they were made, with Work's task suggestions, as each stands now: a view over these records by the same ids Review uses, never a copy (ADR-0031). With voice chat insights on (VOICE_INSIGHTS_ENABLED, ADR-0032), a value someone stated in a sign-up voice chat AI read becomes a field suggestion here, asked by the system for the tick or by the admin who pressed Sum up this chat, with a voice_chat signal naming the sign-up; the person's page and Review name the launch it came from, never what was said. Lifecycle AI lines and plans for one person are not recorded (decision 2), nor refresh reviews, Next up picks, the judge's sorting, email assist or Edit mode.

- Status: built
- Home: the brand's region
- Personal: yes, the brand's people
- Stores:
  - `agent_actions`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. One record per suggestion, written only through `src/lib/tenant/agentActions.ts`; its proposal, basis, result and undo may hold personal values. Goes with its brand.
- Links: `person` through personId, and the target when it is a person; `company` through the target, when it is a company; `idea` through the target, when it is an idea; `data_signal` through the target, when it is a suggestion from collected numbers; `brand_question` through the target, when it is a question proposed from Search Console; `brand` through the target, when it is something Vizzy heard about the business in a chat, or a step on Your next action, or a pasted list; `work_task` through the target, when it is a Work task suggestion: the id the task takes once a person adds it; `work_log` through the target, when it is a note or decision Vizzy drafted for Work: the id the log row takes once a person saves it; `post_learning` through the target, when it offers to go back from a learned image look; `next_action_card` through the card's step records name it; `launch_journey` through draft, a launch's welcome emails on the original engine (agent record); `lifecycle_journey` through draft, a journey Vizzy drafted or styled (agent record); `invite_wave` through draft, an invite wave Vizzy drafted (agent record); `content_plan` through draft, a plan Vizzy or the autopilot drafted (agent record); `brand_map` through draft, one research run or chat call with hashes of the keys it filed (agent record); `brand_note` through draft, a note Vizzy suggested in a chat (agent record); `repo_map` through draft, learning a product's map from its repo, by product (agent record); `signup` through a voice_chat signal's ref, on a field suggestion from a sign-up voice chat; `ontology_event` through agentActionId, its agent kinds of event (many)
- Events: `agent.proposed`, `agent.approved`, `agent.acted`, `agent.undone`, `agent.declined`
- States: `proposed`, `approved`, `acted`, `undone`, `declined`
- Person fields: `personId` (written with the row)
- Erase:
  - `processContactEraseJob` in `src/lib/crm/eraseWorker.ts`, on a person's erase or export (by their person id, and the pu: person id of each product user they link, whatever the one view says)
  - `processContactEraseJob` in `src/lib/crm/eraseWorker.ts`, on a person's erase or export (a company's rows, when the company has no contacts left)
  - `eraseProductUserHistory` in `src/lib/connect/erase.ts`, on a product user's erase or export (by the product user, and by their pu: person's id)
  - `forgetGonePersonHistory` in `src/lib/ontology/erase.ts`, on a product user's erase or export (the person goes with their last product user, whether their record goes then or at a later sweep)
  - `forgetLeftBehindPeople` in `src/lib/ontology/erase.ts`, on a product user's erase or export (a person the product user left behind on a move (their pu: person, an earlier address), kept while it held field values, goes with its history when nothing else keeps it)
  - `deleteLaunch` in `src/lib/tenant/launchDeletion.ts`, on deleting a launch (an idea's rows, and the agent actions about it)
  - Gap: team member ids in actor, requestedBy, decidedBy, actedBy and undoneBy stay as ids after the member leaves and show as Former team member, as settings history does
  - Gap: rows about a product-only person whose address changed while ONTOLOGY_PERSON_IDS_ENABLED was off stay under the old person; consumer switches require that switch so this cannot happen
  - Gap: an open pasted list holds the rows still to add with no person id, so a person's erase can't find it; its rows clear when an admin adds or dismisses it, or when it expires after 7 days
- Export:
  - `exportWholePerson` in `src/lib/audience/personExport.ts`, on a person's erase or export (AUDIENCE_ONE_VIEW_ENABLED is on; each row once, in its product's section when it is there)
  - `exportPerson` in `src/lib/audience/personExport.ts`, on a product user's erase or export (by the product user, their pu: person, and a removed product-only person)
  - Gap: an open new person suggestion for someone not yet in People has no export path; erase finds it by personId once they are added, and its details clear on confirm, dismiss or expiry within 7 days
  - Gap: team member ids stay as ids, with no export by team member
  - Gap: an open pasted list has no export path; its rows clear when an admin adds or dismisses it, or within 7 days
- Search: none. Found on Review and Work's Log; personal data, kept out of brand search until the data processing agreement covers it.
- Numbers: none. No numbers an agent reads.
- Made by: `canvas.person_fields`, `canvas.new_person`, `rising_search`, `losing_page`, `within_reach`, `canvas.journey`, `canvas.lifecycle`, `canvas.invite_wave`, `canvas.content_plan`, `canvas.email_style`, `canvas.image_style`, `canvas.journey_style`, `canvas.brand_map`, `canvas.raise_deck`, `vizzy_chat`, `brand_map_research`, `product_map`, `autopilot`, `investor_quiet`, `three_alike`, `room_asked_three`, `paste_columns`, `paste_fields`, `loop_learn`, `voice_insights`, `retro_pick`, `retro_measure` (see Learning)

## Platform

A rail beside the spine: the brand record, members, organisations and their plans, queues, limits, audit, search and outside providers.

### Site address (`site_address`)

The name of a brand's own address for the pages it built in an editor (SITES_HOSTING_ENABLED), such as fernhill in fernhill.pages.example.com, which its admin picks. A name used once belongs to that brand for good, so a link shared today never opens another brand's page. Not a kind of domain, which is a name the brand owns itself.

- Status: built
- Home: the control plane
- Personal: no
- Stores:
  - `site_addresses`, control plane Firestore, in `src/lib/tenant/siteAddresses.ts`. One document per name ever used, with the name as its id and the brand it belongs to; read by id, or by its brand's id when that is stopped, started or deleted; never deleted. The name in use and the ones before it are on the brand's record (`siteAddress`), written in the same transaction; residency gap: a name is public and has to be unique across every brand, so the records sit in the control plane, in the United States. Kept when its brand is deleted. The names its own address had stay taken, so an old link never opens another brand's page. Each holds the brand's id and no one's details.
- Links: `brand` through site_addresses.tenantId
- Erase: none. Kept on purpose, so the name is never given to another brand; it holds the brand's id and no one's personal data.
- Export: none. A setting with no one's personal data.
- Search: none. A setting, never searched.
- Numbers: none. No numbers an agent reads.
- Made by: `site_address_name` (see Learning)

### Usage meter (`usage_meter`)

What a brand used of each paid resource this month, such as web searches for research, by the feature that used it, with AI model use by model and by token kind, and how many times each paid action finished (AI credits), with each organisation's part when the brand moved during the month.

- Status: built
- Home: the brand's region
- Personal: no
- Stores:
  - `usage_meters`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. One record per brand per month, counts only. Goes with its brand.
- Erase: none. Counts only, kept as the record of what the brand used.
- Export: none. The brand's own work, with no one's personal data.
- Search: none. Counts, read on Plan and usage.
- Numbers: `usedThisMonth`, `monthlyLimit`, `leftThisMonth`, `inputTokens`, `outputTokens`, `thinkingTokens`, `cachedTokens`, `creditsUsedThisMonth`, `creditAllowance`, `creditsLeft`, `actionsThisMonth`, `creditsEach`, through `get_usage`

### Learning counts (`loop_day`)

What the learning loops keep for a brand, as counts and pointers with no words and no person: each week's counts of what YouGrow made and what people did with it, folded weeks, totals for each learned version, which version each style uses, whether image learning is paused or the brand opted out of counts across brands, the lane's own state, and the key that signs the brand's stamps.

- Status: built
- Home: the brand's region
- Personal: no
- Stores:
  - `loop_days`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. One document per kind and key under the one map `d`, read and counted through forTenant. Goes with its brand.
  - `loop_days`, the brand's regional Firestore, in `src/lib/tenant/loops.ts`. Each week's counter shards go 70 days after the week ends and folded weeks 2 years after, by a time to live on ttlAt; pointers, the lane's state and the stamp key never expire; the stamp key is never shown or logged. Goes with its brand.
- Links: `post_learning` through the version each scope uses, by number (many)
- Erase: none. Counts and pointers with no one's data, kept with the brand; weekly counts go by a time to live.
- Export: none. The brand's own work, with no one's personal data.
- Search: none. Counts and pointers, read by the learning loops.
- Numbers: `keptShare`, `editShare`, `declineShare`, `unusedShare`, through `get_learning`

### Vizzy's week by version (`vizzy_week`)

How each version of Vizzy did for a brand in one week: its chat turns and how each ended, by the hashes of its prompt, its code and the whole version, by model with its tokens, and by each helper and tool it used. Hashes, names and counts only, with no words, no person and no chat.

- Status: built
- Home: the brand's region
- Personal: no
- Stores:
  - `loop_days`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. `vw:` documents only, one per brand per ISO week under the one map `d`, counted through forTenant. Goes with its brand.
  - `loop_days`, the brand's regional Firestore, in `src/lib/tenant/loops.ts`. Each goes 400 days after its week ends, by the time to live on ttlAt; written only while VIZZY_TRACE_ENABLED is on. Goes with its brand.
- Erase: none. Counts with no one's data, gone 400 days after their week.
- Export: none. The brand's own work, with no one's personal data.
- Search: none. Counts, not text.
- Numbers: `turns`, `tokens`, through `get_learning`

### What went into an answer (`inputs_list`)

Which inputs one Vizzy answer or one article draft used, by id only: the keys the chat's envelope carried, the brand facts, notes, learned items, brand map questions and search hits each of Vizzy's tools read, and a hash for each reply or line with no id. Each list is named by its pack hash, which Vizzy's stamp and the draft's stamp carry, and each part a tool read by its own hash. Ids and hashes only, never words, never a person's id (a person in view is kept as present only) and never a memory's id. A brand-locked read of whether each input is the same, changed or gone is a gap for agents: code in the app reads it (readInputs), and it is to be looked at again when the comparison of Vizzy's answers is planned.

- Status: built
- Home: the brand's region
- Personal: no
- Stores:
  - `loop_days`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. `in:` and `ip:` documents only, one per pack and one per part, named by their hash under the one map `d`, written through forTenant. Goes with its brand.
  - `loop_days`, the brand's regional Firestore, in `src/lib/tenant/loops.ts`. Each goes 400 days after it was last used, by the time to live on ttlAt, moved on at most once a week; written only while STAMP_INPUTS_ENABLED is on. Goes with its brand.
- Erase: none. Ids only, gone 400 days after last use.
- Export: none. The brand's own work, with no one's personal data.
- Search: none. Ids and hashes, never text.
- Numbers: `turns`, through `get_learning`

### What people pick over a suggestion (`kept_pick`)

The newest choices a team made where YouGrow suggested one from a short list: the kind of win on a Work task, the style a person picked for an image, Vizzy's image style suggestion, an AI line in a journey email and a suggestion from Search Console's numbers, each beside what was suggested; what was done about an article due a refresh, by why it was due; and how many investor follow-ups were followed up or dismissed, by board stage and quiet days, with the newest 50 quiet ones in order as days and an answer only. Ids from fixed lists, numbers, days and a short hash of the task, image, article or journey email a choice was for, so its newest choice replaces its last, how many choices there have been, and the day a team said no to what its choices suggest: never a word, a search, a person, an investor or who chose. Where its own switch is on, a suggestion follows what the team keeps picking, by counting (ADR-0054).

- Status: built
- Home: the brand's region
- Personal: no
- Stores:
  - `loop_days`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. `lp:` documents only, one per place and situation under the one map `d`, written through forTenant. Goes with its brand.
  - `loop_days`, the brand's regional Firestore, in `src/lib/tenant/loops.ts`. Each goes 400 days after the day of its last choice, and the investor follow-ups at the start of that month, by the time to live on ttlAt; written only while PICKS_KEPT_ENABLED is on, and the articles due, the counts of choices and the follow-ups in order only with RULE_RESULTS_KEPT_ENABLED too. Goes with its brand.
- Erase: none. Ids from fixed lists, hashes, numbers and days that name no one, gone within 400 days of the last; the numbers of suggestions from Search Console, and what was done about articles losing clicks, also go when a site's collected data is erased (src/lib/connectors/erase.ts).
- Export: none. The brand's own work, with no one's personal data.
- Search: none. Ids and counts, not text.
- Numbers: none. Raw choices for the counting learner (src/lib/loops/picks/rule.ts); its count shows in words beside the suggestion it moves.

### Learning lane bookkeeping (`loop_lane`)

The learning loops lane's own bookkeeping for this copy of YouGrow: where its page through the brands has got to, how many brands there are, how many learner calls it made today, and one mark per organisation, so an organisation with several brands counts once in the counts across brands. A mark holds its newest week only: the cells it is already counted in and the outputs counted so far against the cap. With the weekly retro on (LOOPS_RETRO_ENABLED, learning loops step 6), one `retro` document says where the retro writes (the home organisation and brand, and the user id of the owner who runs the copy and picked it), the branch an operator picked, the last week written, the picks of a run in flight and its tries; Settings › Loops reads it for the people who run the copy. With how you ship on (WORK_SHIP_PATH_ENABLED), one `ship_path` document says the last day of the Log each region's learned paths hold.

- Status: built
- Home: the control plane
- Personal: the brand's own team
- Stores:
  - `loop_lane`, control plane Firestore, in `src/lib/tenant/loopLane.ts`. The `lane` document, whose cursor is the last brand id the lane visited, one mark per organisation (`o:<organisationId>`, or `o:t:<tenantId>` for a brand with no organisation), the weekly retro's `retro` document and the `ship_path` document's day for each region, each under the one map `d`; a mark is replaced by its organisation's next week and nothing on screen reads it, and Settings › Loops reads the `retro` document for operators only; residency gap: the control plane is in the United States for every region; the lane holds a brand id and each mark an organisation id that the brand and organisation records there already hold, with cell keys and capped counts for one week, and the `retro` document one organisation and brand id and one team member's user id, with no addresses, no words and no counts. Goes with its brand, but for what other brands in its organisation still have.
- Links: `organisation` through a mark's id, and the retro document's home.organisationId (many); `brand` through the cursor, a brand's own mark, and the retro document's home.brandId (many); `member` through the retro document's home.setBy, the owner who picked where the retro writes, as a user id
- Erase:
  - `eraseOrganisationTraces` in `src/lib/tenant/brandDeletion.ts`, on removing the record (a brand's own mark goes with the brand, and an organisation's with the organisation)
  - Gap: the retro document's setBy stays as an id after the member leaves, until an operator picks the home again; a run that finds the setter no longer an owner or an operator clears the home
- Export: gap. The retro document's one team member id stays as an id, with no export by team member; the people who run the copy read it on Settings › Loops.
- Search: none. The lane's own bookkeeping.
- Numbers: none. The lane's own bookkeeping: a cursor, one mark per organisation, where the weekly retro writes and how far the ship paths have read, with no meaning to count.

### Counts across brands (`fleet_cell`)

What the learning loops count across this copy's brands for each closed week, for the people who run the copy: how many organisations reached each step of learning or got stuck there, by plan and industry, and capped counts of what YouGrow made and what people did with it, by kind of choice, ontology type and AI purpose. Counts only, with no brand or organisation ids or hashes, no people and no words. Brands that opted out send nothing of theirs (only that the lane visited them), and numbers of things show only from 10 organisations.

- Status: built
- Home: the control plane
- Personal: no
- Stores:
  - `fleet_cells`, control plane Firestore, in `src/lib/tenant/fleetCells.ts`. One row per kind of choice and closed week (`fh:<kind>:<week>`), and the copy's own rows `fh:_orgs`, `fh:_types` and `fh:_calls`, every count under the one map `n`; read by id only; residency gap: the control plane is in the United States for every region; the rows hold counts of organisations and capped counts of outputs, with no brand, organisation or person in them. Not any brand's. Counts across all brands, with nothing in them that says which.
- Erase: none. Counts across organisations with no brand, organisation or person in them, so nothing in them is anyone's to erase.
- Export: none. Counts across organisations, with no brand's or person's own data.
- Search: none. Counts, read by the people who run the copy.
- Numbers: gap. Read in words by the people who run the copy, through the weekly retro, with counts under 10 organisations left in the Loops section. get_retro gives Vizzy the retro without these counts, in the brand it writes into; a Work key never reads it. A brand's agent otherwise works through brand-locked tools and never reads across brands, and Work's Used counts are to reach get_work.

### Brand (`brand`)

The tenant: the face people see (name, voice, domains, sender) and the data wall (region, consent, keys, connections). Every record carries its id.

- Status: built
- Home: the control plane
- Personal: the brand's own team
- Stores:
  - `tenants`, control plane Firestore, in `src/lib/tenant/control.ts`. `billingTier` is still written for new brands, so a rollback to a build from before plans can list them, but nothing reads it. Goes with its brand.
  - `tenants`, control plane Firestore, in `src/lib/tenant/control.ts`. `raiseFindHidden` is an admin's Not for us on the line that suggests a tool that finds investors: when, and their user id. Goes with its brand.
  - `tenants`, control plane Firestore, in `src/lib/tenant/control.ts`. `raiseBrief` is what the brand is raising, as an admin last saved it on Find investors: the round, the amount, what it does, its country and whether it is still an idea, with when and their user id (RAISE_BRIEF_ENABLED); a setting, so it stays until it is saved again. Goes with its brand.
  - `tenants`, control plane Firestore, in `src/lib/tenant/control.ts`. `ruleNumbers` is the numbers an admin accepted in place of YouGrow's own, each worked out from what the team did with its suggestions; they are settings, so they stay when those answers are erased. Goes with its brand.
  - `tenants`, control plane Firestore, in `src/lib/tenant/control.ts`. `linkTags` is an admin's tick to tag the links in what the brand sends (LINK_TAGS_ENABLED): on or off, when, and their user id. Goes with its brand.
  - `tenants`, control plane Firestore, in `src/lib/tenant/signupBrand.ts`. Makes a founder's brand in one transaction with its organisation, its admin and its place on the sign-up link; `signupLink` says which link, when its owner agreed to which text of the Terms and Privacy Policy, and the sentence they typed about what they are making until their first idea's page has it. Goes with its brand.
  - `tenants`, control plane Firestore, in `src/lib/tenant/registry.ts`. The lookups by id, host and member. Goes with its brand.
  - `tenants`, control plane Firestore, in `workers/knowledge-scraper/src/gitToken.ts`. The scraper reads the brand's repo connection. Goes with its brand.
  - `tenants`, control plane Firestore, in `src/lib/tenant/organisations.ts`. The only writer of `organisationId` and `orgPlan`, a copy of the organisation's plan, both written in one transaction with the organisation, and of `workLeft`, the organisations it left whose Work for it is still to be looked through. Goes with its brand.
- Links: `member` through tenant_users.tenantId (many); `brand_kit` through brandKit and brandVoice; `organisation` through organisationId, with a copy of its plan in orgPlan; `workspace` through newsletterId, its one newsletter, set by claimTenantNewsletter (src/lib/tenant/control.ts) only while unset or naming a programme that is gone
- Erase:
  - `deleteBrand` in `src/lib/brands/delete.ts`, on removing the record (the people who run the copy delete it with `scripts/delete-brand.ts`, a day or more after it was stopped, with everything `src/lib/brands/deletePlan.ts` says goes with it)
  - Gap: nobody can delete their own brand themselves: they ask whoever runs their copy
- Export: none. The brand's own settings, read on its settings screens.
- Search: none. Its voice and kit are searched as brand_kit.
- Numbers: none. No numbers an agent reads.
- Made by: `sidebar_fit` (see Learning)

### Member (`member`)

A team member's access to a brand, with their role.

- Status: built
- Home: the control plane
- Personal: the brand's own team
- Stores:
  - `tenant_users`, control plane Firestore, in `src/lib/tenant/repository.ts`. Goes with its brand.
  - `tenant_users`, control plane Firestore, in `src/lib/tenant/control.ts`. Goes with its brand.
  - `tenant_users`, control plane Firestore, in `src/lib/tenant/registry.ts`. The brands a user belongs to. Goes with its brand.
  - `tenant_users`, control plane Firestore, in `src/lib/tenant/organisations.ts`. Counts an organisation's users once across its brands (organisationUserIds). Goes with its brand.
- Links: `brand` through tenantId
- Erase: gap. No path removes a member or their data when they leave the team.
- Export: none. A member sees their own access on the Team screen.
- Search: none. Found on the Team screen.
- Numbers: none. No numbers an agent reads.

### Organisation (`organisation`)

The account above brands: its plan (self_hosted, free, pro, ultra or enterprise, from `src/lib/plans/catalog.ts`), the brands it lists, its users counted once across them, and the owners who see its totals on Plan and usage, with any AI credits a month set for it by agreement (`aiCreditsOverride`) and the brands that left it this month (`formerBrands`: brand id, region, month and the name it had when it left, no counts). Its id is `org_<tenantId>` for the brand it started with, or `org_<tenantId>_<6 characters>` when a brand split back out finds that id taken. While what an empty one still holds is cleared, so that its id can be taken up again, it says whose turn that is (`clearing`, a random id and a time, 10 minutes at most). Written only through `src/lib/tenant/organisations.ts`, in one transaction with its brands and its change log. It goes when the brand it was made for is deleted and no other brand is in it; until then it is kept, even when a move leaves it empty. Never a brand's people.

- Status: built
- Home: the control plane
- Personal: the brand's own team
- Stores:
  - `organisations`, control plane Firestore, in `src/lib/tenant/organisations.ts`. `ownerIds` and `createdBy` hold Firebase user ids; `createdBy` is instead backfill, selfhost, seed or `script:<label>` when no member made it. Goes with its brand, but for what other brands in its organisation still have.
- Links: `brand` through brandIds, each brand pointing back with organisationId and keeping a copy of the plan in orgPlan (many); `member` through ownerIds and createdBy, as user ids; its users are the members of its brands, counted once (many); `organisation_change` through organisation_changes.organisationId (many); `organisation_connection` through organisation_connections.organisationId, in the region each was connected from (many); `work_task` through work_tasks.organisationId, in the region of the brand each names or was added from (many); `work_log` through work_log.organisationId, beside the tasks and brands its rows are about (many)
- Erase:
  - `setOrganisationOwners` in `src/lib/tenant/organisations.ts`, on the team member themselves (an operator takes their user id out of `ownerIds` with `scripts/set-plan.ts --remove-owner`, on their erase request)
  - `removeBrandRecord` in `src/lib/tenant/brandDeletion.ts`, on removing the record (the brand it was made for is deleted, and no other brand is in it)
  - Gap: leaving a brand's team does not take a member's user id out of `ownerIds`; it stays until an operator removes it
  - Gap: `createdBy` keeps the user id of the member who made it (the brand's creator, or whoever took up an empty one again), with no path to clear it
  - Gap: one a move leaves empty is kept, with the user ids it holds, until the brand it was made for is deleted
- Export: gap. Team member ids in `ownerIds` and `createdBy` stay as ids, with no export by team member; owners see the plan, brands and totals on Plan and usage.
- Search: none. A control plane record with no brand content or people, found on Plan and usage.
- Numbers: none. Its allowances and use show on Plan and usage; no agent reads them.

### Organisation change (`organisation_change`)

One row per change to an organisation, written in the same transaction as the change: organisation.created, plan.changed, brand.joined, brand.left, organisation.renamed and owners.changed, with the values before and after and who made it. A brand being stopped, started again or deleted is here too (brand.stopped, brand.started and brand.deleted, by id). Append only: a row is only ever added and never deleted, with no time to live, and nothing in it changes but the names on its organisation.renamed rows, which are taken off when the organisation goes. Its id is `<organisationId>_<tenantId, or org>_<time>_<kind>_<8 random characters>`, but for brand.deleted, whose id is worked out from the brand's, so it is there once and that brand id is never used again. Piece O may fold it into the settings history, or the event envelope may carry it later.

- Status: built
- Home: the control plane
- Personal: the brand's own team
- Stores:
  - `organisation_changes`, control plane Firestore, in `src/lib/tenant/organisations.ts`. Append only, written only through this file; `actor` is a Firebase user id or an operator label (`script:<label>`, `backfill:<label>`, seed or selfhost), and an owners.changed row lists owners' user ids in `from` and `to`. Kept when its brand is deleted. Who stopped it, started it and deleted it, by id. It is also why its id is never given to another brand.
- Links: `organisation` through organisationId; `brand` through tenantId, on a row about one brand; `member` through actor when it is a user id, and the owners an owners.changed row lists (many)
- Erase:
  - `eraseOrganisationTraces` in `src/lib/tenant/brandDeletion.ts`, on removing the record (the organisation goes with its last brand: the names on its organisation.renamed rows go, and the rows stay)
  - Gap: no path removes or rewrites a member's user id in `actor`, or in the `from` and `to` of an owners.changed row; ADR-0009 has an operator rewrite `actor` to "erased" by hand until piece O brings an erase path, which leaves `from` and `to`, including on the row that removing the owner writes
- Export: gap. Team member ids in `actor`, `from` and `to` stay as ids, with no export by team member.
- Search: none. A control plane change log with no brand content or people.
- Numbers: none. No numbers an agent reads.

### Sign-up link (`signup_link`)

A link the people who run this copy send to a founder, who makes a brand of their own with it (SIGNUP_LINKS_ENABLED). It holds the name they gave it, how many places it has and how many are used, the day it ends, who made it and who ended it before that day. Its key is the second half of its address and is kept, so the link can be copied again; the app logs its id alone. It is never deleted. Beside it, one record for each founder's account says which brand it made, so an account makes one brand and gets back into that one alone; it goes when the brand is deleted. Not a kind of site key or invite, which let a brand's own audience in.

- Status: built
- Home: the control plane
- Personal: the brand's own team
- Stores:
  - `signup_links`, control plane Firestore, in `src/lib/tenant/signupLinks.ts`. One document a link, with a random id; read by id, and newest first for the list; `createdBy` and `endedBy` are Firebase user ids; residency gap: whoever opens a link has no brand yet, so no region either: the records sit in the control plane, in the United States. Not any brand's. It belongs to this copy of YouGrow, not to any brand.
  - `signup_places`, control plane Firestore, in `src/lib/tenant/signupLinks.ts`. One document an account that made a brand with a link, with its Firebase user id as the document's: the brand's id and when; read by id at the sign-in door, and newest first for the list; residency gap: read before anyone is let into a brand, so it sits in the control plane, in the United States. Goes with its brand.
- Links: `brand` through signup_places.tenantId, the brand an account made (many); `member` through createdBy and endedBy, and the id of each place, as user ids (many)
- Erase:
  - `deleteBrand` in `src/lib/brands/delete.ts`, on removing the record (the place goes with the brand it was used for; the link keeps only how many are used)
  - Gap: no path takes the user id of whoever made or ended a link off it
- Export: gap. Team member ids in `createdBy` and `endedBy` stay as ids, with no export by team member.
- Search: none. A control plane record with no brand content.
- Numbers: none. No numbers an agent reads.

### Work key (`work_key`)

A person's key for their coding agent (Claude Code, Cursor, Antigravity or another MCP app) or a script, made on Work keys after a fresh sign in (K's Work slice, WORK_KEYS_ENABLED), or from Build in Antigravity on an idea's Page & widget tab (website builder slice 4, SITES_EDITOR_DOOR_ENABLED). It acts as its person from the brand they made it in, with the Work view they have there, read live on every call: it holds no organisation, so a brand move changes no key. It opens Work, the Sites tools for that one brand (SITES_MCP_ENABLED), or both, as ticked; one made for an app builder's AI (Base44's or Lovable's) opens Sites and Products, the tools for the apps that brand built there, and never Work; a key made before that holds no list and opens Work only. Read only, or Read and write back (only suggests and records; on Free it reads only), for 30, 90 or 365 days. It keeps a name, the app, what it opens, the access, the SHA-256 of its secret with the secret's last 4 characters (never the key), when it was made, used last and with which tool, its day caps' counters, and who revoked it, when and why. Revoking clears the hash first; the record is kept for audit, with no time to live. A record may instead be a connection an app made by signing in (Sign in with YouGrow, MCP_SIGN_IN_ENABLED): one app, person and brand, with the app's id, its checked host and where it sends its person back, a random hash that no key matches, and its tokens in oauth_tokens, kept only as SHA-256 fingerprints; Disconnect revokes it and deletes its tokens.

- Status: built
- Home: the brand's region
- Personal: the brand's own team
- Stores:
  - `work_keys`, control plane Firestore, in `src/lib/tenant/workKeys.ts`. One document a key, read by id, by equality on userId or brandId, and by brandId in a list of 30; a hash and the secret's last 4 characters, never the key, an address or an IP. Goes with its brand.
  - `oauth_clients`, control plane Firestore, in `src/lib/tenant/oauthClients.ts`. An app that registered itself to sign in, or an app's own page as read (Sign in with YouGrow, MCP_SIGN_IN_ENABLED): its id, name, return addresses and checked host, keyed by the SHA-256 of its id, read by id; no secret and no brand data; removed by a time to live on ttlAt a day after it was made, 30 days after it was read, or a year after its last use. Not any brand's. It belongs to this copy of YouGrow, not to any brand.
  - `oauth_codes`, control plane Firestore, in `src/lib/tenant/oauthCodes.ts`. An Allow page waiting for its click, then the one time code it gives: the app, its return address, the PKCE challenge, the server, the app's state, the person's user id and the connection, keyed by the SHA-256 of the secret, never the secret; taken once, and removed by a time to live on ttlAt 10 minutes after it was made. Not any brand's. It is part of a person signing in, and is gone within a day.
  - `oauth_tokens`, control plane Firestore, in `src/lib/tenant/oauthTokens.ts`. A token a connection holds: its kind, the connection's id, the app, the server and when it expires, keyed by the SHA-256 of the token, never the token; read by id and by equality on grantId; deleted when its connection ends, and removed by a time to live on ttlAt at its expiry. Goes with its brand.
- Links: `brand` through brandId, the brand it was made in, whose view it uses; `member` through userId, its person, and revokedBy, as user ids (many)
- Erase:
  - `revokeWorkKey` in `src/lib/tenant/workKeys.ts`, on the team member themselves (its person, its brand's admins or the organisation's owners revoke it: the hash is cleared and the record kept)
  - `deleteOAuthTokensOfGrant` in `src/lib/tenant/oauthTokens.ts`, on the team member themselves (Disconnect on a connection, or a refresh token used again after the race window, deletes every token it holds; a code used again by its app, or the app handing back its refresh token, deletes that server's)
  - `eraseBrandKeys` in `src/lib/tenant/brandDeletion.ts`, on removing the record (the brand it was made in is deleted: the key goes, with every token it holds)
  - `takeOAuthCode` in `src/lib/tenant/oauthCodes.ts`, on retention (a waiting Allow or a code is taken once, and removed by the TTL on ttlAt 10 minutes after it was made)
  - `saveOAuthTokens` in `src/lib/tenant/oauthTokens.ts`, on retention (a token is removed by the TTL on ttlAt at its expiry: an hour for a token to call with, 30 days for a refresh token)
  - `createRegisteredClient` in `src/lib/tenant/oauthClients.ts`, on retention (an app nobody signed in with goes by the TTL on ttlAt a day after it registered, an app's own page 30 days after it was read)
  - Gap: a revoked key's record is kept for as long as its brand; a key works only while its brand is open
  - Gap: the person's user id and revokedBy stay as ids after they leave the team; a leaver's key works until someone revokes it or it expires
- Export: none. A secret's fingerprint, never exported; its person and the people who may revoke it see it on Work keys.
- Search: none. A key, never searched.
- Numbers: none. No numbers an agent reads.

### Social account link (`social_connection`)

Which brand a connected social account's engagement goes to: one brand per account.

- Status: built
- Home: the control plane
- Personal: the brand's own team
- Stores:
  - `social_subscriptions`, control plane Firestore, in `src/lib/tenant/control.ts`. The account's id and handle, no tokens. Goes with its brand.
- Links: `brand` through tenantId
- Erase:
  - `deleteSocialSubscription` in `src/lib/tenant/control.ts`, on removing the record (when the account is disconnected)
- Export: none. The brand's own account, shown on Connections.
- Search: none. A routing record.
- Numbers: none. No numbers an agent reads.

### Domain grant (`domain_grant`)

The record of each domain a brand was allowed or refused, with how and by whom.

- Status: built
- Home: the control plane
- Personal: the brand's own team
- Stores:
  - `domain_grants`, control plane Firestore, in `src/lib/tenant/control.ts`. The acting member's user id, never an address. Kept when its brand is deleted. Which brand had each domain and address, and who added it, by id. It is why the next one to ask for it has to prove it.
- Links: `brand` through tenantId
- Erase: none. Kept on purpose as the audit trail of who allowed a domain.
- Export: none. An audit trail.
- Search: none. An audit trail.
- Numbers: none. No numbers an agent reads.

### Audit record (`audit_record`)

What was deleted, by whom and how much, written before and after a destructive action, also to a bucket that cannot be changed.

- Status: built
- Home: the control plane
- Personal: the brand's own team
- Stores:
  - `audit_events`, control plane Firestore, in `src/lib/tenant/audit.ts`. Counts, never the erased data. An idea archived, restored or deleted also has its name there, with the email address and role of whoever did it and the reason they gave; a deleted brand's and an erased field's name nobody but by an id or an operator's label. Kept when its brand is deleted. The record of what was deleted, when, how much of it and by whom. For an idea somebody archived, restored or deleted before now it also holds the idea's name, that person's email address and role, and the reason they gave.
  - `audit objects`, write once audit bucket, in `src/lib/tenant/auditSink.ts`. AUDIT_LOG_BUCKET, with a locked retention policy. Kept when its brand is deleted. The same record, in the bucket nobody can change until its lock runs out.
- Links: `brand` through tenantId
- Erase: none. Kept on purpose: the trail that proves what was deleted.
- Export: none. An audit trail.
- Search: none. An audit trail.
- Numbers: none. No numbers an agent reads.

### Rate limit counter (`rate_limit`)

Short lived counters that keep each brand and caller within its limits, keyed by a hash.

- Status: built
- Home: the control plane
- Personal: no
- Stores:
  - `rate_limits`, control plane Firestore, in `src/lib/tenant/rateLimit.ts`. A time to live policy removes each counter after two hours. Not any brand's. Counters that name nobody, gone within two hours.
- Erase: none. Hashed keys, removed after two hours.
- Export: none. Hashed keys with no person.
- Search: none. Counters.
- Numbers: none. No numbers an agent reads.

### Email code (`email_code`)

The 6-digit code emailed to confirm a password account's address: one per account, kept as a hash with its count of tries for 10 minutes. Once an address is locked out of codes, a link emailed in its place, kept as a hash for 30 minutes.

- Status: built
- Home: the control plane
- Personal: the brand's own team
- Stores:
  - `email_codes`, control plane Firestore, in `src/lib/tenant/emailCodes.ts`. Keyed by the account's Firebase user id; the code's SHA-256 and its tries, never the code or the address; deleted when used, on the fifth wrong try or when found expired, and removed by a time to live on ttl. Not any brand's. It is part of a person signing in, and is gone within a day.
  - `email_code_guards`, control plane Firestore, in `src/lib/tenant/emailCodes.ts`. Keyed by the SHA-256 of the address, never the address; the times of its sends in the last hour and its wrong tries in the last day, across codes and accounts; removed by a time to live on ttl a day after the last. Not any brand's. It is part of a person signing in, and is gone within a day.
  - `email_confirm_links`, control plane Firestore, in `src/lib/tenant/emailCodes.ts`. Keyed by the account's Firebase user id; the SHA-256 of the emailed link sent in place of a code once the address is locked, never the link or the address; deleted when used or found expired, and removed by a time to live on ttl after 30 minutes. Not any brand's. It is part of a person signing in, and is gone within a day.
- Erase: none. Hashes with no address, removed by a time to live after 10 minutes (30 for a link), or a day for the per address counts.
- Export: none. Hashes with no address.
- Search: none. Codes.
- Numbers: none. No numbers an agent reads.

### Email job (`email_job`)

The queue behind every email: a send, a step, a contact erase, a sync or a person repoint (a product user's rows following them to another person) waiting to run, with retries.

- Status: built
- Home: the brand's region
- Personal: yes, the brand's people
- Stores:
  - `email_jobs`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. A job's payload can name a person; a person_repoint job holds a product user id and goes when it is done. Goes with its brand.
- Links: `idea` through campaignId
- Erase:
  - `deleteLaunch` in `src/lib/tenant/launchDeletion.ts`, on deleting a launch
  - Gap: a person's erase leaves their queued jobs; a queued send for a deleted sign-up drops when it runs
- Export: gap. Queued jobs are not in a person's export; what they sent is in email sends.
- Search: none. People's words wait for the data processing agreement to cover a new store of personal data.
- Numbers: none. No numbers an agent reads.

### Brand search index (`search_index`)

The brand's own index of what it wrote, by words and meaning, in its region's search database. With SEARCH_FAMILY_INDEX_ENABLED it also keeps the brand map family for every brand, each with its status (subjects and situations decided or proposed, kept notes, questions asked or answered, competitor articles), for the readers that match by meaning; people's search shows no proposal or answered question (ADR-0025).

- Status: built
- Home: the brand's region
- Personal: no
- Stores:
  - `search_docs` at `brands/{tenantId}/search_docs`, the brand's regional search database, in `src/lib/tenant/searchIndex.ts`. Goes with its brand.
  - `search_sources` at `brands/{tenantId}/search_sources`, the brand's regional search database, in `src/lib/tenant/searchIndex.ts`. Goes with its brand.
- Erase:
  - `removeFromIndex` in `src/lib/search/indexer.ts`, on removing the record (when its record is removed; forced, whatever SEARCH_INDEX_ENABLED says, when a connection's collected searches are erased)
  - `sweepBrand` in `src/lib/search/sweep.ts`, on removing the record (the scheduled check drops records that are gone)
  - `removeFamily` in `src/lib/search/familyIndex.ts`, on removing the record (at once and forced, whatever SEARCH_INDEX_ENABLED says, when a subject, situation, note or competitor's articles are removed)
- Export: none. Copies of the brand's own writing.
- Search: none. It is the index.
- Numbers: none. No numbers an agent reads.
- Made by: `search_index` (see Learning)

### Mailchimp audience (`mailchimp_audience`)

A copy of a launch's sign-ups in the brand's own Mailchimp audience, when the brand connects one, tagged with the launch (`waitlist-<launch>`) and, once they reach its weekly step, its weekly list (`weekly-<launch>`). The brand's newsletter Settings read only the weekly tags' sizes, never who is on them. Before each issue of the brand's newsletter, everyone on its ticked weekly lists is gathered under one tag (`newsletter-<brand>`), so each person gets one copy.

- Status: built
- Home: the brand's region
- Personal: yes, the brand's people
- Stores:
  - `audience members`, an outside provider, in `src/lib/mailchimp/sync.ts`. Held by Mailchimp; residency gap: Mailchimp keeps it where Mailchimp runs. Kept when its brand is deleted. The people in its Mailchimp audience. What to take out there by hand is listed at the end.
- Links: `signup` through the address
- Erase:
  - `removeSignupFromAudience` in `src/lib/mailchimp/sync.ts`, on a person's erase or export (the contact erase job calls it)
- Export: gap. A person's export does not include what Mailchimp holds.
- Search: none. People's words wait for the data processing agreement to cover a new store of personal data.
- Numbers: `listPeople`, `newsletterReach`, through `get_newsletter`

### Mandrill message log (`mandrill_message`)

Mandrill's own record of each email it sent for the brand, with the address and short metadata.

- Status: built
- Home: the brand's region
- Personal: yes, the brand's people
- Stores:
  - `messages`, an outside provider, in `src/lib/email/index.ts`. Held by Mandrill; residency gap: Mandrill keeps it where Mandrill runs. Kept when its brand is deleted. Your email provider's own log of the emails it sent, kept for as long as the provider keeps them.
- Links: `email_send` through mandrillMessageId
- Erase: gap. No erase reaches Mandrill's message log; it keeps it for its own retention period.
- Export: gap. A person's export does not include Mandrill's message log.
- Search: none. People's words wait for the data processing agreement to cover a new store of personal data.
- Numbers: none. Its events arrive as email events.

### Subscription (`subscription`)

The organisation's paid plan with YouGrow, from checkout, trial and renewals. Card details stay with the payment provider.

- Status: planned, in H
- Home: the control plane
- Personal: no
- Links: `organisation` through organisationId
- Erase: none. Planned: piece H decides it with the store.
- Export: none. Planned: piece H decides it with the store.
- Search: none. Billing records are not searched.
- Numbers: none. Planned: piece H decides it with the store.

### Settings version (`settings_version`)

Every change to how a brand works, with who, what and why: the items that changed and the whole setting after it. A restore makes a new version on top, and a version is never changed, pruned or deleted. Kept per brand in its region, with no organisation id: piece O reads an organisation's history through its brands. Piece B's People and Company field lists are the first settings it records. What people agree to (`consent:wording`, piece F3, CONSENT_WORDING_ENABLED) has no home document: its newest version is the setting, each save changes one statement, and a sign-up's proof names the version (its rev) whose words it saw.

- Status: built
- Home: the brand's region
- Personal: the brand's own team
- Stores:
  - `settings_versions`, the brand's regional Firestore, in `src/lib/tenant/repository.ts`. Written only through `src/lib/tenant/settingsLog.ts`, in one transaction with its setting; ids are `ss_<hash of brand and subject>_r<rev>`; `by` holds ids only, never a name or an address. Goes with its brand.
- Links: `member` through by.id, when a team member saved it; `consent_record` through a consent:wording version's rev, named by textVersion and formVersion (piece F3) (many)
- Erase: gap. No path removes a team member's user id in `by` when they leave the team; it stays an id and shows as Former team member.
- Export: gap. Team member ids in `by` stay as ids, with no export by team member.
- Search: none. Found on a setting's history.
- Numbers: none. No numbers an agent reads.

### Team (`team`)

Roles beyond admin and member, and which objects, fields and lists each role may see.

- Status: planned, in M
- Home: the control plane
- Personal: the brand's own team
- Links: `member` through role (many)
- Erase: none. Planned: piece M decides it with the store.
- Export: none. Planned: piece M decides it with the store.
- Search: none. Found on the Team screen.
- Numbers: none. Planned: piece M decides it with the store.

### SSO identity (`sso_identity`)

How a team member signs in through their company's identity provider.

- Status: planned, in M
- Home: the control plane
- Personal: the brand's own team
- Links: `member` through the user id
- Erase: none. Planned: piece M decides it with the store.
- Export: none. Planned: piece M decides it with the store.
- Search: none. Never searched.
- Numbers: none. Planned: piece M decides it with the store.

### API key (`api_key`)

A key for the records API or the brand's MCP server, one per brand, read only unless a team member allows more (wave 4). A Work key (`work_key`) is a person's and reaches only the Work they see; this one will be the brand's and reach its records. They share the gate's shape and the MCP engine in `src/lib/connectors/mcp/`, not the record, and this key adds its own token prefix.

- Status: planned, in K
- Home: the brand's region
- Personal: no
- Links: `brand` through tenantId
- Erase: none. Planned: piece K decides it with the store.
- Export: none. A secret, never exported.
- Search: none. A secret, never searched.
- Numbers: none. Planned: piece K decides it with the store.

## Gaps

What the registry records as missing, by type. Each is a known gap, not a promise.

- Test sign-up (`test_signup`):
  - Erase: a person's erase doesn't reach a test sign-up: it is gone a day after it was made, through the time to live on test_signups.ttlAt once infra/lifecycle/setup.sh's ttl step has run on each regional database, and reads treat it as gone after a day even before that
  - Export: a test sign-up is never exported: it lasts a day and is never a real sign-up
- Page from an editor (`built_page`):
  - Erase: the user id of who saved a draft or published a version stays until a newer one takes its place or the idea is deleted; no screen shows it
- Page report (`page_report`):
  - Erase: the one report a page was taken down for stays after its idea is deleted, as long as the take down does: the page is restored from it, and then it goes too
- Page take down (`page_takedown`):
  - Erase: it stays when its idea is deleted, or the brand could bring the page back by making the idea again
- Sign-up (`signup`):
  - Numbers: people counts per launch and product reach Vizzy through get_counts with no meanings (`src/lib/audience/agentCounts.ts`)
- Email send (`email_send`):
  - Erase: deleting a launch removes its sign-ups but leaves their rows here
  - Erase: while AUDIENCE_ONE_VIEW_ENABLED is off a person's erase keeps their product users, so a product user's rows keep that person's personId until the product user is erased (src/lib/crm/eraseWorker.ts step 2)
- Email event (`email_event`):
  - Erase: deleting a launch removes its sign-ups but leaves their rows here
  - Erase: while AUDIENCE_ONE_VIEW_ENABLED is off a person's erase keeps their product users, so a product user's rows keep that person's personId until the product user is erased (src/lib/crm/eraseWorker.ts step 2)
- Product event count (`product_event_day`):
  - Numbers: product event counts have no meanings yet (semantic layer)
- Social engagement (`social_event`):
  - Erase: a person's erase does not reach social engagement rows (`social_events`)
  - Export: a person's export does not include social engagement rows (`social_events`)
- Publisher (`publisher`):
  - Numbers: posts per publisher and per subject reach Vizzy through get_publishers with no meanings yet (semantic layer)
- Press signals (`press_signals`):
  - Numbers: the counts behind each suggestion reach Vizzy as words through get_publishers, with no meanings yet (semantic layer)
- Product (`product`):
  - Numbers: people counts per launch and product reach Vizzy through get_counts with no meanings (`src/lib/audience/agentCounts.ts`)
- Catalog (`catalog`):
  - Erase: no path removes a team member's user id in `savedBy` when they leave the team; it stays an id and shows as Former team member
  - Export: team member ids in `savedBy` stay as ids, with no export by team member
- What's new draft (`whats_new_draft`):
  - Erase: no path removes a team member's user id from a draft when they leave the team; a product keeps only its newest 26 drafts, so it goes with them
  - Export: team member ids on a draft stay as ids, with no export by team member
- Product user (`product_user`):
  - Numbers: people counts per launch and product reach Vizzy through get_counts with no meanings (`src/lib/audience/agentCounts.ts`)
- Product event (`product_event`):
  - Erase: while AUDIENCE_ONE_VIEW_ENABLED is off a person's erase keeps their product users, so a product user's rows keep that person's personId until the product user is erased (src/lib/crm/eraseWorker.ts step 2)
  - Numbers: product event counts have no meanings yet (semantic layer)
- Product webhook (`product_webhook`):
  - Erase: a product user's erase leaves webhooks still waiting to go; each expires after its retries
  - Export: not in a person's export: a webhook only carries a change on its way to the product
- Person (`person`):
  - Erase: a record that only came from products is kept when it holds field values its person can't take: its product was revoked, or, after a new address or a join to an address, the new record had its own value for that field or no room for it, or moving them failed on every one of the job's tries; it stays out of Everyone until the team erases it or the product user's erase takes it
  - Erase: a person left behind on an address change while ONTOLOGY_PERSON_IDS_ENABLED was off has no move for the product user's erase to find; fields need that switch, so values are only left behind while it is on
  - Numbers: people counts per launch and product reach Vizzy through get_counts with no meanings (`src/lib/audience/agentCounts.ts`)
- Company (`company`):
  - Erase: erasing one person keeps their company's field values while others still work there
  - Export: a person's export leaves out their company's own field values
- Engaged social profile (`social_profile`):
  - Erase: a person's erase does not reach engaged social profiles (`social_engaged`)
  - Export: a person's export does not include engaged social profiles (`social_engaged`)
- Journey enrolment (`enrolment`):
  - Erase: while AUDIENCE_ONE_VIEW_ENABLED is off a person's erase keeps their product users, so a product user's rows keep that person's personId until the product user is erased (src/lib/crm/eraseWorker.ts step 2)
- Person plan (`person_plan`):
  - Erase: while AUDIENCE_ONE_VIEW_ENABLED is off a person's erase keeps their product users, so a product user's rows keep that person's personId until the product user is erased (src/lib/crm/eraseWorker.ts step 2)
- Person message (`person_message`):
  - Erase: a message keeps the team member's user id (`by`), and a team member's erase leaves it there until the person's erase
  - Erase: a message on a record left behind that is still someone in People (in Everyone) stays with that record, as its list entries do, rather than moving to the person they are now, and goes with that record's erase
  - Erase: Vizzy's reads of the person are kept in that Vizzy chat's history, which goes VIZZY_CHAT_DAYS days on (180 by default) like any chat, not with the person's erase
- Event history (`ontology_event`):
  - Erase: team member ids in actor, requestedBy, decidedBy, actedBy and undoneBy stay as ids after the member leaves and show as Former team member, as settings history does
  - Erase: rows about a product-only person whose address changed while ONTOLOGY_PERSON_IDS_ENABLED was off stay under the old person; consumer switches require that switch so this cannot happen
  - Erase: an open pasted list holds the rows still to add with no person id, so a person's erase can't find it; its rows clear when an admin adds or dismisses it, or when it expires after 7 days
  - Export: an open new person suggestion for someone not yet in People has no export path; erase finds it by personId once they are added, and its details clear on confirm, dismiss or expiry within 7 days
  - Export: team member ids stay as ids, with no export by team member
  - Export: an open pasted list has no export path; its rows clear when an admin adds or dismisses it, or within 7 days
- Knowledge (`knowledge`):
  - Erase: deleting a launch leaves its knowledge under `campaigns/{campaignId}`
- Programme (`workspace`):
  - Erase: deleting a programme leaves its plans, clippings and templates in their subcollections
- Content (`content_plan`):
  - Erase: the user id of who approved a press release, or said a quote was agreed, stays until the release is changed or deleted; it stays an id, and no screen shows whose
  - Erase: a name somebody typed in a press release's news stays on its workflow until the release is written again from news without it, and one in what they asked Vizzy for until the workflow is deleted
- What posts and image votes taught (`post_learning`):
  - Erase: no path removes a team member's user id in `by` on a version row when they leave the team; it stays an id
  - Export: team member ids in `by` stay as ids, with no export by team member
- Author (`brand_author`):
  - Erase: no path removes an author when the person leaves the team
- Your figure (`brand_figure`):
  - Erase: a withdrawn figure is kept, so an article that states it can be flagged, and no path removes a team member's user id in `approvedBy` or `withdrawnBy` when they leave the team; it stays an id and shows as Former team member
  - Export: team member ids in `approvedBy` and `withdrawnBy` stay as ids, with no export by team member
- What we've seen note (`brand_note`):
  - Erase: a person's erase does not find notes that name them: notes are free text
  - Export: a person's export does not include notes that name them
- Learning lane bookkeeping (`loop_lane`):
  - Erase: the retro document's setBy stays as an id after the member leaves, until an operator picks the home again; a run that finds the setter no longer an owner or an operator clears the home
  - Export: the retro document's one team member id stays as an id, with no export by team member; the people who run the copy read it on Settings › Loops
- Counts across brands (`fleet_cell`):
  - Numbers: read in words by the people who run the copy, through the weekly retro, with counts under 10 organisations left in the Loops section. get_retro gives Vizzy the retro without these counts, in the brand it writes into; a Work key never reads it. A brand's agent otherwise works through brand-locked tools and never reads across brands, and Work's Used counts are to reach get_work
- AI original (`ai_original`):
  - Erase: the name and role of somebody a press release quoted stay in the AI's copy and the last 3 approved ones until the workflow is deleted
- AI draft (`ai_draft`):
  - Erase: a product journey is archived, never deleted, so its draft stays as the journey does
  - Erase: a suggested angle is kept before any plan exists, so it goes only with the brand, except one Create made a plan from while PICKS_KEPT_ENABLED was on, which goes with that plan
- Vizzy chat (`vizzy_chat`):
  - Erase: while VIZZY_CHAT_EXPIRY_ENABLED is off, a member's chats with Vizzy stay until Google deletes each, 365 days after it starts
  - Erase: no path deletes a member's chats with Vizzy sooner, when they leave the team or ask
  - Export: no path exports a member's chats with Vizzy
- Conversation with Vizzy (`onboarding_conversation`):
  - Erase: the member's user id in `by` stays after they leave the team; no path removes it
  - Erase: a person's erase does not find a conversation that names them: it is free text
  - Export: a person's export does not include a conversation that names them
- Business fact (`business_fact`):
  - Erase: a person's erase does not find a fact that names them: it is free text
- Raise document (`raise_doc`):
  - Erase: a team member's erase does not find a team slide that names them: it is free text
  - Erase: the data room (kind room) has no delete or export of its own: an admin clears each item and the story's words, and a team member's erase leaves their user id in an item's or the story's `by`
  - Erase: an investor's room link goes with their erase (processContactEraseJob), and an admin switches one off on their page; the room itself goes only with its brand
- Room question (`room_question`):
  - Erase: the time to live on room_questions.ttlAt is in infra/lifecycle/setup.sh's ttl step, but each regional database needs that step run: until it is, questions stay until a person's erase
  - Erase: the team's answer, Right or Wrong and Not now keep the team member's user id (`by`), and a team member's erase leaves it there until the question goes
  - Erase: Answer it puts the question into the brand's FAQ (raise_doc) only in words the team member confirms, offered without the person's names, firm, email, link or phone number; those words stay after the person's erase as the brand's own. A question that tried to give orders never goes in, and Vizzy's draft stays on the question until a person sends it
  - Erase: Vizzy's get_room_questions results are kept in that Vizzy chat's history, which goes VIZZY_CHAT_DAYS days on (180 by default) like any chat, not with the person's erase
- Investor update (`raise_update`):
  - Erase: a sent update is kept, as what its readers were told
- Your next action (`next_action_card`):
  - Erase: a person's erase does not find a reason that names them: it is free text
- Brand (`brand`):
  - Erase: nobody can delete their own brand themselves: they ask whoever runs their copy
- Member (`member`):
  - Erase: no path removes a member or their data when they leave the team
- Organisation (`organisation`):
  - Erase: leaving a brand's team does not take a member's user id out of `ownerIds`; it stays until an operator removes it
  - Erase: `createdBy` keeps the user id of the member who made it (the brand's creator, or whoever took up an empty one again), with no path to clear it
  - Erase: one a move leaves empty is kept, with the user ids it holds, until the brand it was made for is deleted
  - Export: team member ids in `ownerIds` and `createdBy` stay as ids, with no export by team member; owners see the plan, brands and totals on Plan and usage
- Organisation change (`organisation_change`):
  - Erase: no path removes or rewrites a member's user id in `actor`, or in the `from` and `to` of an owners.changed row; ADR-0009 has an operator rewrite `actor` to "erased" by hand until piece O brings an erase path, which leaves `from` and `to`, including on the row that removing the owner writes
  - Export: team member ids in `actor`, `from` and `to` stay as ids, with no export by team member
- Sign-up link (`signup_link`):
  - Erase: no path takes the user id of whoever made or ended a link off it
  - Export: team member ids in `createdBy` and `endedBy` stay as ids, with no export by team member
- Work task (`work_task`):
  - Erase: member ids in origin, setBy and recent stay as ids after the member leaves, and show as Former team member, as settings history does
  - Export: team member ids in origin, setBy and recent stay as ids, with no export by team member; the team reads its tasks on Work
  - Numbers: the count a measure's check keeps has no meaning of its own yet, so an agent reads it only as the check's sentence
- Work log (`work_log`):
  - Erase: member ids in source, in a decision's chosen.by and in a weekly retro entry's lines stay as ids after the member leaves, as settings history does
  - Export: team member ids in source, chosen.by and a retro entry's lines stay as ids, with no export by team member; the team reads its log on Work
- Work plan version (`work_plan`):
  - Erase: member ids in by and removed.by stay as ids after the member leaves, as Work's log does
  - Export: team member ids in by and removed.by stay as ids, with no export by team member; the team reads its plans on the task
- Work key (`work_key`):
  - Erase: a revoked key's record is kept for as long as its brand; a key works only while its brand is open
  - Erase: the person's user id and revokedBy stay as ids after they leave the team; a leaver's key works until someone revokes it or it expires
- Coding session (`work_session`):
  - Erase: the person's user id stays as an id after they leave the team; their sessions show as with a former team member's key
  - Erase: a summary or note can hold a name or other personal detail an agent read; only removing its text, or the session, takes it out
  - Erase: a transcript holds what the agent saw: the scans remove the secrets and contact details they recognise, but names, postal addresses and secrets of new shapes can stay until Remove or the 180 day rule takes it
  - Erase: a brand move leaves transcript parts where they are; their names hold no organisation
  - Export: team member ids stay as ids, with no export by team member; the team reads a session on its task
- How a repo ships (`work_ship_path`):
  - Erase: a deleted task's id and steps stay until 20 newer tasks take its place, as do a brand's that moved to another organisation
  - Numbers: the counts and waits on a path have no meanings of their own yet: people and agents read them as the path's own sentences
- Rule for coding agents (`work_rule`):
  - Erase: a rule is kept for as long as its brand: a dropped one keeps its words so it is never suggested again, and the member ids on a rule stay as ids after they leave the team
  - Export: team member ids stay as ids, with no export by team member; the team reads its rules on Work's Log
- Email job (`email_job`):
  - Erase: a person's erase leaves their queued jobs; a queued send for a deleted sign-up drops when it runs
  - Export: queued jobs are not in a person's export; what they sent is in email sends
- Mailchimp audience (`mailchimp_audience`):
  - Export: a person's export does not include what Mailchimp holds
- Mandrill message log (`mandrill_message`):
  - Erase: no erase reaches Mandrill's message log; it keeps it for its own retention period
  - Export: a person's export does not include Mandrill's message log
- Settings version (`settings_version`):
  - Erase: no path removes a team member's user id in `by` when they leave the team; it stays an id and shows as Former team member
  - Export: team member ids in `by` stay as ids, with no export by team member
- Field (`custom_field`):
  - Erase: a field is archived, never deleted, and a team member's user id in createdBy, archivedBy or erasedBy stays an id when they leave
  - Erase: an erased value can still sit in piece C's view rows until C extends the erase, and in Vizzy's chat sessions and the per person Memory Bank where Vizzy read it before
  - Export: team member ids stay as ids, with no export by team member; a person's export names each field of theirs with its label
- Consent record (`consent_record`):
  - Erase: a team member's user id in recordedBy stays an id after they leave and shows as Former team member
  - Numbers: with the check on, get_audience_counts gives each launch's canEmail and the confirms before a send count who gets it, both from the record; no meaning names it yet
- View (`view`):
  - Erase: neither store holds a person's values, so a person's erase has nothing here; a team member's user id stays an id after they leave and shows as Former team member, and their member_views document stays, seen by nobody, as the field lists' user ids do
  - Export: neither store holds a person's values, so a person's export has nothing here; team member ids stay as ids, with no export by team member
- List (`list`):
  - Erase: a list is archived, never deleted, and a team member's user id in createdBy, changedBy, archivedBy or addedBy stays an id when they leave
  - Erase: an archived list field's values stay on its entries until the entry is removed or its record erased; erasing them after 30 days is a later piece
  - Export: team member ids stay as ids, with no export by team member; a company's entries are read by listsForExport but no company export exists yet
- Group (`group`):
  - Erase: planned: piece G erases and exports a person's memberships with them
  - Export: planned: piece G erases and exports a person's memberships with them
- Own object (`own_object`):
  - Erase: planned: piece I erases and exports records that point at a person
  - Export: planned: piece I erases and exports records that point at a person
- Import (`import`):
  - Erase: planned: piece J decides how an import's rows are erased with the person
  - Export: planned: piece J decides how an import's rows are exported with the person
- Data connection (`data_connection`):
  - Erase: a team member's user id in ownerUid and in by stays after they leave the brand, as settings history does
  - Erase: a files connection keeps its signer's Google id and address while it is connected, also after that admin leaves the brand, until an admin disconnects it
  - Erase: a files connection's own id is derived from its brand and the Google account it signed in with, so someone who already knows both (the brand's id and that person's Google id, which Drive shows on any file they share) can recognise whose account it is; the id stays on the record after Disconnect and the purge
- Organisation connection (`organisation_connection`):
  - Erase: an owner's user id in createdBy, signerUid, givenBy and by stays after they stop being an owner, as settings history does
- Agent action (`agent_action`):
  - Erase: team member ids in actor, requestedBy, decidedBy, actedBy and undoneBy stay as ids after the member leaves and show as Former team member, as settings history does
  - Erase: rows about a product-only person whose address changed while ONTOLOGY_PERSON_IDS_ENABLED was off stay under the old person; consumer switches require that switch so this cannot happen
  - Erase: an open pasted list holds the rows still to add with no person id, so a person's erase can't find it; its rows clear when an admin adds or dismisses it, or when it expires after 7 days
  - Export: an open new person suggestion for someone not yet in People has no export path; erase finds it by personId once they are added, and its details clear on confirm, dismiss or expiry within 7 days
  - Export: team member ids stay as ids, with no export by team member
  - Export: an open pasted list has no export path; its rows clear when an admin adds or dismisses it, or within 7 days
- Support conversation (`support_conversation`):
  - Erase: planned: support erases and exports conversations with the person, after the data processing agreement
  - Export: planned: support erases and exports conversations with the person, after the data processing agreement

## Residency gaps

Stores that don't keep to the brand's region.

- Site address: `site_addresses` in `src/lib/tenant/siteAddresses.ts`. A name is public and has to be unique across every brand, so the records sit in the control plane, in the United States.
- Page report: `page_reports` in `src/lib/tenant/pageReports.ts`. Every brand's reports sit in the control plane, in the United States, so the people who run the copy read them in one place.
- Page take down: `page_takedowns` in `src/lib/tenant/pageTakedowns.ts`. Every brand's take downs sit in the control plane, in the United States, since the public address reads them before it knows the brand's region.
- Content: `workspace/{tenantId}/{workspaceId}/{file}` in `src/lib/carousel/files.ts`. One EMAIL_ASSET_BUCKET holds every brand's files, whatever the brand's region.
- Scrapbook clipping: `workspace/{tenantId}/{workspaceId}/{file}` in `src/lib/workspace/assetStore.ts`. One EMAIL_ASSET_BUCKET holds every brand's files, whatever the brand's region.
- What posts and image votes taught: `tenants` in `src/lib/tenant/control.ts`. The brand record is in the control plane, in the United States, whatever the brand's region.
- Generated image: `{tenantId}/{campaignId}/{file}` in `src/lib/agents/imageStore.ts`. One EMAIL_ASSET_BUCKET holds every brand's files, whatever the brand's region.
- Brand kit: `brand/{tenantId}/logos/{file}` in `src/lib/tenant/brandLogo.ts`. One EMAIL_ASSET_BUCKET holds every brand's files, whatever the brand's region.
- Brand kit: `brand/{tenantId}/fonts/{file}` in `src/lib/tenant/brandFontStore.ts`. One EMAIL_ASSET_BUCKET holds every brand's files, whatever the brand's region.
- Brand kit: `brand/{tenantId}/{category}/{file}` in `src/lib/tenant/brandAssetStore.ts`. One EMAIL_ASSET_BUCKET holds every brand's files, whatever the brand's region.
- Brand kit: `brand/{tenantId}/private-screenshots/{file}` in `src/lib/tenant/brandAssetStore.ts`. One EMAIL_ASSET_BUCKET holds every brand's files, whatever the brand's region.
- Brand kit: `brand/{tenantId}/{file}` in `src/lib/tenant/brandAsset.ts`. One EMAIL_ASSET_BUCKET holds every brand's files, whatever the brand's region.
- Brand kit: `tenants` in `src/lib/tenant/control.ts`. The brand record is in the control plane, in the United States, whatever the brand's region.
- Brand skill: `brand/{tenantId}/skills/{skillId}/{file}` in `src/lib/tenant/brandSkillStore.ts`. One EMAIL_ASSET_BUCKET holds every brand's files, whatever the brand's region.
- Learning lane bookkeeping: `loop_lane` in `src/lib/tenant/loopLane.ts`. The control plane is in the United States for every region; the lane holds a brand id and each mark an organisation id that the brand and organisation records there already hold, with cell keys and capped counts for one week, and the `retro` document one organisation and brand id and one team member's user id, with no addresses, no words and no counts.
- Counts across brands: `fleet_cells` in `src/lib/tenant/fleetCells.ts`. The control plane is in the United States for every region; the rows hold counts of organisations and capped counts of outputs, with no brand, organisation or person in them.
- Vizzy editing memory: `edit memories` in `src/lib/agents/memoryBank.ts`. One agent location (ROOT_AGENT_LOCATION) serves every region.
- Vizzy chat: `sessions` in `src/lib/agents/agentRuntime.ts`. One agent location (ROOT_AGENT_LOCATION) serves every region.
- Sign-up link: `signup_links` in `src/lib/tenant/signupLinks.ts`. Whoever opens a link has no brand yet, so no region either: the records sit in the control plane, in the United States.
- Sign-up link: `signup_places` in `src/lib/tenant/signupLinks.ts`. Read before anyone is let into a brand, so it sits in the control plane, in the United States.
- Work task: `work_tasks` in `src/lib/tenant/work.ts`. A whole business task is kept in the region of the brand it was added from, and its owners read it from a session in any of the organisation's brands, so its words reach a server in another region.
- Work log: `work_log` in `src/lib/tenant/work.ts`. Rows about a whole business task are kept beside it, in the region of the brand it was added from, and its owners read them from a session in any of the organisation's brands.
- Work plan version: `work_plans` in `src/lib/tenant/work.ts`. A whole business task's versions are kept beside it, in the region of the brand it was added from, and its owners read them from a session in any of the organisation's brands.
- How a repo ships: `work_ship_paths` in `src/lib/tenant/workShipPaths.ts`. A repo used by whole business tasks is kept beside them, in the region of the brand each was added from, and people read it from a session in any of the organisation's brands that has the repo.
- Mailchimp audience: `audience members` in `src/lib/mailchimp/sync.ts`. Mailchimp keeps it where Mailchimp runs.
- Mandrill message log: `messages` in `src/lib/email/index.ts`. Mandrill keeps it where Mandrill runs.
- Organisation connection: `organisation_connections` in `src/lib/tenant/organisationConnections.ts`. Kept in the region of the brand it was connected from, which may not be the region of every brand it serves: only the sign in (its token, read into server memory) and each part's brand id, region and name cross; collected numbers stay in each brand's region.

## Learning

Generated from `src/lib/loops/registry.ts` (ADR-0017 in `docs/DECISIONS.md`). Every place YouGrow makes a choice for a brand has one line there: each AI purpose, each canvas Vizzy fills, each connector rule, each other rule and each model call with no meter. A new one fails `npm run typecheck` until it has its line (a rule once it is listed in `RULE_DECISIONS`, and a model call with no meter once it is listed in `UNMETERED_CALLS`), and the line gives one of five answers:

- Learns: it learns for each brand through the loops, behind its own switch.
- Fleet only: it is counted for every brand, and changes only through a pull request the owner merges.
- Own: it already learns from people, in that store, where the switches for that learning are on.
- Gap: it should learn and doesn't yet, with a date to look again.
- None: it should never learn, and the line says why.

A call site is a file where a kind is made, counted once for each kind: a meter call that names its purpose, a canvas's module, the file that holds a rule, or the file that calls a model with no meter.

178 kinds: 21 learn, 0 fleet only, 27 own, 44 gap and 86 none.

230 call sites: 24 learn, 0 fleet only, 37 own, 57 gap and 112 none.

Not learning: 169 of 230 call sites, under gap and none lines.

### Where own lines keep what they learned

- `learned`: The Learned list keeps what the team kept, skipped and moved while planning, with their reasons.
- `post_learning`: Post patterns and the best posts, worked out from how the brand's LinkedIn and X posts did, and where turned on the workflow emails and hub pieces a person approved, kept as examples.
- `vizzy_memory`: Memory Bank keeps what Vizzy learned about how each team member edits, per brand and member.
- `brand_map`: The brand map keeps the names, subjects, groups, situations and topics a person dismissed, with its list of dismissed suggestions holding the newest 300.
- `brand_question`: Each question a person dismissed stays on the brand map marked dismissed.
- `article_review`: An article's review keeps the fingerprints of the last 50 changes a person dismissed on it.
- `content_plan`: An article's brief keeps up to 50 notes a person took out of it.
- `broadcast`: Each one off launch email keeps its open and click rates once its report is read.
- `refresh_record`: Each refresh record keeps its clock, what a person decided and the clicks 28 days on.
- `next_action_card`: The card's record keeps the newest 30 outcomes of its steps and each step's newest dismissal of the last 30 days, with the reason a person gave for it.
- `brand_strategy`: The brand strategy keeps the newest 50 names a person marked Not a competitor, and the monthly suggestions a person put off with Not now with their reasons, beside the stars, ticks, groups and edits people made.
- `lifecycle_journey`: A launch's journey on the lifecycle engine keeps each email test winner a person picked, with when and the versions it was picked from.
- `agent_action`: The record of what an agent suggested keeps each weekly retro card with whether the team added it, dismissed it or let it expire, and the reason a person gave.
- `press_signals`: Press signals keep the newest 50 sites a person dismissed from Suggested publishers, with when.
- `work_ship_path`: How a repo ships keeps the steps its last 20 delivered tasks took, when, and whether a person or an agent took each, with the path worked out from them.
- `work_rule`: The rules for coding agents keep what a team kept, changed and dropped, and how often people still say a kept one in their recorded chats.

### Learns

- `blog_write` (AI purpose, Writing blog articles), behind `BLOG_EDITS_LEARNING_ENABLED`: learns from edits in `article`, checked by `editShare` and guarded by `unusedShare`.
  - `src/lib/content/create/generateNode.ts`
- `content_angle` (AI purpose, Suggesting angles), behind `ANGLE_LEARNING_ENABLED`: learns from edits in `content_angle`, checked by `editShare` and guarded by `unusedShare`.
  - `src/lib/content/create/suggestAngle.ts`
- `lifecycle_lines` (AI purpose, AI lines in emails), behind `LIFECYCLE_PICKS_LEARNING_ENABLED`: learns by counting what people pick. Once your team swapped or skipped 8 of the last 10 AI lines it decided for a journey email, Review asks an admin whether that email should have one, and no line is ever read.
  - `src/lib/lifecycle/prepare.ts`
- `vizzy_chat` (AI purpose, Vizzy chat), behind `WORK_DRAFT_LEARNING_ENABLED`: learns from edits in `work_task`, `work_log`, checked by `editShare` and guarded by `unusedShare`. Behind `WORK_DECISION_LEARNING_ENABLED`, it learns in `work_decision` too, checked the same way.
  - `src/app/api/admin/agent/chat/route.ts`
- `raise_intro` (AI purpose, Writing intros), behind `RAISE_INTRO_LEARNING_ENABLED`: learns from edits in `intro.email`, `intro.linkedin`, checked by `editShare` and guarded by `unusedShare`.
  - `src/lib/raise/said/intro.ts`
- `whats_new` (AI purpose, What's new drafts), behind `WHATS_NEW_LEARNING_ENABLED`: learns from edits in `whats_new.line`, checked by `editShare` and guarded by `unusedShare`.
  - `src/lib/whatsNew/draft.ts`
- `blog_hero` (AI purpose, Blog hero images), behind `IMAGE_STYLE_VERSIONS_ENABLED`: learns from votes in `image_style.illustration`, `image_style.editorial_photo`, `image_style.soft_3d`, `image_style.paper_collage`, `image_style.natural_photo`, `image_style.product_still_life`, `image_style.brand_character`, `image_style.brand`, checked by `likedShare` and guarded by `remadeShare`.
  - `src/lib/content/blog/hero.ts`
  - `src/lib/loops/remake.ts`
- `post_image` (AI purpose, Post images), behind `IMAGE_STYLE_VERSIONS_ENABLED`: learns from votes in `image_style.illustration`, `image_style.editorial_photo`, `image_style.soft_3d`, `image_style.paper_collage`, `image_style.natural_photo`, `image_style.product_still_life`, `image_style.brand_character`, `image_style.brand`, checked by `likedShare` and guarded by `remadeShare`.
  - `src/app/api/admin/workspace/[workspaceId]/content-plans/[planId]/nodes/[nodeId]/post-image/route.ts`
  - `src/lib/loops/remake.ts`
- `email_block_image` (AI purpose, Email images), behind `IMAGE_STYLE_VERSIONS_ENABLED`: learns from votes in `image_style.illustration`, `image_style.editorial_photo`, `image_style.soft_3d`, `image_style.paper_collage`, `image_style.natural_photo`, `image_style.product_still_life`, `image_style.brand_character`, `image_style.brand`, checked by `likedShare` and guarded by `remadeShare`.
  - `src/app/api/admin/workspace/[workspaceId]/content-plans/[planId]/nodes/[nodeId]/image/route.ts`
- `email_hero` (AI purpose, Email hero images), behind `IMAGE_STYLE_VERSIONS_ENABLED`: learns from votes in `image_style.illustration`, `image_style.editorial_photo`, `image_style.soft_3d`, `image_style.paper_collage`, `image_style.natural_photo`, `image_style.product_still_life`, `image_style.brand_character`, `image_style.brand`, checked by `likedShare` and guarded by `remadeShare`.
  - `src/app/api/admin/email/image/route.ts`
- `ebook_image` (AI purpose, eBook images), behind `IMAGE_STYLE_VERSIONS_ENABLED`: learns from votes in `image_style.illustration`, `image_style.editorial_photo`, `image_style.soft_3d`, `image_style.paper_collage`, `image_style.natural_photo`, `image_style.product_still_life`, `image_style.brand_character`, `image_style.brand`, checked by `likedShare` and guarded by `remadeShare`.
  - `src/app/api/admin/workspace/[workspaceId]/content-plans/[planId]/ebook/images/route.ts`
  - `src/lib/loops/remake.ts`
- `canvas.image_style` (canvas), behind `IMAGE_PICKS_LEARNING_ENABLED`: learns by counting what people pick. Before Vizzy suggests a style it reads the one your team keeps picking for each channel and the ones an admin dismissed, and it doesn't suggest a dismissed one again unless someone asks for it.
  - `src/lib/canvas/kinds/imageStyle.ts`
- `rising_search` (connector rule), behind `SIGNAL_CUTOFF_LEARNING_ENABLED`: learns by counting what people pick. How many impressions a rising search needs is offered as a higher number once your team dismissed 9 in 10 of the small ones and used half or more of the rest, and as a lower one when it uses the small ones still shown; your answers keep the numbers and never the search, and it changes only when an admin accepts.
  - `src/lib/connectors/signals/detect.ts`
- `losing_page` (connector rule), behind `SIGNAL_CUTOFF_LEARNING_ENABLED`: learns by counting what people pick. How many clicks a page must lose is offered as a higher number once your team dismissed 9 in 10 of the small losses and used half or more of the rest, and as a lower one when it uses the small ones still shown; your answers keep the numbers and never the page, and it changes only when an admin accepts.
  - `src/lib/connectors/signals/detect.ts`
- `within_reach` (connector rule), behind `SIGNAL_CUTOFF_LEARNING_ENABLED`: learns by counting what people pick. How many impressions a question's search needs is offered as a higher number once your team dismissed 9 in 10 of the small ones and used half or more of the rest, and as a lower one when it uses the small ones still shown; it changes only when an admin accepts, and nothing checks yet whether an article then moved up.
  - `src/lib/connectors/signals/detect.ts`
- `notes_rest` (rule, Notes rest), behind `NOTES_REMOVED_REST_ENABLED`: learns by counting what people pick. A note your team took out of 2 articles since it was last used rests, and goes into no other article by itself until someone uses it again.
  - `src/lib/brandNotes/rest.ts`
- `refresh_due` (rule, Refresh due), behind `REFRESH_REASON_LEARNING_ENABLED`: learns by counting what people pick. When 8 of the last 10 articles due for falling clicks, an old figure, a competitor's new points or a newer source needed no change, admins are offered to move that reason to look soon, and can move it back; a dead link is always due now.
  - `src/lib/content/blog/freshnessWatch.ts`
- `image_style_pick` (rule, Image style used), behind `IMAGE_PICKS_LEARNING_ENABLED`: learns by counting what people pick. The style your team picked 4 of the last 5 times it chose one for a channel, and on at least 3 different days, is offered on Image style as that channel's own, and an admin decides.
  - `src/lib/content/imageStyle/resolve.ts`
- `work_measure_kind` (rule, Suggested kind of win), behind `WORK_KIND_LEARNING_ENABLED`: learns by counting what people pick. The kind of win your team set for 4 of the last 5 tasks a rule matched, and on at least 3 different days, is suggested in place of the rule's own, with that count beside it.
  - `src/lib/work/measureKind.ts`
- `investor_quiet` (rule, Investor follow-ups), behind `INVESTOR_QUIET_LEARNING_ENABLED`: learns by counting what people pick. When your team dismissed 8 of its last 10 follow-ups for someone quiet, the board offers admins the next Quiet after up, from 7 to 14, 21 or 30 days, and it changes only when one accepts or picks another; the answers are kept as days alone, never by investor.
  - `src/lib/raise/pipeline/due.ts`
- `whats_new_pulls` (rule, Pull requests What's new writes about), behind `WHATS_NEW_PICKS_LEARNING_ENABLED`: learns from edits in `whats_new.pulls`, checked by `editShare` and guarded by `unusedShare`.
  - `src/lib/whatsNew/picks.ts`

### Fleet only

No line says this yet.

### Own

- `brand_map_research` (AI purpose, Brand map research), kept in `brand_map`. A name, subject or group your team dismissed on the brand map is kept there and not proposed again.
  - `src/lib/brandMap/importPlace.ts`
  - `src/lib/brandMap/imports.ts`
  - `src/lib/brandMap/research.ts`
  - `src/lib/brandMap/sortGroups.ts`
- `situations` (AI purpose, Finding buying situations), kept in `brand_map`. A buying situation your team already has or dismissed is never proposed again by research.
  - `src/lib/brandMap/findSituations.ts`
  - `src/lib/brandMap/situationsApi.ts`
  - `src/lib/canvas/kinds/brandMap.ts`
- `situation_questions` (AI purpose, Questions for a buying situation), kept in `brand_question`. A question your team dismissed on the brand map is never proposed or linked to a situation again.
  - `src/lib/brandMap/situationQuestions.ts`
  - `src/lib/brandMap/situationsApi.ts`
  - `src/lib/canvas/kinds/brandMap.ts`
- `competitor_find` (AI purpose, Finding competitors), kept in `brand_strategy`. Where the strategy is joined to Competitors, a name a person marked Not a competitor is kept on the brand strategy and the finder never suggests it again.
  - `src/lib/brandStrategy/finder.ts`
- `blog_refresh` (AI purpose, Article refresh reviews), kept in `article_review`. A change your team dismissed on an article is kept with the last 50 on its review and not proposed for that article again.
  - `src/lib/content/blog/refreshReview.ts`
- `seen_notes` (AI purpose, What we've seen), kept in `content_plan`. A note your team took out of an article is kept with the last 50 on its brief and not matched back into it.
  - `src/lib/content/blog/seen.ts`
- `content_write` (AI purpose, Writing posts), kept in `post_learning`. Where those parts are turned on, LinkedIn and X posts learn from how your past posts did and from how each team member edits them, while posts for other channels learn nothing yet.
  - `src/lib/content/create/generateNode.ts`
- `content_email` (AI purpose, Writing workflow emails), kept in `post_learning`. Where turned on, a workflow email follows the emails your team approved, kept as examples of the brand's own writing, though how your team edited each draft teaches it nothing yet.
  - `src/lib/content/create/generateNode.ts`
- `content_hub` (AI purpose, Writing hub content), kept in `post_learning`. Where turned on, a newsletter or blog hub follows the hub pieces your team approved or put live, kept as examples, though an eBook hub reads none and edits to each draft teach it nothing yet.
  - `src/lib/content/create/generateNode.ts`
- `edit_mode` (AI purpose, Edit mode), kept in `vizzy_memory`. Where learning from edits is on for a brand, through its plan or, where this copy allows it, through Vizzy in Edit mode with its data where Vizzy runs, Vizzy remembers how each team member edits in Edit mode, and each of them can turn it off or make it forget.
  - `src/app/api/admin/editor/vizzy/route.ts`
- `email_copy` (AI purpose, Email copy), kept in `broadcast`. Email assist reads the open and click rates of the launch's last five one off emails with a report before it writes, though invite wave copy reads none.
  - `src/app/api/admin/email/assist/route.ts`
  - `src/lib/canvas/kinds/inviteWave.ts`
- `next_up` (AI purpose, Next up), kept in `learned`. Next up learns from the picks your team skips, kept with their reason on the Learned list.
  - `src/lib/nextUp/pick.ts`
- `judge` (AI purpose, Sorting what buyers ask), kept in `learned`. Where learning from the Learned list is turned on, the sorting learns from the questions your team moves between trays.
  - `src/lib/signals/judge.ts`
- `next_action` (AI purpose, Your next action), kept in `next_action_card`. A step your team dismissed stays off the card for 30 days, and the next card for the brand reads what was done, answered, dismissed with its reason or left untouched.
  - `src/lib/nextAction/service.ts`
- `autopilot` (AI purpose, Autopilot), kept in `learned`. The autopilot drafts only Next up's picks, so a pick your team skipped in the last 30 days is not drafted.
  - `src/lib/autopilot/draftSteps.ts`
  - `src/lib/autopilot/find.ts`
  - `src/lib/signals/collect.ts`
- `canvas.brand_map` (canvas), kept in `brand_map`. A change a person dismissed is kept on the brand map and Vizzy does not file it again, though a buying situation a person asks Vizzy for in chat comes back as a suggestion.
  - `src/lib/canvas/kinds/brandMap.ts`
- `ab_winner` (rule, Email test winner), kept in `lifecycle_journey`. Where turned on, the winner a person picks for an email test after 50 sends reaches the journey the launch sends from on either engine, so everyone who gets that email from then on gets the winner.
  - `src/lib/journey/abTest.ts`
- `next_up_order` (rule, Next up shortlist), kept in `learned`. Questions the team skipped in the last 30 days are left out of the shortlist, read from the Learned list, and where turned on a subject counts by its size as well as its share answered.
  - `src/lib/nextUp/candidates.ts`
- `repeat_match` (rule, Repeat match), kept in `learned`. A question your team wrote anyway, added to an article or unlinked is kept on the Learned list and not matched that way again, though the closeness cut offs never move.
  - `src/lib/nextUp/repeats.ts`
- `roadmap_order` (rule, Content plan roadmap), kept in `learned`. A pick your team skipped, on the roadmap or in Next up, is kept on the Learned list and left out of the next plan's roadmap for 30 days, though the funnel mix and the focus pillars never move by themselves.
  - `src/lib/contentStrategy/roadmap.ts`
- `freshness_clock` (rule, Refresh clock), kept in `refresh_record`. Each article gets a 20, 30 or 45 day clock in turn, and where article refresh is turned on, the refresh records show which clock gains clicks and a person accepts the clock it suggests.
  - `src/lib/content/blog/freshness.ts`
- `competitor_topics` (rule, Competitor topics to add), kept in `brand_map`. A topic a person dismissed from the brand map is marked dismissed and left out of what Next up suggests from competitor articles.
  - `src/lib/competitors/coverage.ts`
- `strategy_suggest` (rule, The strategy's suggestion each month), kept in `brand_strategy`. A suggestion your team put off with Not now stays away 60 days, or 90 for one about connecting a tool, and the reason they gave is kept with the strategy.
  - `src/lib/brandStrategy/suggestRules.ts`
- `work_ship_path` (rule, How a repo ships), kept in `work_ship_path`. Where turned on, the way a repo ships is worked out each day from what its last 20 tasks did, so a step your team stops taking drops off, and it only tells people and their coding agents what usually comes next.
  - `src/lib/work/shipPath/path.ts`
- `work_rules` (rule, Rules suggested for coding agents), kept in `work_rule`. Where turned on, a rule people repeat to their coding agents in 2 or more recorded chats is suggested once a week, only the ones an admin or owner keeps reach an agent, and one they drop is never suggested again.
  - `src/lib/work/rules/learn.ts`
- `publisher_suggest` (rule, Suggested publishers), kept in `press_signals`. A site your team dismissed from Suggested publishers is kept with the newest 50 and never suggested again, and one it watches is never suggested.
  - `src/lib/publishers/suggest.ts`
- `retro_pick` (rule, Weekly retro suggestions), kept in `agent_action`. Where the weekly retro is on, a card the team dismissed for good stays away while what it is about is the same, and a kind of card dismissed or left to expire more than half the time over 4 weeks rests for 4 weeks.
  - `src/lib/loops/retro/pick.ts`

### Gap

- `blog_outline` (AI purpose, Planning articles), look again by 2027-03-25. A person's changes to an article's outline are kept on its brief, and the finished article keeps its format, but the next outline learns from neither those changes nor how each format did yet.
  - `src/lib/content/blog/articleOutline.ts`
- `blog_research` (AI purpose, Blog research), look again by 2027-05-01. With drafts kept, research keeps the sources it found, and approval marks each one kept, cut, removed on the brief or never used, but the next research does not learn from those marks yet.
  - `src/lib/content/blog/research.ts`
- `autopilot_research` (AI purpose, Autopilot research), look again by 2027-05-01. With drafts kept, the autopilot's research keeps its sources, and approval marks which ones your team kept or cut in the article, but it does not learn which sources fit from them yet.
  - `src/lib/autopilot/draftSteps.ts`
  - `src/lib/content/blog/research.ts`
- `architect` (AI purpose, Laying out workflows), look again by 2027-05-01. With drafts kept, a laid out workflow is kept, and when its first piece goes to Distribute the pieces and links your team kept, changed, added or removed are counted, but the next layout does not follow them yet.
  - `src/lib/content/create/architectRun.ts`
- `ebook` (AI purpose, eBooks), look again by 2027-05-01. With drafts kept, each chapter keeps its draft until it is confirmed, with the studio chat edits it took, but nothing learns from them yet, and the outline and chat turns are not answered, so its kept share reads low.
  - `src/app/api/admin/workspace/[workspaceId]/content-plans/[planId]/ebook/chapters/[chapterId]/generate/route.ts`
  - `src/app/api/admin/workspace/[workspaceId]/content-plans/[planId]/ebook/chat/route.ts`
  - `src/app/api/admin/workspace/[workspaceId]/content-plans/[planId]/ebook/toc/route.ts`
- `email_layout` (AI purpose, Email layouts), look again by 2027-05-01. With drafts kept, a layout keeps its blocks until the email is approved, and the blocks your team kept, changed, moved, added or removed are counted, but the next layout does not follow them yet.
  - `src/app/api/admin/workspace/[workspaceId]/content-plans/[planId]/nodes/[nodeId]/layout/route.ts`
- `journeys` (AI purpose, Journeys), look again by 2027-05-01. With drafts kept, Generate's draft is kept beside the journey your team publishes, with each email part kept, changed, moved, removed or added, and counted kept or edited, but nothing learns from those changes yet.
  - `src/lib/canvas/kinds/journey.ts`
  - `src/lib/canvas/kinds/lifecycle.ts`
  - `src/lib/lifecycle/adminApi.ts`
- `canvas.journey` (canvas), look again by 2027-05-01. Vizzy's launch email copy gets changed on the canvas before it goes live; with the agent record on whether a person changed it is counted, and with drafts kept what they changed is kept too, but nothing learns from it yet.
  - `src/lib/canvas/kinds/journey.ts`
- `canvas.lifecycle` (canvas), look again by 2027-05-01. With the agent record on, whether a journey Vizzy drafted gets published, and whether a person changed it first, is counted, and with drafts kept what they changed is kept beside it, but the next draft does not learn from it yet.
  - `src/lib/canvas/kinds/lifecycle.ts`
- `three_alike` (rule, Three funds passed for one reason), look again by 2027-05-01. A card comes up when three funds pass for one reason on one version of the main deck or fund copies made from it, at most once a week for a deck; which fixes your team makes or dismisses is kept on each card, and which fixes lead to meetings is not counted yet, while which looks do is counted by Which looks land.
  - `src/lib/raise/said/threeAlike.ts`
- `find_order` (rule, Order found investors are shown in), look again by 2027-05-01. Firms a connected tool finds are shown in the tool's own order, ten or so a search, and which ones a founder ticks, or later moves along the board, never changes the order they come in.
  - `src/lib/raise/find/find.ts`
- `brief_start` (rule, What the answers about your raise start at), look again by 2027-05-01. The answers start from the brand's investor deck, brand map, time zone and About your business, and a connected tool's filters start from the answers, the same way for every brand; what an admin changes before saving never changes how the next brand's answers start.
  - `src/lib/raise/brief/prefill.ts`
- `look_results` (rule, Which deck look does better), look again by 2027-05-01. Which looks land counts, for your brand only, where the people first sent each deck look are now, read from the board and each person's first send, and calls one better only once each was sent 10 times and their ranges don't overlap; a person picks the look and it never picks one by itself, and counting across brands waits for its own DPA line.
  - `src/lib/raise/said/lookResults.ts`
- `room_asked_three` (rule, The same question from three investors), look again by 2027-05-01. A card comes up when three investors ask the same question in 30 days and the deck doesn't answer it, at most once a month for a question; whether the team asked Vizzy for a new version or chose Not now is kept on each card, and whether a new deck version stops the question being asked is not counted yet.
  - `src/lib/raise/room/chat/questions.ts`
- `room_gap` (rule, Data room gaps at Diligence), look again by 2027-05-01. A row comes up for each person at Diligence, or Decision on a loan or a grant, while the data room has items missing; which rows lead the team to fill a gap, or to send the room, is not counted yet.
  - `src/lib/raise/room/review.ts`
- `room_story_fill` (rule, What a data room's story starts from), look again by 2027-05-01. A story starts from the deck's own headlines and its traction or sales numbers, picked the same way for every brand, and what an admin then changes in the words, or which numbers they untick, never changes how the next one starts.
  - `src/lib/raise/room/story/fill.ts`
- `send_check` (rule, What to look at before the data room is sent), look again by 2027-05-01. The deck's Needs come first, then the slides it is missing, then its other checks, in one order for every brand; which of them a team fixes before it sends, and whether that leads to meetings, is not counted yet.
  - `src/lib/raise/ready/check.ts`
- `deck_outline` (rule, Deck sections by kind and stage), look again by 2027-05-01. Every new deck starts from YouGrow's shipped outline for its kind and stage, and which outlines led to meetings is not counted yet.
  - `src/lib/raise/docs/outlines.ts`
- `slide_look` (rule, How a carousel's slides look), look again by 2027-05-01. Colours, fonts and the logo come from Brand, and where things go, how large the words are and which kinds of slide are dark follow one rule for every brand, and which carousels people read to the end is not counted yet.
  - `src/lib/carousel/layout.ts`
- `canvas.site_page` (canvas), look again by 2027-06-16. With picks kept, an idea page keeps the looks Vizzy dealt beside the one it was written in, but the next page is dealt by the same rule, and one brand makes too few pages to learn from until sign-ups are counted by look across brands.
  - `src/lib/canvas/kinds/sitePage.ts`
- `brand_strategy` (AI purpose, Proposing the brand strategy), look again by 2027-06-23. The brand strategy keeps each focus star a person kept or removed and each claim they edited, but that is a few edits a quarter, and a claim is a fact that has to stand on its proof rather than on what the team changed before.
  - `src/lib/brandStrategy/propose.ts`
- `content_strategy` (AI purpose, Making the content plan), look again by 2027-06-23. The content plan keeps each pillar a person renamed and each slot they split or joined, but that is a few labels a quarter, and a split or a join changes the plan's shape rather than its words, so the edit loops have nothing to read yet.
  - `src/lib/contentStrategy/make.ts`
  - `src/lib/signals/collect.ts`
- `press_release_write` (AI purpose, Writing press releases), look again by 2027-06-23. The AI's last full draft of each press release is kept beside the one an admin approves, and the approval counts it kept or edited, but a brand sends only a few a year, so the next one doesn't learn from those changes yet.
  - `src/lib/pressReleases/fill.ts`
- `translation` (AI purpose, Translations), look again by 2027-06-23. A person's save replaces the AI's translation, so nothing keeps what the AI wrote beside what was approved, and the edit loops have no pair to learn from until the AI's text is kept.
  - `src/lib/i18n/translate.ts`
- `idea_offer` (AI purpose, Reading what an idea is), look again by 2027-06-23. Each line is the founder's own words and they change it before it is saved, but what they changed is not kept beside what Vizzy read, so nothing learns from it yet.
  - `src/app/api/admin/ideas/draft/route.ts`
- `raise_write` (AI purpose, Writing decks), look again by 2027-06-23. Vizzy keeps its own draft of each slide beside the version a person saves, but a deck has no moment when the team says it is done, so nothing can tell a finished change from one made halfway.
  - `src/lib/raise/docs/draft.ts`
  - `src/lib/raise/docs/revise.ts`
  - `src/lib/raise/docs/scripts.ts`
  - `src/lib/raise/updates/draft.ts`
- `raise_follow_up` (AI purpose, Writing follow-ups), look again by 2027-06-23. I sent it keeps a follow-up beside the words Vizzy offered, but its changes stay out of the intro rules, as a follow-up is another kind of message, and it has no rules of its own until brands have sent enough of them.
  - `src/lib/raise/said/intro.ts`
- `site_write` (AI purpose, Writing idea pages), look again by 2027-06-23. An idea page keeps only a mark that Vizzy drafted a version, not the words it wrote, so there is nothing to set beside what people publish until the AI's text is kept.
  - `src/lib/sites/vizzy/change.ts`
  - `src/lib/sites/vizzy/write.ts`
- `carousel_write` (AI purpose, Writing carousels), look again by 2027-06-23. A person changes the words of a slide where they stand, and nothing keeps what Vizzy wrote beside them, so there is no pair to learn from until the first version is kept.
  - `src/lib/carousel/vizzy/change.ts`
  - `src/lib/carousel/vizzy/draft.ts`
- `carousel_crops` (AI purpose, Choosing what slides show), look again by 2027-06-23. Which part of a screen each slide shows follows one set of rules for every brand, and when a person moves a crop nothing keeps where Vizzy put it, so the next one doesn't learn from it yet.
  - `src/lib/carousel/vizzy/change.ts`
  - `src/lib/carousel/vizzy/draft.ts`
  - `src/lib/carousel/vizzy/screenMap.ts`
- `canvas.list_draft` (canvas), look again by 2027-06-23. Vizzy's draft of a list's stages and fields is gone once the team saves the list, a few times per brand, and what changes is the list's shape rather than words, so nothing can learn from it yet.
  - `src/lib/canvas/kinds/listDraft.ts`
- `retro_measure` (rule, Weekly retro measure), look again by 2027-06-23. No model writes a retro task's measure, which comes from a fixed table, and only whoever runs this copy changes it, at most 3 a week, so there is no brand's writing here for the edit loops to learn from yet.
  - `src/lib/loops/retro/measure.ts`
- `skill_pick` (AI purpose, Choosing a skill for a draft), look again by 2027-06-24. Not for this keeps a skill off that piece for good, and each draft keeps which skill it was written with beside what your team changed, but the next pick does not learn from either yet.
  - `src/lib/brandSkills/writers/pick.ts`
- `publisher_titles` (AI purpose, Sorting publishers' posts by subject), look again by 2027-06-24. Each new post from a publisher is matched to up to 3 of your subjects at a fixed closeness cut off, still to be measured, and there is no way to say a match is wrong yet, so nothing corrects one or moves the cut off.
  - `src/lib/publishers/match.ts`
- `send_time` (rule, Send time), look again by 2027-06-24. Product journeys send in one weekday morning window unless a person changes it and a waitlist's emails go as each step comes due, so opens can't say whether another hour does better: each email's hour is kept with results kept, and nobody is sent at another one to compare yet.
  - `src/lib/lifecycle/sendWindow.ts`
- `journey_shape` (rule, Journey template shape), look again by 2027-06-24. The templates start from default email counts and days between emails that a person or Vizzy can change, and moving those defaults needs some people left out of a journey to compare with, which YouGrow doesn't do yet.
  - `src/lib/lifecycle/architect.ts`
- `insight_pick` (rule, Insight an email features), look again by 2027-06-24. Each email features the product's highest weighted insight not used yet, and though which one is kept with the email with results kept, nobody is sent a different one to compare, so clicks never change the pick yet.
  - `src/lib/lifecycle/recipientContext.ts`
- `ai_answer_match` (rule, AI answers prompt matched), look again by 2027-06-24. A question is shown the AI answers numbers of the monitored prompt with the same or most of the same words, by a fixed cut off, and there is no way to say a match is wrong yet, so nothing corrects one or moves the cut off.
  - `src/lib/connectors/signals/aiAnswers.ts`
- `slot_merge` (rule, Questions merged into slots), look again by 2027-06-24. Questions close in meaning are merged into one article at a fixed closeness, and the slots your team splits or joins are kept on the plan without how close their questions were, so the cut off can't move from them yet.
  - `src/lib/contentStrategy/slots.ts`
- `refresh_share` (rule, Refresh share of Next up), look again by 2027-06-24. At most one of Next up's three picks is a refresh unless the brand sets another number, and though what each article got from Google after it went live or was refreshed is kept with results kept, nothing sets refreshes against new articles yet.
  - `src/lib/nextUp/pick.ts`
- `competitor_points` (rule, Their points grouped, and which an article covers), look again by 2027-06-24. Competitors' points are grouped, and an article's points marked covered or missing, at fixed closeness cut offs measured once, and there is no way to say a point was matched wrongly yet, so neither cut off moves.
  - `src/lib/competitors/points.ts`
- `strategy_check` (rule, Weekly strategy check), look again by 2027-06-24. The weekly strategy check keeps each row your team acted on with Propose or dismissed, but with one row a week at most and 30 quiet days after a no there are too few to move how many new articles or names make a row.
  - `src/lib/brandStrategy/checkRules.ts`
- `work_ready` (rule, Ready to start), look again by 2027-06-24. With picks kept, Start keeps which of the ready tasks shown your team began and the order they were shown in, but that order never changes from those choices yet.
  - `src/lib/work/service.ts`
- `idea_start_words` (rule, Words an idea's lines start with), look again by 2027-06-24. An app, a shop and a service each start with the same example words and two steps for every brand, and which of them founders keep or change is not counted yet.
  - `src/lib/ideas/offerWords.ts`

### None

- `competitor_site` (AI purpose, Finding a competitor's sitemap). Finding a competitor's sitemap has one right answer, and a person can type the address in when it is wrong.
  - `src/lib/competitors/steps.ts`
- `trending` (AI purpose, Trending topics). It reports what your industry is talking about this week, a fact that changes on its own rather than a taste to learn.
  - `src/lib/agents/trending.ts`
- `enrichment` (AI purpose, Company enrichment). Company details such as size and industry are facts found on the web, and a person corrects a wrong one directly.
  - `src/lib/crm/enrichWorker.ts`
- `fact_check` (AI purpose, Fact checks). A fact check tests each claim against its cited source, and the right answer does not depend on taste.
  - `src/lib/content/blog/hubActions.ts`
- `content_brief` (AI purpose, Writing briefs). A brief is a short instruction a person can rewrite before writing starts, and the piece written from it is what gets judged.
  - `src/lib/content/create/nodeBrief.ts`
- `templates` (AI purpose, Templates). It copies the shape of a piece your team picked into a reusable template, so the choice is already theirs.
  - `src/app/api/admin/workspace/[workspaceId]/idea-items/[ideaId]/templatize/route.ts`
  - `src/app/api/admin/workspace/[workspaceId]/templates/[templateId]/deconstruct/route.ts`
  - `src/app/api/admin/workspace/[workspaceId]/templates/[templateId]/retemplatize/route.ts`
- `brand_voice` (AI purpose, Brand voice). The voice is drafted once from your website and then edited by a person, so no repeated choice exists to learn from.
  - `src/app/api/admin/account/brand/voice/generate/route.ts`
- `brand_kit` (AI purpose, Brand kit). The kit is read from a guidelines PDF, the logo or the site, and colour themes are only offered for a person to pick, so the brand sets it rather than YouGrow choosing again and again.
  - `src/app/api/admin/account/brand/colors/logo/route.ts`
  - `src/app/api/admin/account/brand/colors/theme/route.ts`
  - `src/app/api/admin/account/brand/colors/website/route.ts`
  - `src/app/api/admin/account/brand/extract/palette/route.ts`
  - `src/app/api/admin/account/brand/extract/route.ts`
- `brand_notes` (AI purpose, Brand notes). It splits text a person pasted into separate notes, and that person keeps or drops each one straight away.
  - `src/app/api/admin/brand-kit/notes/extract/route.ts`
- `skill_adapt` (AI purpose, Adapting skills). It rewrites one skill a person brought so it fits what Vizzy can do, and that person uses, changes or leaves the draft straight away.
  - `src/lib/brandSkills/adapt.ts`
- `competitor_analysis` (AI purpose, Competitor analysis). It labels and summarises a competitor's own pages as they are, so there is no taste of yours in it to learn.
  - `src/lib/competitors/steps.ts`
- `competitor_articles` (AI purpose, Competitor articles). It records what each competitor article says and asks, a fact about their page rather than a choice made for you.
  - `src/lib/competitors/articleTick.ts`
- `post_feedback` (AI purpose, Learning from posts). This is the learner that turns post results into writing rules, and it is judged by the posts those rules shape.
  - `src/lib/distribute/feedback/patterns.ts`
- `images` (AI purpose, Images). This is the image style learner from before versions, and where versions are on its calls move to the loops' own learner.
  - `src/lib/content/create/styleProfile.ts`
- `loop_learn` (AI purpose, Learning and checking it helps). The learners themselves, judged by the loops they feed.
  - `src/lib/loops/learners/edits.ts`
  - `src/lib/loops/learners/sessionRules.ts`
  - `src/lib/loops/learners/votes.ts`
  - `src/lib/loops/remake.ts`
- `product_map` (AI purpose, Learning your product). It reads what your product's code does today, a fact rather than a taste, and a person decides what goes in the catalog.
  - `workers/knowledge-scraper/src/productMap/usage.ts`
- `onboarding` (AI purpose, Getting to know you). It turns what the founder said into the four answers and facts in their own words, and the founder keeps, changes or removes each one before anything is saved.
  - `src/app/api/admin/onboarding/conversations/[id]/end/route.ts`
- `voice_insights` (AI purpose, Voice chat insights). It sums up what one person said in a voice chat, in their own words, and learning from it would carry one person's words into another person's summary.
  - `src/lib/voiceInsights/read.ts`
  - `src/lib/voiceInsights/themes.ts`
- `paste_fields` (AI purpose, Matching pasted columns to your fields). It only asks: a column it thinks matches one of your fields is shown as a question, and the admin picks the field or a new one before anything is added.
  - `src/lib/crm/paste/meaning.ts`
- `publisher_site` (AI purpose, Reading a publisher's feed through Google). It copies a publisher's feed file through Google when its site turns our reader away, the same addresses in and nothing chosen.
  - `src/lib/publishers/steps.ts`
- `publisher_articles` (AI purpose, Publisher articles). It records what each publisher article on your subjects says and who it names, a fact about their page rather than a choice made for you.
  - `src/lib/publishers/reads.ts`
- `other` (AI purpose, Other). Not a choice: no code spends under this name today, and every new call should name its real purpose.
  - No call site in the code.
- `customize_image` (AI purpose, Customised images). It edits a photo your team supplied the way they asked, and a learned look would restage their real product.
  - `src/app/api/admin/brand-kit/images/[assetId]/customize/route.ts`
- `carousel` (AI purpose, Carousels). Each carousel slide is a picture of the post's own words, so a learned photo look would fight the text it has to show.
  - `src/lib/distribute/carousel/build.ts`
- `get_from_google` (AI purpose, Get from Google). A person asks for this lookup and Google returns its results, so YouGrow makes no choice here to learn.
  - `src/lib/signals/collect.ts`
- `onboarding_voice` (AI purpose, Talk with Vizzy). Vizzy talks with one founder in the moment to cover four questions, and learning from what they said would carry it into calls with other brands.
  - `src/lib/onboarding/voice/calls.ts`
- `search_index` (AI purpose, Keeping search up to date). It turns a record's own saved words into numbers so search can find it by meaning, and it picks nothing for the brand.
  - `src/lib/distribute/feedback/reconcile.ts`
  - `src/lib/distribute/feedback/recordExemplar.ts`
  - `src/lib/search/indexer.ts`
  - `src/lib/search/sweep.ts`
- `search_lookup` (AI purpose, Finding by meaning). It turns a question into numbers to find the records nearest it, and whatever uses that answer makes its own choice under its own line.
  - `src/lib/agents/knowledgeRetrieval.ts`
  - `src/lib/agents/trending.ts`
  - `src/lib/autopilot/find.ts`
  - `src/lib/competitors/planning.ts`
  - `src/lib/competitors/points.ts`
  - `src/lib/connectors/signals/detect.ts`
  - `src/lib/content/blog/newerSources.ts`
  - `src/lib/contentStrategy/make.ts`
  - `src/lib/distribute/feedback/retrieveExemplars.ts`
  - `src/lib/nextUp/pick.ts`
  - `src/lib/nextUp/repeats.ts`
  - `src/lib/publishers/press.ts`
  - `src/lib/search/familyIndex.ts`
  - `src/lib/search/query.ts`
- `knowledge` (AI purpose, Reading your knowledge). It turns the pages and files a person chose to add into numbers for search, the same text in and nothing chosen.
  - `src/lib/knowledge/drive.ts`
  - `workers/knowledge-scraper/src/embedUsage.ts`
- `waitlist_voice` (AI purpose, Sign-up voice chat). The voice chat answers one person on a waitlist in the moment, and learning from what they said would carry it into chats with other people.
  - `src/app/api/waitlist/[campaignId]/conversation/complete/route.ts`
- `room_chat` (AI purpose, Ask the room). Ask the room answers one investor only from what the team approved for investors, and learning from one investor's questions would carry them into answers for others; it knows more only when a person writes or accepts an FAQ answer, Answer it included, and Right or Wrong is kept for the team and changes nothing by itself.
  - `src/lib/raise/room/chat/answer.ts`
- `canvas.invite_wave` (canvas). A launch sends only a few invite waves, so neither their size nor their copy learns, and a person sets the size and presses Send.
  - `src/lib/canvas/kinds/inviteWave.ts`
- `canvas.content_plan` (canvas). The plan only gathers pieces, and each piece, such as an article or a post, says how it learns under its own kind of writing.
  - `src/lib/canvas/kinds/contentPlan.ts`
- `canvas.email_style` (canvas). A brand sets its email look once and a person saves it, so there is no stream of repeated choices to learn a taste from.
  - `src/lib/canvas/kinds/emailStyle.ts`
- `canvas.journey_style` (canvas). A journey's own email look is a single choice a person saves on that journey, so nothing repeats that could be learned.
  - `src/lib/canvas/kinds/journeyStyle.ts`
- `canvas.person_plan` (canvas). Each plan is about one named person and staff approve it, so learning from it would carry that person's details into plans for others.
  - `src/lib/canvas/kinds/personPlan.ts`
- `canvas.person_fields` (canvas). Each suggestion is a fact about one person that a teammate confirms or dismisses, so it is right or wrong rather than a taste.
  - `src/lib/canvas/kinds/personFields.ts`
- `canvas.new_person` (canvas). Vizzy copies details from the chat into the New person form, and a person checks the facts and records consent, so no taste is involved.
  - `src/lib/canvas/kinds/newPerson.ts`
- `canvas.raise_deck` (canvas). The deck only gathers slides, and the words on each slide are counted under Writing decks, which says how they learn.
  - `src/lib/canvas/kinds/raiseDeck.ts`
- `canvas.raise_update` (canvas). An investor update holds the numbers YouGrow filled and the founder's own words for one month, and a person checks and sends each one, so there is no stream of choices to learn a taste from.
  - `src/lib/canvas/kinds/raiseUpdate.ts`
- `canvas.raise_application` (canvas). The answers are copied out of YouGrow into another organisation's form and never sent through it, so nothing shows which answer a person used.
  - `src/lib/canvas/kinds/raiseApplication.ts`
- `canvas.list_entries` (canvas). Who joins a list is a fact a person confirms when they add the card, so it is right or wrong rather than a taste.
  - `src/lib/canvas/kinds/listEntries.ts`
- `canvas.list_entry` (canvas). A move to another stage is a fact about one person that a teammate confirms or dismisses, so it is right or wrong rather than a taste.
  - `src/lib/canvas/kinds/listEntry.ts`
- `canvas.post_carousel` (canvas). The carousel only gathers slides, and their words and what they show each say how they learn, under Writing carousels and Choosing what slides show.
  - `src/lib/canvas/kinds/postCarousel.ts`
- `ab_split` (rule, Email test split). The split between versions has to stay a fair, stable coin toss per person, or the test can no longer say which email did better.
  - `src/lib/journey/allocation.ts`
- `journey_next_step` (rule, Journey next step). The next step is the path a person drew on the journey, and the walk follows it rather than picking a branch of its own.
  - `src/lib/lifecycle/planner.ts`
- `autopilot_cadence` (rule, Autopilot cadence). The brand chooses the weekday and how many articles a week, and the autopilot keeps to that pace rather than setting its own.
  - `src/lib/autopilot/tick.ts`
- `found_live` (rule, Approve when found live). An article a person put up on their own site counts as approved by them, which is a fact to record, not a taste to learn.
  - `src/lib/content/blog/foundLive.ts`
- `competitor_coverage` (rule, Competitor coverage flags). The flags compare competitor articles from the last 90 days with the questions the brand has answered, drafted or planned on each subject, plain counts anyone can check, so there is no taste in them.
  - `src/lib/competitors/coverage.ts`
- `competitor_profile` (rule, What competitors write). Each profile counts a watched competitor's articles of the last 90 days by kind, stage, ask and buying situation, which anyone can check against the articles themselves.
  - `src/lib/competitors/profile.ts`
- `strategy_month` (rule, How the strategy went each month). How it went adds up plain counts anyone can check, each from a source it names, and chooses nothing for the brand, so it has nothing to learn.
  - `src/lib/brandStrategy/monthRules.ts`
- `pattern_holdout` (rule, Post patterns holdout). A fixed share of posts is written without the learned patterns so their effect can be measured, and that share must not drift with results.
  - `src/lib/distribute/feedback/patterns.ts`
- `waitlist_rank` (rule, Waitlist order). The waitlist order is the rule promised to people who signed up: referrals, any bonus for finishing the voice chat and a teammate's Move up, then sign up time, so it must never shift on its own.
  - `src/lib/waitlist/scoring.ts`
- `spintax_variant` (rule, Post wording used). A post goes out once, with one of the wordings a person wrote for it picked at random, so no two of them are ever tried on the same post and there is nothing to compare.
  - `src/lib/distribute/spintax.ts`
- `auto_plug` (rule, Auto plug comment). The promo comment fires only at the threshold a person set and it posts in public, so it should do exactly what they set.
  - `src/lib/distribute/autoPlug.ts`
- `link_tag_pick` (rule, Links that get a tag). A link gets a tag when it goes to one of the brand's own pages and isn't made for one person, which its address says, so there is no taste in it.
  - `src/lib/linkTags/tag.ts`
- `result_too_few` (rule, When a week has too few to judge by). Under 5 is too few to judge one post or email against another in any business, because two people more or less would change which looks best, so the line never moves with a brand's results.
  - `src/lib/results/say.ts`
- `next_action_order` (rule, Your next action order). When Your next action has no card from Vizzy, Home lists the steps of the stage that fits the four answers, and a brand does each step once and some only after others, so there is no habit in their order to learn.
  - `src/lib/onboarding/homeOrder.ts`
- `built_with` (rule, App builder recognised). Which app builder made an app is a fact a person chooses on Connect a product or in the product's settings, or that its address or the builder itself says.
  - `src/lib/connect/builtWith.ts`
- `sidebar_fit` (rule, Sidebar sections that wait). A section waits under Coming up only until the brand puts something in it or opens it early, and from then on it always shows, so the person's own choice is what is kept.
  - `src/lib/onboarding/sidebarFit.ts`
- `work_check_due` (rule, Work check due). A person sets the date, the task to wait for or the measure; the rule only shows the check once it is due, and with the delivery line on a measure looks from the later of Done and On for users.
  - `src/lib/work/service.ts`
- `work_delivery` (rule, Delivery line). Each rung on the delivery line reads evidence, GitHub's answer about a pull request and its checks or this copy's own commit and switches, so there is no choice in it for people to teach.
  - `src/lib/work/delivery/line.ts`
- `find_suggest` (rule, When the board suggests a tool that finds investors). The line shows on an investor board only while no tool that finds investors is connected, and Not for us hides it for the whole brand for good, so the brand's own answer is what is kept.
  - `src/lib/raise/find/find.ts`
- `firm_fit` (rule, Which investors on your lists fit what you're raising). A firm fits by what its own list says beside the founder's five answers, and the page shows those words and lets them leave any answer out; putting the firms a founder tends to pick first would make it a ranking of investors, which it must never be.
  - `src/lib/raise/brief/match.ts`
- `room_decline` (rule, Investor questions Ask the room turns down). Which questions are turned down follows fixed rules about terms, returns, advice and other investors, so it must never bend to what investors keep asking.
  - `src/lib/raise/room/chat/declines.ts`
- `paste_columns` (rule, Pasted columns read as fields). Each column is read by its header the same way for every brand, and the list shows how every column was read before an admin adds a row.
  - `src/lib/crm/paste/columns.ts`
- `list_templates` (rule, Starting stages and fields for a new list). A new list starts from the same stages and fields for every brand, and the team changes them in List settings, so it is a starting point rather than a choice YouGrow keeps making.
  - `src/lib/lists/templates.ts`
- `press_sources` (rule, Press figures an article may cite). A figure the press reported is kept only when its original states it, the publication's own research or a page we read with the figure on it, a fact anyone can check there, so there is no taste in it.
  - `src/lib/publishers/press.ts`
- `consent_check` (rule, Who may be emailed). Whether someone may be emailed follows what they agreed to and what the law asks, so it must never bend to what got opens or clicks.
  - `src/lib/ontology/consent.ts`
- `confirm_by_region` (rule, Confirming on for new ideas). Whether a new idea asks people to confirm follows the law and where the brand's data is kept, not results, so it must never bend to sign-ups or opens.
  - `src/lib/consent/confirmByRegion.ts`
- `idea_audience` (rule, Who an idea is for until a person picks). Until a person picks who an idea is for, what we write uses the people on your brand map or its sentence about your brand, word for word, and nothing when neither is there, so there is no choice in it to learn.
  - `src/lib/ideas/audience.ts`
- `idea_yes_step` (rule, Which step is an idea's yes). The first step after the waitlist is the yes until somebody picks another, which is the founder's own call about their idea and one tap to change, so results must not move it.
  - `src/lib/ideas/stepCounts.ts`
- `data_region` (rule, Where a founder's data is suggested to live). Where a founder's data is suggested to live is the region nearest their time zone, which they can change before they make their brand, so there is no taste or result in it to learn from.
  - `src/lib/signupLinks/region.ts`
- `page_first_draft` (rule, An idea page's first draft). The first draft, and a block added from Add a block, put what the idea or its founder already said or fixed words in the page's language into the same places for every brand, with no model call, and nothing goes live until an admin reads the checks and publishes it, so there is no taste in it to learn.
  - `src/lib/sites/blocks/firstDraft.ts`
- `page_checks` (rule, What stops an idea page going live). What stops a page going live follows fixed rules about the privacy link, the consent words, readable text, one heading and safe links, which keep visitors safe and the page lawful, so it must never bend to sign-ups.
  - `src/lib/sites/pages/checks.ts`
- `built_page_checks` (rule, What stops a page from your editor going live). What stops a page from your editor going live follows fixed rules about your waitlist, your privacy link, forms of its own and files that are missing or from other sites, which keep visitors safe and the page working, so it must never bend to sign-ups.
  - `src/lib/sites/built/checks.ts`
- `site_address_name` (rule, Name offered for a brand's own address). The name offered for your pages' address is your brand's own name in plain letters, which you can change before you take it, and most brands pick one once, so there is nothing to learn from.
  - `src/lib/sites/built/address.ts`
- `page_draft_floor` (rule, What Vizzy may put on an idea page). Vizzy keeps quotes word for word from your knowledge, numbers only from your sources and links only from your settings, the same for every brand, so a page never says something your brand didn't, and that must never bend to sign-ups.
  - `src/lib/sites/vizzy/floor.ts`
- `whats_new_presort` (rule, Pull requests What's new leaves out first). Which pull requests are left out before any AI follows fixed rules and your product's own labels, and a person sees and can change every one before anything is approved, so there is no taste in it to learn.
  - `src/lib/whatsNew/presort.ts`
- `newsletter_home` (rule, Which programme is suggested as the newsletter). The programme with the newest newsletter issue is only suggested, once, and a person confirms which programme is the newsletter, so there is nothing to learn.
  - `src/lib/newsletter/pick.ts`
- `newsletter_clippings` (rule, Clippings a newsletter's opening is written from). The opening is written from the clippings your team saved since the last issue, newest first, so your team already picks what goes in by saving it, and there is nothing to learn.
  - `src/lib/newsletter/clippings.ts`
- `figures_offered` (rule, Product figures offered for articles). The figures are offered by how often each thing happened, most frequent first, and an admin approves each one before an article may state it, so there is no choice in it to learn.
  - `src/lib/brandFigures/offers.ts`
- `slide_checks` (rule, What to look at on a carousel's slides). The checks say what can't be read on a phone, what looks soft, what is cut through and what a reader should be told is made up, so they must never bend to likes, and a person decides what to do about each one.
  - `src/lib/carousel/checks.ts`
- `release_checks` (rule, What to look at before a press release goes out). The checks hold a press release to the numbers the brand gave, to what reads as news, to what search engines take for spam and to the law on announcing a raise, so they must never bend to what gets sent anyway, and a person decides what to do about each one.
  - `src/lib/pressReleases/checks.ts`
- `edit_memory` (model call with no meter, Memory Bank memories). This is Memory Bank's own learner, which picks what to remember from each member's edits, and it is judged by the Edit mode changes and the LinkedIn and X drafts those memories shape.
  - `src/lib/agents/memoryBank.ts`
- `search_rerank` (model call with no meter, Search rerank). The ranking model only reorders the same search results by how well each answers the words asked, so it holds no taste of yours to learn.
  - `src/lib/search/rerank.ts`
