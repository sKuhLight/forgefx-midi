/**
 * Gen-3 TRANSFER STATE MACHINE — mock-transport + real-fixture tests.
 *
 * The engine is TRANSPORT-INDEPENDENT: it never opens a port, a socket or a
 * MIDI handle. These tests inject a mock `TransferTransport` that replays a
 * scripted device `0x64` ack sequence, and one of them reads the module source
 * to prove no Node/transport import crept in.
 *
 * Real fixtures (`fas-re/cab-analyse/`, read-only):
 *   FM3-261120-072654-bank-A.syx            128 preset groups, 3,159,040 B
 *   FM3-261120-072654-system+gb+fc.syx     1 group, 197,270 B
 *   FM3-261120-072654-user-cab-bank-1.syx  512 records, 5,296,640 B (optional)
 *   test/gen3/fixtures/user-cab-bank-1.records-215-218.syx (committed extract)
 *
 * Round-trip proof: parse a real dump -> build the dry-run restore plan ->
 * `plan.groupBytes` is byte-identical to the original dump group.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { fractalChecksum } from '../../../src/shared/checksum.js';
import { decode14 } from '../../../src/shared/septet16.js';
import { parsePresetDump, parsePresetBank } from '../../../src/devices/gen3/presetDump.js';
import { parseSystemDump } from '../../../src/devices/gen3/systemDump.js';
import {
  USER_CAB_READ_MODEL_FM3,
  parseUserCabBank,
} from '../../../src/devices/gen3/userCabDump.js';
import * as transferModule from '../../../src/gen3/common/transfer.js';
import {
  GEN3_TRANSFER_DESTRUCTIVE_FUNCTIONS,
  GEN3_TRANSFER_FAMILIES,
  GEN3_TRANSFER_FIRMWARE_GATE,
  GEN3_TRANSFER_MAX_CHUNK_ELEMENTS,
  GEN3_TRANSFER_STAGING_LIMIT_BYTES,
  assessTransferSessionBeforeBegin,
  assertTransferSizeGuard,
  buildBlockRestorePlan,
  buildByteChunkPayload,
  buildPackedUploadPlan,
  buildPresetRestorePlan,
  buildSystemRestorePlan,
  buildTransferFrame,
  buildTransferSessionPreflightReads,
  buildU16ChunkPayload,
  buildUserCabRestorePlan,
  buildWordUploadPlan6A,
  buildWordUploadPlan71,
  describeTransferPlan,
  evaluateTransferCompletion,
  executeTransferPlan,
  gen3TransferFamily,
  isDestructiveTransferFunction,
  planPresetRestoreFromDump,
  planSystemRestoreFromDump,
  planUserCabRestoreFromRecord,
  resolveTransferTriad,
  type Gen3TransferFamily,
  type TransferAuthorization,
  type TransferSessionSnapshot,
  type TransferTransport,
} from '../../../src/gen3/common/transfer.js';

const FM3 = 0x11;
const FM9 = 0x12;
const III = 0x10;

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(msg);
}

const toHex = (b: ArrayLike<number>): string =>
  Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');

function bytesEqual(a: ArrayLike<number>, b: ArrayLike<number>): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

function expectThrow(fn: () => unknown, pattern: RegExp, label: string): void {
  let message = '';
  try {
    fn();
  } catch (err) {
    message = (err as Error).message;
    if (!pattern.test(message)) {
      throw new Error(`${label}: threw the wrong error: ${message}`);
    }
    return;
  }
  throw new Error(`${label}: did not throw (expected ${pattern})`);
}

const HERE = dirname(fileURLToPath(import.meta.url));
const CAB_EXTRACT = resolve(HERE, '../fixtures/user-cab-bank-1.records-215-218.syx');
const PRESET_BANK_A = 'FM3-261120-072654-bank-A.syx';
const SYSTEM_FIXTURE = 'FM3-261120-072654-system+gb+fc.syx';
const FULL_CAB_BANK = 'FM3-261120-072654-user-cab-bank-1.syx';
const SYSTEM_BYTES = 197_270;
const CAB_GROUP_BYTES = 10_345;

/** Locate an optional fas-re sibling fixture: env var, then the workspace walk. */
function findSiblingFixture(envName: string, fileName: string): string | undefined {
  const fromEnv = process.env[envName];
  if (fromEnv !== undefined && fromEnv.length > 0) {
    return existsSync(fromEnv) ? fromEnv : undefined;
  }
  let dir = process.cwd();
  for (let depth = 0; depth < 7; depth++) {
    const candidate = resolve(dir, 'fas-re/cab-analyse', fileName);
    if (existsSync(candidate)) return candidate;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return undefined;
}

/** Build a valid 10-byte `0x64` ack frame (FM3 firmware constant model 0x11). */
function ackFrame(echoedFunction: number, code = 0, model = FM3): Uint8Array {
  const body = [0xf0, 0x00, 0x01, 0x74, model, 0x64, echoedFunction & 0x7f, code & 0x7f];
  return Uint8Array.from([...body, fractalChecksum(body), 0xf7]);
}

type Responder = (sent: Uint8Array, replyIndex: number, sendCount: number) => Uint8Array | null | Error;

interface MockHarness {
  readonly transport: TransferTransport;
  readonly sent: Uint8Array[];
  readonly replies: number;
}

/** A scripted mock transport. `onSend` may mutate the abort signal. */
function makeMock(responder: Responder, onSend?: (sent: Uint8Array, count: number) => void): MockHarness {
  const sent: Uint8Array[] = [];
  let replies = 0;
  const harness: MockHarness = {
    sent,
    get replies() {
      return replies;
    },
    transport: {
      send(frame) {
        sent.push(frame);
        onSend?.(frame, sent.length);
      },
      onReply() {
        const last = sent[sent.length - 1];
        if (last === undefined) throw new Error('mock onReply called before any send');
        const result = responder(last, replies, sent.length);
        replies += 1;
        if (result instanceof Error) throw result;
        return result;
      },
    },
  };
  return harness;
}

const AUTH: TransferAuthorization = {
  authorized: true,
  operator: 'test-operator',
  reason: 'offline mock-transport verification',
};

const cases: Array<() => void | Promise<void>> = [];

/* ------------------------------------------------------------------ *
 * 1. Family table / destructive-function classification
 * ------------------------------------------------------------------ */
cases.push(() => {
  assert(GEN3_TRANSFER_FAMILIES.length === 9, `family table has ${GEN3_TRANSFER_FAMILIES.length} rows`);
  const byId = new Map<string, Gen3TransferFamily>(GEN3_TRANSFER_FAMILIES.map((f) => [f.id, f]));
  // The triads are per-device profile data; FM3's are the catalogued reference.
  assert(resolveTransferTriad(FM3, 'preset-restore').begin === 0x77, 'preset begin');
  assert(resolveTransferTriad(FM3, 'preset-restore').commit === 0x79, 'preset commit');
  assert(resolveTransferTriad(FM3, 'system-restore').begin === 0x51, 'system begin');
  assert(resolveTransferTriad(FM3, 'block-restore').begin === 0x74, 'block begin');
  assert(resolveTransferTriad(FM3, 'user-cab-restore').begin === 0x7a, 'cab begin');
  assert(resolveTransferTriad(FM3, 'upload-5d').begin === 0x5d, 'upload 5D begin');
  assert(resolveTransferTriad(FM3, 'upload-6a').begin === 0x6a, 'upload 6A begin');
  assert(resolveTransferTriad(FM3, 'upload-71').begin === 0x71, 'upload 71 begin');
  assert(byId.get('preset-restore')?.triad.id === 'preset', 'preset family points at the preset triad');
  assert(byId.get('firmware')?.triad.id === '7d', 'firmware family points at the 7D triad');
  assert(byId.get('firmware')?.deviceExecution === 'blocked', 'firmware must be blocked');
  assert(gen3TransferFamily('firmware').evidence === 'blocked', 'firmware evidence');
  assert(GEN3_TRANSFER_FIRMWARE_GATE.implemented === false, 'firmware gate must be unimplemented');
  assert(/BRICKING|flash/i.test(GEN3_TRANSFER_FIRMWARE_GATE.reason), 'firmware gate reason');

  for (const func of [0x53, 0x76, 0x79, 0x7c, 0x5f, 0x6c, 0x73, 0x7f]) {
    assert(GEN3_TRANSFER_DESTRUCTIVE_FUNCTIONS.includes(func), `0x${func.toString(16)} not destructive`);
    assert(isDestructiveTransferFunction(func), `isDestructive(0x${func.toString(16)})`);
  }
  for (const func of [0x77, 0x78, 0x52, 0x7b, 0x5e, 0x64]) {
    assert(!isDestructiveTransferFunction(func), `0x${func.toString(16)} must not be destructive`);
  }

  // Firmware has a descriptor but no builder.
  const names = Object.keys(transferModule);
  assert(!names.some((n) => /firmware/i.test(n) && /^build/.test(n)), 'a firmware builder leaked');
  assert(!names.some((n) => /^(send|connect|open|writeToDevice)/i.test(n)), 'a transport verb leaked');
  assert(!names.some((n) => /(serialport|midi|socket|port)/i.test(n)), 'a transport symbol leaked');
});

/* ------------------------------------------------------------------ *
 * 2. Frame + payload primitives
 * ------------------------------------------------------------------ */
cases.push(() => {
  const payload = Uint8Array.from([0x01, 0x02, 0x7f]);
  const frame = buildTransferFrame(FM3, 0x78, payload);
  assert(toHex(frame.slice(0, 6)) === 'f00001741178', `frame head ${toHex(frame.slice(0, 6))}`);
  assert(frame[frame.length - 1] === 0xf7, 'missing F7');
  assert(frame[frame.length - 2] === fractalChecksum(Array.from(frame.slice(0, -2))), 'frame checksum');
  expectThrow(
    () => buildTransferFrame(FM3, 0x78, Uint8Array.from([0x80])),
    /7-bit/,
    'non-7-bit payload',
  );

  const words = Array.from({ length: 1024 }, (_, i) => (i * 37) & 0xffff);
  const chunk = buildU16ChunkPayload(words);
  assert(decode14(chunk[0], chunk[1]) === 1024, 'u16 chunk prefix is not 1024');
  assert(chunk.length === 2 + 1024 * 3, `u16 chunk length ${chunk.length}`);
  for (let i = 0; i < 32; i++) {
    const off = 2 + i * 3;
    const decoded = (chunk[off] | (chunk[off + 1] << 7) | (chunk[off + 2] << 14)) & 0xffff;
    assert(decoded === words[i], `u16 chunk word ${i}`);
  }
  expectThrow(
    () => buildU16ChunkPayload(new Uint16Array(GEN3_TRANSFER_MAX_CHUNK_ELEMENTS + 1)),
    /14-bit chunk prefix/,
    'chunk element overflow',
  );
  expectThrow(
    () => buildByteChunkPayload(new Uint8Array(GEN3_TRANSFER_MAX_CHUNK_ELEMENTS + 1)),
    /14-bit chunk prefix/,
    'byte chunk overflow',
  );

  // Size guard: staging cap, chunk count, element sum.
  expectThrow(
    () =>
      assertTransferSizeGuard({
        stagedBytes: GEN3_TRANSFER_STAGING_LIMIT_BYTES + 1,
        chunkCount: 1,
        chunkElementsSum: 1,
        declaredElements: 1,
        maxChunkElements: 1,
      }),
    /staged bytes exceed/,
    'staging overflow',
  );
  expectThrow(
    () =>
      assertTransferSizeGuard({
        stagedBytes: 10,
        chunkCount: 0,
        chunkElementsSum: 0,
        declaredElements: 0,
        maxChunkElements: 1,
      }),
    /at least 1/,
    'zero chunks',
  );
  expectThrow(
    () =>
      assertTransferSizeGuard({
        stagedBytes: 10,
        chunkCount: 1,
        chunkElementsSum: 3,
        declaredElements: 4,
        maxChunkElements: 3,
      }),
    /chunks declare 3/,
    'declared total mismatch',
  );
  expectThrow(
    () =>
      assertTransferSizeGuard({
        stagedBytes: 10,
        chunkCount: 1,
        chunkElementsSum: 1,
        declaredElements: 1,
        maxChunkElements: GEN3_TRANSFER_MAX_CHUNK_ELEMENTS + 1,
      }),
    /14-bit prefix/,
    'max chunk elements',
  );
});

/* ------------------------------------------------------------------ *
 * 3. Preset restore dry-run — real bank A, full byte round-trip
 * ------------------------------------------------------------------ */
cases.push(() => {
  const path = findSiblingFixture('FORGEFX_MIDI_PRESET_BANK', PRESET_BANK_A);
  if (path === undefined) {
    console.log('  SKIP gen3/transfer preset-bank round-trip (bank-A fixture absent).');
    return;
  }
  const bank = new Uint8Array(readFileSync(path));
  const dumps = parsePresetBank(bank, FM3);
  assert(dumps.length === 128, `bank A groups ${dumps.length}`);

  const rebuilt: Uint8Array[] = [];
  let plannedFrames = 0;
  for (let i = 0; i < dumps.length; i++) {
    const dump = dumps[i];
    const plan = planPresetRestoreFromDump(dump);
    if (!bytesEqual(plan.groupBytes, dump.raw)) {
      throw new Error(`preset group ${i} plan does not round-trip (first diff at slot ${dump.headerPayload[0]}/${dump.headerPayload[1]})`);
    }
    assert(plan.steps.length === 1 + dump.chunkPayloads.length + 1, `group ${i} step count`);
    assert(plan.steps[0]?.role === 'begin' && plan.steps[0]?.func === 0x77, `group ${i} begin role`);
    assert(plan.steps[plan.steps.length - 1]?.role === 'commit', `group ${i} commit role`);
    assert(plan.steps[plan.steps.length - 1]?.func === 0x79, `group ${i} commit func`);
    assert(plan.steps[plan.steps.length - 1]?.destructive === true, `group ${i} commit not destructive`);
    assert(plan.executable === true, `group ${i} FM3 plan not executable`);
    assert(plan.deviceExecution === 'requires-operator-authorization', `group ${i} execution class`);
    assert(plan.deviceQualified === false, `group ${i} must not claim device qualification`);
    assert(plan.destructiveFunctions.join(',') === '121', `group ${i} destructive funcs ${plan.destructiveFunctions}`);
    assert(plan.stagedBytes === 16_384, `group ${i} staged ${plan.stagedBytes}`);
    plannedFrames += plan.steps.length;
    rebuilt.push(plan.groupBytes);
  }
  const joined = new Uint8Array(bank.length);
  let offset = 0;
  for (const group of rebuilt) {
    joined.set(group, offset);
    offset += group.length;
  }
  assert(offset === bank.length, `rebuilt bank length ${offset} != ${bank.length}`);
  assert(bytesEqual(joined, bank), 'rebuilt preset bank is not byte-identical');
  console.log(
    `  [gen3/transfer] preset bank A: ${dumps.length} groups, ${plannedFrames} planned frames, ` +
      `${bank.length} B -> ${joined.length} B byte-identical (dry-run)`,
  );
});

/* ------------------------------------------------------------------ *
 * 4. System + GB + FC dry-run — real fixture, full byte round-trip
 * ------------------------------------------------------------------ */
cases.push(() => {
  const path = findSiblingFixture('FORGEFX_MIDI_SYSTEM_FIXTURE', SYSTEM_FIXTURE);
  if (path === undefined) {
    console.log('  SKIP gen3/transfer system round-trip (system+gb+fc fixture absent).');
    return;
  }
  const bytes = new Uint8Array(readFileSync(path));
  assert(bytes.length === SYSTEM_BYTES, `system fixture ${bytes.length} B`);
  const parsed = parseSystemDump(bytes, FM3);
  assert(parsed.declaredWords === 65_536, `system words ${parsed.declaredWords}`);
  const plan = planSystemRestoreFromDump(parsed);
  assert(plan.steps.length === 66, `system plan steps ${plan.steps.length}`);
  assert(plan.steps[0]?.func === 0x51, 'system begin func');
  assert(plan.steps[1]?.func === 0x52, 'system chunk func');
  assert(plan.steps[1]?.elementCount === 1024, 'system chunk count');
  assert(plan.steps[65]?.func === 0x53, 'system commit func');
  assert(plan.steps[65]?.destructive === true, 'system commit destructive');
  assert(plan.executable === true, 'FM3 system plan must be executable (with auth)');
  assert(plan.deviceExecution === 'requires-operator-authorization', 'system execution class');
  assert(bytesEqual(plan.groupBytes, bytes), 'system plan does not round-trip to the fixture');
  console.log(
    `  [gen3/transfer] system+gb+fc: ${plan.steps.length} planned frames, ` +
      `${bytes.length} B byte-identical (dry-run)`,
  );
});

/* ------------------------------------------------------------------ *
 * 5. User-cab dry-run — committed real extract, then optional full bank
 * ------------------------------------------------------------------ */
cases.push(() => {
  const extract = new Uint8Array(readFileSync(CAB_EXTRACT));
  const bank = parseUserCabBank(extract, USER_CAB_READ_MODEL_FM3);
  assert(bank.records.length === 4, `cab extract records ${bank.records.length}`);
  for (let i = 0; i < bank.records.length; i++) {
    const plan = planUserCabRestoreFromRecord(USER_CAB_READ_MODEL_FM3, bank.records[i]);
    const source = extract.slice(i * CAB_GROUP_BYTES, (i + 1) * CAB_GROUP_BYTES);
    if (!bytesEqual(plan.groupBytes, source)) {
      throw new Error(`cab record ${i} plan does not round-trip`);
    }
    assert(plan.steps.length === 10, `cab record ${i} steps`);
    assert(plan.steps[0]?.func === 0x7a && plan.steps[0]?.elementCount === 2048, `cab ${i} begin`);
    assert(plan.steps[9]?.func === 0x7c && plan.steps[9]?.destructive === true, `cab ${i} commit`);
    assert(plan.executable === false, `cab ${i} must be dry-run only`);
    assert(plan.deviceExecution === 'requires-operator-authorization', `cab ${i} execution class`);
    assert(plan.gatedReasons.some((r) => /USER_CAB_DEVICE_RESTORE_GATE/.test(r)), `cab ${i} gate reason`);
  }

  const fullPath = findSiblingFixture('FORGEFX_MIDI_CAB_BANK', FULL_CAB_BANK);
  if (fullPath === undefined) {
    console.log('  SKIP gen3/transfer full 512-record cab round-trip (fixture absent).');
    return;
  }
  const full = new Uint8Array(readFileSync(fullPath));
  const fullBank = parseUserCabBank(full, USER_CAB_READ_MODEL_FM3);
  assert(fullBank.records.length === 512, `full cab bank records ${fullBank.records.length}`);
  for (let i = 0; i < fullBank.records.length; i++) {
    const plan = planUserCabRestoreFromRecord(USER_CAB_READ_MODEL_FM3, fullBank.records[i]);
    if (!bytesEqual(plan.groupBytes, full.slice(i * CAB_GROUP_BYTES, (i + 1) * CAB_GROUP_BYTES))) {
      throw new Error(`full cab record ${i} (0x${fullBank.records[i].slot.toString(16)}) does not round-trip`);
    }
  }
  console.log(
    `  [gen3/transfer] user cab: 4-record extract + ${fullBank.records.length}-record bank, ` +
      `all plans byte-identical (dry-run, gated)`,
  );
});

/* ------------------------------------------------------------------ *
 * 6. FM9 / III restore is gated-unqualified (D-23)
 * ------------------------------------------------------------------ */
cases.push(() => {
  const words = new Uint16Array(8192);
  for (let i = 0; i < words.length; i++) words[i] = (i * 11) & 0xffff;
  for (const model of [FM9, III]) {
    const preset = buildPresetRestorePlan({ modelId: model, slot: 5, words });
    assert(preset.executable === false, `0x${model.toString(16)} preset must not execute`);
    assert(preset.deviceExecution === 'gated-unqualified', `0x${model.toString(16)} preset gate`);
    assert(preset.gatedReasons.some((r) => /D-23/.test(r)), `0x${model.toString(16)} preset D-23 reason`);
  }
  const system = buildSystemRestorePlan({ modelId: FM3, words });
  assert(system.executable === true, 'FM3 system plan must be executable (with auth)');
  for (const model of [FM9, III]) {
    expectThrow(
      () => buildSystemRestorePlan({ modelId: model, words }),
      /not documented for system-restore/,
      `0x${model.toString(16)} system family must be refused`,
    );
  }
  expectThrow(
    () => buildSystemRestorePlan({ modelId: FM3, words: new Uint16Array(0) }),
    /at least one word/,
    'empty system words',
  );
});

/* ------------------------------------------------------------------ *
 * 7. Block-page plan (documented only) + size guard
 * ------------------------------------------------------------------ */
cases.push(() => {
  const values = new Uint16Array(1000);
  for (let i = 0; i < values.length; i++) values[i] = (i * 3) & 0xffff;
  const plan = buildBlockRestorePlan({ modelId: FM3, page: 0x0123, values, chunkValues: 424 });
  assert(plan.executable === false, 'block plan must be dry-run only');
  assert(plan.deviceExecution === 'requires-operator-authorization', 'block execution class');
  assert(plan.steps[0]?.func === 0x74, 'block begin func');
  assert(plan.steps[0]?.elementCount === 1000, 'block declared count');
  assert(plan.steps[plan.steps.length - 1]?.func === 0x76, 'block commit func');
  assert(plan.steps[plan.steps.length - 1]?.frame.length === 8, 'block commit is an empty 8-byte frame');
  assert(plan.steps.filter((s) => s.role === 'chunk').length === 3, 'block chunk count');
  assert(plan.gatedReasons.some((r) => /D-09/.test(r)), 'block D-09 reason');

  const preview = describeTransferPlan(plan);
  assert(preview.steps[0]?.role === 'begin' && preview.steps[1]?.role === 'chunk', 'preview roles');
  assert(preview.steps[preview.steps.length - 1]?.destructive === true, 'preview destructive');

  expectThrow(
    () => buildBlockRestorePlan({ modelId: FM3, page: 0, values, maxStagingBytes: 1024 }),
    /staged bytes exceed/,
    'plan-level size overflow',
  );
});

/* ------------------------------------------------------------------ *
 * 8. Upload families — explicit unknowns, dry-run only
 * ------------------------------------------------------------------ */
cases.push(() => {
  const packed = new Uint8Array(960).fill(0x11);
  const plan5d = buildPackedUploadPlan({
    modelId: FM3,
    payload: packed,
    beginByte0: 0,
    accumulatedXor: 0x12345678,
  });
  assert(plan5d.steps.length === 4, `0x5D steps ${plan5d.steps.length}`);
  assert(plan5d.steps[0]?.func === 0x5d && plan5d.steps[0]?.elementCount === 960, '0x5D begin');
  assert(plan5d.steps[1]?.func === 0x5e && plan5d.steps[1]?.elementCount === 480, '0x5E chunk');
  assert(plan5d.steps[2]?.frame[6] === 0x60 && plan5d.steps[2]?.frame[7] === 0x03, '0x5E count prefix 480');
  assert(plan5d.steps[3]?.func === 0x5f && plan5d.steps[3]?.destructive === true, '0x5F commit');
  assert(plan5d.executable === false, '0x5D must be dry-run only');
  expectThrow(
    () =>
      buildPackedUploadPlan({
        modelId: FM3,
        payload: new Uint8Array(481),
        beginByte0: 0,
        accumulatedXor: 0,
      }),
    /whole 480-byte chunks/,
    '0x5E short chunk',
  );

  const words = new Uint32Array(600);
  for (let i = 0; i < words.length; i++) words[i] = Math.imul(i + 1, 2654435761) >>> 0;
  for (const [name, builder, funcs] of [
    ['0x6A', buildWordUploadPlan6A, [0x6a, 0x6b, 0x6c]],
    ['0x71', buildWordUploadPlan71, [0x71, 0x72, 0x73]],
  ] as const) {
    const plan = builder({
      modelId: FM3,
      mode: 4,
      words,
      unknowns: { b6: 0x00, b7: 0x00, b9: 0x00 },
    });
    assert(plan.steps[0]?.func === funcs[0], `${name} begin`);
    assert(plan.steps[plan.steps.length - 1]?.func === funcs[2], `${name} commit`);
    assert(plan.steps[plan.steps.length - 1]?.destructive === true, `${name} commit destructive`);
    assert(plan.steps[0]?.elementCount === 600, `${name} total words`);
    assert(plan.steps[0]?.frame[8] === 4, `${name} mode byte`);
    assert(plan.executable === false, `${name} must be dry-run only`);
    assert(plan.gatedReasons.length > 0, `${name} hides its unknowns`);
  }
  expectThrow(
    () =>
      buildWordUploadPlan6A({
        modelId: FM3,
        mode: 4,
        words: new Uint32Array(0x4000),
        unknowns: { b6: 0, b7: 0, b9: 0 },
      }),
    /2x7 total/,
    'word upload total overflow',
  );
});

/* ------------------------------------------------------------------ *
 * 9. Session preflight + completion checks (0x69..0x6D)
 * ------------------------------------------------------------------ */
cases.push(() => {
  const reads = buildTransferSessionPreflightReads(FM3);
  assert(reads.length === 5, `preflight reads ${reads.length}`);
  for (let i = 0; i < reads.length; i++) {
    const frame = reads[i].frame;
    assert(frame.length === 23, `preflight ${i} length ${frame.length}`);
    assert(frame[5] === 0x01, `preflight ${i} func`);
    assert(decode14(frame[6], frame[7]) === reads[i].subOp, `preflight ${i} sub-op`);
  }
  assert(reads.map((r) => r.subOp).join(',') === '105,106,107,108,109', 'preflight sub-ops');

  const snapshot = (state: number | null): TransferSessionSnapshot => ({
    state,
    mode: 3,
    totalSize: 100,
    cursor: 100,
    aux: 0,
  });
  assert(assessTransferSessionBeforeBegin(snapshot(0)).canBegin === true, 'idle can begin');
  assert(assessTransferSessionBeforeBegin(snapshot(3)).canBegin === true, 'complete can begin');
  const active = assessTransferSessionBeforeBegin(snapshot(1));
  assert(active.canBegin === false && /blocks the next begin/.test(active.reason), 'active refuses');
  assert(assessTransferSessionBeforeBegin(snapshot(2)).canBegin === false, 'error refuses');
  assert(assessTransferSessionBeforeBegin(snapshot(null)).canBegin === false, 'unreadable refuses');
  assert(assessTransferSessionBeforeBegin(snapshot(9)).canBegin === false, 'unknown refuses');

  const complete = evaluateTransferCompletion({ ...snapshot(3), cursor: 40 }, 100);
  assert(complete.verified === true && complete.stateComplete === true, 'state 3 completion');
  const cursorMatch = evaluateTransferCompletion({ ...snapshot(0), totalSize: 100, cursor: 100 }, 100);
  assert(cursorMatch.verified === true && cursorMatch.cursorReachedTotal === true, 'cursor==total');
  const mismatch = evaluateTransferCompletion({ ...snapshot(0), totalSize: 100, cursor: 99 }, 100);
  assert(mismatch.verified === false && /silent non-commit/.test(mismatch.note), 'cursor mismatch');
  const error = evaluateTransferCompletion({ ...snapshot(2), cursor: 100 }, 100);
  assert(error.stateError === true && error.verified === false, 'state 2 dominates the completion verdict');
});

/* ------------------------------------------------------------------ *
 * 10. Mock transport: 0x64 code-0 happy path + completion probe
 * ------------------------------------------------------------------ */
cases.push(async () => {
  const path = findSiblingFixture('FORGEFX_MIDI_PRESET_BANK', PRESET_BANK_A);
  if (path === undefined) {
    console.log('  SKIP gen3/transfer mock happy path (bank-A fixture absent).');
    return;
  }
  const bank = new Uint8Array(readFileSync(path));
  const dump = parsePresetDump(bank, 0, FM3);
  const plan = planPresetRestoreFromDump(dump);
  assert(plan.executable === true, 'happy-path plan must be executable');

  const mock = makeMock((sent) => ackFrame(sent[5] ?? 0, 0));
  const result = await executeTransferPlan(plan, { transport: mock.transport, authorization: AUTH });
  assert(result.status === 'completed', `happy path status ${result.status}: ${result.error ?? ''}`);
  assert(result.framesSent === plan.steps.length, `happy path sent ${result.framesSent}`);
  assert(result.bytesSent === plan.totalBytes, `happy path bytes ${result.bytesSent}`);
  assert(mock.sent.length === plan.steps.length, `transport saw ${mock.sent.length} frames`);
  assert(result.acks.length === plan.steps.length, `acks ${result.acks.length}`);
  assert(result.acks.every((ack) => ack.code === 0 && ack.outcome === 'accepted'), 'non-code-0 ack');
  assert(result.possibleWedge === false, 'happy path must not report a wedge');
  assert(result.retryable === false, 'retryable must be false');
  assert(result.silentNonCommitRisk === true, 'no completion probe => silent non-commit risk');
  assert(mock.sent[0] !== undefined && bytesEqual(mock.sent[0], plan.steps[0].frame), 'first frame drift');

  // Completion probe: state 3 -> verified.
  const verified = await executeTransferPlan(plan, {
    transport: makeMock((sent) => ackFrame(sent[5] ?? 0)).transport,
    authorization: AUTH,
    verifyCompletion: () => ({ state: 3, mode: 3, totalSize: plan.stagedBytes, cursor: plan.stagedBytes, aux: 0 }),
  });
  assert(verified.status === 'completed' && verified.completion?.verified === true, 'verified completion');
  assert(verified.silentNonCommitRisk === false, 'verified run must clear the risk flag');

  // Completion probe: cursor != total -> completed but unverified.
  const unverified = await executeTransferPlan(plan, {
    transport: makeMock((sent) => ackFrame(sent[5] ?? 0)).transport,
    authorization: AUTH,
    verifyCompletion: () => ({ state: 0, mode: 3, totalSize: plan.stagedBytes, cursor: plan.stagedBytes - 1, aux: 0 }),
  });
  assert(unverified.status === 'completed', 'cursor mismatch status');
  assert(unverified.completion?.verified === false && unverified.silentNonCommitRisk === true, 'cursor mismatch risk');

  // A throwing probe must not turn a completed commit into an exception.
  const probeThrew = await executeTransferPlan(plan, {
    transport: makeMock((sent) => ackFrame(sent[5] ?? 0)).transport,
    authorization: AUTH,
    verifyCompletion: () => {
      throw new Error('probe offline');
    },
  });
  assert(probeThrew.status === 'completed', `throwing probe status ${probeThrew.status}`);
  assert(/probe failed/.test(probeThrew.error ?? ''), 'throwing probe error text');
  assert(probeThrew.silentNonCommitRisk === true, 'throwing probe must keep the risk flag');
});

/* ------------------------------------------------------------------ *
 * 11. Gating: destructive commit needs authorization; gated plans never send
 * ------------------------------------------------------------------ */
cases.push(async () => {
  const words = new Uint16Array(8192);
  for (let i = 0; i < words.length; i++) words[i] = (i * 7) & 0xffff;
  const plan = buildPresetRestorePlan({ modelId: FM3, slot: 1, words });

  const noAuth = makeMock((sent) => ackFrame(sent[5] ?? 0));
  const refused = await executeTransferPlan(plan, { transport: noAuth.transport });
  assert(refused.status === 'gated', `no-auth status ${refused.status}`);
  assert(noAuth.sent.length === 0, `no-auth sent ${noAuth.sent.length} frames`);
  assert(/operator authorization/.test(refused.error ?? ''), `no-auth error ${refused.error}`);
  assert(refused.framesSent === 0 && refused.possibleWedge === false, 'no-auth result fields');

  // A 0x69 preflight that reports an active/unknown session refuses the begin.
  const activeMock = makeMock((sent) => ackFrame(sent[5] ?? 0));
  const activeRun = await executeTransferPlan(plan, {
    transport: activeMock.transport,
    authorization: AUTH,
    preflight: () => ({ state: 1, mode: 3, totalSize: 0, cursor: 0, aux: 0 }),
  });
  assert(activeRun.status === 'gated' && activeMock.sent.length === 0, 'active preflight executed');
  assert(/blocks the next begin/.test(activeRun.error ?? ''), 'active preflight reason');
  const unreadableRun = await executeTransferPlan(plan, {
    transport: makeMock((sent) => ackFrame(sent[5] ?? 0)).transport,
    authorization: AUTH,
    preflight: () => null,
  });
  assert(unreadableRun.status === 'gated', 'unreadable preflight must fail closed');
  const preflightThrew = await executeTransferPlan(plan, {
    transport: makeMock((sent) => ackFrame(sent[5] ?? 0)).transport,
    authorization: AUTH,
    preflight: () => {
      throw new Error('peek offline');
    },
  });
  assert(preflightThrew.status === 'gated', 'throwing preflight must fail closed');
  assert(/preflight failed/.test(preflightThrew.error ?? ''), 'throwing preflight error text');

  const partial = await executeTransferPlan(plan, {
    transport: makeMock((sent) => ackFrame(sent[5] ?? 0)).transport,
    authorization: { authorized: true, operator: '', reason: 'x' },
  });
  assert(partial.status === 'gated', 'empty operator must be gated');

  // A non-executable family is refused even WITH authorization.
  const cabWords = new Uint32Array(2048);
  const cabPlan = buildUserCabRestorePlan({ modelId: FM3, destination: 0x800, words: cabWords });
  const cabMock = makeMock((sent) => ackFrame(sent[5] ?? 0));
  const cabRun = await executeTransferPlan(cabPlan, { transport: cabMock.transport, authorization: AUTH });
  assert(cabRun.status === 'gated', `cab run status ${cabRun.status}`);
  assert(cabMock.sent.length === 0, `cab run sent ${cabMock.sent.length}`);
  assert(/dry-run only/.test(cabRun.error ?? ''), `cab gate error ${cabRun.error}`);

  // FM9/III plans are refused with D-23.
  const fm9 = buildPresetRestorePlan({ modelId: FM9, slot: 1, words });
  const fm9Mock = makeMock((sent) => ackFrame(sent[5] ?? 0));
  const fm9Run = await executeTransferPlan(fm9, { transport: fm9Mock.transport, authorization: AUTH });
  assert(fm9Run.status === 'gated' && fm9Mock.sent.length === 0, 'FM9 plan executed');
  assert(/D-23/.test(fm9Run.error ?? ''), 'FM9 gate reason');
});

/* ------------------------------------------------------------------ *
 * 12. Abort mid-stream -> aborted + possible wedge, no resume
 * ------------------------------------------------------------------ */
cases.push(async () => {
  const words = new Uint16Array(8192);
  const plan = buildPresetRestorePlan({ modelId: FM3, slot: 2, words });
  const signal = { aborted: false };
  const mock = makeMock(
    (sent) => ackFrame(sent[5] ?? 0),
    (_sent, count) => {
      if (count === 3) signal.aborted = true;
    },
  );
  const result = await executeTransferPlan(plan, {
    transport: mock.transport,
    authorization: AUTH,
    signal,
  });
  assert(result.status === 'aborted', `abort status ${result.status}`);
  assert(result.framesSent === 3, `abort framesSent ${result.framesSent}`);
  assert(mock.sent.length === 3, `abort sent ${mock.sent.length}`);
  assert(result.possibleWedge === true, 'abort must flag the wedge');
  assert(result.retryable === false, 'abort must not be retryable');
});

/* ------------------------------------------------------------------ *
 * 13. Missing ack -> timeout + possible wedge, no auto-retry
 * ------------------------------------------------------------------ */
cases.push(async () => {
  const words = new Uint16Array(8192);
  const plan = buildPresetRestorePlan({ modelId: FM3, slot: 3, words });
  const mock = makeMock((sent, replyIndex) =>
    replyIndex === 4 ? null : ackFrame(sent[5] ?? 0),
  );
  const result = await executeTransferPlan(plan, {
    transport: mock.transport,
    authorization: AUTH,
    timeoutMs: 10,
  });
  assert(result.status === 'timeout', `timeout status ${result.status}`);
  assert(result.framesSent === 5, `timeout framesSent ${result.framesSent}`);
  assert(mock.sent.length === 5, `timeout sent ${mock.sent.length} (auto-retry leaked)`);
  assert(result.possibleWedge === true, 'timeout must flag the wedge');
  assert(/not retried/.test(result.error ?? ''), 'timeout error text');

  const thrown = makeMock((sent, replyIndex) => {
    if (replyIndex === 1) return new Error('adapter closed');
    return ackFrame(sent[5] ?? 0);
  });
  const thrownResult = await executeTransferPlan(plan, {
    transport: thrown.transport,
    authorization: AUTH,
  });
  assert(thrownResult.status === 'transport-error', `transport error status ${thrownResult.status}`);
  assert(thrownResult.possibleWedge === true && thrown.sent.length === 2, 'transport error wedge');
});

/* ------------------------------------------------------------------ *
 * 14. Out-of-order reply -> unexpected-reply, no retry
 * ------------------------------------------------------------------ */
cases.push(async () => {
  const words = new Uint16Array(8192);
  const plan = buildPresetRestorePlan({ modelId: FM3, slot: 4, words });
  const mock = makeMock((sent, replyIndex) =>
    replyIndex === 1 ? ackFrame(0x79, 0) : ackFrame(sent[5] ?? 0),
  );
  const result = await executeTransferPlan(plan, {
    transport: mock.transport,
    authorization: AUTH,
  });
  assert(result.status === 'unexpected-reply', `out-of-order status ${result.status}`);
  assert(result.framesSent === 2, `out-of-order framesSent ${result.framesSent}`);
  assert(mock.sent.length === 2, `out-of-order sent ${mock.sent.length}`);
  assert(result.possibleWedge === true, 'out-of-order wedge');
  assert(/out of order/.test(result.error ?? ''), 'out-of-order text');
});

/* ------------------------------------------------------------------ *
 * 15. Bad-checksum reply -> bad-reply
 * ------------------------------------------------------------------ */
cases.push(async () => {
  const words = new Uint16Array(8192);
  const plan = buildPresetRestorePlan({ modelId: FM3, slot: 5, words });
  const mock = makeMock((sent) => {
    const frame = ackFrame(sent[5] ?? 0);
    frame[frame.length - 2] = (frame[frame.length - 2] + 1) & 0x7f;
    return frame;
  });
  const result = await executeTransferPlan(plan, {
    transport: mock.transport,
    authorization: AUTH,
  });
  assert(result.status === 'bad-reply', `bad checksum status ${result.status}`);
  assert(result.framesSent === 1, `bad checksum framesSent ${result.framesSent}`);
  assert(/checksum mismatch/.test(result.error ?? ''), 'bad checksum text');
  assert(result.possibleWedge === true, 'bad reply wedge');
});

/* ------------------------------------------------------------------ *
 * 16. Non-zero ack code -> rejected, no retry; event frame tolerated
 * ------------------------------------------------------------------ */
cases.push(async () => {
  const words = new Uint16Array(8192);
  const plan = buildPresetRestorePlan({ modelId: FM3, slot: 6, words });
  const nack = makeMock((sent, replyIndex) =>
    replyIndex === 6 ? ackFrame(sent[5] ?? 0, 0x13) : ackFrame(sent[5] ?? 0),
  );
  const rejected = await executeTransferPlan(plan, {
    transport: nack.transport,
    authorization: AUTH,
  });
  assert(rejected.status === 'rejected', `nack status ${rejected.status}`);
  assert(rejected.framesSent === 7, `nack framesSent ${rejected.framesSent}`);
  assert(nack.sent.length === 7, `nack sent ${nack.sent.length} (auto-retry leaked)`);
  assert(/0x13/.test(rejected.error ?? ''), 'nack error text');
  assert(rejected.lastAck?.code === 0x13 && rejected.possibleWedge === true, 'nack ack fields');

  // A 0x1B UI event frame is not a failure: wait for the code-0 ack.
  const withEvent = makeMock((sent, replyIndex) =>
    replyIndex === 0 ? ackFrame(sent[5] ?? 0, 0x1b) : ackFrame(sent[5] ?? 0),
  );
  const eventResult = await executeTransferPlan(plan, {
    transport: withEvent.transport,
    authorization: AUTH,
  });
  assert(eventResult.status === 'completed', `event run status ${eventResult.status}`);
  assert(eventResult.framesSent === plan.steps.length, 'event run frame count');
  assert(eventResult.acks.length === plan.steps.length + 1, `event run acks ${eventResult.acks.length}`);
  assert(eventResult.acks[0]?.outcome === 'event', 'first ack must be the event frame');
});

/* ------------------------------------------------------------------ *
 * 17. Transport independence: the source imports nothing Node/transport
 * ------------------------------------------------------------------ */
cases.push(() => {
  const sourcePath = resolve(HERE, '../../../src/gen3/common/transfer.ts');
  const source = readFileSync(sourcePath, 'utf8');
  const importLines = source.split('\n').filter((line) => /^\s*import\b/.test(line));
  assert(importLines.length > 0, 'failed to read the transfer module imports');
  for (const line of importLines) {
    assert(!/node:/.test(line), `transfer.ts imports a Node core module: ${line}`);
    assert(
      !/(serialport|@julusian\/midi|midi|socket|net\b|fs\b)/i.test(line),
      `transfer.ts imports transport code: ${line}`,
    );
  }
  assert(!/setTimeout|setInterval/.test(source), 'the engine must not own a timer');
  assert(/interface TransferTransport/.test(source), 'the transport must stay caller-injected');
  assert(/no default transport|never creates/i.test(source), 'the transport boundary must be documented');
});

/* ------------------------------------------------------------------ *
 * 18. Dump parsers reject a semantic mismatch instead of guessing
 * ------------------------------------------------------------------ */
cases.push(() => {
  const words = new Uint16Array(8192);
  const plan = buildPresetRestorePlan({ modelId: FM3, slot: 0x3fff, words });
  assert(plan.steps[0]?.frame[6] === 0x7f && plan.steps[0]?.frame[7] === 0x7f, 'edit-buffer slot encoding');

  expectThrow(
    () =>
      planPresetRestoreFromDump({
        modelId: FM3,
        headerPayload: Uint8Array.from([0x00, 0x00, 0x00, 0x40, 0x00]),
        chunkPayloads: [],
      }),
    /header declares 8192 words, chunks carry 0/,
    'preset header/chunk mismatch',
  );
  expectThrow(
    () => planSystemRestoreFromDump({ modelId: FM3, declaredWords: 10, words: new Uint16Array(9) }),
    /header declares 10 words, got 9/,
    'system header/word mismatch',
  );
  expectThrow(
    () =>
      planUserCabRestoreFromRecord(FM3, {
        slot: 0x800,
        wordCount: 2048,
        words: new Uint32Array(2047),
      }),
    /declares 2048 words, got 2047/,
    'cab record mismatch',
  );
});

export const GEN3_TRANSFER_ENGINE_CASE_COUNT = cases.length;

export async function runGen3TransferEngineTests(): Promise<void> {
  for (let i = 0; i < cases.length; i++) {
    try {
      await cases[i]();
    } catch (err) {
      throw new Error(
        `gen3/common transfer case ${i + 1}/${cases.length} failed: ${(err as Error).message}`,
      );
    }
  }
}
