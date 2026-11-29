export { FM9_PARAMS, FM9_PARAMS_BY_FAMILY, FM9_FAMILIES } from './params.js';
// Editor-name joins onto unnamed device-cache slots (tier B: resolved id, NOT
// hardware-verified) — the provenance registry for the 11 joined FM9_PARAMS rows.
export {
  FM9_EDITOR_TIER_B_JOINS,
  FM9_EDITOR_TIER_B_NAMES,
  fm9EditorTierBJoin,
  type EditorJoinedParam,
  type EditorJoinEvidenceClass,
} from './editorJoins.js';
// Discrete-ordinal classification overlay (param firmware symbol -> maxOrdinal).
// Params the enum/range paths classify continuous but the device treats as
// ORDINALS; routed DISCRETE (sub 09 00) so the device stores the right value.
export { FM9_ROUNDTRIP_DISCRETE } from './discreteOverlay.js';
export { FM9_ENUM_OVERRIDES } from './enumOverrides.generated.js';
export { FM9_CAB_IRS } from './cabIrs.generated.js';

/**
 * Firmware the bundled FM9 tables were derived from. Not established for the FM9 data, so
 * `null`: consumers must not assume a catalog firmware for this device.
 *
 * When known, `firmware` is formatted `${major}.${minor}` (for example `'12.0'`); `null`
 * means unknown.
 */
export const FM9_CATALOG_BASELINE: Readonly<{ firmware: string | null }> = { firmware: null };

/** Section inventory of the catalog's editor cache (tags, families, record counts). See `catalogSections.ts`. */
export { FM9_CATALOG_SECTIONS } from './catalogSections.js';

export {
  FM9_RANGES,
  FM9_RANGE_SECTIONS,
  FM9_UNMAPPED_SECTIONS,
  type Fm9ParamRange,
  type Fm9RangeFamilyMeta,
} from './ranges.generated.js';
export {
  FM9_EFFECT_ID_TABLE,
  FM9_EFFECT_ID_TABLE_EVIDENCE,
  FM9_EFFECT_IDS,
  FM9_FAMILY_BY_EFFECT_ID,
  fm9EffectId,
  fm9CrossBlockEffectId,
  type Fm9EffectIdEntry,
  type Fm9EffectAddressing,
} from './effectIds.js';
export { FM9_LAYOUTS } from './layouts.generated.js';
export {
  normalizeWidget,
  EDITOR_WIDGET_KINDS,
  parseCrossToken,
  crossBlockEffectId,
  type DeviceEditorLayouts,
  type EditorBlockLayout,
  type EditorLayoutVariant,
  type EditorLayoutPage,
  type EditorLayoutRow,
  type EditorLayoutControl,
  type EditorControlPlacement,
  type EditorCrossBlockRef,
  type EditorCrossToken,
  type CrossBlockRefKey,
  type FamilyFirstEffectIds,
  type CrossBlockSpanLookup,
  type EditorWidgetKind,
  type EditorFwRange,
} from '../../editorLayouts.js';
// Block visuals (read-only graph displays): role tables + graph-slot normalisation. Pure; bind it
// to this device's catalog with `resolveBlockVisuals(FM9_PARAMS_BY_FAMILY[family], family, …)`
// or use `blockVisuals(model, …)` from `devices/gen3`.
export {
  BLOCK_VISUAL_DEFS,
  DYNAMICS_CURVE_ROLES,
  VISUAL_KINDS,
  VISUAL_KEYS,
  resolveBlockVisuals,
  visualFamilies,
  graphSlotKey,
  stampGraphKeys,
  layoutParamIds,
  type BlockVisual,
  type VisualDef,
  type VisualKind,
  type VisualKey,
  type VisualMode,
  type VisualRole,
  type VisualRefinement,
  type VisualCatalogParam,
  type ResolveVisualsOptions,
  type GraphSlotKey,
  type GraphSlotContext,
} from '../../visuals.js';
export { gen3RosterSpan } from '../axe-fx-iii/blockTypes.js';
export {
  FM9_MONITOR_PARAMS,
  fm9MonitorParamsFor,
  fm9MonitorDb,
  type Fm9MeterRole,
  type Fm9MonitorParamDef,
} from './meters.js';
export {
  FM9_FC_EFFECT_ID,
  FM9_FC_LAYOUTS,
  FM9_FC_SWITCH_SLOTS_PER_LAYOUT,
  FM9_FC_CONFIGS_PER_LAYOUT,
  FM9_FC_CONFIGS,
  FM9_FC_PARAMS_WIDTH,
  FM9_FC_FIELDS,
  FM9_FC_CUR_LAYOUT_BASE,
  FM9_FC_CUR_WINDOW_BASE,
  FM9_FC_CATEGORIES,
  FM9_FC_LABEL_MODES,
  fm9FcConfigIndex,
  fm9FcParamId,
  type Fm9FcField,
  type Fm9FcFieldDef,
} from './footController.js';
export {
  FM9_MOD_EFFECT_ID,
  FM9_MOD_SLOT_COUNT,
  FM9_MOD_FIELDS,
  fm9ModSlotEid,
  fm9ModParamId,
  fm9ModBindFrames,
  type Fm9ModField,
  type Fm9ModFieldDef,
} from './modifiers.js';
export { FM9_HELP_OVERRIDES } from './help.js';
export {
  GEN3_HELP,
  GEN3_COMMON_PARAM_HELP,
  blockHelpFor,
} from '../help.js';
export {
  resolveHelp,
  type BlockHelp,
  type ParamHelp,
  type BlockHelpEntry,
  type HelpCatalog,
  type BlockHelpOverride,
  type HelpOverrides,
} from '../helpTypes.js';