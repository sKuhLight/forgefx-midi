// Barrel for fractal-midi/shared.
//
// Vendor-shared protocol primitives that every Fractal device family
// member builds on: SysEx checksum, septet pack/unpack (chunked 8-to-7
// plus 14-bit / 16-bit LSB-first), display↔wire scaling, packed-float
// codec, and the shared `ParamId` / `FractalDevice` type shapes.
//
// Pure code — no MIDI transport dependency. Bring your own.

export { fractalChecksum, fixFrameChecksums } from './checksum.js';
export {
  MODEL_BROADCAST,
  FN_IDENTIFY,
  DEVICE_MODELS,
  buildIdentifyBroadcast,
  isFractalHeaderFrame,
  sysexFunctionByte,
  parseIdentifyResponse,
  modelFromPortName,
} from './identify.js';
export type { DeviceModel } from './identify.js';
export {
  FN_FIRMWARE_VERSION,
  buildFirmwareVersionQuery,
  parseFirmwareVersionReply,
  formatFirmwareVersion,
} from './firmware.js';
export type { FirmwareVersion } from './firmware.js';
export {
  FIRMWARE_TRANSFER_FUNCTIONS,
  isFirmwareTransferFunction,
  isFirmwareTransferFrame,
  findFirmwareTransferFrame,
} from './firmwareTransfer.js';
export type { FirmwareTransferFrameHit } from './firmwareTransfer.js';
export {
  QUERY_FUNCTIONS_BY_GEN,
  BROADCAST_QUERY_FUNCTIONS,
  queryFunctionsForModel,
  isQueryFrame,
} from './queryFunctions.js';
export { resolveEffectId, FRACTAL_MODEL_BYTES } from './effectId.js';
export { encode14, decode14, packValue16, unpackValue16 } from './septet16.js';
export { displayToWire, wireToDisplay, displayQuantum, withinDisplayQuantum } from './displayScale.js';
export type { DisplayScale, DisplayToWireOptions } from './displayScale.js';
export {
  packValue,
  unpackValue,
  packFloat32LE,
  unpackFloat32LE,
  packValueChunked,
  unpackValueChunked,
} from './packValue.js';
export type { ParamId } from './types.js';
export type {
  BaseParam,
  ReadResponse,
  DeviceCapabilities,
  DeviceIdentity,
  BlockTypeRegistry,
  ParamRegistry,
  FractalDevice,
} from './device.js';
export {
  FRACTAL_DEVICE_REGISTRY,
  registerDevice,
  deviceByModelByte,
  deviceBySlug,
} from './device.js';
export {
  LINEAGE_BLOCKS,
  loadLineage,
  scoreRecord,
  matchesStructured,
  formatLineageRecord,
  runLineageLookup,
} from './lineageLookup.js';
export type {
  LineageBlock,
  LineageRecord,
  LineageLookupAsk,
  LineageLookupHit,
  LineageLookupResult,
} from './lineageLookup.js';
export { decodeSeptetStream, encodeSeptetStream, septetStreamLength } from './septetStream.js';
// C3 — the four named, type-branded codecs. Value brands (`ParamValueSeptets`,
// `ValuePayloadSeptets`) and the container brand (`ContainerSeptets`) are
// mutually unassignable; see `shared/codecs.ts`.
export {
  P650_BLOCK_SEPTETS,
  P490_BLOCK_SEPTETS,
  encodeSeptet7,
  decodeSeptet7,
  encodeSeptet14Le,
  decodeSeptet14Le,
  encodeF32in5Septets,
  decodeF32in5Septets,
  adoptF32in5Septets,
  packSliding8to7,
  unpackSliding8to7,
  pack5to4Lsb,
  unpack5to4Lsb,
  pack8to7Msb,
  unpack8to7Msb,
  containerBlockShape,
  packP490Block,
  unpackP490Block,
  packP650Block,
  unpackP650Block,
} from './codecs.js';
export type {
  ContainerBlockShape,
  CodecBrandAssertions,
} from './codecs.js';
export type {
  Septet7,
  Septet14Le,
  ParamValueSeptets,
  ValuePayloadSeptets,
  ContainerSeptets,
  ContainerImageBytes,
} from './codecBrands.js';
export {
  asSeptet7,
  asSeptet14Le,
  asParamValueSeptets,
  asValuePayloadSeptets,
  asContainerSeptets,
  asImageBytes,
  containerSeptetsToArray,
} from './codecBrands.js';
export {
  pack5Septet32,
  unpack5Septet32,
  float32Bits,
  decode5SeptetFloat32,
  encode5SeptetFloat32,
} from './septet32.js';
export {
  LARGE_RECORD_FUNCS,
  LARGE_RECORD_HEADER_PAYLOAD_LEN,
  LARGE_RECORD_CHUNK_WORDS,
  LARGE_RECORD_CHUNK_PAYLOAD_LEN,
  LARGE_RECORD_FOOTER_PAYLOAD_LEN,
  LARGE_RECORD_USER_CAB_DEST,
  LARGE_RECORD_SCRATCHPAD,
  LARGE_RECORD_GROUP_MODELS,
  isLargeRecordGroupSupported,
  assertLargeRecordGroupSupported,
  encodeLargeRecordHeaderPayload,
  decodeLargeRecordHeaderPayload,
  encodeLargeRecordChunkPayload,
  decodeLargeRecordChunkPayload,
  encodeLargeRecordFooterPayload,
  decodeLargeRecordFooterPayload,
  xor32Words,
  largeRecordFrameCount,
} from './largeRecord.js';
export type {
  LargeRecordHeader,
  LargeRecordChunkDecodeOptions,
  DecodedLargeRecordChunk,
} from './largeRecord.js';
export {
  POLL_QUANTUM_MS,
  MIN_FRAME_GAP_MS,
  MAX_REQUESTS_IN_FLIGHT,
  REPLY_TIMEOUT_MS,
  pollPeriodMs,
  GEN3_POLL_TIERS,
  gen3PollTier,
} from './pollTiming.js';
export type { Gen3PollTier } from './pollTiming.js';

// ── Offline file-container primitives ───────────────────────────────
export { decodeUtf8, encodeUtf8 } from './utf8.js';
export {
  DEFAULT_ZIP_LIMITS,
  zipCrc32,
  assertSafeEntryName,
  readZipArchive,
  writeStoredZipArchive,
} from './zipArchive.js';
export type { ZipEntry, ZipLimits } from './zipArchive.js';
export {
  DEFAULT_XML_LIMITS,
  isWhitespaceText,
  parseXml,
  parseXmlString,
  serializeXml,
  xmlAttribute,
  xmlChildren,
} from './xml.js';
export type {
  XmlAttribute,
  XmlElement,
  XmlLimits,
  XmlSerializeOptions,
} from './xml.js';
export { XTEA_DELTA, XTEA_CYCLES, decryptXteaPairs } from './xtea.js';
export type { XteaRecordKey, XteaDecryptOptions } from './xtea.js';
