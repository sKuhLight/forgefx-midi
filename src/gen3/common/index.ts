// Barrel for `fractal-midi/gen3/common` — the shared gen-3 func-1 layer.
//
// - `container`  the ONE canonical func-1 request builder / reply parser and
//                `encodeSubOp14` (the 7-bit trap fix: 0x9B -> 1B 01).
// - `telemetry`  the six HW-validated read codecs (0x20/0x21/0x4C/0x4D/0x9B/0x79)
//                plus the evidence/gating tables.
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
  gen3TelemetryOp,
  gen3TelemetryProfile,
  isGen3TelemetryVerified,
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
  Gen3TelemetryFieldLayout,
  Gen3GridLevel,
  Gen3ConnectorMeter,
  Gen3ControlInputs,
  Gen3CpuMute,
  Gen3BlockInstanceFlag,
} from './telemetry.js';
