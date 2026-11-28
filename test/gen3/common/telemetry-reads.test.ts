/**
 * HW-validated gen-3 telemetry read codecs (0x20 / 0x21 / 0x4C / 0x4D / 0x9B / 0x79)
 * against GOLDEN captures from the campaign receipts.
 *
 * Evidence per case (see `gen3-protocol/spec/gen3-protocol-spec.json` v2.0.0
 * operation entries and `fas-re/sysex-evaluation/worker-t-direct/results/`):
 *   0x20 / 0x21  direct-b-20261128-125608.json (Amp 1 eid 58),
 *                direct-b-20261128-125624.json (Cab 1 eid 62, stereo L != R),
 *                GRID-LR-TEST-20261128-125624.md §4 (per-block L/R table)
 *   0x4C         connector-meters-4c-20261128-125556.json (IN2 L/R, OUT2 L/R)
 *   0x4D         DIRECT-VALIDATION-20261128.md §3.3 (payload [903,1006,1021,1022])
 *   0x9B         DIRECT-VALIDATION-20261128.md §3.1 (wire 1B 01, value 0)
 *   0x79         DIRECT-VALIDATION-20261128.md §3.2 (idx 2 -> flag byte 1)
 */
import { fractalChecksum } from '../../../src/shared/checksum.js';
import {
  CONTROL_INPUT_FULL_SCALE,
  GEN3_CONNECTOR_METER_INDICES,
  GEN3_GATED_SUBOPS,
  GEN3_TELEMETRY_OPS,
  SUB_CPU_MUTE_WIRE_SEPTETS,
  buildBlockInstanceFlagPoll,
  buildConnectorMeterPoll,
  buildControlInputPoll,
  buildCpuMutePoll,
  buildGridInputLevelPoll,
  buildGridOutputLevelPoll,
  connectorMeterBar,
  connectorMeterDb,
  gen3TelemetryOp,
  isGen3SubOpGated,
  gen3TelemetryProfile,
  isBlockInstanceFlagResponse,
  isConnectorMeterResponse,
  isControlInputResponse,
  isCpuMuteResponse,
  isGen3TelemetryVerified,
  isGridLevelResponse,
  parseBlockInstanceFlag,
  parseConnectorMeter,
  parseControlInputSamples,
  parseCpuMute,
  parseGridLevels,
} from '../../../src/gen3/common/telemetry.js';

function fail(msg: string): never {
  throw new Error(`[gen3/common telemetry] ${msg}`);
}

const toHex = (b: ArrayLike<number>): string => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
const parseHex = (h: string): number[] => (h.match(/../g) ?? []).map((x) => parseInt(x, 16));

function near(actual: number, expected: number, eps: number, what: string): void {
  if (!(Math.abs(actual - expected) <= eps)) fail(`${what}: ${actual} != ${expected} (±${eps})`);
}

function expectThrow(name: string, fn: () => unknown): void {
  try {
    fn();
  } catch {
    return;
  }
  fail(`${name} did not throw`);
}

const FM3 = 0x11;
const F32 = (bits: number): number => {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, bits, true);
  return new DataView(b.buffer).getFloat32(0, true);
};

// ── golden frames ──────────────────────────────────────────────────────
const AMP58_IN_REQUEST = 'f0000174110120003a0000000000000000000000000ff7';
const AMP58_IN_REPLY = 'f0000174110120003a000000000000000000000800472e7533743a772b1f0025f7';
const AMP58_OUT_REQUEST = 'f0000174110121003a0000000000000000000000000ef7';
const AMP58_OUT_REPLY = 'f0000174110121003a000000000000000000000800627f15237617792a1f0000f7';
const CAB62_IN_REQUEST = 'f0000174110120003e0000000000000000000000000bf7';
const CAB62_IN_REPLY = 'f0000174110120003e000000000000000000000800263d3163711025091f0018f7';
const CAB62_OUT_REPLY = 'f0000174110121003e0000000000000000000008002459523373360b241f006bf7';
const IN2L_REQUEST = 'f000017411014c00000002000000000000000000005bf7';
const IN2L_REPLY = 'f000017411014c00000002001962296d030000000067f7';
const IN2R_REPLY = 'f000017411014c00000003005957205a03000000002df7';
const OUT2L_REPLY = 'f000017411014c00000006000000327403000000001af7';
const OUT2R_REPLY = 'f000017411014c00000007005f043076030000000040f7';
const CONTROL_INPUT_REQUEST = 'f000017411014d002a00100000000000000000000062f7';
const CONTROL_INPUT_REPLY = 'f000017411014d002a00100002010000000000080043407d601f74077e014024f7';
const CPU_MUTE_REQUEST = 'f000017411011b012a00100000000000000000000035f7';
const CPU_MUTE_REPLY = 'f000017411011b012a00100000000000000000000035f7';
const FLAG_IDX2_REQUEST = 'f0000174110179002a00100002000000000000000054f7';
const FLAG_IDX2_REPLY = 'f0000174110179002a00100001000000000000000057f7';
const FLAG_IDX1_REPLY = 'f0000174110179002a00100000000000000000000056f7';

export const GEN3_TELEMETRY_READS_CASE_COUNT = 18;

export function runGen3TelemetryReadsTests(): void {
  // ── 1. request builders reproduce the hardware requests byte-for-byte ──
  const builderGolden: Array<[string, number[], string]> = [
    ['0x20 eid 58', buildGridInputLevelPoll(58, FM3), AMP58_IN_REQUEST],
    ['0x21 eid 58', buildGridOutputLevelPoll(58, FM3), AMP58_OUT_REQUEST],
    ['0x20 eid 62', buildGridInputLevelPoll(62, FM3), CAB62_IN_REQUEST],
    ['0x4C idx 0x02', buildConnectorMeterPoll(0x02, FM3), IN2L_REQUEST],
    // field-2/3 padding the capture runner sent; the recipient ignores both
    ['0x4D', buildControlInputPoll(FM3, { effectId: 0x2a, paramId: 0x10 }), CONTROL_INPUT_REQUEST],
    ['0x9B', buildCpuMutePoll(FM3, { effectId: 0x2a, paramId: 0x10 }), CPU_MUTE_REQUEST],
    ['0x79 idx 2', buildBlockInstanceFlagPoll(2, FM3, { effectId: 0x2a, paramId: 0x10 }), FLAG_IDX2_REQUEST],
  ];
  for (const [name, built, golden] of builderGolden) {
    if (toHex(built) !== golden) fail(`${name} request ${toHex(built)} != capture ${golden}`);
  }

  // ── 2. 0x9B carries the two-septet sub-op 1B 01 and nothing >= 0x80 ──
  if (SUB_CPU_MUTE_WIRE_SEPTETS[0] !== 0x1b || SUB_CPU_MUTE_WIRE_SEPTETS[1] !== 0x01) {
    fail('SUB_CPU_MUTE_WIRE_SEPTETS is not 1B 01');
  }
  const muteFrame = buildCpuMutePoll(FM3);
  if (muteFrame[6] !== 0x1b || muteFrame[7] !== 0x01) fail(`0x9B sub-op is ${muteFrame[6]} ${muteFrame[7]}, not 1B 01`);
  for (const [name, frame] of [
    ['0x20', buildGridInputLevelPoll(58, FM3)],
    ['0x21', buildGridOutputLevelPoll(58, FM3)],
    ['0x4C', buildConnectorMeterPoll(0x02, FM3)],
    ['0x4D', buildControlInputPoll(FM3)],
    ['0x9B', muteFrame],
    ['0x79', buildBlockInstanceFlagPoll(2, FM3)],
  ] as const) {
    for (let i = 1; i < frame.length - 1; i++) {
      const byte = frame[i]!;
      if (byte > 0x7f) fail(`${name} builder emitted non-7-bit byte 0x${byte.toString(16)}`);
    }
  }

  // ── 3. 0x20 / 0x21 grid levels: Amp 1 (mono, duplicated halves) ──────
  const ampIn = parseGridLevels(parseHex(AMP58_IN_REPLY), 58);
  if (ampIn.direction !== 'input') fail('0x20 reply direction != input');
  near(ampIn.left, F32(0x3eabbb8e), 1e-12, 'Amp 58 IN L'); // bits 3E AB BB 8E (payload 8e bb ab 3e)
  near(ampIn.right, F32(0x3eabbb8e), 1e-12, 'Amp 58 IN R');
  near(ampIn.leftDb, -9.49, 0.01, 'Amp 58 IN dB'); // GRID-LR §4: Amp 1 IN -9.67/-9.49 across runs
  near(ampIn.rightDb, ampIn.leftDb, 1e-12, 'Amp 58 IN L/R dB delta'); // mono block: structural equality
  const ampOut = parseGridLevels(parseHex(AMP58_OUT_REPLY), 58);
  if (ampOut.direction !== 'output') fail('0x21 reply direction != output');
  near(ampOut.left, F32(0x3eaafcc5), 1e-12, 'Amp 58 OUT L'); // 0x3EAAFCC5
  near(ampOut.leftDb, -9.53, 0.01, 'Amp 58 OUT dB');

  // ── 4. Cab 1: PROOF that the halves are independent L/R ──────────────
  const cabIn = parseGridLevels(parseHex(CAB62_IN_REPLY), 62);
  near(cabIn.left, F32(0x3e8ef54c), 1e-12, 'Cab 62 IN L'); // GRID-LR §4: 3E8EF54C
  near(cabIn.right, F32(0x3e891224), 1e-12, 'Cab 62 IN R'); // 3E891224
  near(cabIn.leftDb, -11.08, 0.01, 'Cab 62 IN L dB');
  near(cabIn.rightDb, -11.45, 0.01, 'Cab 62 IN R dB');
  if (!(cabIn.left > cabIn.right)) fail('Cab 62 IN L/R collapsed into one value — per-channel decode lost');
  const cabOut = parseGridLevels(parseHex(CAB62_OUT_REPLY), 62);
  near(cabOut.leftDb, -10.82, 0.01, 'Cab 62 OUT L dB');
  near(cabOut.rightDb, -9.86, 0.01, 'Cab 62 OUT R dB');
  if (!(cabOut.right > cabOut.left)) fail('Cab 62 OUT L/R collapsed into one value');

  // correlation + strictness
  expectThrow('parseGridLevels wrong effectId', () => parseGridLevels(parseHex(AMP58_IN_REPLY), 62));
  expectThrow('parseGridLevels on a 0x4C reply', () => parseGridLevels(parseHex(IN2L_REPLY)));

  // ── 5. 0x4C connector meters: IN2 L/R and OUT2 L/R ───────────────────
  const inL = parseConnectorMeter(parseHex(IN2L_REPLY), 0x02);
  if (inL.index !== 0x02) fail(`0x4C IN2L index echo ${inL.index} != 2`);
  if (inL.name !== 'ANALOG IN 2L') fail(`0x4C index 2 name ${inL.name}`);
  near(inL.linear, F32(0x3daa7119), 1e-12, 'IN2 L linear'); // 0.083224
  near(inL.db, -21.595, 0.001, 'IN2 L dB'); // GRID-LR §2 table
  near(inL.bar, 0.7301, 0.001, 'IN2 L bar');
  if (inL.atFloor) fail('IN2 L reported at the -80 dB floor');
  const inR = parseConnectorMeter(parseHex(IN2R_REPLY));
  near(inR.db, -50.302, 0.001, 'IN2 R dB'); // 28.7 dB below L — the stereo confirmation
  const out2L = parseConnectorMeter(parseHex(OUT2L_REPLY), 0x06);
  near(out2L.linear, F32(0x3e8c8000), 1e-12, 'OUT2 L linear'); // 0.274414
  near(out2L.db, -11.232, 0.001, 'OUT2 L dB');
  const out2R = parseConnectorMeter(parseHex(OUT2R_REPLY), 0x07);
  near(out2R.db, -7.992, 0.001, 'OUT2 R dB');

  // the display map: floor at exactly 0, clamp below 1e-5, ceiling at 1.0
  if (connectorMeterDb(0) !== -80) fail('connectorMeterDb(0) != -80');
  if (connectorMeterDb(1e-9) !== -80) fail('connectorMeterDb(1e-9) != -80');
  if (connectorMeterDb(1) !== 0) fail('connectorMeterDb(1.0) != 0');
  if (connectorMeterDb(1e6) !== 0) fail('connectorMeterDb above 0 dB was not clamped');
  if (connectorMeterBar(-80) !== 0 || connectorMeterBar(0) !== 1) fail('connectorMeterBar endpoints are not 0..1');
  // index bounds: 0x08..0x0F alias, 0x18+ is the firmware overlap quirk — not exposed
  for (const bad of [0x08, 0x0f, 0x18, 0x20, -1]) {
    expectThrow(`buildConnectorMeterPoll(${bad})`, () => buildConnectorMeterPoll(bad, FM3));
  }
  if (GEN3_CONNECTOR_METER_INDICES.length !== 16) fail('connector meter index table is not 16 entries');
  expectThrow('parseConnectorMeter wrong index', () => parseConnectorMeter(parseHex(IN2L_REPLY), 0x03));

  // ── 6. 0x4D control inputs: [903, 1006, 1021, 1022] ──────────────────
  const inputs = parseControlInputSamples(parseHex(CONTROL_INPUT_REPLY));
  const expected = [903, 1006, 1021, 1022];
  for (let i = 0; i < expected.length; i++) {
    if (inputs.samples[i] !== expected[i]) fail(`0x4D sample[${i}] = ${inputs.samples[i]} != ${expected[i]}`);
  }
  near(inputs.normalized[0]!, expected[0]! / CONTROL_INPUT_FULL_SCALE, 1e-12, '0x4D sample 0 normalized');
  if (inputs.normalized.some((v) => v < 0 || v > 1)) fail('0x4D normalized sample outside 0..1');
  expectThrow('parseControlInputSamples on a 0x20 reply', () => parseControlInputSamples(parseHex(AMP58_IN_REPLY)));

  // ── 7. 0x9B CPU mute: value 0 = not muted, two-septet sub ────────────
  const mute = parseCpuMute(parseHex(CPU_MUTE_REPLY));
  if (mute.muted || mute.rawU32 !== 0) fail(`0x9B reply decoded muted=${mute.muted} raw=${mute.rawU32}`);
  // the exact mis-dispatch a bare 9B byte produces: sub 0x1B (raw parameter GET)
  const misDispatched = parseHex(CPU_MUTE_REPLY);
  misDispatched[6] = 0x1b;
  misDispatched[7] = 0x00;
  misDispatched[misDispatched.length - 2] = fractalChecksum(misDispatched.slice(0, -2));
  expectThrow('parseCpuMute on a bare 0x1B frame (the mis-dispatch)', () => parseCpuMute(misDispatched));

  // ── 8. 0x79 instance flag: idx 2 -> byte 1, idx 1 -> byte 0 ──────────
  const flag2 = parseBlockInstanceFlag(parseHex(FLAG_IDX2_REPLY));
  if (flag2.flagByte !== 1) fail(`0x79 idx 2 flag byte ${flag2.flagByte} != 1`);
  if (flag2.rawU32 !== 1) fail(`0x79 idx 2 raw u32 ${flag2.rawU32} != 1`);
  const flag1 = parseBlockInstanceFlag(parseHex(FLAG_IDX1_REPLY));
  if (flag1.flagByte !== 0) fail(`0x79 idx 1 flag byte ${flag1.flagByte} != 0`);
  expectThrow('buildBlockInstanceFlagPoll(0)', () => buildBlockInstanceFlagPoll(0, FM3));
  expectThrow('buildBlockInstanceFlagPoll(0x100)', () => buildBlockInstanceFlagPoll(0x100, FM3));

  // ── 9. predicates accept exactly the well-formed replies ─────────────
  if (!isGridLevelResponse(parseHex(AMP58_IN_REPLY))) fail('isGridLevelResponse rejected the golden 0x20 reply');
  if (!isGridLevelResponse(parseHex(AMP58_OUT_REPLY))) fail('isGridLevelResponse rejected the golden 0x21 reply');
  if (!isConnectorMeterResponse(parseHex(IN2L_REPLY))) fail('isConnectorMeterResponse rejected the golden 0x4C reply');
  if (!isControlInputResponse(parseHex(CONTROL_INPUT_REPLY))) fail('isControlInputResponse rejected the golden 0x4D reply');
  if (!isCpuMuteResponse(parseHex(CPU_MUTE_REPLY))) fail('isCpuMuteResponse rejected the golden 0x9B reply');
  if (!isBlockInstanceFlagResponse(parseHex(FLAG_IDX2_REPLY))) fail('isBlockInstanceFlagResponse rejected the golden 0x79 reply');
  if (isCpuMuteResponse(parseHex(CPU_MUTE_REPLY).slice(0, -2))) fail('isCpuMuteResponse accepted a truncated frame');
  if (isConnectorMeterResponse(parseHex(AMP58_IN_REPLY))) fail('isConnectorMeterResponse accepted a 0x20 reply');
  if (isGridLevelResponse(parseHex(IN2L_REPLY))) fail('isGridLevelResponse accepted a 0x4C reply');

  // ── 10. device-profile awareness + the gate ─────────────────────────
  const fm3Profile = gen3TelemetryProfile(FM3);
  if (!fm3Profile || fm3Profile.name !== 'FM3') fail('gen3TelemetryProfile(0x11) is not FM3');
  for (const op of GEN3_TELEMETRY_OPS) {
    if (!isGen3TelemetryVerified(FM3, op.subOp)) fail(`${op.id} not marked verified on FM3`);
    if (fm3Profile.validatedSubOps.indexOf(op.subOp) < 0) fail(`${op.id} missing from the FM3 validated set`);
  }
  for (const model of [0x10, 0x12, 0x14]) {
    const profile = gen3TelemetryProfile(model);
    if (!profile) fail(`gen3TelemetryProfile(0x${model.toString(16)}) missing`);
    if (profile.validatedSubOps.length !== 0) {
      fail(`model 0x${model.toString(16)} claims telemetry validation it was never read for (M-27)`);
    }
    if (isGen3TelemetryVerified(model, 0x20)) fail(`0x20 claimed verified on 0x${model.toString(16)}`);
  }
  if (gen3TelemetryProfile(0x15) !== undefined) fail('AM4 (0x15) accepted as a gen-3 telemetry model');
  if (gen3TelemetryProfile(0x00) !== undefined) fail('unregistered model accepted');
  for (const bad of [0x15, 0x00, 0x7f]) {
    expectThrow(`buildGridInputLevelPoll(model 0x${bad.toString(16)})`, () => buildGridInputLevelPoll(58, bad));
    expectThrow(`buildCpuMutePoll(model 0x${bad.toString(16)})`, () => buildCpuMutePoll(bad));
  }

  // ── 11. unresolved ops stay gated: no builder, and the list says why ──
  for (const gated of GEN3_GATED_SUBOPS) {
    if (gen3TelemetryOp(gated.subOp) !== undefined) fail(`${gated.id} is both gated and implemented`);
    if (gated.reason.length === 0) fail(`${gated.id} has no gate reason`);
  }
  const gatedIds = GEN3_GATED_SUBOPS.map((g) => g.id);
  // U2 round 2 resolved C-01: 0x9F is the preset header (one handler, 0x130 payload) and now
  // has its own codec in `gen3/common/presetHeader.ts`, so it must NOT be gated any more.
  if (gatedIds.includes('func:0x01/sub:0x9F')) fail('0x9F is still on the gated list after U2 resolved C-01');
  if (!gatedIds.includes('func:0x01/sub:0xA0')) fail('0xA0 (U-14) is not on the gated list');
  if (isGen3SubOpGated(0x9f)) fail('0x9F is still reported gated');
  if (gen3TelemetryOp(0x9f) !== undefined || gen3TelemetryOp(0xa0) !== undefined) {
    fail('a gated sub-op leaked into GEN3_TELEMETRY_OPS');
  }
}
