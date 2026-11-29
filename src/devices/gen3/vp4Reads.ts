/**
 * VP4 (model byte 0x14) — the READ-ONLY shared-core operations, wired to the
 * device adapter.
 *
 * WHY THIS MODULE EXISTS. Three reads the shared core already owns were not
 * reachable through the VP4 device:
 *
 *   1. the preset STRUCTURE blob (`src/gen3/vp4/structureBlob.ts`) — decoded
 *      byte-exact from two fw 4.03 captures but referenced by nothing outside
 *      its own module;
 *   2. the AM4/VP4 fn-0x01 READ ENVELOPE + definition walk
 *      (`src/am4/readFrame.ts`, `src/am4/definitionWalk.ts`) — both accept
 *      model 0x14 (`isAm4ReadModel`) and neither was reachable from the VP4
 *      adapter;
 *   3. the gen-3 preset-dump READ framing — already exposed through the
 *      shared reader (`reader.dumpStoredPresetBinary`) but never validated
 *      for model 0x14.
 *
 * This module is the COMPOSITION layer. It deliberately sits in
 * `src/devices/gen3` (a device adapter) rather than in `src/gen3/**`, because
 * the VP4's fn-0x01 plane is the length-header shape owned by the AM4/VP4
 * read envelope, and `src/gen3/**` must not import `src/am4/**` (C7 — see
 * `test/core/registry/import-graph.test.ts`). The adapter is allowed to
 * combine the two planes; the planes themselves stay separated.
 *
 * READ-ONLY BY CONSTRUCTION — which on the VP4 plane means `len == 0`.
 *   • The structure read sends one fixed, capture-derived 18-byte GET.
 *   • `buildVp4ReadRequest` delegates to `buildAm4ReadFrame`. That envelope refuses
 *     every action outside {0x0D long read, 0x12 name read} on BOTH models, and on
 *     model 0x14 it ADDITIONALLY refuses a non-empty payload: VP4 fn-1 has no
 *     action byte and the firmware selects READ vs WRITE on `len` alone (fw 4.04
 *     `0x8001113c`; registry `vp4-length-header`). Every frame this module can
 *     emit at model 0x14 therefore carries `len == 0`, the read branch. There is
 *     no builder here that can emit tc 0x01/0x02 (SET), 0x1b (SAVE) or 0x03..0x06.
 *   • `walkVp4Definitions` is GATED (`VP4_READ_OPS['definition-walk']`): the
 *     AM4-shaped definition/label query needs a 4/8-byte payload, which is a
 *     write-class frame on the VP4 plane. It refuses model 0x14 before sending —
 *     see `Vp4WriteClassFrameError`.
 *   No write path is added for the VP4 by this module.
 *
 * WHAT IS VALIDATED OFFLINE (see `test/gen3/vp4/adapter-reads.test.ts`):
 *   • the exposed read requests are byte-identical to the shared-core builders
 *     at model 0x14;
 *   • the structure GET equals the 18-byte frame VP4-Edit sends (202
 *     occurrences across the two fw 4.03 captures);
 *   • the structure parser round-trips a 192-byte record laid out exactly as
 *     the captures decoded it (SYNTHETIC in-test payload — this repo carries
 *     no VP4 `.syx` fixture);
 *   • the VP4 stored-preset dump request is the model-0x14 fn=0x03 frame and
 *     the shared reader collects the 0x77/0x78/0x79 chain.
 *
 * WHAT STAYS GATED (do not read a "gated" item as implemented anywhere):
 *   • VP4-F7 — the 5-septet float bit order is OPEN. Nothing here calibrates a
 *     value or promotes the value codec.
 *   • the definition-walk REPLY decode — the 54-byte descriptor and 40-byte
 *     definition/label records are AM4-decoded; no VP4 capture proves the same
 *     pseudo-registers answer the same records. The request SHAPE is checked
 *     against the VP4 firmware stub (five 14-bit fields) and the captured
 *     structure GET; the reply layout is not.
 *   • the payload packing of a definition read — the shared chunked 8→7
 *     packer is the one the structure blob decodes with, but the F7 question
 *     covers every 4-byte payload, so a definition read's payload is
 *     request-shaped, not byte-confirmed.
 *   • everything in `VP4_READ_GATES` (preset body, block placement,
 *     scene/preset switch, rename, discrete SET, telemetry, cab/IR surface,
 *     firmware-image parser).
 */
import type {
  DispatchCtx,
  PresetStructureRead,
  PresetStructureSlot,
} from '../../core/protocol-generic/types.js';
import { DispatchError } from '../../core/protocol-generic/types.js';
import {
  VP4_MODEL_ID,
  VP4_STRUCTURE_EFFECT_ID,
  VP4_STRUCTURE_PARAM_ID,
  TC_STRUCTURE_BLOB,
  buildVp4GetStructureBlob,
  isVp4StructureBlobReply,
  parseVp4StructureBlob,
} from '../../gen3/vp4/index.js';
import type { Vp4StructureBlob } from '../../gen3/vp4/index.js';
import {
  AM4_READ_ACTIONS,
  VP4_READ_MODEL_VP4,
  Vp4WriteClassFrameError,
  buildAm4ReadFrame,
  isAm4ReadModel,
} from '../../am4/readFrame.js';
import type { Am4ReadTransport } from '../../am4/readFrame.js';

/** The typed refusal raised when a VP4 "read" would be a write-class frame (M1). */
export { Vp4WriteClassFrameError };
import {
  AM4_PARAM_COUNT_PID_HIGH,
  AM4_PARAM_DEFINITION_PID_HIGH,
  AM4_PARAM_LABEL_PID_HIGH,
  am4DefinitionWalk,
  buildReadBlockDescriptor,
  buildReadParamDefinition,
  buildReadParamLabel,
  parseBlockDescriptor,
  parseParamDefinition,
  parseParamLabel,
} from '../../am4/definitionWalk.js';
import type {
  Am4BlockDescriptor,
  Am4DefinitionWalkOptions,
  Am4DefinitionWalkResult,
  Am4ParamDefinition,
  Am4ParamLabel,
} from '../../am4/definitionWalk.js';

/** Response window for the single-round-trip structure read (ms). */
const STRUCTURE_READ_TIMEOUT_MS = 800;

/**
 * The AM4 read actions the shared envelope can build. On model 0x14 these two
 * values land in the VP4 `tc` field; they are NOT a VP4 read classifier — the
 * VP4 read/write decision is `len` (0 = read), not `tc`. Kept as a named export
 * so a consumer sees the exact action set the envelope enforces.
 */
export const VP4_READ_ACTIONS: readonly number[] = AM4_READ_ACTIONS;

/** The three definition-walk pseudo-registers (`pidHigh` on the envelope). */
export const VP4_DEFINITION_REGISTERS = Object.freeze({
  /** Block descriptor → parameter count (54-byte reply on AM4). */
  blockDescriptor: AM4_PARAM_COUNT_PID_HIGH,
  /** One parameter definition (40-byte reply on AM4). */
  paramDefinition: AM4_PARAM_DEFINITION_PID_HIGH,
  /** One enum label string (40-byte reply on AM4). */
  paramLabel: AM4_PARAM_LABEL_PID_HIGH,
});

/** Stable ids of the VP4 read ops this adapter exposes. */
export type Vp4ReadOpId = 'structure-blob' | 'read-envelope' | 'definition-walk';

/**
 * What a read op's REQUEST and REPLY can claim.
 *
 * `request`:
 *   - `validated` — byte-checked offline against the shared-core builder at
 *     model 0x14, and its header layout is the five-14-bit-field layout the
 *     VP4 firmware stub reads (static evidence).
 *   - `gated` — a request that depends on a value/packing reading still open.
 * `reply`:
 *   - `capture-decoded` — the record layout is decoded from real hardware
 *     traffic; offline-validated against that documented shape (no in-repo
 *     `.syx` fixture).
 *   - `gated` — decoded on the AM4 only; no VP4 evidence for the reply.
 */
export interface Vp4ReadOpStatus {
  readonly request: 'validated' | 'gated';
  readonly reply: 'validated' | 'capture-decoded' | 'gated';
  readonly note: string;
}

/**
 * The read surface, with what each op can and cannot claim. Exported so a
 * consumer (and the test suite) reads the status instead of inferring it from
 * prose. Nothing here is a write.
 */
export const VP4_READ_OPS: Readonly<Record<Vp4ReadOpId, Vp4ReadOpStatus>> = Object.freeze({
  'structure-blob': Object.freeze({
    request: 'validated',
    reply: 'capture-decoded',
    note:
      'eid206 pid0 tc=0x1f GET, 18 bytes, byte-identical to the frame VP4-Edit sends (fw 4.03, 202 occurrences). ' +
      'The 192-byte record layout is decoded from the same captures; this repo has no VP4 .syx fixture, so the ' +
      'reply is offline-validated against that documented shape only. Server-issued read is community beta.',
  }),
  'read-envelope': Object.freeze({
    request: 'validated',
    reply: 'gated',
    note:
      'fn-0x01 READ envelope (actions 0x0D/0x12 only, len == 0 only). A non-empty payload is refused ' +
      'as write-class on VP4: the firmware selects READ vs WRITE on len (fw 4.04 0x8001113c). Request ' +
      'shape = the VP4 stub\'s five 14-bit fields; the reply record layouts are AM4-decoded with no VP4 ' +
      'capture.',
  }),
  'definition-walk': Object.freeze({
    request: 'gated',
    reply: 'gated',
    note:
      'GATED, not a read: the AM4/VP4 definition walk queries pseudo-registers 0x7DD (block descriptor), ' +
      '0x7DC (parameter definition) and 0x7EB (label) with 0- and 4/8-byte payloads. On AM4 an action byte ' +
      'makes that a read; VP4 fn-1 has no action byte and routes len != 0 to its WRITE branch (fw 4.04 ' +
      '0x8001113c), with only eid 0xCE special-cased first. No VP4 capture proves a pseudo-register read ' +
      'branch, so walkVp4Definitions refuses model 0x14 before sending. The zero-payload block-descriptor ' +
      'request (len == 0) is read-class and still buildable, but its reply layout is AM4-decoded/unvalidated.',
  }),
});

/**
 * The unresolved items this read surface must never paper over. Every entry is
 * a genuine gate (an undecoded wire byte, an unanswered surface or a missing
 * capture) — none of them is "just untested code we own".
 */
export const VP4_READ_GATES: readonly string[] = Object.freeze([
  'VP4-F7: the 5-septet value bit order is OPEN (4-in-5 LSB + swap ⇒ 0.515625 vs MSB-first ⇒ 1.0f). No value is calibrated; the value codec stays unqualified.',
  'WRITES: set_block/apply_preset (placement value→slot math), switch_scene (value↔scene mapping), switch_preset and rename stay gated; the write_allowlist is unchanged by this module.',
  'DEFINITION-WALK REQUESTS: gated — the 0x7DC/0x7EB query payloads turn the AM4-shaped read into a VP4 write-class frame (len != 0; fw 4.04 0x8001113c). walkVp4Definitions refuses model 0x14 until a VP4 definition-read capture exists.',
  'PRESET BODY: the stored-dump BODY layout for model 0x14 is undecoded — getProfile() has no 0x14 profile and refuses, so only the dump FRAMING is exposed.',
  'DISCRETE SET: the enum ordinal→wire value path is undecoded (only continuous knob writes have a captured shape).',
  'TELEMETRY: no VP4 telemetry poll/reply is decoded (static absence only on the device).',
  'CAB/IR: the VP4 cab/IR surface is an OPEN question — gated, never asserted absent.',
  'FIRMWARE IMAGE: no VP4 firmware-image parser exists; the AM4 container codec is model-hardcoded.',
  'DEFINITION-WALK REPLIES: the 54-byte descriptor and 40-byte definition/label records are AM4-decoded; no VP4 capture proves the same pseudo-registers answer the same records.',
]);

/**
 * Build one fn-0x01 READ request for model 0x14. Delegates to the shared
 * AM4/VP4 read envelope, so the action is restricted to `VP4_READ_ACTIONS`
 * ({0x0D, 0x12}) and the payload MUST be empty: on the VP4 plane `len != 0`
 * selects the firmware's WRITE branch, so a payload-bearing request throws
 * `Vp4WriteClassFrameError` instead of emitting a write-class frame.
 *
 * `effectId`/`paramId` are 14-bit; `typecode` is the 14-bit field the VP4
 * firmware stub calls `tc`.
 */
export function buildVp4ReadRequest(opts: {
  effectId: number;
  paramId: number;
  typecode: number;
  /** MUST be absent/empty: a non-empty payload is write-class on VP4. */
  payload?: Uint8Array;
}): readonly number[] {
  if (!isAm4ReadModel(VP4_READ_MODEL_VP4)) {
    // Guard the model byte the envelope accepts, so a refactor of
    // isAm4ReadModel cannot silently re-point the VP4 read at another shape.
    throw new Error('vp4 reads: the shared read envelope no longer accepts model 0x14');
  }
  return buildAm4ReadFrame(
    VP4_READ_MODEL_VP4,
    opts.effectId,
    opts.paramId,
    opts.typecode,
    opts.payload ?? new Uint8Array(0),
  );
}

/**
 * The definition-walk request builders, bound to model 0x14 (the shared
 * builders default to 0x15). Pure: no transport is touched here.
 *
 * `blockDescriptor` carries no payload (`len == 0`) and is therefore read-class.
 * `paramDefinition`/`paramLabel` carry the 4/8-byte AM4 query payload, which is
 * write-class on the VP4 plane and throws `Vp4WriteClassFrameError` — exactly
 * as `walkVp4Definitions` refuses the walk.
 */
export function buildVp4DefinitionRequests(): {
  blockDescriptor(block: number): readonly number[];
  paramDefinition(block: number, paramIndex: number): readonly number[];
  paramLabel(block: number, paramIndex: number, stringIndex: number): readonly number[];
} {
  return {
    blockDescriptor: (block) => buildReadBlockDescriptor(block, VP4_READ_MODEL_VP4),
    paramDefinition: (block, paramIndex) => buildReadParamDefinition(block, paramIndex, VP4_READ_MODEL_VP4),
    paramLabel: (block, paramIndex, stringIndex) =>
      buildReadParamLabel(block, paramIndex, stringIndex, VP4_READ_MODEL_VP4),
  };
}

/**
 * The VP4 definition walk is GATED: it refuses model 0x14 before any frame is
 * sent. The walk needs a 4/8-byte definition/label query, and on the VP4 plane
 * a fn-1 frame with `len != 0` is the firmware's WRITE branch (fw 4.04
 * `0x8001113c`; only eid 0xCE is special-cased first). The AM4-shaped query is
 * a read only because AM4 has an explicit action byte. Closing this needs one
 * VP4 definition-read capture (or the firmware branch past `0x800114ec`).
 *
 * The zero-payload block-descriptor request (`buildVp4DefinitionRequests()
 * .blockDescriptor`) is read-class and can still be built, but the walk as a
 * whole is not exposed. The reply records are AM4-shaped either way
 * (`VP4_READ_OPS['definition-walk']`).
 */
export function walkVp4Definitions(
  transport: Am4ReadTransport,
  opts: Omit<Am4DefinitionWalkOptions, 'model'>,
): Promise<Am4DefinitionWalkResult> {
  // am4DefinitionWalk refuses 0x14 at its entry (rejected promise), so the
  // advertised VP4 walk can never emit a write-class frame.
  return am4DefinitionWalk(transport, { ...opts, model: VP4_READ_MODEL_VP4 });
}

/** Reply parsers, re-exported so a consumer drives the walk without reaching into `src/am4`. */
export const VP4_DEFINITION_PARSERS = Object.freeze({
  blockDescriptor: parseBlockDescriptor,
  paramDefinition: parseParamDefinition,
  paramLabel: parseParamLabel,
});

export type {
  Am4BlockDescriptor as Vp4BlockDescriptorReply,
  Am4ParamDefinition as Vp4ParamDefinitionReply,
  Am4ParamLabel as Vp4ParamLabelReply,
};

/** Map a decoded VP4 structure blob onto the device-agnostic reader view. */
export function mapVp4StructureBlob(blob: Vp4StructureBlob): PresetStructureRead {
  const chain: Array<PresetStructureSlot | null> = blob.chain.map((slot) =>
    slot === null ? null : { effect_id: slot.effectId, ...(slot.name !== undefined ? { name: slot.name } : {}) },
  );
  return {
    preset_name: blob.presetName,
    scene_names: blob.sceneNames,
    current_scene: blob.currentSceneDisplay,
    current_scene_wire: blob.currentScene,
    chain,
    status_flag: blob.statusFlag,
    register: {
      effect_id: VP4_STRUCTURE_EFFECT_ID,
      param_id: VP4_STRUCTURE_PARAM_ID,
      typecode: TC_STRUCTURE_BLOB,
    },
    read_warnings: [
      'VP4 structure blob (eid206 pid0 tc=0x1f): the 18-byte GET is byte-identical to the frame VP4-Edit sends ' +
        '(fw 4.03 captures), but THIS server issuing the read is not hardware-confirmed (community beta).',
      'The 192-byte record layout (raw[16..47] preset name, raw[48..175] four scene names, raw[176..191] chain ' +
        'effectIds) is decoded from two fw 4.03 captures; this repo carries no VP4 .syx fixture, so the reply path ' +
        'is offline-validated against that documented shape only.',
      'status_flag is surfaced RAW: 0x00 fresh-loaded and 0x60 after a structural edit are the only observed ' +
        'values; nothing else is interpreted. The chain uses the shared gen-3 effect-ID table — an id outside it ' +
        'comes back with its number and no name.',
      'No parameter VALUE is read here: this is the layout only. Continuous values remain uncalibrated and the ' +
        '5-septet float bit order (VP4-F7) is still open.',
    ],
  };
}

/**
 * Send the structure-blob GET, select the matching reply off the connection
 * and decode it. Read-only: the only frame sent is
 * `buildVp4GetStructureBlob()`.
 *
 * Throws `DispatchError('no_ack')` when no matching reply arrives or when the
 * reply does not parse — never a partial/guessed structure.
 */
export async function readVp4PresetStructure(
  ctx: DispatchCtx,
  opts: { timeoutMs?: number; deviceLabel?: string } = {},
): Promise<PresetStructureRead> {
  const timeoutMs = opts.timeoutMs ?? STRUCTURE_READ_TIMEOUT_MS;
  const deviceLabel = opts.deviceLabel ?? 'VP4';
  const reply = ctx.conn.receiveSysExMatching(
    (bytes) => isVp4StructureBlobReply(bytes),
    timeoutMs,
  );
  ctx.conn.send(buildVp4GetStructureBlob());
  let frame: number[];
  try {
    frame = await reply;
  } catch (err) {
    throw new DispatchError(
      'no_ack',
      deviceLabel,
      `read_preset_structure: no eid206 pid0 tc=0x1f structure-blob reply from ${deviceLabel} within ` +
        `${timeoutMs}ms (${err instanceof Error ? err.message : String(err)}). The structure GET is ` +
        `byte-identical to VP4-Edit's own poll, but our issuing it is not yet hardware-confirmed; check the ` +
        `device is connected and an editor isn't holding the port (try reconnect_midi).`,
    );
  }
  let blob: Vp4StructureBlob;
  try {
    blob = parseVp4StructureBlob(frame);
  } catch (err) {
    throw new DispatchError(
      'no_ack',
      deviceLabel,
      `read_preset_structure: the structure-blob reply from ${deviceLabel} did not parse ` +
        `(${err instanceof Error ? err.message : String(err)}).`,
    );
  }
  return mapVp4StructureBlob(blob);
}
