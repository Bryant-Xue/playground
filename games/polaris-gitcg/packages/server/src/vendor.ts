/**
 * Node 22 兼容的 @gi-tcg/core & @gi-tcg/data 运行时桥接层。
 */
import type * as CoreTypes from '@gi-tcg/core';
import type loadDataType from '@gi-tcg/data';
// @ts-expect-error 运行时由 scripts/build-vendor.mjs 编译生成
import * as VendorRuntime from '../vendor/vendor-gitcg.mjs';

const runtime = VendorRuntime as typeof CoreTypes & { loadGitcgData: typeof loadDataType };

export type GameInstance = CoreTypes.Game;
export const Game = runtime.Game;
export const CURRENT_VERSION = runtime.CURRENT_VERSION;
export const VERSIONS = runtime.VERSIONS;
export const ActionValidity = runtime.ActionValidity;
export const PbDiceType = runtime.PbDiceType;
export const PbPhaseType = runtime.PbPhaseType;
export const PbEntityArea = runtime.PbEntityArea;
export const PbEntityType = runtime.PbEntityType;
export const PbDamageType = runtime.PbDamageType;
export const PbReactionType = runtime.PbReactionType;
export const PbHealKind = runtime.PbHealKind;
export const PbAuraType = runtime.PbAuraType;
export const createRpcResponse = runtime.createRpcResponse;
export const exposeState = runtime.exposeState;
export const loadGitcgData = runtime.loadGitcgData;

export type * from '@gi-tcg/core';
