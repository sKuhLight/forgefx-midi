/**
 * PACKAGE 13 — top-level SYSTEM reads: `func 0x47` identity, and the explicit
 * gate for `func 0x0F` (looper status read).
 *
 * Every 0x47 byte below is pinned against the catalogue's `func:0x47` entry:
 * a bodyless 8-byte request and the fixed 16-byte reply
 * `50 02 00 10 00 04 10 00`. The suite also pins the evidence discipline: the
 * payload field split stays `unknown`, the three numeric readings stay
 * hypotheses, the builder refuses every non-FM3 model, and no looper read codec
 * is exported from the common layer.
 */
import { fractalChecksum } from '../../../src/shared/checksum.js';
import * as common from '../../../src/gen3/common/index.js';
import {
  FUNC_IDENTITY,
  FUNC_LOOPER,
  GEN3_GATED_READS,
  GEN3_IDENTITY_FM3_PAYLOAD,
  GEN3_IDENTITY_PAYLOAD_BYTES,
  GEN3_IDENTITY_REPLY_BYTES,
  GEN3_IDENTITY_REQUEST_BYTES,
  GEN3_READ_DEVICE_EXECUTION,
  GEN3_READ_DIRECTION,
  GEN3_SYSTEM_READ_CONTRACTS,
  buildIdentityRequest,
  gen3GatedRead,
  gen3SystemReadContract,
  isGen3ReadGated,
  isIdentityReply,
  parseIdentityAck,
  parseIdentityAcknowledgement,
  parseIdentityReply,
} from '../../../src/gen3/common/systemReads.js';

const III = 0x10;
const FM3 = 0x11;
const FM9 = 0x12;
const VP4 = 0x14;
const AM4 = 0x15;

function assert(cond: boolean, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}

const toHex = (b: ArrayLike<number>): string =>
  Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
const pin = (actual: ArrayLike<number>, expected: string, name: string): void => {
  const a = toHex(actual);
  if (a !== expected) throw new Error(`${name}: ${a} != pinned ${expected}`);
};

function expectThrow(name: string, fn: () => unknown): void {
  try {
    fn();
  } catch {
    return;
  }
  throw new Error(`${name} did not throw`);
}

/** One top-level frame: F0 00 01 74 <model> <func> <payload> <cs> F7. */
function topLevelFrame(model: number, func: number, payload: readonly number[]): number[] {
  const body = [0xf0, 0x00, 0x01, 0x74, model, func, ...payload];
  return [...body, fractalChecksum(body), 0xf7];
}

/** One 10-byte `0x64` frame echoing `func` with `code`. */
function ackFrame(func: number, code: number, model = FM3): number[] {
  const body = [0xf0, 0x00, 0x01, 0x74, model, 0x64, func, code];
  return [...body, fractalChecksum(body), 0xf7];
}

const cases: Array<() => void> = [];

// 1. Metadata — a read, FM3-only, catalogue-static, payload split unknown.
cases.push(() => {
  assert(GEN3_READ_DIRECTION === 'read', 'read direction marker changed');
  assert(GEN3_READ_DEVICE_EXECUTION === 'read-only', 'read execution marker changed');
  assert(GEN3_SYSTEM_READ_CONTRACTS.length === 1, `expected 1 system read, got ${GEN3_SYSTEM_READ_CONTRACTS.length}`);
  const contract = GEN3_SYSTEM_READ_CONTRACTS[0]!;
  assert(contract.func === FUNC_IDENTITY && contract.id === 'func:0x47', 'contract is not 0x47');
  assert(contract.direction === 'read', '0x47 direction is not read');
  assert(contract.deviceExecution === 'read-only', '0x47 execution is not read-only');
  assert(contract.evidence === 'fm3-static-catalogue', '0x47 evidence over-claimed');
  assert(contract.payloadFieldSemantics === 'hypothesis', '0x47 payload semantics must stay hypothesis');
  assert(contract.crossDevice === 'blocked', '0x47 cross-device must stay blocked');
  assert(contract.allowedModels.join(',') === `${FM3}`, '0x47 allowed models must be FM3 only');
  assert(
    contract.refusedModels.slice().sort().join(',') === [III, FM9].sort().join(','),
    '0x47 refused models must be III + FM9',
  );
  assert(contract.requestBytes === 8 && contract.replyBytes === 16, '0x47 geometry changed');
  assert(contract.sideEffects.length === 0, '0x47 must have no side effects');
  assert(contract.notes.join(' ').includes('UNKNOWN'), '0x47 notes must keep the field split explicit');
  assert(gen3SystemReadContract(FUNC_IDENTITY) === contract, 'contract lookup failed');
  assert(gen3SystemReadContract(0x0f) === undefined, '0x0F must not have a system read contract');
});

// 2. Request — minimal bodyless frame, pinned; FM3 only.
cases.push(() => {
  const request = buildIdentityRequest(FM3);
  pin(request, 'f0000174114753f7', 'identity request');
  assert(request.length === GEN3_IDENTITY_REQUEST_BYTES, `request is ${request.length} bytes`);
  for (const model of [III, FM9]) {
    expectThrow(`identity request on 0x${model.toString(16)}`, () => buildIdentityRequest(model));
  }
  for (const model of [VP4, AM4, 0x00, 0x7f, 0x80]) {
    expectThrow(`identity request on unregistered model ${model}`, () => buildIdentityRequest(model));
  }
});

// 3. Reply — fixed 16-byte frame, payload constant, field split explicitly unknown.
cases.push(() => {
  const reply = parseIdentityReply(topLevelFrame(FM3, FUNC_IDENTITY, GEN3_IDENTITY_FM3_PAYLOAD));
  assert(reply.length === 16 && GEN3_IDENTITY_REPLY_BYTES === 16, 'reply length');
  assert(reply.model === FM3, 'reply model');
  assert(reply.payload.length === GEN3_IDENTITY_PAYLOAD_BYTES, 'payload byte count');
  assert(reply.payload.join(',') === GEN3_IDENTITY_FM3_PAYLOAD.join(','), 'payload constant');
  assert(reply.matchesFm3Constant, 'FM3 constant not matched');
  assert(reply.fieldSplit === 'unknown', `field split became '${reply.fieldSplit}'`);
  assert(reply.hypotheses.le14Pairs.join(',') === '336,2048,512,16', 'LE14 hypothesis changed');
  assert(reply.hypotheses.be14Pairs.join(',') === '10242,16,4,2048', 'BE14 hypothesis changed');
  assert(reply.hypotheses.bitmask.join(',') === GEN3_IDENTITY_FM3_PAYLOAD.join(','), 'bitmask reading');
  // The catalogue frame is exactly this: 12 constant stores + checksum + F7.
  pin(topLevelFrame(FM3, FUNC_IDENTITY, GEN3_IDENTITY_FM3_PAYLOAD), 'f00001741147500200100004100005f7', 'identity reply');
  assert(isIdentityReply(topLevelFrame(FM3, FUNC_IDENTITY, GEN3_IDENTITY_FM3_PAYLOAD)), 'isIdentityReply rejected a good frame');
});

// 4. A different payload is accepted but reported as NOT the FM3 constant —
//    the catalogue's open question is exactly "constant vs descriptor".
cases.push(() => {
  const other = [0x7f, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00];
  const reply = parseIdentityReply(topLevelFrame(FM3, FUNC_IDENTITY, other));
  assert(!reply.matchesFm3Constant, 'a different payload was claimed as the FM3 constant');
  assert(reply.fieldSplit === 'unknown', 'a different payload must not be named');
  assert(reply.hypotheses.le14Pairs[0] === 0x7f, 'LE14 reading of a different payload');
  assert(isIdentityReply(topLevelFrame(FM3, FUNC_IDENTITY, other)), 'isIdentityReply rejected a valid non-constant payload');
  expectThrow('payload correlation mismatch', () =>
    parseIdentityReply(topLevelFrame(FM3, FUNC_IDENTITY, other), { payload: GEN3_IDENTITY_FM3_PAYLOAD }),
  );
});

// 5. Reply strictness: length, framing, function, checksum, 7-bit, model correlation.
cases.push(() => {
  const good = topLevelFrame(FM3, FUNC_IDENTITY, GEN3_IDENTITY_FM3_PAYLOAD);
  const rejects: Array<[string, number[], { model?: number }?]> = [
    ['truncated', good.slice(0, -1)],
    ['extended', [...good.slice(0, -1), 0x00, 0x00, good.at(-1)!]],
    ['wrong function', topLevelFrame(FM3, 0x46, GEN3_IDENTITY_FM3_PAYLOAD)],
    ['wrong model correlation', good, { model: FM9 }],
    ['manufacturer', (() => { const f = good.slice(); f[2] = 0x02; return f; })()],
    ['missing F7', good.slice(0, -1)],
    ['non-7-bit', (() => { const f = good.slice(); f[6] = 0x90; return f; })()],
    ['bad checksum', (() => {
      const f = good.slice();
      f[f.length - 2] = (f[f.length - 2]! ^ 0x01) & 0x7f;
      return f;
    })()],
  ];
  for (const [name, frame, match] of rejects) {
    expectThrow(`identity reply ${name}`, () => parseIdentityReply(frame, match));
    assert(!isIdentityReply(frame, match), `isIdentityReply accepted a ${name} frame`);
  }
  expectThrow('unregistered reply model', () =>
    parseIdentityReply(topLevelFrame(0x7f, FUNC_IDENTITY, GEN3_IDENTITY_FM3_PAYLOAD)),
  );
});

// 6. Ack channel: 0x64 frames echo 0x47; code 0 accepts, code 5 rejects.
cases.push(() => {
  const ok = parseIdentityAck(ackFrame(FUNC_IDENTITY, 0));
  assert(ok.outcome === 'accepted', `ack outcome ${ok.outcome}`);
  assert(ok.echoedFunction === FUNC_IDENTITY, 'ack echoed function');
  pin(ackFrame(FUNC_IDENTITY, 0), 'f00001741164470037f7', 'identity ack code 0');
  const declined = parseIdentityAck(ackFrame(FUNC_IDENTITY, 5));
  assert(declined.outcome === 'rejected' && declined.code === 5, 'ack code 5 must reject');
  expectThrow('ack echoing func 0x0F', () => parseIdentityAck(ackFrame(FUNC_LOOPER, 0)));
  expectThrow('ack echoing func 0x01', () => parseIdentityAck(ackFrame(0x01, 0)));

  const unionReply = parseIdentityAcknowledgement(topLevelFrame(FM3, FUNC_IDENTITY, GEN3_IDENTITY_FM3_PAYLOAD), { model: FM3 });
  assert(unionReply.channel === 'func-reply' && unionReply.accepted, 'union func reply');
  const unionAck = parseIdentityAcknowledgement(ackFrame(FUNC_IDENTITY, 0));
  assert(unionAck.channel === 'func-0x64' && unionAck.accepted, 'union ack');
  const unionDeclined = parseIdentityAcknowledgement(ackFrame(FUNC_IDENTITY, 5));
  assert(!unionDeclined.accepted, 'union must reject a code-5 ack');
});

// 7. The gate table: 0x0F plus the four residual unsettled func-1 reads.
cases.push(() => {
  assert(GEN3_GATED_READS.length === 5, `expected 5 gated reads, got ${GEN3_GATED_READS.length}`);
  const gate = gen3GatedRead('func:0x0F');
  assert(gate !== undefined, '0x0F is not in the gated read table');
  assert(gate!.func === FUNC_LOOPER && gate!.subOp === null, '0x0F gate identity');
  assert(gate!.catalogueStatus === 'implemented-but-incorrect', `0x0F catalogue status ${gate!.catalogueStatus}`);
  assert(gate!.reason.includes('Hypothesis'), '0x0F reason must name the hypothesis status');
  assert(gate!.reason.includes('device does not send'), '0x0F reason must quote the catalogue gap');
  assert(gate!.openQuestions.length === 3, '0x0F open questions');
  assert(isGen3ReadGated('func:0x0F'), 'isGen3ReadGated(0x0F)');
  assert(!isGen3ReadGated('func:0x47'), '0x47 must not be gated');
  assert(gen3GatedRead('func:0x99') === undefined, 'unknown id got a gate');

  // The four residual func-1 reads stay gated for semantic/evidence reasons.
  for (const [id, subOp] of [
    ['func:0x01/sub:0x1D', 0x1d],
    ['func:0x01/sub:0x25', 0x25],
    ['func:0x01/sub:0x3A', 0x3a],
    ['func:0x01/sub:0x71', 0x71],
  ] as const) {
    const entry = gen3GatedRead(id);
    assert(entry !== undefined, `${id} is not in the gated read table`);
    assert(entry!.func === 0x01 && entry!.subOp === subOp, `${id} gate identity`);
    assert(entry!.reason.length > 0, `${id} has no reason`);
    assert(entry!.openQuestions.length > 0, `${id} has no open question`);
  }
  assert(gen3GatedRead('func:0x01/sub:0x2F') === undefined, '0x2F is a duplicate, not a gate');

  // No looper read builder/parser may appear in the common barrel. (The
  // FUNC_LOOPER constant and the gate table are metadata, not code.)
  const looperCode = Object.keys(common).filter((name) => /^(build|parse|is).*looper/i.test(name));
  assert(
    looperCode.length === 0,
    `the common barrel exports looper read code: ${looperCode.join(', ')}`,
  );
  // 0x47, by contrast, must be exported from the barrel.
  assert(typeof common.buildIdentityRequest === 'function', '0x47 builder missing from the barrel');
  assert(typeof common.parseIdentityReply === 'function', '0x47 parser missing from the barrel');
});

export const GEN3_SYSTEM_READS_CASE_COUNT = cases.length;

export function runGen3SystemReadsTests(): void {
  cases.forEach((run, i) => {
    try {
      run();
    } catch (err) {
      throw new Error(`gen3/common system-reads case ${i + 1}/${cases.length} failed: ${(err as Error).message}`);
    }
  });
}
