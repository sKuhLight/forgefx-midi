// Barrel for `fractal-midi/gen3/common` — the shared gen-3 func-1 layer.
//
// - `container`  the ONE canonical func-1 request builder / reply parser and
//                `encodeSubOp14` (the 7-bit trap fix: 0x9B -> 1B 01).
// - `telemetry`  the six HW-validated read codecs (0x20/0x21/0x4C/0x4D/0x9B/0x79)
//                plus the evidence/gating tables.
// - `statusRecord` the ONE `0x2E` status/grid codec (poll + length-driven
//                payload: CPU @ +0x0C, names, cells @ +0x130).
// - `localReads`  the ARM-local read-only name/index codecs (0x29 / 0x2A /
//                0x2C / 0x2D / 0x31 / 0x7C) and their reply geometry.
// - `presetHeader` the 0x9F preset-header read (U2 round 2 resolved C-01).
// - `transferSession` the 0x69-0x6D bulk-transfer session peeks (read-only).
// - `blockReads`  the 0x01 block descriptor, the 0x39 f32 scalar and the
//                typed-block accessor family (0x02-0x07 / 0x13 / 0x17 / 0x18 /
//                0x80 / 0x83) with U2's request-dependent routing rule.
// - `ack`         the func 0x64 error/acknowledgement response parser and the
//                FM3 fw13 result-code table.
// - `nameField`  the ONE 32-byte name-field decoder shared by the above.
// - `funcCapabilities` the FM3-absent top-level groups (0x5A-0x5C, 0x67-0x69).
//
// Pure, browser-safe, transport-independent. Existing per-device codecs keep
// their own envelopes until the package-2 consolidation (audit defect D-08).

export {
  SYSEX_START,
  SYSEX_END,
  FRACTAL_MANUFACTURER_ID,
  FUNC_PARAMETER,
  FUNC1_REQUEST_HEADER_BYTES,
  FUNC1_REPLY_HEADER_BYTES,
  FUNC1_MIN_FRAME_BYTES,
  FUNC1_STATUS,
  func1StatusName,
  assertModelByte,
  encodeSubOp14,
  decodeSubOp14,
  buildFunc1Request,
  parseFunc1Reply,
  isFunc1Reply,
  func1SubOpOf,
} from './container.js';
export type { Func1Request, Func1Reply, Func1ReplyMatch } from './container.js';

export {
  MODEL_AXE_FX_III,
  MODEL_FM3,
  MODEL_FM9,
  MODEL_VP4,
  GEN3_TELEMETRY_OPS,
  GEN3_GATED_SUBOPS,
  GEN3_NAMESPACE_GENERIC,
  GEN3_NAMESPACE_PRESET_HEADER,
  GEN3_NAMESPACE_CAB_BANK_WALK,
  gen3TelemetryOp,
  gen3TelemetryProfile,
  isGen3TelemetryVerified,
  assertGen3Model,
  gen3GatedSubOp,
  isGen3SubOpGated,
  SUB_GRID_INPUT_LEVEL,
  SUB_GRID_OUTPUT_LEVEL,
  buildGridInputLevelPoll,
  buildGridOutputLevelPoll,
  isGridLevelResponse,
  parseGridLevels,
  SUB_CONNECTOR_METER,
  CONNECTOR_METER_FLOOR_DB,
  CONNECTOR_METER_CEIL_DB,
  CONNECTOR_METER_LINEAR_FLOOR,
  GEN3_CONNECTOR_METER_INDICES,
  GEN3_CONNECTOR_METER_NAMES_FM3,
  buildConnectorMeterPoll,
  connectorMeterDb,
  connectorMeterBar,
  isConnectorMeterResponse,
  parseConnectorMeter,
  SUB_CONTROL_INPUT_ADC,
  CONTROL_INPUT_SAMPLE_COUNT,
  CONTROL_INPUT_FULL_SCALE,
  buildControlInputPoll,
  isControlInputResponse,
  parseControlInputSamples,
  SUB_CPU_MUTE,
  SUB_CPU_MUTE_WIRE_SEPTETS,
  buildCpuMutePoll,
  isCpuMuteResponse,
  parseCpuMute,
  SUB_BLOCK_INSTANCE_FLAG,
  buildBlockInstanceFlagPoll,
  isBlockInstanceFlagResponse,
  parseBlockInstanceFlag,
  linearToDb,
} from './telemetry.js';
export type {
  Gen3Evidence,
  Gen3TelemetryOp,
  Gen3TelemetryProfile,
  Gen3GatedSubOp,
  Gen3SubOpNamespace,
  Gen3TelemetryFieldLayout,
  Gen3GridLevel,
  Gen3ConnectorMeter,
  Gen3ControlInputs,
  Gen3CpuMute,
  Gen3BlockInstanceFlag,
} from './telemetry.js';

export { GEN3_NAME_FIELD_BYTES, decodeGen3NameField } from './nameField.js';

export {
  GEN3_BLOCK_EID_MIN,
  GEN3_BLOCK_EID_MAX,
  GEN3_BLOCK_EID_ALIAS_MIN,
  GEN3_BLOCK_EID_ALIAS_MAX,
  normalizeGen3BlockEid,
  gen3BlockReadRoute,
  SUB_BLOCK_DESCRIPTOR_READ,
  SUB_SELECTOR_U16_READ,
  SUB_SELECTED_BLOCK_TYPE_READ,
  SUB_BLOCK_TYPE_READ,
  SUB_BLOCK_NAME_READ,
  SUB_BLOCK_FLAG_38_READ,
  SUB_BLOCK_BYPASS_READ,
  SUB_BLOCK_CHANNEL_READ,
  SUB_BLOCK_FLAG_3A_READ,
  SUB_BLOCK_SCALAR_READ,
  SUB_BLOCK_FLAG_3E_READ,
  SUB_BLOCK_CLASS_WORD_READ,
  GEN3_BLOCK_DESCRIPTOR_PAYLOAD_BYTES,
  GEN3_BLOCK_DESCRIPTOR_REPLY_BYTES,
  GEN3_BLOCK_DESCRIPTOR_BLOCK_ID_OFFSET,
  GEN3_BLOCK_DESCRIPTOR_MODEL_ID_OFFSET,
  GEN3_BLOCK_DESCRIPTOR_NAME_OFFSET,
  GEN3_BLOCK_DESCRIPTOR_NAME_BYTES,
  GEN3_BLOCK_DESCRIPTOR_SHORT_NAME_OFFSET,
  GEN3_BLOCK_DESCRIPTOR_SHORT_NAME_BYTES,
  GEN3_BLOCK_DESCRIPTOR_CLASS_ORDINAL_OFFSET,
  GEN3_BLOCK_DESCRIPTOR_ATTRS_OFFSET,
  GEN3_BLOCK_DESCRIPTOR_ATTR_COUNT,
  GEN3_BLOCK_READ_CONTRACTS,
  gen3BlockReadContract,
  buildBlockDescriptorRead,
  buildSelectorU16Read,
  buildSelectedBlockTypeRead,
  buildBlockTypeRead,
  buildBlockNameRead,
  buildBlockFlag38Read,
  buildBlockBypassRead,
  buildBlockChannelRead,
  buildBlockFlag3ARead,
  buildBlockScalarRead,
  buildBlockFlag3ERead,
  buildBlockClassWordRead,
  parseBlockDescriptor,
  parseSelectorU16,
  parseSelectedBlockType,
  parseBlockType,
  parseBlockName,
  parseBlockFlag38,
  parseBlockBypass,
  parseBlockChannel,
  parseBlockFlag3A,
  parseBlockScalar,
  parseBlockFlag3E,
  parseBlockClassWord,
} from './blockReads.js';
export type {
  Gen3BlockReadRoute,
  Gen3BlockReadEvidence,
  Gen3BlockReadRouting,
  Gen3BlockReadValueKind,
  Gen3BlockReadContract,
  Gen3BlockDescriptor,
  Gen3BlockByteRead,
  Gen3BlockWordRead,
  Gen3BlockScalarRead,
  Gen3BlockNameRead,
  Gen3SelectorU16Read,
} from './blockReads.js';

export {
  FUNC_ERROR_ACK,
  GEN3_ACK_MODEL,
  GEN3_ACK_FRAME_BYTES,
  GEN3_ACK_ECHOED_FUNC_INDEX,
  GEN3_ACK_CODE_INDEX,
  classifyGen3AckCode,
  parseGen3Ack,
  isGen3AckFrame,
} from './ack.js';
export type { Gen3AckOutcome, Gen3AckChannel, Gen3AckCodeInfo, Gen3Ack } from './ack.js';

export {
  SUB_CURRENT_PRESET_READ,
  SUB_STORED_SLOT_NAME_READ,
  SUB_CURRENT_SCENE_READ,
  SUB_SCENE_NAMES_READ,
  SUB_SELECTOR_INDEX_READ,
  SUB_SCENE_NAME_READ,
  GEN3_PRESET_SLOT_COUNT,
  GEN3_SELECTOR_INDEX_MAX,
  GEN3_SCENE_NAME_COUNT,
  GEN3_SCENE_INDEX_MAX,
  GEN3_EMPTY_SLOT_NAME,
  GEN3_LOCAL_READ_CONTRACTS,
  gen3LocalReadContract,
  buildCurrentPresetRead,
  parseCurrentPreset,
  buildStoredSlotNameRead,
  parseStoredSlotName,
  buildCurrentSceneRead,
  parseCurrentScene,
  buildSceneNamesRead,
  parseSceneNames,
  buildSelectorIndexRead,
  parseSelectorIndex,
  buildSceneNameRead,
  parseSceneName,
} from './localReads.js';
export type {
  Gen3LocalReadContract,
  Gen3CurrentPreset,
  Gen3StoredSlotName,
  Gen3CurrentScene,
  Gen3SceneNames,
  Gen3SelectorIndex,
  Gen3SceneName,
} from './localReads.js';

export {
  SUB_PRESET_HEADER_READ,
  GEN3_PRESET_HEADER_SLOT_COUNT,
  GEN3_PRESET_HEADER_PAYLOAD_BYTES,
  GEN3_PRESET_HEADER_REPLY_BYTES,
  GEN3_PRESET_HEADER_U2_QUOTED_REPLY_BYTES,
  GEN3_PRESET_HEADER_SLOT_OFFSET,
  GEN3_PRESET_HEADER_RESERVED0_OFFSET,
  GEN3_PRESET_HEADER_DECODED_WORD_OFFSET,
  GEN3_PRESET_HEADER_RESERVED1_OFFSET,
  GEN3_PRESET_HEADER_NAME_OFFSET,
  GEN3_PRESET_HEADER_NAME_BYTES,
  GEN3_PRESET_HEADER_DECODED_OFFSET,
  GEN3_PRESET_HEADER_DECODED_BYTES,
  GEN3_PRESET_HEADER_ERRORS,
  GEN3_PRESET_HEADER_WIRE_SEPTETS,
  GEN3_PRESET_HEADER_CONTRACT,
  gen3PresetHeaderErrorName,
  describePresetHeaderStatus,
  buildPresetHeaderRead,
  parsePresetHeader,
} from './presetHeader.js';
export type { Gen3PresetHeaderContract, Gen3PresetHeader } from './presetHeader.js';

export {
  SUB_TRANSFER_SESSION_STATE_READ,
  SUB_TRANSFER_SESSION_MODE_READ,
  SUB_TRANSFER_SESSION_TOTAL_READ,
  SUB_TRANSFER_SESSION_CURSOR_READ,
  SUB_TRANSFER_SESSION_AUX_READ,
  GEN3_TRANSFER_SESSION_STATES,
  GEN3_TRANSFER_SESSION_STATUS_CODES,
  GEN3_TRANSFER_SESSION_STATUS_NOTE,
  GEN3_TRANSFER_SESSION_CONTRACTS,
  GEN3_TRANSFER_SESSION_READ_ONLY,
  gen3TransferSessionContract,
  buildTransferSessionPeek,
  buildTransferSessionStateRead,
  buildTransferSessionModeRead,
  buildTransferSessionTotalRead,
  buildTransferSessionCursorRead,
  buildTransferSessionAuxRead,
  parseTransferSessionState,
  parseTransferSessionMode,
  parseTransferSessionTotal,
  parseTransferSessionCursor,
  parseTransferSessionAux,
} from './transferSession.js';
export type {
  Gen3TransferSessionValueKind,
  Gen3TransferSessionContract,
  Gen3TransferSessionPeek,
  Gen3TransferSessionState,
  Gen3TransferSessionMode,
  Gen3TransferSessionTotal,
  Gen3TransferSessionCursor,
  Gen3TransferSessionAux,
} from './transferSession.js';

export {
  GEN3_FM3_UNSUPPORTED_STATUS,
  FUNC_LARGE_RECORD_HEADER,
  FUNC_LARGE_RECORD_CHUNK,
  FUNC_LARGE_RECORD_FOOTER,
  FUNC_FULLRES_HEADER,
  FUNC_FULLRES_CHUNK,
  FUNC_FULLRES_FOOTER,
  GEN3_FM3_ABSENT_FUNCS,
  GEN3_FM3_ABSENT_FUNC_BYTES,
  gen3FuncAbsence,
  gen3ModelFuncSupport,
  isGen3FuncUnsupportedOnFm3,
  assertGen3FuncNotUnsupportedOnModel,
} from './funcCapabilities.js';
export type {
  Gen3ModelFuncSupport,
  Gen3AbsentFuncFamily,
  Gen3FuncAbsence,
} from './funcCapabilities.js';


export {
  STATUS_RECORD_SUB_OP,
  STATUS_RECORD_PRESET_NUMBER_OFFSET,
  STATUS_RECORD_EDITED_FLAG_OFFSET,
  STATUS_RECORD_SCENE_NUMBER_OFFSET,
  STATUS_RECORD_CPU_OFFSET,
  STATUS_RECORD_PRESET_NAME_OFFSET,
  STATUS_RECORD_SCENE_NAMES_OFFSET,
  STATUS_RECORD_CELLS_OFFSET,
  STATUS_RECORD_NAME_BYTES,
  STATUS_RECORD_SCENE_COUNT,
  STATUS_RECORD_SHUNT_BASE,
  STATUS_RECORD_PAYLOAD_BYTES,
  buildStatusRecordPoll,
  parseStatusRecord,
  parseStatusRecordCells,
} from './statusRecord.js';
export type { Gen3StatusRecord, Gen3StatusRecordCell } from './statusRecord.js';
