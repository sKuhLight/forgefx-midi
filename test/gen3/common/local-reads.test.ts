/**
 * ARM-local read-only gen-3 codecs — `0x29` (current preset index + name),
 * `0x2A` (stored-slot name), `0x2C` (current scene index + name), `0x2D`
 * (8 x 32-byte scene-name array) and `0x31` (selector index).
 *
 * Contracts: `gen3-protocol-spec.json` v2.0.0 operation entries. Every request
 * here is 23 bytes with only the sub-op set (0x2A additionally carries the slot
 * in the 5-septet value field); every reply geometry below is the catalogue's
 * own: 60 B / 32 B payload for 0x29/0x2A/0x2C, 316 B / 256 B for 0x2D, and
 * 23 B / 0 B for 0x31.
 *
 * REAL-DATA CROSS-CHECK: `0x2C`/`0x2D` read the same 8 x 0x20 name array as the
 * `0x2E` status record, and `0x29` carries the same preset number/name. The
 * fixture `test/gen3/fm3/fixtures/telemetry.expected.json` holds a live FM3
 * `0x2E` reply; its payload slices are re-framed as `0x29`/`0x2C`/`0x2D`
 * replies and must decode to exactly the names the `0x2E` parser reports.
 *
 * `0x2F` is deliberately NOT implemented: its payload is byte-identical to the
 * `0x2E` record's `+0x130` cell array, already decoded by
 * `parseStatusRecordCells` (C-16). `0x9F` now has its own codec in
 * `presetHeader.ts` (U2 resolved C-01) — see `preset-header.test.ts`.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fractalChecksum } from '../../../src/shared/checksum.js';
import { encode14 } from '../../../src/shared/septet16.js';
import { pack5Septet32 } from '../../../src/shared/septet32.js';
import { encodeSeptetStream } from '../../../src/shared/septetStream.js';
import { parseFunc1Reply } from '../../../src/gen3/common/container.js';
import {
  GEN3_EMPTY_SLOT_NAME,
  GEN3_LOCAL_READ_CONTRACTS,
  GEN3_PRESET_SLOT_COUNT,
  GEN3_SCENE_INDEX_MAX,
  GEN3_SCENE_NAME_COUNT,
  GEN3_SELECTOR_INDEX_MAX,
  SUB_CURRENT_PRESET_READ,
  SUB_CURRENT_SCENE_READ,
  SUB_SCENE_NAME_READ,
  SUB_SCENE_NAMES_READ,
  SUB_SELECTOR_INDEX_READ,
  SUB_STORED_SLOT_NAME_READ,
  buildCurrentPresetRead,
  buildCurrentSceneRead,
  buildSceneNameRead,
  buildSceneNamesRead,
  buildSelectorIndexRead,
  buildStoredSlotNameRead,
  gen3LocalReadContract,
  isGen3LocalReadVerified,
  presetSlotProfileForModel,
  parseCurrentPreset,
  parseCurrentScene,
  parseSceneName,
  parseSceneNames,
  parseSelectorIndex,
  parseStoredSlotName,
  sceneIndexLimitForModel,
  sceneIndexProfileForModel,
} from '../../../src/gen3/common/localReads.js';
import { isGen3SubOpGated } from '../../../src/gen3/common/telemetry.js';
import { parseStatusRecord } from '../../../src/gen3/common/statusRecord.js';

const III = 0x10;
const FM3 = 0x11;
const FM9 = 0x12;
const VP4 = 0x14;

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(msg);
}

const toHex = (b: ArrayLike<number>): string =>
  Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
const parseHex = (h: string): number[] => (h.match(/../g) ?? []).map((x) => parseInt(x, 16));

function expectThrow(name: string, fn: () => unknown): void {
  try {
    fn();
  } catch {
    return;
  }
  throw new Error(`${name} did not throw`);
}

/** One func-1 reply: F0 00 01 74 model 01 | sub | eid | pid | value | status | len | payload | cs F7. */
function replyFrame(
  model: number,
  subOp: number,
  value: number,
  payload: Uint8Array | readonly number[],
  status = 0,
  paramId = 0,
): number[] {
  const raw = Uint8Array.from(payload);
  const body = [
    0xf0, 0x00, 0x01, 0x74, model, 0x01,
    ...encode14(subOp),
    0x00, 0x00, // effect id echo
    ...encode14(paramId), // param id echo
    ...pack5Septet32(value),
    ...encode14(status),
    ...encode14(raw.length),
    ...encodeSeptetStream(raw),
  ];
  return [...body, fractalChecksum(body), 0xf7];
}

/** One 32-byte name field, NUL-padded, ASCII (the device's storage shape). */
function nameField(name: string): Uint8Array {
  const bytes = new Uint8Array(32);
  for (let i = 0; i < Math.min(bytes.length, name.length); i++) bytes[i] = name.charCodeAt(i) & 0x7f;
  return bytes;
}

/** The live FM3 `0x2E` reply from the frozen telemetry fixture. */
function liveStatusFixture(): { payload: Uint8Array; record: ReturnType<typeof parseStatusRecord> } {
  const path = join(dirname(fileURLToPath(import.meta.url)), '..', 'fm3', 'fixtures', 'telemetry.expected.json');
  const fixture = JSON.parse(readFileSync(path, 'utf8')) as {
    entries: Array<{ name: string; runs: Array<{ frames: string[] }> }>;
  };
  const entry = fixture.entries.find((e) => e.name === 'cpu-poll');
  assert(entry !== undefined && entry.runs[0]?.frames[0] !== undefined, 'fixture entry cpu-poll has no frame');
  const frame = parseHex(entry!.runs[0]!.frames[0]!);
  return { payload: parseFunc1Reply(frame).payloadBytes, record: parseStatusRecord(frame) };
}

const cases: Array<() => void> = [];

// 1. Request builders reproduce the 23-byte contract frames (only the sub-op,
//    and for 0x2A the slot, is set).
cases.push(() => {
  const golden: Array<[string, number[], string]> = [
    ['0x29', buildCurrentPresetRead(FM3), 'f000017411012900000000000000000000000000003cf7'],
    ['0x2A slot 0', buildStoredSlotNameRead(0, FM3), 'f000017411012a00000000000000000000000000003ff7'],
    ['0x2A slot 0x1FF', buildStoredSlotNameRead(0x1ff, FM3), 'f000017411012a00000000007f030000000000000043f7'],
    ['0x2C', buildCurrentSceneRead(FM3), 'f000017411012c000000000000000000000000000039f7'],
    ['0x2D', buildSceneNamesRead(FM3), 'f000017411012d000000000000000000000000000038f7'],
    ['0x31', buildSelectorIndexRead(FM3), 'f0000174110131000000000000000000000000000024f7'],
    ['0x7C index 5', buildSceneNameRead(5, FM3), 'f000017411017c00000005000000000000000000006cf7'],
  ];
  for (const [label, frame, want] of golden) {
    assert(frame.length === 23, `${label} request is ${frame.length} bytes, not 23`);
    assert(toHex(frame) === want, `${label} request ${toHex(frame)} != contract ${want}`);
    for (let i = 1; i < frame.length - 1; i++) {
      assert(frame[i]! <= 0x7f, `${label} emitted a non-7-bit byte at ${i}`);
    }
  }
  // 0x2A carries the slot in the 5-septet value field (bytes 12..16), LSB-first.
  const slot = buildStoredSlotNameRead(0x1ff, FM3);
  assert(slot[12] === 0x7f && slot[13] === 0x03 && slot[14] === 0x00, '0x2A slot is not in the value field');
  // and every model byte is carried verbatim, never defaulted.
  for (const model of [III, FM3, FM9]) {
    assert(buildSelectorIndexRead(model)[4] === model, `0x31 model byte ${model} was not emitted verbatim`);
  }
  // VP4 is its own fn-1 plane (C13): the gen-3 sub-op local reads refuse it.
  expectThrow('0x31 on VP4', () => buildSelectorIndexRead(VP4));
  expectThrow('0x2C on VP4', () => buildCurrentSceneRead(VP4));
});

// 2. 0x2A slot bounds are PROFILE-DRIVEN and the model gate has no default.
//    PACKAGE 12: the old single 0x200 bound wrongly rejected III slots 512-1023.
cases.push(() => {
  expectThrow('0x2A slot 0x200 on FM3', () => buildStoredSlotNameRead(GEN3_PRESET_SLOT_COUNT, FM3));
  expectThrow('0x2A slot -1', () => buildStoredSlotNameRead(-1, FM3));
  expectThrow('0x2A slot 1.5', () => buildStoredSlotNameRead(1.5, FM3));

  // Axe-Fx III: 1,024 documented slots — 0x1FF and 0x3FF are BOTH accepted.
  assert(buildStoredSlotNameRead(0x1ff, III).length === 23, 'III slot 0x1FF must be accepted');
  assert(buildStoredSlotNameRead(0x3ff, III).length === 23, 'III slot 0x3FF must be accepted');
  expectThrow('III slot 0x400', () => buildStoredSlotNameRead(0x400, III));
  // FM9: documented 512 (not hardware-validated) — 0x1FF accepted, 0x200 refused.
  assert(buildStoredSlotNameRead(0x1ff, FM9).length === 23, 'FM9 slot 0x1FF must be accepted');
  expectThrow('FM9 slot 0x200', () => buildStoredSlotNameRead(0x200, FM9));

  // The slot-count evidence is explicit; only the FM3 count is physical.
  const fm3Slots = presetSlotProfileForModel(FM3);
  const iiiSlots = presetSlotProfileForModel(III);
  const fm9Slots = presetSlotProfileForModel(FM9);
  assert(
    fm3Slots.slots === 512 && fm3Slots.hardwareValidated &&
      iiiSlots.slots === 1024 && !iiiSlots.hardwareValidated &&
      fm9Slots.slots === 512 && !fm9Slots.hardwareValidated,
    'slot profiles/evidence drifted',
  );
  expectThrow('slot profile for VP4', () => presetSlotProfileForModel(VP4));

  // Local-read shape evidence: only 0x2C/0x31 are physically validated (FM3).
  assert(isGen3LocalReadVerified(FM3, SUB_CURRENT_SCENE_READ), '0x2C is FM3-physical');
  assert(isGen3LocalReadVerified(FM3, SUB_SELECTOR_INDEX_READ), '0x31 is FM3-physical');
  assert(!isGen3LocalReadVerified(FM3, SUB_STORED_SLOT_NAME_READ), '0x2A is static-only');
  for (const subOp of [SUB_CURRENT_PRESET_READ, SUB_STORED_SLOT_NAME_READ, SUB_SCENE_NAMES_READ, SUB_SCENE_NAME_READ]) {
    const contract = gen3LocalReadContract(subOp);
    assert(contract !== undefined && contract.validatedModels.length === 0, `0x${subOp.toString(16)} must claim no hardware model`);
  }
  for (const model of [III, FM9, VP4]) {
    assert(!isGen3LocalReadVerified(model, SUB_CURRENT_SCENE_READ), 'non-FM3 local reads are unvalidated');
  }

  for (const build of [
    () => buildCurrentPresetRead(0x15),
    () => buildStoredSlotNameRead(0, 0x00),
    () => buildCurrentSceneRead(0x7f),
    () => buildSceneNamesRead(0x15),
    () => buildSelectorIndexRead(0x00),
  ]) {
    expectThrow('a non-gen-3 model byte', build);
  }
});

// 3. 0x29 against the live fixture: value = preset index, payload = preset name.
cases.push(() => {
  const { payload, record } = liveStatusFixture();
  const reply = replyFrame(FM3, SUB_CURRENT_PRESET_READ, record.presetNumber, payload.slice(0x10, 0x30));
  const read = parseCurrentPreset(reply, FM3);
  assert(read.model === FM3, `0x29 model ${read.model}`);
  assert(read.presetIndex === record.presetNumber, `0x29 preset index ${read.presetIndex} != 0x2E ${record.presetNumber}`);
  assert(read.name === record.presetName, `0x29 name "${read.name}" != 0x2E "${record.presetName}"`);
  assert(read.valueU32 === read.presetIndex, '0x29 valueU32 and presetIndex disagree');
  expectThrow('0x29 reply from another model', () => parseCurrentPreset(reply, III));
});

// 4. 0x2C against the live fixture: the value indexes the same 8-name array.
cases.push(() => {
  const { payload, record } = liveStatusFixture();
  const current = replyFrame(
    FM3,
    SUB_CURRENT_SCENE_READ,
    record.sceneNumber,
    payload.slice(0x30 + record.sceneNumber * 0x20, 0x30 + (record.sceneNumber + 1) * 0x20),
  );
  const read = parseCurrentScene(current, FM3);
  assert(read.sceneIndex === record.sceneNumber, `0x2C scene index ${read.sceneIndex} != 0x2E ${record.sceneNumber}`);
  assert(read.name === record.sceneNames[record.sceneNumber], `0x2C name "${read.name}" != 0x2E "${record.sceneNames[record.sceneNumber]}"`);

  // Every index 0..7 addresses the documented slice of the array.
  for (let scene = 0; scene < GEN3_SCENE_NAME_COUNT; scene++) {
    const frame = replyFrame(FM3, SUB_CURRENT_SCENE_READ, scene, payload.slice(0x30 + scene * 0x20, 0x30 + (scene + 1) * 0x20));
    assert(parseCurrentScene(frame).name === record.sceneNames[scene], `0x2C scene ${scene} name mismatch`);
  }
  expectThrow('0x2C scene index 8', () =>
    parseCurrentScene(replyFrame(FM3, SUB_CURRENT_SCENE_READ, 8, payload.slice(0x30, 0x50))),
  );
});

// 5. 0x2D is exactly the 0x2E +0x30..+0x130 slice (the documented redundancy).
cases.push(() => {
  const { payload, record } = liveStatusFixture();
  const reply = replyFrame(FM3, SUB_SCENE_NAMES_READ, 0, payload.slice(0x30, 0x130));
  assert(reply.length === 316, `0x2D reply is ${reply.length} bytes, not the contract's 316`);
  const read = parseSceneNames(reply, FM3);
  assert(read.names.length === GEN3_SCENE_NAME_COUNT, `0x2D decoded ${read.names.length} names`);
  assert(read.names.join('\u0000') === record.sceneNames.join('\u0000'), '0x2D names != 0x2E scene names');
  // payload byte-identity with the 0x2E slice, per the catalogue's redundantAccessPaths note
  const recordReply = replyFrame(FM3, 0x2e, 0, payload);
  assert(
    toHex(parseFunc1Reply(reply).payloadBytes) === toHex(parseFunc1Reply(recordReply).payloadBytes.slice(0x30, 0x130)),
    '0x2D payload is not the 0x2E +0x30 slice',
  );
});

// 6. 0x2A: a padded name, and the <EMPTY> literal with buffer residue after it.
cases.push(() => {
  const named = parseStoredSlotName(replyFrame(FM3, SUB_STORED_SLOT_NAME_READ, 0, nameField('59 Bassguy')), FM3);
  assert(!named.empty, 'a populated slot was decoded as empty');
  assert(named.name === '59 Bassguy', `0x2A name "${named.name}"`);
  assert(named.valueU32 === 0, `0x2A value ${named.valueU32} != 0`);

  // The literal is 8 bytes; the remaining 24 are buffer residue and must NOT
  // leak into the name (catalogue hazard, U4/2a).
  const raw = new Uint8Array(32);
  raw.set(Array.from(GEN3_EMPTY_SLOT_NAME, (c) => c.charCodeAt(0)), 0);
  raw.fill(0x41, GEN3_EMPTY_SLOT_NAME.length); // residue: 'A' x 24
  const empty = parseStoredSlotName(replyFrame(FM3, SUB_STORED_SLOT_NAME_READ, 0, raw), FM3);
  assert(empty.empty, 'the <EMPTY> literal was not recognised');
  assert(empty.name === GEN3_EMPTY_SLOT_NAME, `an empty slot leaked residue into the name: "${empty.name}"`);

  // A real name that merely starts with '<' is not the literal.
  const angle = parseStoredSlotName(replyFrame(FM3, SUB_STORED_SLOT_NAME_READ, 0, nameField('<Amp>')), FM3);
  assert(!angle.empty && angle.name === '<Amp>', `a "<Amp>" name was misread as empty: "${angle.name}"`);
});

// 7. 0x31: the whole documented range is accepted, one past it is not.
cases.push(() => {
  for (const index of [0, 1, 0x0f, GEN3_SELECTOR_INDEX_MAX]) {
    const read = parseSelectorIndex(replyFrame(FM3, SUB_SELECTOR_INDEX_READ, index, []));
    assert(read.selectorIndex === index, `0x31 index ${read.selectorIndex} != ${index}`);
  }
  expectThrow('0x31 index 0x30', () =>
    parseSelectorIndex(replyFrame(FM3, SUB_SELECTOR_INDEX_READ, GEN3_SELECTOR_INDEX_MAX + 1, [])),
  );
  const withPayload = replyFrame(FM3, SUB_SELECTOR_INDEX_READ, 3, [0x00]);
  assert(withPayload.length === 25, 'the negative fixture is not a 25-byte frame');
  expectThrow('0x31 reply with a payload', () => parseSelectorIndex(withPayload));
});

// 8. Strictness: wrong sub-op, non-zero validity, wrong declared length, truncation.
cases.push(() => {
  const payload = nameField('X');
  expectThrow('0x29 parsed as 0x2A', () => parseStoredSlotName(replyFrame(FM3, SUB_CURRENT_PRESET_READ, 0, payload)));
  expectThrow('0x2C parsed as 0x2D', () => parseSceneNames(replyFrame(FM3, SUB_CURRENT_SCENE_READ, 0, payload)));
  expectThrow('0x29 validity 5', () => parseCurrentPreset(replyFrame(FM3, SUB_CURRENT_PRESET_READ, 0, payload, 5)));
  expectThrow('0x2C validity 2', () => parseCurrentScene(replyFrame(FM3, SUB_CURRENT_SCENE_READ, 0, payload, 2)));
  expectThrow('0x2D validity 3', () => parseSceneNames(replyFrame(FM3, SUB_SCENE_NAMES_READ, 0, payload, 3)));
  expectThrow('0x31 validity 5', () => parseSelectorIndex(replyFrame(FM3, SUB_SELECTOR_INDEX_READ, 0, [], 5)));
  expectThrow('0x29 with an 8-byte payload', () =>
    parseCurrentPreset(replyFrame(FM3, SUB_CURRENT_PRESET_READ, 0, payload.slice(0, 8))),
  );
  const truncated = replyFrame(FM3, SUB_CURRENT_PRESET_READ, 0, payload).slice(0, -2);
  expectThrow('a truncated 0x29 frame', () => parseCurrentPreset(truncated));
});

// 9. Contract table + gating posture.
cases.push(() => {
  const expected: Array<[number, string, number, number]> = [
    // subOp, canonical id, reply bytes, payload bytes
    [SUB_CURRENT_PRESET_READ, 'func:0x01/sub:0x29', 60, 32],
    [SUB_STORED_SLOT_NAME_READ, 'func:0x01/sub:0x2A', 60, 32],
    [SUB_CURRENT_SCENE_READ, 'func:0x01/sub:0x2C', 60, 32],
    [SUB_SCENE_NAMES_READ, 'func:0x01/sub:0x2D', 316, 256],
    [SUB_SELECTOR_INDEX_READ, 'func:0x01/sub:0x31', 23, 0],
    [SUB_SCENE_NAME_READ, 'func:0x01/sub:0x7C', 60, 32],
  ];
  assert(GEN3_LOCAL_READ_CONTRACTS.length === expected.length, `contract table has ${GEN3_LOCAL_READ_CONTRACTS.length} rows`);
  for (const [subOp, id, replyBytes, payloadBytes] of expected) {
    const contract = gen3LocalReadContract(subOp);
    assert(contract !== undefined, `no contract for 0x${subOp.toString(16)}`);
    assert(contract!.id === id, `0x${subOp.toString(16)} id ${contract!.id}`);
    assert(contract!.replyBytes === replyBytes, `0x${subOp.toString(16)} reply bytes ${contract!.replyBytes}`);
    assert(contract!.payloadBytes === payloadBytes, `0x${subOp.toString(16)} payload bytes ${contract!.payloadBytes}`);
    // every one of these has a settled read contract, so none may be gated
    assert(!isGen3SubOpGated(subOp), `0x${subOp.toString(16)} is implemented but still gated`);
  }
  // 0x2F is not implemented on purpose: it is the 0x2E cell-array sub-range (C-16).
  assert(gen3LocalReadContract(0x2f) === undefined, '0x2F must not be re-implemented as a redundant op');
  // 0x9F is no longer gated: U2 resolved C-01 and the preset-header codec owns it.
  assert(!isGen3SubOpGated(0x9f), '0x9F is still gated after U2 proved the single handler');
  assert(gen3LocalReadContract(0x9f) === undefined, '0x9F must live in presetHeader.ts, not this table');
});

// 10. 0x7C builds a 23-byte request with the SCENE INDEX in the paramId field
//     (the value field stays 0), and refuses an out-of-array index.
cases.push(() => {
  for (let scene = 0; scene < GEN3_SCENE_NAME_COUNT; scene++) {
    const frame = buildSceneNameRead(scene, FM3);
    assert(frame.length === 23, `0x7C index ${scene} request is ${frame.length} bytes`);
    assert(frame[6] === 0x7c && frame[7] === 0x00, `0x7C sub wire bytes are ${frame[6]},${frame[7]}`);
    assert(frame[10] === scene && frame[11] === 0x00, `0x7C index ${scene} is not in the paramId field`);
    assert(frame[12] === 0 && frame[13] === 0 && frame[14] === 0 && frame[15] === 0 && frame[16] === 0,
      `0x7C index ${scene} put something in the value field`);
    // index 0 must stay distinguishable from "unset": the paramId field is written explicitly.
    assert(frame[8] === 0 && frame[9] === 0, `0x7C effectId is not 0`);
  }
  expectThrow('0x7C index 8', () => buildSceneNameRead(GEN3_SCENE_NAME_COUNT, FM3));
  expectThrow('0x7C index -1', () => buildSceneNameRead(-1, FM3));
  expectThrow('0x7C index 1.5', () => buildSceneNameRead(1.5, FM3));
  for (const build of [
    () => buildSceneNameRead(0, 0x15),
    () => buildSceneNameRead(0, 0x00),
    () => buildSceneNameRead(0, 0x7f),
  ]) {
    expectThrow('a non-gen-3 model byte', build);
  }
});

// 11. 0x7C reads the same 8-name array as 0x2C/0x2D/0x2E, name-for-name, and
//     correlates on the echoed paramId.
cases.push(() => {
  const { payload, record } = liveStatusFixture();
  for (let scene = 0; scene < GEN3_SCENE_NAME_COUNT; scene++) {
    const slice = payload.slice(0x30 + scene * 0x20, 0x30 + (scene + 1) * 0x20);
    const frame = replyFrame(FM3, SUB_SCENE_NAME_READ, 0, slice, 0, scene);
    assert(frame.length === 60, `0x7C reply is ${frame.length} bytes, not the contract's 60`);
    const read = parseSceneName(frame, FM3, scene);
    assert(read.echoedIndex === scene, `0x7C echoed index ${read.echoedIndex} != ${scene}`);
    assert(read.name === record.sceneNames[scene], `0x7C scene ${scene} "${read.name}" != 0x2E "${record.sceneNames[scene]}"`);
    assert(read.valueU32 === 0, `0x7C value ${read.valueU32} != 0`);
    // A mismatched expected index is caught rather than trusted.
    expectThrow(`0x7C expected index mismatch at ${scene}`, () =>
      parseSceneName(frame, FM3, (scene + 1) % GEN3_SCENE_NAME_COUNT),
    );
  }
  expectThrow('0x7C expected index 8', () =>
    parseSceneName(replyFrame(FM3, SUB_SCENE_NAME_READ, 0, payload.slice(0x30, 0x50), 0, 0), FM3, 8),
  );
  // Strictness: wrong sub, declined status, wrong payload length, truncated frame.
  expectThrow('0x7C parsed as 0x2C', () =>
    parseSceneName(replyFrame(FM3, SUB_CURRENT_SCENE_READ, 0, payload.slice(0x30, 0x50), 0, 0)),
  );
  expectThrow('0x7C validity 5', () =>
    parseSceneName(replyFrame(FM3, SUB_SCENE_NAME_READ, 0, payload.slice(0x30, 0x50), 5, 0)),
  );
  expectThrow('0x7C with an 8-byte payload', () =>
    parseSceneName(replyFrame(FM3, SUB_SCENE_NAME_READ, 0, payload.slice(0x30, 0x38), 0, 0)),
  );
  const truncated = replyFrame(FM3, SUB_SCENE_NAME_READ, 0, payload.slice(0x30, 0x50), 0, 0).slice(0, -2);
  expectThrow('a truncated 0x7C frame', () => parseSceneName(truncated));
});

// 13. M6 — the scene-index bound is the REGISTRY's per-model scene count, not the
//     0..7 contract array size for every device. VP4's registry count is 4.
cases.push(() => {
  const fm3Profile = sceneIndexProfileForModel(FM3);
  assert(fm3Profile.scenes === 8 && fm3Profile.hardwareValidated, 'FM3 8 scenes are physical');
  assert(!fm3Profile.explicitlyUnqualified, 'FM3 scene count is established');
  const vp4Profile = sceneIndexProfileForModel(VP4);
  assert(vp4Profile.scenes === 4, 'VP4 has 4 scenes (registry limits.scenes)');
  assert(vp4Profile.explicitlyUnqualified === false, 'the VP4 count is established, not a contract fallback');
  assert(vp4Profile.evidence === 'statically-identified' && !vp4Profile.hardwareValidated, 'VP4 scene evidence class');
  assert(sceneIndexLimitForModel(FM3) === 7 && sceneIndexLimitForModel(VP4) === 3, 'per-model scene limits');

  // 0x7C bound: scene 7 builds on FM3, 8 is refused; VP4 scene 4 is refused by its own count.
  assert(buildSceneNameRead(7, FM3).length === 23, 'FM3 scene 7 must build');
  expectThrow('FM3 scene 8', () => buildSceneNameRead(8, FM3));
  expectThrow('VP4 scene 4', () => buildSceneNameRead(4, VP4));
  // 0x2C: an FM3 reply carrying scene 8 is refused; the VP4 plane is refused first.
  expectThrow('VP4 0x2C request', () => buildCurrentSceneRead(VP4));
});

export const GEN3_LOCAL_READS_CASE_COUNT = cases.length;

export function runGen3LocalReadsTests(): void {
  cases.forEach((run, i) => {
    try {
      run();
    } catch (err) {
      throw new Error(`gen3/common local-reads case ${i + 1}/${cases.length} failed: ${(err as Error).message}`);
    }
  });
}
