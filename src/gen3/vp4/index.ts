export { VP4_PARAMS, VP4_PARAMS_BY_FAMILY, VP4_FAMILIES } from './catalogSurface.js';
// Editor-derived SUPPLEMENTARY metadata (tier C: no wire id, never in VP4_PARAMS):
// the one setup control outside the catalogue surface plus the nine display-only
// editor effect-type tables (UI grouping — NOT enum overrides / set-by-name).
export {
  VP4_EDITOR_SUPPLEMENTARY,
  VP4_EDITOR_TYPE_TABLES,
  vp4EditorTypeTable,
} from './editorSupplementary.js';
export type {
  EditorSupplementaryEntry,
  EditorSupplementaryTypeTable,
} from '../../editorSupplementary.js';
// Editor-derived DISPLAY CONTRACTS (label / widget / meter scale) — one row per
// VP4 param, every row EXPLICITLY unqualified (raw passthrough). No calibration:
// the editor declares no wire→display transform and VP4-F7 stays open.
export {
  VP4_DISPLAY_SOURCE,
  VP4_DISPLAY_UNQUALIFIED_REASON,
  VP4_DISPLAY_CONTRACTS,
  VP4_CALIBRATED_DISPLAY,
  VP4_METER_CONTROLS,
  VP4_METER_RANGE_COUNT,
  vp4DisplayContract,
  vp4MeterControl,
  vp4IsDisplayCalibrated,
} from './displayContracts.js';
export type {
  Vp4CalibratedDisplay,
  Vp4DisplayContract,
  Vp4LabelContext,
  Vp4MeterRange,
  Vp4WidgetContext,
} from './displayContracts.js';
export {
  VP4_UNHOSTABLE_FAMILIES,
  VP4_MINE_PARAMS_RAW,
  VP4_MINE_PARAMS_BY_FAMILY_RAW,
  Vp4QuarantinedFamilyError,
  isVp4FamilyQuarantined,
  vp4FamilyParams,
  type Vp4UnhostableFamily,
} from './catalogSurface.js';
export {
  VP4_FIRMWARE_MODEL_NAMES,
  VP4_MODEL_NAME_EVIDENCE,
  VP4_DEVICE_TRUE_ENUM_FALLBACKS,
  vp4ModelNames,
  type Vp4ModelNameFamily,
  type Vp4ModelNameEvidence,
} from './firmwareModelNames.js';
export {
  VP4_MODEL_ID,
  FN_PARAMETER,
  TC_DISCRETE,
  TC_CONTINUOUS,
  TC_SAVE,
  VP4_BYPASS_ON_NORMALIZED,
  VP4_BYPASS_OFF_NORMALIZED,
  encodeVp4Float,
  decodeVp4Float,
  buildVp4SetParam,
  buildVp4SetBypass,
  buildVp4Save,
  parseVp4WriteEcho,
  isVp4SaveAck,
  buildVp4Frame,
  type Vp4WriteEcho,
} from './setParam.js';
export {
  VP4_STRUCTURE_EFFECT_ID,
  VP4_STRUCTURE_PARAM_ID,
  TC_STRUCTURE_BLOB,
  buildVp4GetStructureBlob,
  parseVp4StructureBlob,
  isVp4StructureBlobReply,
  type Vp4ChainSlot,
  type Vp4StructureBlob,
} from './structureBlob.js';
