/**
 * Gen-3 read/poll frames on the dual-use channels (`readPolls.ts`) — accepted
 * only byte-for-byte: the exact builder output for the model, never a variant,
 * never another model's frame, never another 0x01 sub-action or a SET.
 *
 * Also covers the two point reads that are NOT in the poll predicate's set:
 * `buildBlockDescriptorRead` (sub `01 00`, 87-byte / 56-byte reply per U2) and
 * `buildParamInfoRead` (sub `1A 00`, 60-byte / 32-byte reply), plus the
 * source-branch aliases, against their reply contracts.
 */
import {
  buildGetRawParamValue,
  buildGetParamValue,
  buildGetParamRange,
  buildBlockDescriptorRead,
  buildParamInfoRead,
  isGen3ReadPollFrame,
  SUB_ACTION_GET_RAW_VALUE,
  SUB_ACTION_GET_VALUE,
  SUB_ACTION_GET_RANGE,
  SUB_ACTION_BLOCK_DESCRIPTOR,
  SUB_ACTION_PARAM_INFO,
} from '../../../src/gen3/axe-fx-iii/readPolls.js';
import {
  buildTunerPoll,
  buildCpuPoll,
  buildOutputMeterPoll,
  GEN3_OUTPUT_METERS,
} from '../../../src/gen3/axe-fx-iii/telemetry.js';
import { buildGetTempo, buildGetScene, createModernFractalCodec } from '../../../src/gen3/axe-fx-iii/setParam.js';
import { buildFunc1Request, func1SubOpOf, parseFunc1Reply } from '../../../src/gen3/common/container.js';
import { parseBlockDescriptor } from '../../../src/gen3/common/blockReads.js';
import { encodeSeptetStream } from '../../../src/shared/septetStream.js';
import { fractalChecksum } from '../../../src/shared/checksum.js';

function fail(msg: string): never {
  throw new Error(`[gen3/readPolls] ${msg}`);
}

const hx = (n: number): string => `0x${n.toString(16).padStart(2, '0')}`;
const toHex = (b: readonly number[]): string => b.map((x) => x.toString(16).padStart(2, '0')).join('');

/** `F0 00 01 74 <model> <fn> <data…> cs F7` — the hand-built envelope the FM3 capture script uses. */
function envelope(model: number, fn: number, data: number[]): number[] {
  const body = [0xf0, 0x00, 0x01, 0x74, model, fn, ...data];
  return [...body, fractalChecksum(body), 0xf7];
}

/** A func-1 reply of the catalogue's shape: header + declared raw length + the septet payload. */
function func1Reply(model: number, sub: number, eid: number, pid: number, payload: Uint8Array): number[] {
  const body = [
    0xf0, 0x00, 0x01, 0x74, model, 0x01,
    sub & 0x7f, (sub >> 7) & 0x7f,
    eid & 0x7f, (eid >> 7) & 0x7f,
    pid & 0x7f, (pid >> 7) & 0x7f,
    0, 0, 0, 0, 0, // value (unused by these handlers)
    0, 0, // status: ok
    payload.length & 0x7f, (payload.length >> 7) & 0x7f,
    ...encodeSeptetStream(payload),
  ];
  return [...body, fractalChecksum(body), 0xf7];
}

export const GEN3_READPOLLS_CASE_COUNT = 9;

export function runGen3ReadPollsTests(): void {
  // 1 ── every read/poll builder's output is accepted for its own model.
  //      VP4 is excluded: it is its own fn-1 plane (C13) and has no 0x2E grid.
  for (const m of [0x10, 0x11, 0x12]) {
    const frames: Array<[string, number[]]> = [
      ['buildTunerPoll', buildTunerPoll(m)],
      ['buildCpuPoll', buildCpuPoll(m)],
      ...GEN3_OUTPUT_METERS.map((meter): [string, number[]] => [`buildOutputMeterPoll(${meter.role})`, buildOutputMeterPoll(meter, m)]),
      ['buildGetTempo', buildGetTempo(m)],
      ['buildGetScene', buildGetScene(m)],
      ['buildGetRawParamValue', buildGetRawParamValue(199, 300, m)],
    ];
    for (const [name, f] of frames) {
      if (!isGen3ReadPollFrame(f, m)) fail(`${name}@${hx(m)} rejected`);
      if (!isGen3ReadPollFrame(Uint8Array.from(f), m)) fail(`${name}@${hx(m)} rejected as Uint8Array`);
      // 2 ── …and rejected for any other model byte
      const other = m === 0x11 ? 0x10 : 0x11;
      if (isGen3ReadPollFrame(f, other)) fail(`${name}@${hx(m)} accepted for model ${hx(other)}`);
    }
  }

  // 3 ── the FM3 golden-capture script's raw-probe frames are byte-identical to the builders (tooling keeps working)
  const M = 0x11;
  const script: Array<[string, number[]]> = [
    ['tuner-poll', envelope(M, 0x01, [0x19, 0x00, 0x23, 0x00, 0x02, 0x00, 0, 0, 0, 0, 0, 0, 0, 0, 0])],
    ['cpu-poll', envelope(M, 0x01, [0x2e, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])],
    ['scene', envelope(M, 0x0c, [0x7f])],
    ['tempo', envelope(M, 0x14, [0x7f, 0x7f])],
    ...[[0x2a, 0x10], [0x2a, 0x11], [0x2b, 0x10], [0x2b, 0x11]].map(([a, s]): [string, number[]] =>
      [`meter ${hx(a!)}/${hx(s!)}`, envelope(M, 0x01, [0x19, 0x00, a!, 0x00, s!, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])]),
  ];
  for (const [name, f] of script) if (!isGen3ReadPollFrame(f, M)) fail(`capture-script ${name} frame rejected`);

  // 4 ── raw param-value GET golden: F0 00 01 74 11 01 1B 00 <eid LE 7-bit> <pid LE 7-bit> 00×9 cs F7
  const golden = envelope(M, 0x01, [SUB_ACTION_GET_RAW_VALUE, 0x00, 199 & 0x7f, 199 >> 7, 300 & 0x7f, 300 >> 7, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  if (toHex(buildGetRawParamValue(199, 300, M)) !== toHex(golden)) fail(`raw GET ${toHex(buildGetRawParamValue(199, 300, M))} !== ${toHex(golden)}`);

  // 5 ── variants are rejected: padding, length, checksum, other sub-actions, SETs, the empty-payload tempo frame
  const padded = envelope(M, 0x01, [SUB_ACTION_GET_RAW_VALUE, 0x00, 0x47, 0x01, 0x2c, 0x02, 0, 0, 0, 0, 0, 0, 0, 0, 0x01]);
  const longer = envelope(M, 0x01, [SUB_ACTION_GET_RAW_VALUE, 0x00, 0x47, 0x01, 0x2c, 0x02, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  const badCs = [...golden];
  badCs[badCs.length - 2] = (badCs[badCs.length - 2]! ^ 0x01) & 0x7f;
  const c = createModernFractalCodec(M);
  const rejected: Array<[string, number[]]> = [
    ['raw GET with non-zero padding', padded],
    ['raw GET one byte longer', longer],
    ['raw GET with a bad checksum', badCs],
    ['sub 0x1A range read', envelope(M, 0x01, [0x1a, 0x00, 0x47, 0x01, 0x2c, 0x02, 0, 0, 0, 0, 0, 0, 0, 0, 0])],
    ['buildGetParameter', c.buildGetParameter(58, 1)],
    ['buildSetParameter', c.buildSetParameter(58, 1, 3)],
    ['buildStorePreset', c.buildStorePreset(5)],
    ['buildSetTempo', c.buildSetTempo(120)],
    ['buildSetScene', c.buildSetScene(2)],
    ['buildSetTuner', c.buildSetTuner(true)],
    ['empty-payload tempo frame', envelope(M, 0x14, [])],
  ];
  for (const [name, f] of rejected) if (isGen3ReadPollFrame(f, M)) fail(`${name} accepted`);

  // 6 ── non-frames are rejected
  if (isGen3ReadPollFrame([], M)) fail('empty buffer accepted');
  if (isGen3ReadPollFrame([0xf0, 0x7e, 0x7f, 0x06, 0x01, 0xf7], M)) fail('universal SysEx accepted');

  // 7 ── block-descriptor READ (sub 01 00): 23 bytes, the shared container's exact layout.
  //        F0 00 01 74 <model> 01 01 00 <eid:2×7 LE> <pid:2×7 LE> 00×9 cs F7
  if (SUB_ACTION_BLOCK_DESCRIPTOR !== 0x01 || SUB_ACTION_GET_VALUE !== 0x01) fail('sub 0x01 constant moved');
  const desc = buildBlockDescriptorRead(58, 10, M);
  if (toHex(desc) !== 'f0000174110101003a000a0000000000000000000024f7') fail(`block descriptor ${toHex(desc)}`);
  if (toHex(buildGetParamValue(58, 10, M)) !== toHex(desc)) fail('buildGetParamValue is not the sub 0x01 builder');
  if (toHex(buildFunc1Request({ model: M, subOp: 0x01, effectId: 58, paramId: 10 })) !== toHex(desc)) {
    fail('block descriptor read is not the shared container\'s frame');
  }
  if (func1SubOpOf(desc) !== 0x01) fail('block descriptor sub-op does not decode to 0x01');
  for (let i = 1; i < desc.length - 1; i++) if (desc[i]! > 0x7f) fail(`0x01 request emitted non-7-bit byte ${hx(desc[i]!)}`);
  //        a model byte is part of the frame, never inherited
  for (const m of [0x10, 0x11, 0x12]) {
    const f = buildBlockDescriptorRead(58, 10, m);
    if (f[4] !== m) fail(`block descriptor model byte ${hx(m)} not carried`);
    if (m !== M && toHex(f) === toHex(desc)) fail(`block descriptor frame @${hx(m)} equals the @${hx(M)} frame`);
  }
  // C13: the container-based point reads refuse VP4; the top-level tempo/scene
  // queries still emit (they never used the container), and the poll predicate
  // answers false rather than throwing for the VP4 plane.
  for (const build of [
    () => buildTunerPoll(0x14),
    () => buildCpuPoll(0x14),
    () => buildBlockDescriptorRead(58, 10, 0x14),
    () => buildGetRawParamValue(199, 300, 0x14),
  ]) {
    let threw = false;
    try {
      build();
    } catch {
      threw = true;
    }
    if (!threw) fail('a gen-3 sub-op poll built at model 0x14');
  }
  if (isGen3ReadPollFrame(buildGetTempo(0x14), 0x14)) fail('a VP4 top-level tempo frame must not be a gen-3 poll');
  if (isGen3ReadPollFrame(desc, 0x14)) fail('the poll predicate must answer false for the VP4 plane, not throw');

  // 8 ── value + label READ (sub 1A 00) and the two reply contracts through the container:
  //        sub 0x01 -> 87 bytes / 56-byte payload (U2; the 115/80 reading is superseded);
  //        sub 0x1A -> 60 bytes / 32-byte payload.
  if (SUB_ACTION_PARAM_INFO !== 0x1a || SUB_ACTION_GET_RANGE !== 0x1a) fail('sub 0x1A constant moved');
  const label = buildParamInfoRead(58, 10, M);
  if (toHex(label) !== 'f000017411011a003a000a000000000000000000003ff7') fail(`param info ${toHex(label)}`);
  if (toHex(buildGetParamRange(58, 10, M)) !== toHex(label)) fail('buildGetParamRange is not the sub 0x1A builder');
  if (func1SubOpOf(label) !== 0x1a) fail('param info sub-op does not decode to 0x1A');
  //        the two builders differ ONLY in the sub-op field (bytes 6..7)
  if (toHex(label.slice(0, 6)) !== toHex(desc.slice(0, 6)) || toHex(label.slice(8, -2)) !== toHex(desc.slice(8, -2))) {
    fail('0x01 and 0x1A requests differ outside the sub-op field (and the checksum it feeds)');
  }

  // U2's captured descriptor: blockId, modelId, name[32], shortName[8], class, attrs[7].
  const descriptorPayload = new Uint8Array(56);
  const view = new DataView(descriptorPayload.buffer);
  view.setUint32(0x00, 37, true); // blockId = eid
  view.setUint32(0x04, 0x000a, true); // Input 1
  const long = 'Input 1';
  for (let i = 0; i < long.length; i++) descriptorPayload[0x08 + i] = long.charCodeAt(i);
  const short = 'IN 1';
  for (let i = 0; i < short.length; i++) descriptorPayload[0x28 + i] = short.charCodeAt(i);
  descriptorPayload[0x30] = 0x29; // class ordinal
  descriptorPayload[0x31] = 0x00;
  descriptorPayload[0x32] = 0x00;
  descriptorPayload[0x33] = 0x00;
  descriptorPayload[0x34] = 0x00;
  descriptorPayload[0x35] = 0x04;
  descriptorPayload[0x36] = 0xff;
  descriptorPayload[0x37] = 0x00;

  const descriptorReply = func1Reply(M, 0x01, 58, 10, descriptorPayload);
  if (descriptorReply.length !== 87) fail(`descriptor reply ${descriptorReply.length} bytes != 87`);
  const d = parseFunc1Reply(descriptorReply, { model: M, subOp: 0x01, effectId: 58, paramId: 10, payloadLength: 56 });
  if (d.length !== 87 || d.payloadBytes.length !== 56 || toHex(Array.from(d.payloadBytes)) !== toHex(Array.from(descriptorPayload))) {
    fail('descriptor reply does not parse as 56 payload bytes');
  }
  if (d.status !== 0) fail(`descriptor reply validity ${d.status} != 0`);
  const decoded = parseBlockDescriptor(descriptorReply, M);
  if (decoded.blockId !== 37 || decoded.modelId !== 0x000a) fail('descriptor block/model id');
  if (decoded.name !== 'Input 1' || decoded.shortName !== 'IN 1') fail('descriptor names');
  if (decoded.classOrdinal !== 0x29) fail('descriptor class ordinal');
  if (toHex(decoded.attributes) !== '0000000004ff00') fail(`descriptor attrs ${toHex(decoded.attributes)}`);

  const labelPayload = Uint8Array.from(
    Array.from({ length: 32 }, (_, i) => (i < 13 ? 'DELAY TIME   '.charCodeAt(i) : 0x00)),
  );
  const labelReply = func1Reply(M, 0x1a, 58, 10, labelPayload);
  if (labelReply.length !== 60) fail(`label reply ${labelReply.length} bytes != 60`);
  const l = parseFunc1Reply(labelReply, { model: M, subOp: 0x1a, effectId: 58, paramId: 10, payloadLength: 32 });
  if (l.length !== 60 || l.payloadBytes.length !== 32) fail('label reply does not parse as 32 payload bytes');
  if (String.fromCharCode(...Array.from(l.payloadBytes.slice(0, 12))) !== 'DELAY TIME  ') {
    fail(`label payload ${JSON.stringify(String.fromCharCode(...Array.from(l.payloadBytes)))}`);
  }
  //        the two reply lengths are NOT interchangeable for a sub-op
  let wrongLengthRejected = false;
  try {
    parseFunc1Reply(descriptorReply, { subOp: 0x01, payloadLength: 32 });
  } catch {
    wrongLengthRejected = true;
  }
  if (!wrongLengthRejected) fail('a 56-byte descriptor reply parsed as a 32-byte payload');

  // 9 ── out-of-range input throws; neither read is a poll frame (their replies must be correlated)
  for (const [name, build] of [
    ['buildGetParamValue eid 0x4000', () => buildGetParamValue(0x4000, 0, M)],
    ['buildGetParamValue pid -1', () => buildGetParamValue(0, -1, M)],
    ['buildGetParamValue fractional eid', () => buildGetParamValue(1.5, 0, M)],
    ['buildGetParamValue model 0x80', () => buildGetParamValue(0, 0, 0x80)],
    ['buildGetParamRange pid 0x4000', () => buildGetParamRange(0, 0x4000, M)],
    ['buildParamInfoRead model 0', () => buildParamInfoRead(0, 0, 0)],
  ] as const) {
    let threw = false;
    try {
      build();
    } catch {
      threw = true;
    }
    if (!threw) fail(`${name} did not throw`);
  }
  if (isGen3ReadPollFrame(desc, M)) fail('the block descriptor read is not a poll frame');
  if (isGen3ReadPollFrame(label, M)) fail('the param info read is not a poll frame');
  //        and the predicate still rejects both under every other gen-3 model
  for (const m of [0x10, 0x12, 0x14]) {
    if (isGen3ReadPollFrame(desc, m) || isGen3ReadPollFrame(label, m)) fail(`a point read accepted as a poll @${hx(m)}`);
  }
}
