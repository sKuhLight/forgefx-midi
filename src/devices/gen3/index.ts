/**
 * Modern Fractal family descriptor entry point
 * (`forgefx-midi/devices/gen3`). Entry exports: `AXEFX3_DESCRIPTOR`,
 * `FM3_DESCRIPTOR`, `FM9_DESCRIPTOR`, `VP4_DESCRIPTOR` (plus the
 * `MODERN_FRACTAL_DESCRIPTORS` enumeration). VP4 keeps its
 * writes-gated behavior exactly as configured in `configs/vp4.ts`.
 *
 * VP4 READ-ONLY shared-core ops are exported here too (`vp4Reads.ts`): the
 * fn-0x01 read envelope at model 0x14, the definition-walk requests/parsers,
 * and the structure-blob read (also reachable as
 * `VP4_DESCRIPTOR.reader.readPresetStructure`). Their per-op status is
 * `VP4_READ_OPS`; the unresolved list is `VP4_READ_GATES`.
 *
 * Also exports the gen-3 preset codec pipeline for server-side consumers:
 * dump framing (`parsePresetDump`, `retargetPresetDumpToEditBuffer`),
 * raw-patch unpack + Huffman + CRC (`decodeRawPatch`), the structured body
 * decode (`decodeGen3Body`, `decodeGen3PresetDump`), and the FM3-verified
 * generic per-block param extraction (`readBlockParams`, blockParams.ts).
 * `blockStateParams` (blockState.ts) resolves a block family's Scene Ignore /
 * Bypass Mode params per model, with their firmware gates.
 */
export * from './device.js';

// ── VP4 READ-ONLY shared-core ops ───────────────────────────────────
// The reads the VP4 device exposes beyond the unified tool surface. The
// structure blob is ALSO a reader method (`VP4_DESCRIPTOR.reader.
// readPresetStructure`); the fn-0x01 read envelope and the definition walk are
// typed builders/parsers here because they drive a caller-supplied transport
// (`Am4ReadTransport`) rather than the connection. No write is reachable
// through any of them — every builder refuses non-read actions. What is
// validated vs gated per op is in `VP4_READ_OPS` / `VP4_READ_GATES`.
export {
  buildVp4ReadRequest,
  buildVp4DefinitionRequests,
  walkVp4Definitions,
  mapVp4StructureBlob,
  readVp4PresetStructure,
  VP4_READ_ACTIONS,
  VP4_READ_OPS,
  VP4_READ_GATES,
  VP4_DEFINITION_REGISTERS,
  VP4_DEFINITION_PARSERS,
} from './vp4Reads.js';
export type { Vp4ReadOpId, Vp4ReadOpStatus } from './vp4Reads.js';

export {
  parsePresetDump,
  parsePresetBank,
  serializePresetDump,
  extractPresetName,
  retargetPresetDumpToEditBuffer,
  HEADER_LEN,
  CHUNK_LEN,
  FOOTER_LEN,
  CHUNKS_PER_PRESET,
  PRESET_DUMP_LEN,
} from './presetDump.js';
export type { ParsedPresetDump } from './presetDump.js';

export {
  decodeRawPatch,
  isEmptyRawPatch,
  computeRawPatchCrc,
  computeRawPatchXor,
  crc16ccitt,
  huffmanUncompress,
} from './presetHuffman.js';
export type { DecodedRawPatch } from './presetHuffman.js';

export {
  decodeGen3Body,
  decodeGen3PresetDump,
  effectName,
  modelName,
  getProfile,
  MODEL_AXE_FX_III,
  MODEL_FM3,
  MODEL_FM9,
} from './presetBody.js';
export type {
  Gen3PresetBody,
  Gen3DecodedPreset,
  Gen3GridCell,
  Gen3Block,
  Gen3BlockChannel,
  Gen3Modifier,
  Gen3SceneController,
} from './presetBody.js';

export {
  effectRoster,
  blockRefForEid,
  slugForEffectId,
  blockInstances,
  assertInstanceAddressable,
  UnknownInstanceCountError,
} from './roster.js';

export {
  readBlockParams,
  readBlockParamsForModel,
  gen3BlockParamModel,
  hasBlockParamModel,
  modelsFromBlocks,
  FM3_BLOCK_PARAM_TABLES,
  FM3_BODY_LAYOUT,
} from './blockParams.js';
export type {
  Gen3BlockParamTables,
  Gen3BodyLayout,
  DecodedBlock,
  DecodedBlockParam,
} from './blockParams.js';
export {
  blockStateParams,
  hasBlockStateParams,
  firmwareAtLeast,
  formatBlockStateFirmware,
  BLOCK_STATE_MODELS,
  MUTING_BYPASS_MODES,
  isMutingBypassMode,
  mutingBypassOrdinals,
} from './blockState.js';
export type { BlockStateParam, BlockStateParams, BlockStateFirmware } from './blockState.js';

export {
  findBlockHeader,
  paramByteOffset,
  writeBlockParam,
  valueToRaw,
  typeParamForFamily,
} from './blockParams.js';
export type { RawWritableParam } from './blockParams.js';

export {
  authorGen3PresetFromIR,
  authorGen3PresetFromIRFull,
  reconcileBlockAnchors,
} from './presetAuthorIr.js';
export type {
  IrAuthorParam,
  IrAuthorBlock,
  IrAuthorPreset,
  AuthoredParamRecord,
  AuthoredBlockRecord,
  AuthoredSkip,
  AuthorIrResult,
  AuthorIrFullResult,
  BlockAnchor,
} from './presetAuthorIr.js';

export {
  buildGen3Body,
  buildCatalogBlock,
  writeSceneNames,
  synthGrid,
  assignGridEffectIds,
  assignFm3GridEffectIds,
  hasSynthModel,
  defaultScaffold,
  defaultScaffoldSyx,
  scaffoldTrailingSize,
  FM3_BLOCK_GEOMETRY,
  FM9_BLOCK_GEOMETRY,
  AXE3_BLOCK_GEOMETRY,
} from './presetSynth.js';
export type {
  SynthPreset,
  SynthBlock,
  SynthParam,
  SynthGridCell,
  SynthPlacedBlock,
  SynthSkip,
  SynthBodyResult,
  Gen3BlockTemplate,
  CatalogBlockRecord,
} from './presetSynth.js';

export { validateGen3Preset } from './presetValidate.js';
export type { Gen3ValidationResult } from './presetValidate.js';

// Block visuals (read-only graph displays) resolved against each device's own catalog.
export { blockVisuals, gen3VisualModel, hasBlockVisuals } from './visuals.js';
export {
  graphSlotKey,
  stampGraphKeys,
  layoutParamIds,
  resolveBlockVisuals,
  DYNAMICS_CURVE_ROLES,
} from '../../visuals.js';
export type {
  BlockVisual,
  ResolveVisualsOptions,
  VisualKind,
  VisualKey,
  VisualMode,
  VisualRole,
  GraphSlotKey,
  GraphSlotContext,
} from '../../visuals.js';
// Per-block visual data descriptors (curves, markers, meters) for the modern
// family; every frame is delegated to the existing gen-3 builders. See
// `visualData.ts`.
export {
  gen3VisualModelByte,
  gen3VisualFamilies,
  gen3BlockVisual,
  gen3VisualParam,
  buildGen3VisualCurvePoll,
  isGen3VisualCurveResponse,
  parseGen3VisualCurve,
  buildGen3VisualValuePoll,
  isGen3VisualValueResponse,
  parseGen3VisualValue,
  gen3VisualMeterDb,
  type Gen3VisualModel,
  type Gen3VisualEncoding,
  type Gen3VisualParamDef,
  type Gen3BlockVisual,
} from './visualData.js';
// ── File / transfer layer (offline formats) ─────────────────────────
// SysEx frame envelope for the transfer groups.
export {
  SYSEX_START,
  SYSEX_END,
  FRACTAL_MANUFACTURER_ID,
  buildFractalFrame,
  readFractalFrame,
  splitFractalFrames,
} from './frame.js';
export type { FractalFrame } from './frame.js';

// System + Global Blocks + Foot Controller dump (0x43 request, 0x51/0x52/0x53).
export {
  SYSTEM_DUMP_FUNCS,
  SYSTEM_DUMP_HEADER_PAYLOAD_LEN,
  SYSTEM_DUMP_CHUNK_PAYLOAD_LEN,
  SYSTEM_DUMP_FOOTER_PAYLOAD_LEN,
  SYSTEM_DUMP_CHUNK_WORDS,
  SYSTEM_DUMP_CANONICAL_WORDS,
  SYSTEM_DUMP_CANONICAL_FRAMES,
  SYSTEM_DUMP_MAX_WORDS,
  buildSystemDumpRequest,
  systemDumpFrameCount,
  parseSystemDump,
  parseSystemDumpFrames,
} from './systemDump.js';
export type { ParsedSystemDump } from './systemDump.js';

// FullRes cab IR (0x67/0x68/0x69) — receive-only, injected XTEA key.
export {
  FULLRES_IR_FUNCS,
  FULLRES_IR_HEADER_PAYLOAD_LEN,
  FULLRES_IR_CHUNK_PAYLOAD_LEN,
  FULLRES_IR_FOOTER_PAYLOAD_LEN,
  FULLRES_IR_CHUNK_WORDS,
  FULLRES_IR_CHUNKS,
  FULLRES_IR_TOTAL_WORDS,
  FULLRES_IR_TOTAL_BYTES,
  FULLRES_IR_FRAMES,
  FULLRES_IR_PAIR_COUNT,
  fullResIrFrameCount,
  parseFullResIr,
  parseFullResIrFrames,
  decryptFullResIr,
} from './fullResIr.js';
export type { ParsedFullResIr } from './fullResIr.js';
export type { XteaRecordKey, XteaDecryptOptions } from '../../shared/xtea.js';

// Generic large-record cab group (0x5A/0x5B/0x5C), write framing only.
export {
  CAB_GROUP_FUNCS,
  CAB_GROUP_HEADER_PAYLOAD_LEN,
  CAB_GROUP_CHUNK_WORDS,
  CAB_GROUP_CHUNK_PAYLOAD_LEN,
  CAB_GROUP_FOOTER_PAYLOAD_LEN,
  CAB_GROUP_USER_CAB_DEST,
  CAB_GROUP_SCRATCHPAD,
  cabGroupSlot,
  cabGroupFrameCount,
  buildCabGroupHeader,
  buildCabGroupChunk,
  buildCabGroupFooter,
  xor32Words,
} from './cabGroup.js';
export type { CabGroupHeader, CabGroupSlot } from './cabGroup.js';

// User CAB / IR dump+restore CODEC (0x19 trigger + 0x7A/0x7B/0x7C group) —
// offline parse/build only; sending the frames to a device stays GATED.
export {
  USER_CAB_FUNCS,
  USER_CAB_READ_MODEL_FM3,
  USER_CAB_REQUEST_BYTES,
  USER_CAB_HEADER_PAYLOAD_LEN,
  USER_CAB_CHUNK_PAYLOAD_LEN,
  USER_CAB_FOOTER_PAYLOAD_LEN,
  USER_CAB_CHUNK_WORDS,
  USER_CAB_CHUNKS,
  USER_CAB_TOTAL_WORDS,
  USER_CAB_RECORD_BYTES,
  USER_CAB_FRAMES,
  USER_CAB_GROUP_BYTES,
  USER_CAB_BANK_BASE,
  USER_CAB_BANK_SIZE,
  USER_CAB_READ_ID_LIMIT,
  USER_CAB_RESTORE_SLOT_MIN,
  USER_CAB_RESTORE_SLOT_MAX,
  USER_CAB_LAYOUT,
  USER_CAB_MARKER,
  USER_CAB_DEVICE_RESTORE_GATE,
  userCabSlot,
  userCabIndex,
  buildUserCabDumpRequest,
  userCabFrameCount,
  parseUserCabGroup,
  parseUserCabBank,
  buildUserCabGroup,
  buildUserCabBank,
} from './userCabDump.js';
export type {
  UserCabMarkerKind,
  UserCabWirePayloads,
  UserCabRecord,
  ParsedUserCabGroup,
  ParsedUserCabBank,
} from './userCabDump.js';

// Preset + cab bundle (.fasBundle): ZIP + XML manifest.
export {
  FAS_BUNDLE_MANIFEST_ENTRY,
  FAS_BUNDLE_VERSION,
  FAS_BUNDLE_CHUNK_PAYLOAD_LEN,
  FAS_BUNDLE_CAB_RECORD_LEN,
  FAS_BUNDLE_PRESET_CHUNKS,
  FAS_BUNDLE_EMPTY_CAB_IDS,
  FAS_BUNDLE_RESTORE_PREAMBLE_FUNC,
  readFasBundle,
  writeFasBundle,
  buildBundleRestorePreamble,
  bundlePresetFooterPayload,
  encodeBundleRestoreFile,
} from './fasBundle.js';
export type {
  FasBundle,
  FasBundleDevice,
  FasBundlePreset,
  FasBundleCab,
  FasBundleLimits,
  BundleRestoreOptions,
} from './fasBundle.js';

// Setlist (.fas-setlist) / songs (.fas-songs) XML + song parameter-table map.
export {
  FAS_SETLIST_ROOT,
  FAS_SONGS_ROOT,
  FAS_SETLIST_VERSION,
  SONG_SECTION_COUNT,
  SONG_SECTION_NAME_SLOTS,
  SONG_NAME_SLOTS,
  SONG_PARAM_TYPES,
  parseFasSetlists,
  parseFasSongs,
  serializeFasSetlists,
  serializeFasSongs,
  songSectionPresetPid,
  songSectionScenePid,
  songSectionNamePid,
  songNamePid,
} from './fasSetlists.js';
export type {
  FasDeviceHeader,
  FasSetlist,
  FasSetlistsFile,
  FasSong,
  FasSongsFile,
  FasSetlistLimits,
} from './fasSetlists.js';