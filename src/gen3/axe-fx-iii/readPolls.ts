/**
 * Gen-3 read/poll frames on the dual-use channels — recognised BYTE-FOR-BYTE.
 *
 * Function 0x01 (and the 0x0C / 0x14 SET_GET pairs) carry writes as well as
 * reads, so they are not on the read/query function list
 * (`shared/queryFunctions.ts`). A raw-probe path may still need the specific
 * read/poll frames this codec builds on them. `isGen3ReadPollFrame` accepts a
 * frame only when it is identical, byte for byte, to one of these builders'
 * output for the given model:
 *
 *   - tuner poll            `buildTunerPoll`        (fn 0x01 sub 0x19 field 0x02)
 *   - CPU poll              `buildCpuPoll`          (fn 0x01 sub 0x2E)
 *   - output-meter polls    `buildOutputMeterPoll`  (fn 0x01 sub 0x19, the four GEN3_OUTPUT_METERS)
 *   - tempo GET             `buildGetTempo`         (fn 0x14, query sentinel 7F 7F)
 *   - scene GET             `buildGetScene`         (fn 0x0C, query sentinel 7F)
 *   - raw param-value GET   `buildGetRawParamValue` (fn 0x01 sub 0x1B, any 14-bit effect / param id)
 *
 * The two other point READ requests a host sends are built here too, but they are
 * NOT part of `isGen3ReadPollFrame`'s set (a poll predicate answers "is this a
 * read-only frame for this model", and these are correlatable point reads):
 *
 *   - block descriptor READ `buildBlockDescriptorRead` (fn 0x01 sub 0x01)
 *   - value + label READ    `buildParamInfoRead`       (fn 0x01 sub 0x1A)
 *
 * Both go through the shared func-1 container (`src/gen3/common/container.ts`),
 * so the sub-op field is the canonical 14-bit two-septet encoding (`01 00` /
 * `1A 00`) and the frame is byte-identical to the hand-built form the source
 * branch shipped. The `0x01` reply geometry is U2's 87-byte / 56-byte
 * descriptor (`src/gen3/common/blockReads.ts`), not the superseded
 * 115-byte / 80-byte reading.
 *
 * Every other frame — including any other 0x01 sub-action or a variant of the
 * above with different padding — is not a read/poll frame.
 */
import { buildFunc1Request } from '../common/container.js';
import { buildBlockDescriptorRead as buildCommonBlockDescriptorRead } from '../common/blockReads.js';
import { buildTunerPoll, buildCpuPoll, buildOutputMeterPoll, GEN3_OUTPUT_METERS } from './telemetry.js';
import { buildGetTempo, buildGetScene } from './setParam.js';

/** fn 0x01 sub-action that returns one parameter's RAW stored value (enum ordinal / label char). */
export const SUB_ACTION_GET_RAW_VALUE = 0x1b;

/**
 * Raw param-value GET: `F0 00 01 74 <model> 01 1B 00 <eid:2×7bit LE> <pid:2×7bit LE> 00×9 cs F7`.
 * The reply carries the field's raw value as a little-endian 7-bit int at body byte 12 (enum ordinal,
 * or an ASCII char for label fields); used for the Foot Controller live read-back.
 */
export function buildGetRawParamValue(effectId: number, paramId: number, modelByte: number): number[] {
  // The hand-built predecessor masked each id to its 14-bit field; keep that so
  // out-of-field ids still produce the identical frame.
  return buildFunc1Request({
    model: modelByte & 0x7f,
    subOp: SUB_ACTION_GET_RAW_VALUE,
    effectId: effectId & 0x3fff,
    paramId: paramId & 0x3fff,
  });
}

/**
 * fn 0x01 sub-op `0x01` — the **block-descriptor read** (canonical catalogue
 * `func:0x01/sub:0x01`). `effectId` selects the block; the request's value field is
 * ignored by the handler and no payload is attached.
 */
export const SUB_ACTION_BLOCK_DESCRIPTOR = 0x01;
/**
 * fn 0x01 sub-op `0x1A` — the **value + 32-byte label read** per param id
 * (canonical catalogue `func:0x01/sub:0x1A`).
 */
export const SUB_ACTION_PARAM_INFO = 0x1a;

/**
 * Source-branch names for the same two wire sub-ops (`feature/mv-virtual-device`
 * shipped them as `SUB_ACTION_GET_VALUE` / `SUB_ACTION_GET_RANGE`, reading sub 0x01
 * as a per-param value read and sub 0x1A as its range). The request bytes are
 * identical; the reply contracts below follow the catalogue, not that reading.
 */
export const SUB_ACTION_GET_VALUE = SUB_ACTION_BLOCK_DESCRIPTOR;
export const SUB_ACTION_GET_RANGE = SUB_ACTION_PARAM_INFO;

/**
 * The shared 23-byte func-1 request for one of the two reads: sub-op, then the
 * 14-bit effect and param ids, as the shared container encodes them (a two-septet
 * sub field, five zero value septets, `f5`/`len` zero).
 */
function buildParamRead(subOp: number, effectId: number, paramId: number, modelByte: number, who: string): number[] {
  if (!Number.isInteger(modelByte) || modelByte < 1 || modelByte > 0x7f) {
    throw new Error(`${who}: model byte out of range (1..127): ${modelByte}`);
  }
  for (const [what, v] of [['effectId', effectId], ['paramId', paramId]] as const) {
    if (!Number.isInteger(v) || v < 0 || v > 0x3fff) throw new Error(`${who}: ${what} out of range (0..16383): ${v}`);
  }
  return buildFunc1Request({ model: modelByte, subOp, effectId, paramId });
}

/**
 * Block-descriptor READ: `F0 00 01 74 <model> 01 01 00 <eid:2×7 LE> <pid:2×7 LE> 00×9 cs F7`
 * (23 bytes). `effectId` selects the block (`paramId` is sent verbatim; the cache
 * walk's descriptor query sends 0). Delegates to the canonical builder in
 * `gen3/common/blockReads.ts` (same bytes; the model byte must be a registered
 * gen-3 model).
 *
 * The reply is **87 bytes / 56 payload bytes** — Worker U2 round 2 decoded it
 * from 41,299 real FM3 replies: `blockId`, `modelId`, `name[32]`,
 * `shortName[8]`, a class ordinal and seven attribute bytes. The older
 * "115-byte / 80-byte payload" reading was a frame-length gate (`f.length >= 80`)
 * mis-derived into a phantom payload size and is **superseded**. Decode with
 * `parseBlockDescriptor` in `gen3/common/blockReads.ts`.
 */
export function buildBlockDescriptorRead(effectId: number, paramId: number, modelByte: number): number[] {
  return buildCommonBlockDescriptorRead(effectId, modelByte, paramId);
}

/**
 * Value + label READ: the layout of `buildBlockDescriptorRead` with sub-op `1A 00`
 * (23 bytes). The 60-byte reply (`21 + ceil(32*8/7) + 2`) carries the param's value
 * in the shared value field (catalogue: `block->0x158[pid]`, or the `+0x150` runtime
 * callback when pid >= 6) and a 32-byte per-pid label payload.
 *
 * Parse it with `parseFunc1Reply(frame, { payloadLength: 32 })`; the returned
 * `payloadBytes` is the label. The status word is authoritative (2 = block
 * unresolved, 3 = pid out of range, 5 = sub-op declined).
 */
export function buildParamInfoRead(effectId: number, paramId: number, modelByte: number): number[] {
  return buildParamRead(SUB_ACTION_PARAM_INFO, effectId, paramId, modelByte, 'buildParamInfoRead');
}

/**
 * Source-branch name for {@link buildBlockDescriptorRead} (sub `01 00`). Kept so a
 * caller ported from `feature/mv-virtual-device` keeps compiling; the catalogue's
 * contract for sub 0x01 is the block descriptor, not a per-param value read.
 */
export function buildGetParamValue(effectId: number, paramId: number, modelByte: number): number[] {
  return buildBlockDescriptorRead(effectId, paramId, modelByte);
}

/**
 * Source-branch name for {@link buildParamInfoRead} (sub `1A 00`). Kept for the same
 * reason; the reply is the 32-byte label frame above, not a normalized position.
 */
export function buildGetParamRange(effectId: number, paramId: number, modelByte: number): number[] {
  return buildParamInfoRead(effectId, paramId, modelByte);
}

const RAW_VALUE_GET_LEN = 23;

function sameBytes(a: readonly number[], b: ArrayLike<number>): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** True when `frame` is byte-identical to one of the gen-3 read/poll builders' output for `model`. */
export function isGen3ReadPollFrame(frame: ArrayLike<number>, model: number): boolean {
  let fixed: number[][];
  try {
    fixed = [
      buildTunerPoll(model),
      buildCpuPoll(model),
      ...GEN3_OUTPUT_METERS.map((m) => buildOutputMeterPoll(m, model)),
      buildGetTempo(model),
      buildGetScene(model),
    ];
  } catch {
    // Not a gen-3 sub-op-plane poll model (VP4 0x14 is its own length-header
    // plane; AM4 0x15 its action plane) or an unregistered byte: no frame can be
    // one of THIS plane's polls. A predicate answers false, never throws.
    return false;
  }
  if (fixed.some((f) => sameBytes(f, frame))) return true;
  if (frame.length !== RAW_VALUE_GET_LEN || frame[5] !== 0x01 || frame[6] !== SUB_ACTION_GET_RAW_VALUE) return false;
  // Rebuild from the frame's own ids and compare — any other padding / model / checksum fails.
  const eid = (frame[8]! & 0x7f) | ((frame[9]! & 0x7f) << 7);
  const pid = (frame[10]! & 0x7f) | ((frame[11]! & 0x7f) << 7);
  return sameBytes(buildGetRawParamValue(eid, pid, model), frame);
}
