/**
 * C5 — the transfer engine is PARAMETERISED BY PROFILE.
 *
 * The package-11 state machine (begin -> chunk* -> commit, `0x64` acks,
 * abort/timeout, size guard, dry-run, destructive gating) is unchanged. What
 * changed is where its WIRE SHAPE comes from: `deviceProfile(modelByte).transfer`
 * (W-CORE C1/C5) supplies the begin/block/end triads, the block size in septets,
 * the header payload width, the count unit, the integrity rule and the
 * reassembly bound. No per-device triad literal lives in the engine.
 *
 * This suite proves:
 *   - FM3 output is BYTE-IDENTICAL (legacy func wiring + the canonical 24,680-byte
 *     preset plan shape + a pinned hash);
 *   - AM4 has five triads, VP4 four starting at 60/61/62, and the P490/P650
 *     parameters are the registry's;
 *   - AM4/VP4 plans are emitted from the profile and stay GATED (unknown ack /
 *     finalisation); VP4's 16 KiB reassembly bound is enforced;
 *   - a triad the firmware proves absent (VP4 5D) is refused, not inherited.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { deviceProfile } from '../../../src/core/protocol/registry/index.js';
import * as transferModule from '../../../src/gen3/common/transfer.js';
import {
  GEN3_TRANSFER_DESTRUCTIVE_FUNCTIONS,
  GEN3_TRANSFER_FAMILIES,
  buildPresetRestorePlan,
  buildTransferFrame,
  buildTriadTransferPlan,
  buildU32ChunkPayload,
  gen3TransferFamily,
  stagedBytesForCountUnit,
  transferPlanShape,
  transferProfileOf,
  transferTriadOf,
  resolveTransferTriad,
  type TriadTransferPlanInput,
} from '../../../src/gen3/common/transfer.js';

const FM3 = 0x11;
const FM9 = 0x12;
const III = 0x10;
const VP4 = 0x14;
const AM4 = 0x15;

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(msg);
}

function expectThrow(fn: () => unknown, pattern: RegExp, label: string): void {
  let message = '';
  try {
    fn();
  } catch (err) {
    message = (err as Error).message;
    if (!pattern.test(message)) throw new Error(`${label}: threw the wrong error: ${message}`);
    return;
  }
  throw new Error(`${label}: did not throw (expected ${pattern})`);
}

function expectAsyncGated(plan: ReturnType<typeof buildTriadTransferPlan>, label: string): void {
  assert(plan.executable === false, `${label}: must not be executable`);
  assert(plan.gatedReasons.length > 0, `${label}: must name its gate`);
}

const HERE = dirname(fileURLToPath(import.meta.url));
const toHex = (b: ArrayLike<number>): string =>
  Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');

function bytesEqual(a: ArrayLike<number>, b: ArrayLike<number>): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

const cases: Array<() => void> = [];

/* ------------------------------------------------------------------ *
 * 1. FM3 profile parameters (the reference the old engine hard-coded)
 * ------------------------------------------------------------------ */
cases.push(() => {
  const profile = transferProfileOf(FM3);
  assert(profile === deviceProfile(FM3).transfer, 'transferProfileOf must return the registry profile');
  assert(Object.isFrozen(profile), 'the transfer profile must be frozen');
  assert(profile.containerProfile === 'P650', 'FM3 container P650');
  assert(profile.blockSeptets.v === 640, `FM3 blockSeptets ${profile.blockSeptets.v}`);
  assert(profile.headerPayloadSeptets.v === 8, 'FM3 header septets 8');
  assert(profile.countUnit.v === 'words', 'FM3 counts words');
  assert(profile.integrity.v === 'crc32', 'FM3 CRC-32');
  assert(profile.maxBytes.v === null, 'FM3 has no stated reassembly bound');
  assert(profile.ackModel.v === 'observed', 'FM3 ack model observed');
  assert(
    profile.triads.map((t) => `${t.begin.toString(16)}/${t.block.toString(16)}/${t.end.toString(16)}`).join(',') ===
      '5d/5e/5f,6a/6b/6c,71/72/73,7d/7e/7f',
    `FM3 triads ${profile.triads.map((t) => t.id).join(',')}`,
  );
  assert(
    profile.restoreFamilies.map((t) => t.id).join(',') === 'preset,system,block,user-cab',
    'FM3 restore families',
  );
  assert(profile.absentTriads.length === 0, 'FM3 has no proven-absent triad');
  // Every END is a destructive function, derived — never a literal list.
  for (const triad of [...profile.triads, ...profile.restoreFamilies]) {
    assert(GEN3_TRANSFER_DESTRUCTIVE_FUNCTIONS.includes(triad.end), `0x${triad.end.toString(16)} end not destructive`);
  }
});

/* ------------------------------------------------------------------ *
 * 2. FM9 / III — the two container profiles
 * ------------------------------------------------------------------ */
cases.push(() => {
  const fm9 = transferProfileOf(FM9);
  assert(fm9.containerProfile === 'P650' && fm9.blockSeptets.v === 640, 'FM9 P650/640');
  assert(fm9.headerPayloadSeptets.v === 8 && fm9.countUnit.v === 'words', 'FM9 P650 header/count');
  assert(fm9.integrity.v === 'crc32', 'FM9 CRC-32');
  assert(fm9.triads.map((t) => t.id).join(',') === '7d', 'FM9 must evidence ONLY the 7D triad');
  assert(fm9.ackModel.v === 'unknown', 'FM9 ack model stays unknown (D-23)');

  const iii = transferProfileOf(III);
  assert(iii.containerProfile === 'P490' && iii.blockSeptets.v === 480, 'III P490/480');
  assert(iii.headerPayloadSeptets.v === 5 && iii.countUnit.v === 'bytes', 'III P490 header/count');
  assert(iii.integrity.v === 'none-identified', 'III has no CRC-32');
  assert(iii.triads.map((t) => t.id).join(',') === '5d,6d,7d', 'III triads');
  assert(iii.ackModel.v === 'unknown', 'III ack model unknown (no error frame on disk)');
});

/* ------------------------------------------------------------------ *
 * 3. AM4 — five triads
 * ------------------------------------------------------------------ */
cases.push(() => {
  const am4 = transferProfileOf(AM4);
  assert(am4.containerProfile === 'P490', 'AM4 P490');
  assert(am4.blockSeptets.v === 480 && am4.headerPayloadSeptets.v === 5, 'AM4 480/5');
  assert(am4.countUnit.v === 'bytes' && am4.integrity.v === 'none-identified', 'AM4 bytes/no CRC');
  assert(am4.triads.length === 5, `AM4 triads ${am4.triads.length}`);
  assert(am4.triads.map((t) => t.id).join(',') === '5d,60,6a,71,7d', `AM4 triad ids ${am4.triads.map((t) => t.id).join(',')}`);
  assert(am4.triads.every((t) => t.payloadKind === 'unclassified' || t.payloadKind === 'firmware-container'), 'AM4 payload kinds stay explicit');
  assert(am4.restoreFamilies.length === 0, 'AM4 restore families are NOT claimed');
  assert(am4.absentTriads.some((a) => a.begin === 0x6d), 'AM4 6D-6F are proven absent');
  assert(am4.ackModel.v === 'unknown', 'AM4 ack model unknown');
  assert(am4.finalization.v === 'unknown', 'AM4 finalisation unknown');

  const shape = transferPlanShape(AM4, 'upload-5d');
  assert(shape.triads.length === 5, `AM4 plan-shape triads ${shape.triads.length} (AM4 claims no restore family)`);
  assert(shape.containerProfile === 'P490' && shape.blockSeptets === 480 && shape.countUnit === 'bytes', 'AM4 shape params');
});

/* ------------------------------------------------------------------ *
 * 4. VP4 — four triads, first 60/61/62, 16 KiB bound
 * ------------------------------------------------------------------ */
cases.push(() => {
  const vp4 = transferProfileOf(VP4);
  assert(vp4.containerProfile === 'P490', 'VP4 P490');
  assert(vp4.blockSeptets.v === 480 && vp4.headerPayloadSeptets.v === 5, 'VP4 480/5');
  assert(vp4.countUnit.v === 'bytes' && vp4.integrity.v === 'none-identified', 'VP4 bytes/no CRC');
  assert(vp4.maxBytes.v === 0x4000, `VP4 16 KiB bound ${vp4.maxBytes.v}`);
  assert(vp4.overflowCodes.join(',') === '17,21', 'VP4 overflow codes 0x11/0x15');
  assert(vp4.triads.length === 4, `VP4 triads ${vp4.triads.length}`);
  assert(vp4.triads.map((t) => t.id).join(',') === '60,6a,71,7d', 'VP4 triad order');
  assert(vp4.triads[0].begin === 0x60 && vp4.triads[0].block === 0x61 && vp4.triads[0].end === 0x62, 'VP4 first triad 60/61/62');
  assert(vp4.absentTriads.some((a) => a.begin === 0x5d), 'VP4 0x5D is proven absent');
  assert(vp4.ackModel.v === 'partial', 'VP4 ack model is partial');
  assert(vp4.finalization.v === 'unknown', 'VP4 finalisation unknown');
});

/* ------------------------------------------------------------------ *
 * 5. Unknown model byte -> throw, no FM3 fallback
 * ------------------------------------------------------------------ */
cases.push(() => {
  for (const model of [0x13, 0x99, 0x00, 0x7f]) {
    expectThrow(() => transferProfileOf(model), /unsupported model byte/i, `0x${model.toString(16)} profile`);
  }
  expectThrow(
    () => transferProfileOf(undefined as unknown as number),
    /model byte is REQUIRED/,
    'missing model',
  );
});

/* ------------------------------------------------------------------ *
 * 6. countUnit exercised both ways (P650 words / P490 bytes)
 * ------------------------------------------------------------------ */
cases.push(() => {
  assert(stagedBytesForCountUnit(FM3, 8192) === 16_384, 'FM3 8,192 words = 16,384 B');
  assert(stagedBytesForCountUnit(FM9, 8192) === 16_384, 'FM9 8,192 words = 16,384 B');
  assert(stagedBytesForCountUnit(III, 16_384) === 16_384, 'III 16,384 bytes = 16,384 B');
  assert(stagedBytesForCountUnit(AM4, 16_384) === 16_384, 'AM4 16,384 bytes = 16,384 B');
  assert(stagedBytesForCountUnit(VP4, 0x4000) === 0x4000, 'VP4 16 KiB reassembly bound');
  expectThrow(() => stagedBytesForCountUnit(FM3, -1), /not a natural number/, 'negative count');
});

/* ------------------------------------------------------------------ *
 * 7. FM3 BYTE IDENTITY — the plan is the legacy frame sequence
 * ------------------------------------------------------------------ */
cases.push(() => {
  const words = new Uint16Array(8192);
  for (let i = 0; i < words.length; i++) words[i] = (i * 37 + 11) & 0xffff;
  const plan = buildPresetRestorePlan({ modelId: FM3, slot: 7, words });

  // (a) the canonical FM3 preset-dump shape: 1 begin + 8 x 0x78 + 1 commit = 24,680 B
  assert(plan.steps.length === 10, `plan steps ${plan.steps.length}`);
  assert(plan.totalBytes === 24_680, `plan bytes ${plan.totalBytes} (FM3 dump is 24,680)`);
  assert(plan.steps[0].frame.length === 13, `begin frame ${plan.steps[0].frame.length}`);

  // (b) every frame is byte-identical to the PRE-refactor wiring: the funcs the
  // package-11 engine hard-coded, applied to the same (unchanged) payload builders.
  const legacyFuncs = [0x77, 0x78, 0x78, 0x78, 0x78, 0x78, 0x78, 0x78, 0x78, 0x79];
  for (let i = 0; i < plan.steps.length; i++) {
    const step = plan.steps[i];
    const payload = step.frame.subarray(6, step.frame.length - 2);
    const legacy = buildTransferFrame(FM3, legacyFuncs[i], Uint8Array.from(payload));
    if (!bytesEqual(step.frame, legacy)) {
      throw new Error(`step ${i} drifted from the legacy frame: ${toHex(step.frame)} vs ${toHex(legacy)}`);
    }
    assert(step.func === legacyFuncs[i], `step ${i} func 0x${step.func.toString(16)}`);
  }

  // (c) the resolved triad is the profile's, and the plan carries the C5 params.
  assert(resolveTransferTriad(FM3, 'preset-restore').begin === 0x77, 'resolved begin');
  assert(plan.transfer.blockSeptets === 640 && plan.transfer.headerPayloadSeptets === 8, 'plan P650 params');
  assert(plan.transfer.countUnit === 'words' && plan.transfer.integrity === 'crc32', 'plan count/integrity');
  assert(plan.triad.id === 'preset', `plan triad ${plan.triad.id}`);

  // (d) drift guard: the exact bytes of this deterministic plan.
  const hash = createHash('sha256').update(plan.groupBytes).digest('hex');
  assert(
    hash === '1ad767e2e403fe2c4514ec21bc8774ece146055a55ad197a06cd23aa782f4c44',
    `FM3 deterministic plan hash changed: ${hash}`,
  );
});

/* ------------------------------------------------------------------ *
 * 8. AM4 plan from the profile — five triads, dry-run, gated
 * ------------------------------------------------------------------ */
cases.push(() => {
  const words = new Uint32Array(512);
  for (let i = 0; i < words.length; i++) words[i] = (i * 2654435761) >>> 0;
  const chunks = [
    { payload: buildU32ChunkPayload(words.subarray(0, 256)), elementCount: 256 },
    { payload: buildU32ChunkPayload(words.subarray(256, 512)), elementCount: 256 },
  ];
  const plan = buildTriadTransferPlan({
    modelId: AM4,
    family: 'upload-6a',
    beginPayload: Uint8Array.from([0x00, 0x00, 0x04, 0x00, 0x00, 0x02]),
    chunks,
    declaredElements: 512,
  });
  assert(plan.steps[0].func === 0x6a && plan.steps[1].func === 0x6b && plan.steps[3].func === 0x6c, 'AM4 6A triad order');
  assert(plan.steps.every((s) => s.frame[4] === AM4), 'AM4 model byte on every frame');
  assert(plan.triad.id === '6a', 'AM4 triad id');
  assert(plan.transfer.blockSeptets === 480 && plan.transfer.headerPayloadSeptets === 5, 'AM4 plan params');
  assert(plan.transfer.countUnit === 'bytes' && plan.transfer.integrity === 'none-identified', 'AM4 plan count/integrity');
  assert(plan.deviceExecution === 'gated-unqualified', `AM4 execution ${plan.deviceExecution}`);
  expectAsyncGated(plan, 'AM4 6A');
  assert(plan.gatedReasons.some((r) => /ack model byte is UNKNOWN|UNKNOWN on this build/.test(r)), 'AM4 gate names the ack model');

  // AM4's own second triad (0x60) has no element unit: the caller must supply the size.
  expectThrow(
    () =>
      buildTriadTransferPlan({
        modelId: AM4,
        family: 'upload-60',
        beginPayload: Uint8Array.from([0x01]),
        chunks: [{ payload: Uint8Array.from([0x00, 0x01, 0x00]), elementCount: 1 }],
        declaredElements: 1,
      }),
    /element unit .* is not established/,
    'AM4 60 without a staged size',
  );
  const plan60 = buildTriadTransferPlan({
    modelId: AM4,
    family: 'upload-60',
    beginPayload: Uint8Array.from([0x01]),
    chunks: [{ payload: Uint8Array.from([0x00, 0x01, 0x00]), elementCount: 1 }],
    declaredElements: 1,
    stagedBytes: 1,
  });
  assert(plan60.steps[0].func === 0x60 && plan60.steps[2].func === 0x62, 'AM4 60/61/62 plan');
  assert(plan60.triad.payloadKind === 'unclassified', 'AM4 60 payload kind stays explicit');
});

/* ------------------------------------------------------------------ *
 * 9. VP4 plan — 60/61/62 first, PARTIAL ack, 16 KiB reassembly bound
 * ------------------------------------------------------------------ */
cases.push(() => {
  const words = new Uint32Array(1024);
  const chunkPayload = buildU32ChunkPayload(words.subarray(0, 512));
  const input: TriadTransferPlanInput = {
    modelId: VP4,
    family: 'upload-60',
    beginPayload: Uint8Array.from([0x00, 0x7c, 0x74, 0x0e, 0x01]),
    chunks: [
      { payload: chunkPayload, elementCount: 512 },
      { payload: chunkPayload, elementCount: 512 },
    ],
    declaredElements: 1024,
    stagedBytes: 4096,
  };
  const plan = buildTriadTransferPlan(input);
  assert(plan.steps[0].func === 0x60 && plan.steps[1].func === 0x61 && plan.steps[3].func === 0x62, 'VP4 60 triad order');
  assert(plan.steps[0].frame[4] === VP4, 'VP4 model byte');
  assert(plan.transfer.maxBytes === 0x4000, 'VP4 plan carries the reassembly bound');
  assert(plan.deviceExecution === 'gated-unqualified', `VP4 execution ${plan.deviceExecution}`);
  expectAsyncGated(plan, 'VP4 60');
  assert(plan.gatedReasons.some((r) => /PARTIAL/.test(r)), 'VP4 gate names the partial ack model');

  // 0x4000 bytes is the ceiling: exactly 16,384 is fine, one more is refused
  // BEFORE a frame is allocated.
  const atBound = buildTriadTransferPlan({ ...input, stagedBytes: 0x4000 });
  assert(atBound.stagedBytes === 0x4000, 'VP4 at-bound plan');
  expectThrow(
    () => buildTriadTransferPlan({ ...input, stagedBytes: 0x4001 }),
    /16384-byte cap/,
    'VP4 reassembly overflow',
  );

  // VP4 has no 5D/5E/5F: the slot is the error-5 default, never inherited.
  expectThrow(() => transferTriadOf(VP4, 'upload-5d'), /error-5/, 'VP4 5D triad');
  expectThrow(
    () => buildTriadTransferPlan({ ...input, family: 'upload-5d' }),
    /error-5/,
    'VP4 5D plan',
  );
  // …while AM4 does have it.
  assert(resolveTransferTriad(AM4, 'upload-5d').begin === 0x5d, 'AM4 5D triad');
});

/* ------------------------------------------------------------------ *
 * 10. Firmware is never built, on any device
 * ------------------------------------------------------------------ */
cases.push(() => {
  for (const model of [FM3, FM9, III, AM4, VP4]) {
    assert(transferTriadOf(model, 'firmware').end === 0x7f, `0x${model.toString(16)} firmware triad`);
    expectThrow(
      () =>
        buildTriadTransferPlan({
          modelId: model,
          family: 'firmware',
          beginPayload: Uint8Array.from([0x01]),
          chunks: [{ payload: Uint8Array.from([0x00, 0x01, 0x00]), elementCount: 1 }],
          declaredElements: 1,
        }),
      /flash/i,
      `0x${model.toString(16)} firmware builder`,
    );
  }
  const names = Object.keys(transferModule);
  assert(!names.some((n) => /firmware/i.test(n) && /^build/.test(n)), 'a firmware builder leaked');
  assert(!('GEN3_TRANSFER_FUNCS' in transferModule), 'the FM3 triad literal table must be gone');
});

/* ------------------------------------------------------------------ *
 * 11. The engine holds no per-device triad literal
 * ------------------------------------------------------------------ */
cases.push(() => {
  const source = readFileSync(resolve(HERE, '../../../src/gen3/common/transfer.ts'), 'utf8');
  const code = source
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/\/\/[^\n]*/g, ' ')
    .replace(/'[^'\n]*'/g, "''")
    .replace(/"[^"\n]*"/g, '""')
    .replace(/`[\s\S]*?`/g, '``');
  // Every transfer/restore function number must come from the registry profile.
  // 0x74 is excluded on purpose: it is also the Fractal manufacturer ID byte.
  const literals = code.match(/\b0x(?:5(?:1|3|[d-f])|6[0-2a-f]|7[5-9])\b/gi) ?? [];
  assert(literals.length === 0, `transfer.ts hard-codes triad funcs: ${literals.join(', ')}`);
  assert(/transferTriadOf\(/.test(code), 'the engine must resolve triads through the profile');
  assert(/transferProfileOf\(/.test(code), 'the engine must resolve parameters through the profile');
  // The state machine itself is still one implementation.
  assert(!/function buildTransferPlan\(/.test(code), 'a second state machine appeared');
  assert(/executeTransferPlan/.test(code), 'the executor must stay');
});

/* ------------------------------------------------------------------ *
 * 12. Engine <-> registry conformance
 * ------------------------------------------------------------------ */
cases.push(() => {
  const familyTriad: Array<[string, string]> = [
    ['upload-5d', '5d'],
    ['upload-60', '60'],
    ['upload-6a', '6a'],
    ['upload-71', '71'],
    ['preset-restore', 'preset'],
    ['user-cab-restore', 'user-cab'],
    ['system-restore', 'system'],
    ['block-restore', 'block'],
  ];
  for (const [familyId, triadId] of familyTriad) {
    assert(gen3TransferFamily(familyId as never).triad.id === triadId, `${familyId} -> ${triadId}`);
  }
  assert(GEN3_TRANSFER_FAMILIES.length === 9, `family table ${GEN3_TRANSFER_FAMILIES.length} rows`);

  for (const [model, familyId] of [
    [FM3, 'preset-restore'],
    [FM3, 'system-restore'],
    [FM3, 'block-restore'],
    [FM3, 'user-cab-restore'],
    [FM9, 'preset-restore'],
    [III, 'preset-restore'],
    [AM4, 'upload-5d'],
    [AM4, 'upload-60'],
    [AM4, 'upload-6a'],
    [AM4, 'upload-71'],
    [VP4, 'upload-60'],
    [VP4, 'upload-6a'],
    [VP4, 'upload-71'],
  ] as const) {
    const triad = transferTriadOf(model, familyId);
    const shape = transferPlanShape(model, familyId);
    const shapeTriad = shape.triads.find((t) => t.id === triad.id);
    assert(shapeTriad !== undefined, `0x${model.toString(16)} ${familyId}: triad missing from the plan shape`);
    assert(
      shapeTriad.begin === triad.begin && shapeTriad.block === triad.block && shapeTriad.end === triad.end,
      `0x${model.toString(16)} ${familyId}: plan shape drifted from the registry`,
    );
  }
});

export const GEN3_TRANSFER_PROFILE_CASE_COUNT = cases.length;

export async function runGen3TransferProfileTests(): Promise<void> {
  for (let i = 0; i < cases.length; i++) {
    try {
      cases[i]();
    } catch (err) {
      throw new Error(
        `gen3/common transfer profile case ${i + 1}/${cases.length} failed: ${(err as Error).message}`,
      );
    }
  }
}
