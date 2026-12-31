/**
 * Public surface of the tenant-isolation layer. Import from "@/lib/tenant"
 * everywhere — never reach into firestore.ts or call Firestore directly.
 */
export { forTenant, TenantCollection, TENANT_FIELD } from "./repository";
export type {
  TenantRepositories,
  FindOptions,
  WhereClause,
  UpdatePatch,
  UpdateWhereResult,
} from "./repository";
export {
  resolveTenantFromOrigin,
  resolveTenantForRequest,
  tenantContextFromClaims,
  resolveActiveTenant,
} from "./context";
export type { VerifiedClaims } from "./context";
export {
  getTenantById,
  getTenantByOrigin,
  getTenantsByPageTagOrigin,
  getTenantsByMailchimpAudience,
  getTenantsForUser,
  getTenantMembership,
  isStoppedBrand,
  listAllTenants,
  listOpenTenants,
  sendingDomainHeldElsewhere,
  listDomainGrants,
} from "./registry";
export {
  REGION_CONFIGS,
  DEFAULT_DATABASE_ID,
  databaseIdForRegion,
} from "./region";
export type { RegionConfig } from "./region";
export {
  knowledgeChunksRef,
  verifyOwner,
  listKnowledgeChunks,
  listKnowledgePages,
  deleteOwnerKnowledge,
  setKnowledgeTags,
  writeKnowledgeChunks,
  KNOWLEDGE_SUBCOLLECTION,
} from "./knowledge";
export type { KnowledgeChunkView, KnowledgeChunkWrite, KnowledgeChunkWriteResult, KnowledgePage } from "./knowledge";
export {
  performanceExemplarsRef,
  writePerformanceExemplar,
  listApprovedExemplars,
  deletePerformanceExemplars,
  PERFORMANCE_EXEMPLARS,
} from "./exemplars";
export type { ApprovedExemplarRow } from "./exemplars";
export {
  postPerformanceRef,
  upsertPostMetricSnapshot,
  writePostMeasurement,
  writePostReward,
  readPostPerformance,
  readPostPerformanceMany,
  listSettledForReward,
  listBaselineCohort,
  listScoredForChannel,
  POST_PERFORMANCE,
} from "./postPerformance";
export type { PostPerformanceBase } from "./postPerformance";
export {
  writePostPerfVector,
  findNearestPostVectors,
  POST_PERF_VECTORS,
} from "./postVectors";
export type { PostPerfVectorRow, PostPerfNeighbor } from "./postVectors";
export {
  createTenant,
  backfillTenantFavicon,
  changeMailchimpConfig,
  updateTenantConfig,
  setBrandStopped,
  sealTenantMailchimpKey,
  updateTenantSenderConfig,
  addTenantMember,
  addAllowedOrigin,
  removeAllowedOrigin,
  logDomainGrant,
  setTenantGitConnection,
  deleteTenantGitConnection,
  setTenantGitRepos,
  refreshTenantGitAppAccount,
  noteTenantGitDelivery,
  setTenantGitSeenRepos,
  pruneTenantGitSeenRepos,
  swapTenantGitToken,
  markTenantGitReconnect,
  clearTenantGitReconnect,
  setTenantSocialConnection,
  swapTenantSocialToken,
  deleteTenantSocialConnection,
  setSocialSubscription,
  getSocialSubscription,
  deleteSocialSubscription,
  setTenantLearnedChannelPatterns,
  noteAdminVisit,
  isActiveBrand,
  ACTIVE_BRAND_DAYS,
} from "./control";
export type { DomainGrantAudit, SocialSubscription } from "./control";
export { clockGap, googleNow } from "./serverClock";
export { readPageTagClaims, addPageTagClaim, setPageTagResult, removePageTagClaim, dropPageTagClaim } from "./pageTags";
export type { AddPageTagClaimResult } from "./pageTags";
export { siteAddressNamesOf, siteAddressOwner, takeSiteAddress, type TakeSiteAddress } from "./siteAddresses";
export { forgetMaking, makeSignupBrand, type SignupBrand, type SignupBrandResult } from "./signupBrand";
export { anySignupBrand, endSignupLink, listSignupBrandIds, listSignupLinks, makeSignupLink, openSignupLink, signupBrandIdOf } from "./signupLinks";
export {
  ORGANISATIONS,
  ORGANISATION_CHANGES,
  organisationIdFor,
  getOrganisation,
  isNamedByABrand,
  organisationIsEmpty,
  organisationMembership,
  listOrganisations,
  organisationsOwnedBy,
  ensureBrandOrganisation,
  attachBrandToOrganisation,
  makeOrganisationToLeaveFor,
  moveBrandToNewOrganisation,
  reusableOrganisationId,
  HOLD_MS,
  holdOrganisationId,
  hasOrganisationHold,
  dropOrganisationHold,
  WORK_LOOK_AFTER_MS,
  listBrandsWithWorkLeft,
  putOffWorkLeft,
  setOrganisationPlan,
  setOrganisationName,
  setOrganisationWorkTranscripts,
  setOrganisationOwners,
  setOrganisationCredits,
  organisationUserIds,
  recordOrganisationConnectionChange,
  OPERATOR_LABEL,
  scriptActor,
  organisationDrift,
  hasDrift,
} from "./organisations";
export type { AttachGuards, DriftBrand, EnsureOrganisationOptions, EnsureOrganisationResult, OrganisationConnectionChangeKind, OrganisationDrift, SetPlanResult } from "./organisations";
export { bringWorkAlong, countWorkToGiveBack, giveWorkBack, WORK_MOVE_RETRY_MS, WorkStaysError, type WorkBrought } from "./workMoves";
export { countLiveLaunches } from "./liveLaunches";
export {
  appendPatternVersion,
  listPatternVersions,
  getPatternVersion,
  LEARNED_PATTERN_VERSIONS,
} from "./patternVersions";
export {
  writeTrendingTopics,
  readTrendingTopics,
  readTrendingTopicsRaw,
  TRENDING_TOPICS,
} from "./trendingTopics";
export {
  recordLaunchDeletion,
  recordFieldErase,
  writeAuditObject,
  auditObjectPath,
  auditEntryId,
  ideasInAudit,
} from "./audit";
export type { AuditEntry, BrandDeletionAudit, FieldEraseAudit, LaunchDeletionAudit, LaunchDeletionCounts } from "./audit";
export { gcsAuditSink } from "./auditSink";
export type { AuditObjectSink } from "./auditSink";
export {
  beginBrandDeletion,
  closeOrganisation,
  countBrandKeys,
  eraseBrandKeys,
  eraseOrganisationTraces,
  findDeletedBrand,
  forgetBrandIn,
  hasTranscripts,
  organisationRows,
  organisationsOfBrand,
  removeBrandRecord,
  wholeBrandRows,
} from "./brandDeletion";
export type { BrandKeys, BrandOrganisations, BrandRows, DeletedBrand, DeletionStart, OrganisationRows, RowsPlace } from "./brandDeletion";
export { deleteLaunch, emitOutcome as writeAuditOutcome } from "./launchDeletion";
export type { DeleteLaunchResult } from "./launchDeletion";
export { setLaunchArchived } from "./launchArchive";
export type { ArchiveAction, SetArchiveResult } from "./launchArchive";
export { deriveFaviconUrl } from "./favicon";
export { creditReferral } from "./referral";
export type { CreditReferralResult } from "./referral";
export { verifySignupByToken } from "./verification";
export type { VerifyResult } from "./verification";
export {
  ActiveBrandClosedError,
  TenantError,
  TenantNotFoundError,
  TenantIsolationError,
  TenantValidationError,
} from "./errors";
export type { TenantContext } from "./types";
export {
  putConnectionKey,
  getConnectionKey,
  deleteConnectionKey,
} from "./connectionKeys";
export type { ConnectionKeyRecord } from "./connectionKeys";
export { putLaunchKey, getLaunchKey, deleteLaunchKey } from "./launchKeys";
export type { LaunchKeyRecord } from "./launchKeys";
export { putPageKey, getPageKey, deletePageKey } from "./pageKeys";
export type { PageKeyRecord } from "./pageKeys";
export { addPageReport, getPageReport, listPageReports, listPageReportsFor, movePageReportsFor, decidePageReport, deletePageReportsFor, PAGE_REPORT_REASONS, PAGE_REPORT_STATES, PAGE_REPORTS_LISTED } from "./pageReports";
export type { PageReportDecision, PageReportRecord, PageReportReason, PageReportState } from "./pageReports";
export { putPageTakedown, getPageTakedown, liftPageTakedown, pageTakedownId } from "./pageTakedowns";
export type { PageTakedownRecord } from "./pageTakedowns";
export { putRoomLink, getRoomLink, repointRoomLink, deleteRoomLink, deleteRoomLinksOf } from "./roomLinks";
export type { RoomLinkRecord } from "./roomLinks";
export { applyProductMessage } from "./productIngest";
export type { ApplyOutcome, ApplyMessageArgs } from "./productIngest";
export { isRateLimited } from "./rateLimit";
export { claimLifecycleSend } from "./lifecycleSend";
// The event history: context-level writers only. The raw transaction helpers stay in src/lib/tenant.
export {
  appendEvents,
  writeRecordWithEvents,
  blankFieldEvents,
  countFieldEvents,
  eraseHistory,
  eraseBrandHistory,
  repointHistoryPage,
} from "./ontologyEvents";
export type {
  RecordCollection,
  RecordOf,
  RecordPlan,
  RecordWriteResult,
  BlankOptions,
  BlankResult,
  HistoryStore,
  HistoryKey,
  RepointResult,
} from "./ontologyEvents";
// Consent (piece F): the one writer of a person's consent record and its proof.
export { forgetProductConsents, moveProductConsents, recordConsent } from "./consent";
// Messages to a person: the one writer of a message and its contact change, together.
export { joinHistory, movePersonMessages, recordPersonMessage } from "./personMessages";
export type { HistoryJoin, MessagesStart, MovePersonMessagesResult, PersonMessagePlan } from "./personMessages";
export type { RecordConsentOptions, RecordConsentResult } from "./consent";
// Consent (piece F2): what a send reads to ask the record, one getAll per 100 people.
export { CONSENT_READ_BATCH, readConsentDocs } from "./consentReads";
export type { ConsentDocs, ConsentDocsAsk } from "./consentReads";
// Agent actions: one record per suggestion and its agent.* trail. The transaction helpers stay in src/lib/tenant.
export {
  proposeAgentAction,
  transitionAgentAction,
  clearAgentActionDetails,
  dropIdFromOpenProposal,
  expireAgentActions,
  blankFieldInAgentActions,
  countFieldAgentActions,
} from "./agentActions";
export type { AgentProposal, AgentTransition, TransitionError } from "./agentActions";
// A fact Vizzy heard in a chat, kept with its decision and the chat's lines in one transaction.
export { keepSuggestedBusinessFact } from "./businessFacts";
export type { KeepBusinessFactInput, KeepBusinessFactResult } from "./businessFacts";
// Home's Your next action: the card per brand in its region, each step's decision in the same transaction.
export {
  readNextActionCard,
  claimNextActionWrite,
  releaseNextActionWrite,
  commitNextActionWrite,
  recordNextActionOutcome,
  forgetNextActionCard,
  trimOutcomes,
} from "./nextActionCards";
export type { ClaimResult, CommitResult, NextActionWrite, OutcomeInput, OutcomeError, OutcomeResult } from "./nextActionCards";
// The weeks of a brand's one number: their only writer.
export { eraseResultWeeks, readResultWeeks, resultWeekId, writeResultWeek } from "./resultWeeks";
export type { ResultWeekWrite } from "./resultWeeks";
// Translations: the brand's mark and daily call count, each in a transaction (the records through forTenant).
export { markTranslationsQueued, clearTranslationsQueued, takeTranslationCall } from "./translations";
export { takeVoiceInsightCall } from "./voiceInsights";
export { takeIdeaDraft } from "./ideaDrafts";
// The settings log: a setting and its version in one transaction (read the versions through forTenant).
export { commitSettingsChange, commitSettingsChanges, readSetting, settingsDocId, settingsVersionId } from "./settingsLog";
export type { SettingsChange, SettingsCommit, StoredSetting } from "./settingsLog";
// Only me views on People (piece C): the signed in member's own, saved with a rev check.
export { readMemberViews, commitMemberViews, memberViewsDocId } from "./memberViews";
export type { StoredMemberViews, MemberViewsCommit } from "./memberViews";
// Field values: the one writer, with their events, tags and an agent action's decision in one transaction.
export { setRecordFieldValues, repairFieldTags, moveRecordFieldValues, joinIntoContact, eraseFieldValuesPage, RECORD_BYTE_BUDGET } from "./recordFieldWrites";
export type { JoinContactResult } from "./recordFieldWrites";
export type { SetFieldValuesInput, SetFieldValuesResult, SetFieldValuesError, EraseFieldValuesPage } from "./recordFieldWrites";
export type { VersionCollection, ConnectionRecords, ActivityLog, ListEntryCollection } from "./repository";
// List entries (piece E): the one writer, each write with its events in one transaction.
export { addListEntries, moveListEntry, setListEntryValues, removeListEntry, undoListEntryRemoval, moveListEntries, eraseListEntries, forgetEntriesOfGoneRecords, countStaleEntries, ENTRY_BYTE_BUDGET } from "./listEntries";
export type { AddEntriesInput, AddEntriesResult, AddEntriesError, MoveEntryInput, MoveEntryResult, EntryWriteError, SetEntryValuesInput, SetEntryValuesResult, RemoveEntryResult, UndoRemovalResult, MoveListEntriesResult } from "./listEntries";
// Connected data: a connection and its activity in one transaction (read the records through forTenant).
export {
  createDataConnection,
  changeDataConnection,
  claimDataConnection,
  purgeDataConnection,
  countDataConnectionActivity,
  ACTIVITY_KEEP_DAYS,
  RECENT_LIMIT,
} from "./dataConnections";
export type { ActivityWrite, NewDataConnection, DataConnectionPatch, ChangePlan, ChangeResult, ConnectionClaim, PurgeCounts } from "./dataConnections";
// Organisation connections (Connectors 3): an organisation's sign in in the region it was
// connected from, and each brand's part as a brand record in its own region, given, changed and
// ended in three steps over two databases. The stage variants stay in src/lib/tenant.
export {
  ORGANISATION_CONNECTIONS,
  ORGANISATION_CONNECTION_ACTIVITY,
  REPAIR_AFTER_MS,
  brandRegions,
  provisionedRegions,
  newOrganisationConnectionId,
  createOrganisationConnection,
  getOrganisationConnection,
  findOrganisationConnection,
  listOrganisationConnections,
  listRegionOrganisationConnections,
  pageRegionOrganisationConnections,
  scanRegionOrganisationConnections,
  changeOrganisationConnection,
  countOrganisationConnectionActivity,
  purgeOrganisationConnection,
  givePart,
  changePart,
  endPart,
  removePartEntry,
  disconnectOrganisationConnectionRecord,
  repairParts,
} from "./organisationConnections";
export type {
  OrganisationStores,
  OrgActivityWrite,
  NewOrganisationConnection,
  OrganisationConnectionPatch,
  OrgChangePlan,
  OrgChangeResult,
  OrganisationPurgeCounts,
  OrganisationConnectionPage,
  SourceRef,
  BrandRef,
  StepTwoStage,
  GivePartInput,
  GivePartResult,
  ChangePartInput,
  ChangePartResult,
  EndPartInput,
  EndPartResult,
  RepairOutcome,
} from "./organisationConnections";
// Work (ADR-0020): an organisation's tasks and daily log, in regional databases, and its task
// counter; and the plan versions kept in Work, beside their tasks (K's Work slice).
export {
  WORK_TASKS,
  WORK_LOG,
  WORK_PLANS,
  workPlanId,
  withStepLink,
  saveWorkPlanVersion,
  getWorkPlan,
  listWorkPlans,
  removeWorkPlanText,
  newWorkTaskId,
  newWorkLogId,
  newWorkImportId,
  createWorkTask,
  changeWorkTask,
  deleteWorkTask,
  noteWorkTaskSessions,
  appendWorkLog,
  appendWorkLogOnce,
  getWorkTask,
  findWorkTask,
  findWorkTaskByRef,
  listWorkTasks,
  listWorkChecks,
  countWorkTasks,
  hasWholeBusinessTasks,
  listWorkLog,
  listTaskLog,
  listTaskDecisions,
  countWorkLog,
  eraseOrganisationWork,
  repointBrandWork,
  WorkMoveCutShortError,
  countBrandWork,
  reposOfWork,
  sendAfterTasks,
  whoseWorkIn,
  brandWorkHome,
  createSuggestedWorkTask,
  saveDraftedWorkLog,
  findWorkLogRow,
  getWorkLogRow,
  // The weekly retro's entry (learning loops step 6): written once per organisation and week by the loops lane.
  RETRO_LOG_TOOL,
  retroRowId,
  appendRetroRow,
  // Work's delivery line (ADR-0038): written only by the delivery lane, read across organisations by it alone.
  wakesDelivery,
  recordWorkDelivery,
  listDueWorkDeliveries,
  deferWorkDeliveries,
  pageWorkLogSteps,
  pageWorkTasksForDeliverySeed,
} from "./work";
export type {
  StillMine,
  WorkStores,
  WorkWrite,
  WorkWriteOpts,
  NewWorkTask,
  WorkTaskPatch,
  WorkChangePlan,
  WorkChangeResult,
  NewWorkLogRow,
  WorkRead,
  WorkEraseCounts,
  SuggestionAccept,
  SuggestedTaskResult,
  DraftAccept,
  DraftedRowResult,
  NewWorkPlanVersion,
  WorkPlanSaved,
  WorkPlanTextRemoved,
  NewDeliveryRow,
  DeliveryPlan,
  DeliveryRecorded,
  DueCursor,
} from "./work";
// Coding sessions (K's Work slice): one Claude Code chat recorded through a person's Work key, and
// its summaries and notes, in the regional database of the key's brand.
export {
  WORK_SESSIONS,
  WORK_SESSION_NOTES,
  getWorkSession,
  findWorkSession,
  listWorkSessionsOfTask,
  listWorkSessionsOfKey,
  countWorkSessionsOfKey,
  countUnlinkedWorkSessionsStarted,
  countWorkSessionsStarted,
  lastDaysBetween,
  listUnlinkedWorkSessions,
  listSummarisedSessionsOfBrand,
  listWorkSessionNotes,
  getWorkSessionNote,
  changeWorkSession,
  addWorkSessionNote,
  removeWorkSessionNoteText,
  deleteWorkSession,
  unlinkTaskSessions,
  sumWorkTranscriptBytes,
} from "./workSessions";
export type { WorkSessionStores, WorkSessionRead, WorkSessionChange, NewWorkSessionNote, WorkSessionNoteAdded, WorkSessionNoteTextRemoved, TaskSessionsUnlinked } from "./workSessions";
// Work keys (K's Work slice): a person's key for their coding agent or a script, in the control plane.
export { WORK_KEYS, createWorkKey, getWorkKey, listWorkKeysByUser, listWorkKeysByBrand, listWorkKeysByBrands, hasLiveWorkKeyIn, revokeWorkKey, touchWorkKey, reserveWorkKeyDay, addWorkKeyTranscriptBytes, noteWorkKeyHook } from "./workKeys";
// Pages people built in their own editor (Work task 28): Cloud Storage in a deployment, a folder in npm run local.
export { builtPageStoreOf, DRAFT_BUCKET_ENV, newBuiltDraftId } from "./builtPageStore";
export type { BuiltPageOwner, BuiltPageStore, BuiltPageStores } from "./builtPageStore";
export { livePageStoreOf, newLiveId, newPreviewId, randomName } from "./livePageStore";
export type { LiveFile, LiveHost, LivePageStore, LivePageStores } from "./livePageStore";
export { clearLivePage, clearPreview, clearPreviewsOf, hasLivePages, keepAddress, livePagesOf, previewName, previewsOf, rebuildAddress } from "./liveAddresses";
export type { AddressUpkeep, LiveDeps } from "./liveAddresses";
// Coding sessions' transcript parts (K's Work slice): Cloud Storage in a deployment, a folder in npm run local.
export { TRANSCRIPT_BUCKET_ENV, transcriptBucketFor, transcriptPartName, transcriptStoreOf, gcsTranscriptStore, localTranscriptStore, deleteSessionTranscript } from "./workTranscripts";
export type { TranscriptStore, TranscriptStores, TranscriptPartInfo, TranscriptPartMeta } from "./workTranscripts";
export type { WorkKeyRevoke, WorkKeyReservation } from "./workKeys";
// Work's delivery line (ADR-0038): what this copy knows about itself, one control plane document per backend.
export { DELIVERY_COPY, readDeliveryCopy, writeDeliveryCopy } from "./deliveryCopy";
// How you ship (WORK_SHIP_PATH_ENABLED): one learned path per organisation and repo, beside its tasks, and the daily run's bookmark.
export { WORK_SHIP_PATHS, workShipPathId, forgetWorkShipPaths, getWorkShipPath, listWorkShipPaths, writeWorkShipPath } from "./workShipPaths";
export type { WorkShipPathRead } from "./workShipPaths";
// Rules for a brand's coding agents (WORK_RULES_ENABLED): one document a rule, in the brand's region.
export { WORK_RULES, listWorkRules, changeWorkRule } from "./workRules";
export { WORK_REFS, IMPORT_HOLD_MS, allocateWorkRefs, raiseWorkRefs, peekWorkRefs, peekImportRefs, claimImportRefs, releaseImportRefs, deleteWorkRefs } from "./workRefs";
export type { ImportRefsPeek } from "./workRefs";
// Who may act for an organisation, read live.
export { organisationContextFor, verifiedPersonOf, isBrandAdminLive, isBrandAdminByRow, mayMoveBrand } from "./organisationContext";
export type { BrandMoveCheck, BrandMoveRefusal, OrganisationContext, VerifiedPerson } from "./organisationContext";
// Connected data sign in states: made at Sign in, claimed once by the callback, then deleted.
export { createConnectionState, consumeConnectionState, STATE_VALID_MS } from "./dataConnectionStates";
export type { NewConnectionState, StoredConnectionState, ConsumeOutcome } from "./dataConnectionStates";
export { CONNECTOR_OAUTH_CLIENTS, CLIENT_KEEP_DAYS, getConnectorOAuthClient, keepConnectorOAuthClient, forgetConnectorOAuthClient } from "./connectorOAuthClients";
export type { ConnectorOAuthClient } from "./connectorOAuthClients";
// Emailed codes and links for password sign-in: one hashed code and one hashed link per account,
// each checked in a transaction.
export {
  putEmailCode,
  checkEmailCode,
  claimEmailCodeSend,
  deleteEmailCode,
  putEmailLink,
  checkEmailLink,
  deleteEmailLink,
  EMAIL_CODE_VALID_MS,
  EMAIL_CODE_MAX_TRIES,
  EMAIL_CODE_SENDS_PER_HOUR,
  EMAIL_CODE_WRONG_PER_DAY,
  EMAIL_LINK_VALID_MS,
} from "./emailCodes";
export type { EmailCodeCheck, EmailCodeSendClaim, EmailLinkCheck } from "./emailCodes";
export type { SendClaimArgs, SendClaimOutcome } from "./lifecycleSend";
export type { RateLimitConfig } from "./rateLimit";
