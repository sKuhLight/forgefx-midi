export { FM3_PARAMS, FM3_PARAMS_BY_FAMILY, FM3_FAMILIES } from './params.js';
// Declared duplicate-address table for this device: 22 FLANGER canonical/legacy
// alias groups (`FLANGER_*` current symbol, `OLD_FLANGER_*` firmware-legacy
// symbol at the same paramId). Consumed by `resolveParamAddress` /
// `resolveParamByName`; exported here so the JSON catalog can ship it.
export { FM3_PARAM_ADDRESS_ALIASES, type ParamAddressAlias } from '../common/paramAddress.js';
// Discrete-ordinal classification overlay (param firmware symbol -> maxOrdinal),
// FM3 family-join: the enum-flow correction routed DISCRETE (sub 09 00).
export {
  FM3_FAMILY_JOIN_DISCRETE,
  FM3_FAMILY_JOIN_PROVENANCE,
  type Fm3FamilyJoinProvenance,
} from './discreteOverlay.js';
export {
  FM3_RANGES,
  FM3_RANGE_SECTIONS,
  FM3_UNMAPPED_SECTIONS,
  type Fm3ParamRange,
  type Fm3RangeFamilyMeta,
} from './ranges.generated.js';
export { FM3_ROSTERS, type Fm3TypeModel } from './rosters.generated.js';
export { FM3_ENUM_OVERRIDES } from './enumOverrides.js';
export { FM3_CAB_IRS } from './cabIrs.generated.js';

/**
 * Firmware the bundled FM3 tables (ranges, enum labels, strides, layouts) were derived from.
 * A device on another firmware can differ from the catalog; consumers compare against this
 * to tell "matches the catalog" from "may have drifted".
 *
 * `firmware` is formatted `${major}.${minor}` (for example `'12.0'`); `null` means unknown.
 */
export const FM3_CATALOG_BASELINE: Readonly<{ firmware: string | null }> = { firmware: '12.0' };

/** Section inventory of the catalog's editor cache (tags, families, record counts). See `catalogSections.ts`. */
export { FM3_CATALOG_SECTIONS } from './catalogSections.js';

export {
  FM3_EFFECT_ID_TABLE,
  FM3_EFFECT_IDS,
  FM3_FAMILY_BY_EFFECT_ID,
  fm3EffectId,
  fm3CrossBlockEffectId,
  type Fm3EffectIdEntry,
  type Fm3EffectAddressing,
} from './effectIds.js';
export { FM3_LAYOUTS } from './layouts.generated.js';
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
// to this device's catalog with `resolveBlockVisuals(FM3_PARAMS_BY_FAMILY[family], family, …)`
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
  FM3_FC_EFFECT_ID,
  FM3_FC_SWITCHES,
  FM3_FC_VIEWS,
  FM3_FC_LAYOUTS,
  FM3_FC_CONFIGS_PER_LAYOUT,
  FM3_FC_CONFIGS,
  FM3_FC_LABEL_LEN,
  FM3_FC_PARAMS_WIDTH,
  FM3_FC_FIELDS,
  FM3_FC_CATEGORIES,
  FM3_FC_COLORS,
  FM3_FC_LABEL_MODES,
  fm3FcConfigIndex,
  fm3FcParamId,
  fm3FcDecodeLabel,
  fm3FcEncodeLabel,
  type Fm3FcField,
  type Fm3FcFieldDef,
} from './footController.js';
export {
  FM3_MOD_EFFECT_ID,
  FM3_MOD_SLOT_COUNT,
  FM3_MOD_SOURCE_PEDAL1,
  FM3_MOD_SOURCES,
  FM3_MOD_FIELDS,
  fm3ModSlotEid,
  fm3ModParamId,
  fm3ModBindFrames,
  type Fm3ModField,
  type Fm3ModFieldDef,
} from './modifiers.js';
export {
  FM3_FC_FUNCTIONS,
  FM3_FC_CHANNELS,
  fm3FcFunctions,
  type Fm3FcSlotType,
  type Fm3FcSlot,
  type Fm3FcFunctionDef,
} from './fcFunctions.js';
export {
  FM3_MONITOR_PARAMS,
  fm3MonitorParamsFor,
  fm3MonitorDb,
  type Fm3MeterRole,
  type Fm3MonitorParamDef,
} from './meters.js';
export { FM3_HELP_OVERRIDES } from './help.js';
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