/**
 * C7 — PLANE-KIND GATE.
 *
 * AM4 (model 0x15) is its own parameter plane (`am4-action-header`): five fixed
 * 14-bit fields `(pidLow, pidHigh, action, reserved, byteCount)`, `pidLow` IS the
 * block type, no sub-op (ARCHITECTURE §4; P-AM4 §4). Handing a 0x15 frame to the
 * gen-3 func-1 container would silently read `pidLow` as a sub-op.
 *
 * What this suite pins:
 *   1. the gate is registry-driven (`parameterPlane.kind`), not a 0x15 literal;
 *   2. a gen-3-only builder REFUSES 0x15 before emitting a byte;
 *   3. the gen-3 parser REFUSES a real AM4 action-header frame (and `func1SubOpOf`
 *      refuses to report `pidLow` as a sub-op);
 *   4. the shared TRANSFER plane still serves AM4 (frame + 5-triad plan);
 *   5. gen-3 wire bytes for the existing devices are unchanged (goldens);
 *   6. no `src/gen3/**` module imports `src/am4/**`.
 *
 * Evidence: `multidevice/core/ARCHITECTURE.md` §4; `multidevice/am4/GENERATION.md`
 * §2.1–2.2; `multidevice/am4/PROTOCOL-DISCOVERY.md`; DEHARDCODE §8 acceptance
 * ("a Gen-3 builder called with 0x15 throws").
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  AM4_PARAMETER_PLANE,
  GEN3_FN1_SERVED_PLANES,
  GEN3_PARAMETER_PLANE,
  PlaneMismatchError,
  VP4_PARAMETER_PLANE,
  assertGen3ParameterPlane,
  assertTransferPlaneModel,
  parameterPlaneKindOf,
  servesGen3ParameterPlane,
} from '../../../src/gen3/common/plane.js';
import {
  buildFunc1Request,
  func1SubOpOf,
  isFunc1Reply,
  parseFunc1Reply,
} from '../../../src/gen3/common/container.js';
import {
  buildTransferFrame,
  buildTriadTransferPlan,
  transferProfileOf,
  transferTriadOf,
} from '../../../src/gen3/common/transfer.js';
import { buildCpuPoll } from '../../../src/gen3/axe-fx-iii/telemetry.js';
import { buildAm4ReadFrame } from '../../../src/am4/readFrame.js';

const III = 0x10;
const FM3 = 0x11;
const FM9 = 0x12;
const VP4 = 0x14;
const AM4 = 0x15;

const SRC_GEN3 = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'src', 'gen3');

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(msg);
}

function expectThrow(name: string, fn: () => unknown, match?: RegExp): Error {
  try {
    fn();
  } catch (err) {
    if (match !== undefined && !match.test((err as Error).message)) {
      throw new Error(`${name}: message ${JSON.stringify((err as Error).message)} does not match ${match}`);
    }
    return err as Error;
  }
  throw new Error(`${name} did not throw`);
}

const toHex = (b: ArrayLike<number>): string =>
  Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');

const cases: Array<() => void> = [];

// 1 ── the gate reads the registry's parameter-plane kind, not a model literal.
cases.push(() => {
  assert(parameterPlaneKindOf(III) === GEN3_PARAMETER_PLANE, 'III plane');
  assert(parameterPlaneKindOf(FM3) === GEN3_PARAMETER_PLANE, 'FM3 plane');
  assert(parameterPlaneKindOf(FM9) === GEN3_PARAMETER_PLANE, 'FM9 plane');
  assert(parameterPlaneKindOf(VP4) === VP4_PARAMETER_PLANE, 'VP4 plane');
  assert(parameterPlaneKindOf(AM4) === AM4_PARAMETER_PLANE, 'AM4 plane');
  assert(GEN3_FN1_SERVED_PLANES.includes(GEN3_PARAMETER_PLANE), 'the gen-3 plane is served');
  assert(!GEN3_FN1_SERVED_PLANES.includes(AM4_PARAMETER_PLANE), 'the AM4 plane is never served by the fn-1 container');

  for (const model of [III, FM3, FM9]) assert(servesGen3ParameterPlane(model), `0x${model.toString(16)} must serve the fn-1 plane`);
  assert(!servesGen3ParameterPlane(AM4), 'AM4 must not serve the fn-1 sub-op plane');

  const err = expectThrow('assertGen3ParameterPlane(0x15)', () => assertGen3ParameterPlane(AM4, 'buildFunc1Request'));
  assert(err instanceof PlaneMismatchError, 'the refusal must be a PlaneMismatchError');
  const mismatch = err as PlaneMismatchError;
  assert(mismatch.modelByte === AM4 && mismatch.device === 'am4', 'the error carries the AM4 identity');
  assert(mismatch.actual === AM4_PARAMETER_PLANE, 'the error names the actual plane');
  assert(/am4-action-header/.test(mismatch.message), 'the message names the plane kind');
  assert(/pidLow/.test(mismatch.message) && /src\/am4\/readFrame\.ts/.test(mismatch.message), 'the message routes to the AM4 plane');
  assert(/TRANSFER plane remains available/.test(mismatch.message), 'the message states what stays shared');

  // The same gate on the registry's unknown bytes: still UnsupportedModelError,
  // never a plane mismatch (the registry, not this module, owns the byte set).
  for (const bad of [0x13, 0x99, 0x00]) {
    const unknown = expectThrow(`plane gate 0x${bad.toString(16)}`, () => assertGen3ParameterPlane(bad, 'test'));
    assert((unknown as Error).name === 'UnsupportedModelError', `0x${bad.toString(16)} must throw UnsupportedModelError`);
  }
});

// 2 ── a gen-3-only BUILDER refuses 0x15 before emitting a byte.
cases.push(() => {
  expectThrow(
    'buildFunc1Request(0x15)',
    () => buildFunc1Request({ model: AM4, subOp: 0x20, effectId: 0x3a }),
    /am4-action-header/,
  );
  // A VP4 model stays on the family path (C13 owns its own-plane migration; C7
  // only removes AM4). The frame carries the model byte verbatim.
  const vp4 = buildFunc1Request({ model: VP4, subOp: 0x20, effectId: 0x3a });
  assert(vp4[4] === VP4, 'the VP4 family path still carries its model byte');

  // A concrete gen-3-only op refuses AM4 as well (capability gate, not just the
  // envelope): the telemetry codec never treats 0x15 as a family member.
  expectThrow('buildCpuPoll(0x15)', () => buildCpuPoll(AM4), /am4-action-header|not a registered gen-3 model/);

  // Golden: the FM3 AMP 58 INPUT request is unchanged byte for byte.
  const fm3 = buildFunc1Request({ model: FM3, subOp: 0x20, effectId: 58, paramId: 0 });
  assert(toHex(fm3) === 'f0000174110120003a0000000000000000000000000ff7', `FM3 request drifted: ${toHex(fm3)}`);
});

// 3 ── the gen-3 PARSER refuses a real AM4 action-header frame.
cases.push(() => {
  const am4Frame = buildAm4ReadFrame(AM4, 0x3a, 0x0001, 0x0d, Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8]));
  assert(am4Frame[4] === AM4 && am4Frame[5] === 0x01, 'fixture is an AM4 fn-0x01 frame');
  assert(am4Frame.length >= 23, 'fixture is long enough that the refusal cannot be a length check');

  const err = expectThrow('parseFunc1Reply(AM4 frame)', () => parseFunc1Reply(am4Frame), /am4-action-header/);
  assert(err instanceof PlaneMismatchError, 'the parser refusal is a PlaneMismatchError');
  assert(!isFunc1Reply(am4Frame), 'isFunc1Reply must not accept an AM4 frame');

  // `pidLow` (0x3a) is a block type, not a sub-op: the routing probe refuses it.
  assert(func1SubOpOf(am4Frame) === null, 'func1SubOpOf must not report pidLow as a sub-op');
  // The same bytes with the FM3 model still decode as a sub-op; the model byte is
  // the discriminator, not the field positions.
  const fm3Shaped = [...am4Frame];
  fm3Shaped[4] = FM3;
  assert(func1SubOpOf(fm3Shaped) === 0x3a, 'the fn-1 probe still reads a gen-3 model');

  // And the FM3 reply golden still parses.
  const reply = parseFunc1Reply(
    (('f0000174110120003a000000000000000000000800472e7533743a772b1f0025f7'.match(/../g) ?? []).map((x) =>
      Number.parseInt(x, 16),
    )),
    { model: FM3, subOp: 0x20, effectId: 58, payloadLength: 8 },
  );
  assert(reply.payloadBytes.length === 8, 'FM3 reply payload unchanged');
});

// 4 ── the shared TRANSFER plane still serves AM4.
cases.push(() => {
  assert(assertTransferPlaneModel(AM4, 'test') === AM4, 'AM4 is a transfer-plane member');
  const payload = Uint8Array.from([0x01, 0x02, 0x7f]);
  const frame = buildTransferFrame(AM4, 0x5d, payload);
  assert(toHex(frame) === 'f0000174155d01027f31f7', `AM4 transfer frame ${toHex(frame)}`);
  assert(frame[4] === AM4 && frame[5] === 0x5d, 'AM4 transfer frame carries model+func');
  // The FM3 frame for the same payload is unchanged (byte identity check).
  assert(toHex(buildTransferFrame(FM3, 0x5d, payload)) === 'f0000174115d01027f35f7', 'FM3 transfer frame drifted');

  // AM4's five triads resolve; the 0x60 plan is emitted from the profile.
  const profile = transferProfileOf(AM4);
  assert(profile.triads.length === 5, `AM4 triads ${profile.triads.length}`);
  assert(transferTriadOf(AM4, 'upload-5d').begin === 0x5d, 'AM4 5D triad');
  const plan = buildTriadTransferPlan({
    modelId: AM4,
    family: 'upload-60',
    beginPayload: Uint8Array.from([0x01]),
    chunks: [{ payload: Uint8Array.from([0x00, 0x01, 0x00]), elementCount: 1 }],
    declaredElements: 1,
    stagedBytes: 1,
  });
  assert(plan.steps[0].func === 0x60 && plan.steps[2].func === 0x62, 'AM4 60/61/62 plan');
  assert(plan.steps.every((step) => step.frame[4] === AM4), 'every AM4 plan frame carries 0x15');
  assert(plan.transfer.blockSeptets === 480 && plan.transfer.countUnit === 'bytes', 'AM4 P490 transfer parameters');
  // A non-registry model is refused by the transfer gate (no silent integer path).
  expectThrow('buildTransferFrame(0x13)', () => buildTransferFrame(0x13, 0x5d, payload), /unsupported model byte/i);
});

// 5 ── import-graph: nothing under src/gen3/** constructs the AM4 PLANE.
//    `src/gen3/axe-fx-iii/enumOverlay.ts` deliberately shares the AM4 ENUM
//    CATALOGUE (`src/am4/cacheEnums.ts`, provenance 'am4-shared') — catalogue
//    data is not a plane. The prohibition is on the AM4 parameter/preset codec.
cases.push(() => {
  const planeModules = /\/am4\/(?:readFrame|setParam|presetDump|presetBinary|definitionWalk|liveDecode|livePolls|parameterBridge)\.(?:js|ts)['"]/;
  const offenders: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) {
        walk(full);
        continue;
      }
      if (!entry.endsWith('.ts')) continue;
      const text = readFileSync(full, 'utf8');
      if (planeModules.test(text)) offenders.push(full);
    }
  };
  walk(SRC_GEN3);
  assert(offenders.length === 0, `src/gen3 constructs the AM4 plane: ${offenders.join(', ')}`);

  // The shared fn-1 container layer must not touch src/am4 at all.
  const commonDir = join(SRC_GEN3, 'common');
  const commonOffenders = readdirSync(commonDir)
    .filter((entry) => entry.endsWith('.ts'))
    .filter((entry) => /from\s+['"][^'"]*\/am4\//.test(readFileSync(join(commonDir, entry), 'utf8')));
  assert(commonOffenders.length === 0, `src/gen3/common imports src/am4: ${commonOffenders.join(', ')}`);
});

export const PLANE_GATE_CASE_COUNT = cases.length;

export function runPlaneGateTests(): void {
  cases.forEach((run, i) => {
    try {
      run();
    } catch (err) {
      throw new Error(`gen3/common plane gate case ${i + 1}/${cases.length} failed: ${(err as Error).message}`);
    }
  });
}
