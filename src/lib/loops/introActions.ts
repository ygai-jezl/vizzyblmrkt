import type { TenantContext } from "@/lib/tenant/types";
import {
  checkEditRules,
  editEditRules,
  forgetEditRules,
  goBackEditRules,
  keepEditRules,
  setEditLearningPaused,
  undoEditRules,
  type EditActionDeps,
  type EditActionError,
  type EditActionResult,
  type EditOp,
} from "./editLoops/actions";
import { INTRO_EDIT_LOOP } from "./editLoops/intro";

/**
 * The person actions on the rules Vizzy learned for an intro channel (Work task 32, piece 2):
 * every edit loop's actions (./editLoops/actions.ts) for the intro loop, under the names the
 * Raise kit has always used. Server only.
 */

export type IntroOp = EditOp;
export type IntroActionError = EditActionError;
export type IntroActionResult = EditActionResult;
export type IntroActionDeps = EditActionDeps;

export const undoIntroRules = (ctx: TenantContext, scope: unknown, deps: IntroActionDeps = {}) => undoEditRules(ctx, INTRO_EDIT_LOOP, scope, deps);

export const checkIntroRules = (input: { rules: unknown }) => checkEditRules(input, INTRO_EDIT_LOOP.limits);

export const editIntroRules = (ctx: TenantContext, scope: unknown, input: { rules: unknown }, deps: IntroActionDeps = {}) => editEditRules(ctx, INTRO_EDIT_LOOP, scope, input, deps);

export const forgetIntroRules = (ctx: TenantContext, scope: unknown, deps: IntroActionDeps = {}) => forgetEditRules(ctx, INTRO_EDIT_LOOP, scope, deps);

export const setIntroLearningPaused = (ctx: TenantContext, paused: boolean, deps: IntroActionDeps = {}) => setEditLearningPaused(ctx, INTRO_EDIT_LOOP, paused, deps);

export const keepIntroRules = (ctx: TenantContext, input: { cardId?: unknown; scope?: unknown }, deps: IntroActionDeps = {}) => keepEditRules(ctx, INTRO_EDIT_LOOP, input, deps);

export const goBackIntroRules = (ctx: TenantContext, input: { cardId?: unknown; scope?: unknown }, deps: IntroActionDeps = {}) => goBackEditRules(ctx, INTRO_EDIT_LOOP, input, deps);
