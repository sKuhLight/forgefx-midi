/**
 * Gen-3 ARM-local READ-ONLY codecs: the preset/scene name family and the
 * selector-cursor read, built on the canonical shared func-1 container
 * (`./container.ts`).
 *
 * Canonical contracts (`gen3-protocol-spec.json` v2.0.0, read-only, none with
 * an unknown payload field — so none is gated):
 *
 *   func:0x01/sub:0x29  GET current preset index + name
 *     request   23 B, no fields, len 0
 *     reply     60 B: value = current preset index (u32 at 0xC1820008),
 *               payload = 32-byte preset name
 *
 *   func:0x01/sub:0x2A  stored-slot name read (preset directory entry)
 *     request   23 B: value = slot 0..0x1FF (512 slots on the FM3), len 0
 *     reply     60 B: value = 0, payload = 32-byte name OR the literal
 *               "<EMPTY>" (8 bytes) in a zeroed buffer whose remaining 24 bytes
 *               are buffer RESIDUE — never padding, never part of the name
 *
 *   func:0x01/sub:0x2C  GET current scene index + scene name
 *     request   23 B, no fields, len 0
 *     reply     60 B: value = scene index (u32 at grid+0x08),
 *               payload = 32-byte name at 0xC1820038 + index*0x20
 *
 *   func:0x01/sub:0x2D  8 x 32-byte scene-name array
 *     request   23 B, no fields, len 0
 *     reply     316 B: value = 0, payload = 0x100 bytes = 8 names
 *               (the 0x2E record's +0x30 slice; a redundant but real accessor,
 *               canonical spec `redundantAccessPaths` — prefer 0x2E when the
 *               whole status record is wanted)
 *
 *   func:0x01/sub:0x31  GET selector / UI cursor index
 *     request   23 B, no fields, len 0
 *     reply     23 B: value = selector index 0..0x2F — the word sub 0x30 writes
 *               and the front panel uses
 *
 *   func:0x01/sub:0x7C  scene name at an arbitrary index
 *     request   23 B: the SCENE INDEX rides the 2-septet `paramId` field (not
 *               the value field); eid 0, value 0, len 0. Index 0..7; >= 8 -> 5
 *     reply     60 B: value = 0, payload = 32-byte name at 0xC1820038 + idx*0x20
 *               (the single-item accessor of the same array 0x2B writes and
 *               0x2D / 0x2E return — C-16)
 *
 * The 14-bit sub-op field is encoded by the container, so none of these can
 * emit a non-7-bit byte. Device discipline: every builder requires an explicit
 * registered gen-3 model byte and has NO default (never guess a device).
 *
 * NOT here (deliberate):
 *   - `sub 0x2F` (grid cell block-ids): its payload is byte-identical to the
 *     `0x2E` record's `+0x130` cell array, already decoded by
 *     `parseStatusRecord` / `parseStatusRecordCells` (C-16) — no redundant op.
 *   - `sub 0x9F`: the preset-header read now lives in `./presetHeader.ts`
 *     (U2 round 2 resolved the C-01 gate); the FM3 cab/IR bank walk keeps its
 *     own emission in `cache/gen3WalkModel.ts`.
 *
 * Pure code, browser-safe, transport-independent: builds and parses bytes only.
 */
import { buildFunc1Request, func1StatusName, parseFunc1Reply } from './container.js';
import type { Func1Reply } from './container.js';
import { GEN3_NAME_FIELD_BYTES, decodeGen3NameField } from './nameField.js';
import { assertGen3Model, MODEL_FM3, type Gen3Evidence } from './telemetry.js';
import { deviceProfile } from '../../core/protocol/registry/index.js';

/** func-1 sub-op: GET current preset index + name. */
export const SUB_CURRENT_PRESET_READ = 0x29;
/** func-1 sub-op: stored-slot (preset directory) name read. */
export const SUB_STORED_SLOT_NAME_READ = 0x2a;
/** func-1 sub-op: GET current scene index + scene name. */
export const SUB_CURRENT_SCENE_READ = 0x2c;
/** func-1 sub-op: the 8 x 32-byte scene-name array. */
export const SUB_SCENE_NAMES_READ = 0x2d;
/** func-1 sub-op: GET selector / UI cursor index. */
export const SUB_SELECTOR_INDEX_READ = 0x31;
/** func-1 sub-op: scene name at an arbitrary index. */
export const SUB_SCENE_NAME_READ = 0x7c;

/**
 * FM3/FM9 preset-slot count (`0..0x1FF`). Kept for callers that mean the
 * FM3-sized family; the WIRE BOUND IS PER MODEL — use
 * {@link presetSlotProfileForModel} (the Axe-Fx III has 1,024 slots).
 */
export const GEN3_PRESET_SLOT_COUNT = 0x200;

/** Per-model preset-slot bound and its evidence (see `storage.preset_slots` in `profiles.json`). */
export interface Gen3PresetSlotProfile {
  /** Number of slots serviced (0 .. slots-1). */
  readonly slots: number;
  readonly evidence: Gen3Evidence;
  /** True only when the slot COUNT was observed on this model's hardware. */
  readonly hardwareValidated: boolean;
  readonly note: string;
}

export const GEN3_PRESET_SLOT_PROFILES: Readonly<Record<number, Gen3PresetSlotProfile>> = Object.freeze({
  // Axe-Fx III: 1,024 slots documented (X-01), never live-probed for the max.
  0x10: Object.freeze({
    slots: 1024,
    evidence: 'statically-identified',
    hardwareValidated: false,
    note: 'Documented 1,024 slots (X-01); code calls it an assumption and no slot-1023 read exists.',
  }),
  // FM3: the reference profile.
  0x11: Object.freeze({
    slots: 512,
    evidence: 'physical-device-validated',
    hardwareValidated: true,
    note: '512 slots validated on FM3 hardware (ST-01 / X-01).',
  }),
  // FM9: 512 is a DOCUMENTED assumption, not a capture.
  0x12: Object.freeze({
    slots: 512,
    evidence: 'documented',
    hardwareValidated: false,
    note: 'Documented/beta 512 (code calls it an assumption); no slot-511 dump or out-of-range probe.',
  }),
});

/**
 * The preset-slot profile of a registered gen-3 model. Throws for anything
 * else: a model with no slot evidence must never inherit the FM3 bound.
 */
export function presetSlotProfileForModel(model: number, what = 'presetSlotProfileForModel'): Gen3PresetSlotProfile {
  assertGen3Model(model, what);
  const profile = GEN3_PRESET_SLOT_PROFILES[model];
  if (profile === undefined) {
    throw new Error(`${what}: no preset-slot evidence for model 0x${model.toString(16)}`);
  }
  return profile;
}

/** Largest selector index the `0x31` contract defines (0..0x2F). */
export const GEN3_SELECTOR_INDEX_MAX = 0x2f;
/** Scene names in the `0x2C` / `0x2D` / `0x2E` name array (the CONTRACT array size). */
export const GEN3_SCENE_NAME_COUNT = 8;
/** Largest scene index the `0x7C` contract defines (0..7). */
export const GEN3_SCENE_INDEX_MAX = GEN3_SCENE_NAME_COUNT - 1;
/** The literal `0x2A` returns for an empty preset slot. */
export const GEN3_EMPTY_SLOT_NAME = '<EMPTY>';

/**
 * Per-model scene-index bound for the `0x7C` scene-name read (M6).
 *
 * Before this helper the bound was the CONTRACT array size (0..7) for every
 * model, so a 4-scene VP4 was told scenes 4..7 were readable. The bound is the
 * registry's `limits.scenes` (W-CORE C1): 8 on III/FM3/FM9, 4 on VP4. A model
 * whose scene count is UNKNOWN keeps the contract's 0..7 bound explicitly
 * (`explicitlyUnqualified: true`) — the count is never inherited from a
 * neighbour.
 */
export interface Gen3SceneIndexProfile {
  /** Number of scenes the model services (indices `0..scenes-1`). */
  readonly scenes: number;
  /** Evidence behind the count. */
  readonly evidence: Gen3Evidence;
  /** True only when the scene COUNT was observed on this model's hardware. */
  readonly hardwareValidated: boolean;
  /** True when the registry has no count and the contract array size is used. */
  readonly explicitlyUnqualified: boolean;
  readonly note: string;
}

const GEN3_SCENE_EVIDENCE: Readonly<Record<string, Gen3Evidence>> = Object.freeze({
  'Physical-device-validated': 'physical-device-validated',
  'Offline-validated': 'offline-validated',
  'Dynamically-observed(offline)': 'offline-validated',
  'Statically-identified': 'statically-identified',
  Documented: 'documented',
  'Editor-only': 'documented',
  Hypothesis: 'hypothesis',
  'Blocked/Unresolved': 'blocked',
  'Not-applicable': 'blocked',
});

/** The scene-index profile of a registered gen-3 model (registry-driven). */
export function sceneIndexProfileForModel(
  model: number,
  what = 'sceneIndexProfileForModel',
): Gen3SceneIndexProfile {
  assertGen3Model(model, what);
  const scenes = deviceProfile(model).limits.scenes;
  const evidence = GEN3_SCENE_EVIDENCE[scenes.e] ?? 'blocked';
  if (scenes.v === null) {
    return {
      scenes: GEN3_SCENE_NAME_COUNT,
      evidence,
      hardwareValidated: false,
      explicitlyUnqualified: true,
      note:
        'scene count is not established in the registry; the bound is the 0x7C contract array size ' +
        `(0..${GEN3_SCENE_INDEX_MAX}), explicitly NOT a device claim`,
    };
  }
  return {
    scenes: scenes.v,
    evidence,
    hardwareValidated: scenes.pv,
    explicitlyUnqualified: false,
    note: `${scenes.v} scenes (${scenes.src})`,
  };
}

/** Largest scene index the model services (`sceneIndexProfileForModel(model).scenes - 1`). */
export function sceneIndexLimitForModel(model: number, what = 'sceneIndexLimitForModel'): number {
  return sceneIndexProfileForModel(model, what).scenes - 1;
}

/** One read-only local op, as catalogued. Sizes are the contract's own numbers. */
export interface Gen3LocalReadContract {
  readonly subOp: number;
  readonly id: string;
  readonly title: string;
  /** Required total reply length in bytes. */
  readonly replyBytes: number;
  /** Declared payload byte count of a well-formed reply. */
  readonly payloadBytes: number;
  /** Evidence behind the request/reply shape (see `gen3-protocol-spec.json`). */
  readonly evidence: Gen3Evidence;
  /**
   * Models on which this op's SHAPE was hardware-validated. Empty when the
   * catalogue's `hardware_validation` facet is not Physical for this op. The
   * catalogue lists every one of these ops for the FM3 only and marks
   * `cross_device` Blocked; the builders still accept a registered model byte,
   * so a consumer must surface `[]` rather than implying FM9/III support.
   */
  readonly validatedModels: readonly number[];
}

/** The six ops this module implements, with the catalogue's reply geometry. */
export const GEN3_LOCAL_READ_CONTRACTS: readonly Gen3LocalReadContract[] = Object.freeze([
  Object.freeze({
    subOp: SUB_CURRENT_PRESET_READ,
    id: 'func:0x01/sub:0x29',
    title: 'GET current preset index + name',
    replyBytes: 60,
    payloadBytes: GEN3_NAME_FIELD_BYTES,
    evidence: 'statically-identified',
    validatedModels: Object.freeze([]),
  }),
  Object.freeze({
    subOp: SUB_STORED_SLOT_NAME_READ,
    id: 'func:0x01/sub:0x2A',
    title: 'Stored-slot name read (preset directory entry)',
    replyBytes: 60,
    payloadBytes: GEN3_NAME_FIELD_BYTES,
    evidence: 'statically-identified',
    validatedModels: Object.freeze([]),
  }),
  Object.freeze({
    subOp: SUB_CURRENT_SCENE_READ,
    id: 'func:0x01/sub:0x2C',
    title: 'GET current scene index + scene name',
    replyBytes: 60,
    payloadBytes: GEN3_NAME_FIELD_BYTES,
    evidence: 'physical-device-validated',
    validatedModels: Object.freeze([MODEL_FM3]),
  }),
  Object.freeze({
    subOp: SUB_SCENE_NAMES_READ,
    id: 'func:0x01/sub:0x2D',
    title: 'The 8 x 32-byte scene-name array',
    replyBytes: 316,
    payloadBytes: GEN3_NAME_FIELD_BYTES * GEN3_SCENE_NAME_COUNT,
    evidence: 'statically-identified',
    validatedModels: Object.freeze([]),
  }),
  Object.freeze({
    subOp: SUB_SELECTOR_INDEX_READ,
    id: 'func:0x01/sub:0x31',
    title: 'GET selector / UI cursor index',
    replyBytes: 23,
    payloadBytes: 0,
    evidence: 'physical-device-validated',
    validatedModels: Object.freeze([MODEL_FM3]),
  }),
  Object.freeze({
    subOp: SUB_SCENE_NAME_READ,
    id: 'func:0x01/sub:0x7C',
    title: 'Scene name at an arbitrary index (0..7)',
    replyBytes: 60,
    payloadBytes: GEN3_NAME_FIELD_BYTES,
    evidence: 'statically-identified',
    validatedModels: Object.freeze([]),
  }),
]);

/** The catalogued local-read contract for a logical sub-op, if it is one of the five. */
export function gen3LocalReadContract(subOp: number): Gen3LocalReadContract | undefined {
  return GEN3_LOCAL_READ_CONTRACTS.find((contract) => contract.subOp === subOp);
}

/**
 * True when this local read's shape was hardware-validated on `model`
 * itself. Empty `validatedModels` (static framing) and every non-FM3 model
 * return `false`; the builder still emits a model-parameterized frame, which
 * is not evidence that the device answers it.
 */
export function isGen3LocalReadVerified(model: number, subOp: number): boolean {
  return gen3LocalReadContract(subOp)?.validatedModels.includes(model) ?? false;
}

function requireContract(subOp: number, what: string): Gen3LocalReadContract {
  const contract = gen3LocalReadContract(subOp);
  if (!contract) throw new Error(`${what}: sub-op 0x${subOp.toString(16)} is not a catalogued local read`);
  return contract;
}

function buildRead(subOp: number, model: number, value: number, what: string): number[] {
  assertGen3Model(model, what);
  requireContract(subOp, what);
  return buildFunc1Request({ model, subOp, value });
}

const EMPTY_SLOT_BYTES: readonly number[] = Object.freeze(
  Array.from(GEN3_EMPTY_SLOT_NAME, (c) => c.charCodeAt(0) & 0x7f),
);

function isDeclined(reply: Func1Reply): string | null {
  if (reply.status === 0) return null;
  const name = func1StatusName(reply.status);
  return `the device declined the read (validity ${reply.status}${name ? ` ${name}` : ''})`;
}

/**
 * Decode one local-read reply with the contract's exact payload length.
 * `model` is optional; when passed, a reply from a different model is rejected.
 */
function decodeReply(
  frame: ArrayLike<number>,
  subOp: number,
  payloadBytes: number,
  model: number | undefined,
  what: string,
): Func1Reply {
  const reply = parseFunc1Reply(
    frame,
    { subOp, payloadLength: payloadBytes, ...(model !== undefined ? { model } : {}) },
    what,
  );
  const declined = isDeclined(reply);
  if (declined !== null) throw new Error(`${what}: ${declined}`);
  return reply;
}

// ── 0x29 — current preset index + name ─────────────────────────────────

/** Decoded `0x29` reply: the current preset slot and its name. */
export interface Gen3CurrentPreset {
  readonly model: number;
  /** The current preset index from the 5-septet value field. */
  readonly presetIndex: number;
  /** NUL/space-trimmed 32-byte name. */
  readonly name: string;
  /** The raw value word as read (same as `presetIndex`, kept for symmetry). */
  readonly valueU32: number;
}

/** Build the current preset index + name read (`0x29`; no request fields). */
export function buildCurrentPresetRead(model: number): number[] {
  return buildRead(SUB_CURRENT_PRESET_READ, model, 0, 'buildCurrentPresetRead');
}

/** Decode a `0x29` reply. Throws on a malformed frame, a non-zero validity word or a short payload. */
export function parseCurrentPreset(frame: ArrayLike<number>, model?: number): Gen3CurrentPreset {
  const reply = decodeReply(
    frame,
    SUB_CURRENT_PRESET_READ,
    GEN3_NAME_FIELD_BYTES,
    model,
    'parseCurrentPreset',
  );
  return {
    model: reply.model,
    presetIndex: reply.valueU32,
    name: decodeGen3NameField(reply.payloadBytes, 0, GEN3_NAME_FIELD_BYTES),
    valueU32: reply.valueU32,
  };
}

// ── 0x2A — stored-slot name read ───────────────────────────────────────

/** Decoded `0x2A` reply: a 32-byte directory name, or the empty-slot literal. */
export interface Gen3StoredSlotName {
  readonly model: number;
  /** True when the device answered with the `<EMPTY>` literal (empty slot). */
  readonly empty: boolean;
  /** NUL/space-trimmed name, or `<EMPTY>` for an empty slot. */
  readonly name: string;
  /** The reply's value word (the catalogue records it as 0; the slot is NOT echoed). */
  readonly valueU32: number;
}

/**
 * Build the stored-slot name read (`0x2A`). `slot` rides the 5-septet value
 * field; the BOUND IS PROFILE-DRIVEN — III 0..0x3FF (1,024 slots), FM3/FM9
 * 0..0x1FF (512 slots). Anything outside the model's own bound is refused here
 * rather than sent and answered with error 5. The FM3 bound is physical; the
 * III/FM9 bounds carry their documented evidence (see
 * {@link presetSlotProfileForModel}).
 */
export function buildStoredSlotNameRead(slot: number, model: number): number[] {
  const profile = presetSlotProfileForModel(model, 'buildStoredSlotNameRead');
  if (!Number.isInteger(slot) || slot < 0 || slot >= profile.slots) {
    throw new Error(
      `buildStoredSlotNameRead: slot ${slot} is outside the serviced range ` +
        `0..0x${(profile.slots - 1).toString(16)} for model 0x${model.toString(16)} ` +
        `(${profile.evidence})`,
    );
  }
  return buildRead(SUB_STORED_SLOT_NAME_READ, model, slot, 'buildStoredSlotNameRead');
}

function isEmptySlotPayload(payload: Uint8Array): boolean {
  if (payload.length < EMPTY_SLOT_BYTES.length) return false;
  return EMPTY_SLOT_BYTES.every((byte, i) => payload[i] === byte);
}

/**
 * Decode a `0x2A` reply. The reply does NOT echo the requested slot (correlate
 * by request order). An empty slot is success, not an error: the payload starts
 * with the literal `<EMPTY>`; the bytes after it are buffer residue and are
 * never treated as part of the name.
 */
export function parseStoredSlotName(frame: ArrayLike<number>, model?: number): Gen3StoredSlotName {
  const reply = decodeReply(
    frame,
    SUB_STORED_SLOT_NAME_READ,
    GEN3_NAME_FIELD_BYTES,
    model,
    'parseStoredSlotName',
  );
  const empty = isEmptySlotPayload(reply.payloadBytes);
  return {
    model: reply.model,
    empty,
    name: empty ? GEN3_EMPTY_SLOT_NAME : decodeGen3NameField(reply.payloadBytes, 0, GEN3_NAME_FIELD_BYTES),
    valueU32: reply.valueU32,
  };
}

// ── 0x2C — current scene index + name ──────────────────────────────────

/** Decoded `0x2C` reply: the current scene index and its name. */
export interface Gen3CurrentScene {
  readonly model: number;
  /** Scene index from the value field; bounded by the model's scene count. */
  readonly sceneIndex: number;
  /** NUL/space-trimmed 32-byte scene name. */
  readonly name: string;
  /** The raw value word as read (same as `sceneIndex`, kept for symmetry). */
  readonly valueU32: number;
}

/** Build the current scene index + name read (`0x2C`; no request fields). */
export function buildCurrentSceneRead(model: number): number[] {
  return buildRead(SUB_CURRENT_SCENE_READ, model, 0, 'buildCurrentSceneRead');
}

/**
 * Decode a `0x2C` reply. The value field indexes the model's scene list; an
 * index beyond the REGISTRY scene count (8 on III/FM3/FM9, 4 on VP4) is a
 * contract violation, not a name, so it is rejected.
 */
export function parseCurrentScene(frame: ArrayLike<number>, model?: number): Gen3CurrentScene {
  const reply = decodeReply(frame, SUB_CURRENT_SCENE_READ, GEN3_NAME_FIELD_BYTES, model, 'parseCurrentScene');
  const limit = sceneIndexLimitForModel(reply.model, 'parseCurrentScene');
  if (reply.valueU32 > limit) {
    throw new Error(
      `parseCurrentScene: scene index ${reply.valueU32} is outside model 0x${reply.model.toString(16)}'s ` +
        `0..${limit} scene range`,
    );
  }
  return {
    model: reply.model,
    sceneIndex: reply.valueU32,
    name: decodeGen3NameField(reply.payloadBytes, 0, GEN3_NAME_FIELD_BYTES),
    valueU32: reply.valueU32,
  };
}

// ── 0x2D — the scene-name array ────────────────────────────────────────

/** Decoded `0x2D` reply: exactly the eight scene names. */
export interface Gen3SceneNames {
  readonly model: number;
  /** Eight NUL/space-trimmed names, in scene order. */
  readonly names: readonly string[];
  /** The reply's value word (the catalogue records 0). */
  readonly valueU32: number;
}

/** Build the scene-name array read (`0x2D`; no request fields). */
export function buildSceneNamesRead(model: number): number[] {
  return buildRead(SUB_SCENE_NAMES_READ, model, 0, 'buildSceneNamesRead');
}

/**
 * Decode a `0x2D` reply into the eight scene names. The payload is exactly the
 * `0x2E` record's `+0x30..+0x130` slice (canonical `redundantAccessPaths`), so
 * `parseStatusRecord(...).sceneNames` must agree name-for-name.
 */
export function parseSceneNames(frame: ArrayLike<number>, model?: number): Gen3SceneNames {
  const reply = decodeReply(
    frame,
    SUB_SCENE_NAMES_READ,
    GEN3_NAME_FIELD_BYTES * GEN3_SCENE_NAME_COUNT,
    model,
    'parseSceneNames',
  );
  const names: string[] = [];
  for (let i = 0; i < GEN3_SCENE_NAME_COUNT; i++) {
    names.push(decodeGen3NameField(reply.payloadBytes, i * GEN3_NAME_FIELD_BYTES, GEN3_NAME_FIELD_BYTES));
  }
  return { model: reply.model, names, valueU32: reply.valueU32 };
}

// ── 0x31 — selector / UI cursor index ──────────────────────────────────

/** Decoded `0x31` reply: the selector index the `0x30` writer sets. */
export interface Gen3SelectorIndex {
  readonly model: number;
  /** Selector index 0..0x2F. */
  readonly selectorIndex: number;
  /** The raw value word as read (same as `selectorIndex`, kept for symmetry). */
  readonly valueU32: number;
}

/** Build the selector-index read (`0x31`; no request fields, 23-byte reply). */
export function buildSelectorIndexRead(model: number): number[] {
  return buildRead(SUB_SELECTOR_INDEX_READ, model, 0, 'buildSelectorIndexRead');
}

/**
 * Decode a `0x31` reply. The contract defines the value as 0..0x2F; a larger
 * word is outside it and is rejected rather than clamped.
 */
export function parseSelectorIndex(frame: ArrayLike<number>, model?: number): Gen3SelectorIndex {
  const reply = decodeReply(frame, SUB_SELECTOR_INDEX_READ, 0, model, 'parseSelectorIndex');
  if (reply.valueU32 > GEN3_SELECTOR_INDEX_MAX) {
    throw new Error(
      `parseSelectorIndex: selector index ${reply.valueU32} exceeds the contract maximum 0x${GEN3_SELECTOR_INDEX_MAX.toString(16)}`,
    );
  }
  return { model: reply.model, selectorIndex: reply.valueU32, valueU32: reply.valueU32 };
}

// ── 0x7C — scene name at an arbitrary index ────────────────────────────

/** Decoded `0x7C` reply: one scene name and the echoed index. */
export interface Gen3SceneName {
  readonly model: number;
  /** Scene index 0..7, as echoed in the reply's `paramId` field. */
  readonly echoedIndex: number;
  /** NUL/space-trimmed 32-byte scene name. */
  readonly name: string;
  /** The reply's value word (the catalogue records 0). */
  readonly valueU32: number;
}

/**
 * Build the scene-name read for one index (`0x7C`). The scene index rides the
 * 2-septet `paramId` field — NOT the value field. The bound is the model's
 * REGISTRY scene count (8 on III/FM3/FM9, 4 on VP4; contract 0..7 only when the
 * count is unestablished) — anything beyond it is refused here rather than sent.
 */
export function buildSceneNameRead(sceneIndex: number, model: number): number[] {
  assertGen3Model(model, 'buildSceneNameRead');
  const max = sceneIndexLimitForModel(model, 'buildSceneNameRead');
  if (!Number.isInteger(sceneIndex) || sceneIndex < 0 || sceneIndex > max) {
    throw new Error(
      `buildSceneNameRead: scene index ${sceneIndex} is outside model 0x${model.toString(16)}'s serviced range 0..${max}`,
    );
  }
  return buildFunc1Request({ model, subOp: SUB_SCENE_NAME_READ, paramId: sceneIndex });
}

/**
 * Decode a `0x7C` reply. The reply echoes the requested index in its `paramId`
 * field; pass `expectedIndex` to require that echo to agree with the request.
 * The payload is the same 32-byte slice as the `0x2D` / `0x2E` array at
 * `index * 0x20`, so `parseStatusRecord(...).sceneNames[index]` must agree.
 */
export function parseSceneName(
  frame: ArrayLike<number>,
  model?: number,
  expectedIndex?: number,
): Gen3SceneName {
  if (expectedIndex !== undefined) {
    if (!Number.isInteger(expectedIndex) || expectedIndex < 0 || expectedIndex > GEN3_SCENE_INDEX_MAX) {
      throw new Error(
        `parseSceneName: expected scene index ${expectedIndex} is outside 0..${GEN3_SCENE_INDEX_MAX}`,
      );
    }
  }
  const reply = decodeReply(
    frame,
    SUB_SCENE_NAME_READ,
    GEN3_NAME_FIELD_BYTES,
    model,
    'parseSceneName',
  );
  // M6: the echoed index must also fit the REPLY model's own scene count.
  const limit = sceneIndexLimitForModel(reply.model, 'parseSceneName');
  if (reply.paramId > limit) {
    throw new Error(
      `parseSceneName: echoed scene index ${reply.paramId} is outside model ` +
        `0x${reply.model.toString(16)}'s 0..${limit} scene range`,
    );
  }
  if (expectedIndex !== undefined && reply.paramId !== expectedIndex) {
    throw new Error(`parseSceneName: echoed scene index ${reply.paramId} != requested index ${expectedIndex}`);
  }
  return {
    model: reply.model,
    echoedIndex: reply.paramId,
    name: decodeGen3NameField(reply.payloadBytes, 0, GEN3_NAME_FIELD_BYTES),
    valueU32: reply.valueU32,
  };
}
