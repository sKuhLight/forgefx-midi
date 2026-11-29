/**
 * `0x69..0x6D` BULK-TRANSFER SESSION PEEKS — read-only.
 *
 * Contract source: `gen3-protocol-spec.json` v2.0.0 (from Worker U4's tableB
 * decode `0xC441BE5C..BEA8`). Each op is a 23-byte request with every field
 * except the sub-op ignored, and a 23-byte reply whose 5-septet value word is
 * the session field:
 *
 *   0x69 STATE      u8: 0 idle / 1 active / 2 error / 3 complete
 *   0x6A MODE       u8 (3 for a func-0x5D session, else the begin frame's buf[8])
 *   0x6B TOTAL SIZE u32 (28-bit for 0x5D, 14-bit otherwise)
 *   0x6C CURSOR     u32 (bytes in packed mode, 4-byte words otherwise)
 *   0x6D AUX        u32 (initialised 0)
 *
 * THE CONFORMANCE VECTOR: these handlers never clear the validity word, so a
 * real reply normally carries status 5. The parsers therefore accept {0,2,3,5}
 * and report `statusWordCleared=false`; requiring 0 would reject every reply.
 * Dispatcher code 1 is not a served reply and is rejected.
 *
 * No WRITE half is tested or exported here: the upload families
 * (`0x5D-0x5F`, `0x6A-0x6C` top-level, `0x71-0x73`) are out of scope.
 */
import { fractalChecksum } from '../../../src/shared/checksum.js';
import { encode14 } from '../../../src/shared/septet16.js';
import { pack5Septet32 } from '../../../src/shared/septet32.js';
import { encodeSeptetStream } from '../../../src/shared/septetStream.js';
import * as transferSession from '../../../src/gen3/common/transferSession.js';
import {
  GEN3_TRANSFER_SESSION_CONTRACTS,
  GEN3_TRANSFER_SESSION_READ_ONLY,
  GEN3_TRANSFER_SESSION_STATES,
  GEN3_TRANSFER_SESSION_STATUS_CODES,
  SUB_TRANSFER_SESSION_AUX_READ,
  SUB_TRANSFER_SESSION_CURSOR_READ,
  SUB_TRANSFER_SESSION_MODE_READ,
  SUB_TRANSFER_SESSION_STATE_READ,
  SUB_TRANSFER_SESSION_TOTAL_READ,
  buildTransferSessionAuxRead,
  buildTransferSessionCursorRead,
  buildTransferSessionModeRead,
  buildTransferSessionPeek,
  buildTransferSessionStateRead,
  buildTransferSessionTotalRead,
  gen3TransferSessionContract,
  parseTransferSessionAux,
  parseTransferSessionCursor,
  parseTransferSessionMode,
  parseTransferSessionState,
  parseTransferSessionTotal,
} from '../../../src/gen3/common/transferSession.js';

const III = 0x10;
const FM3 = 0x11;
const FM9 = 0x12;
const VP4 = 0x14;

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(msg);
}

const toHex = (b: ArrayLike<number>): string =>
  Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');

function expectThrow(name: string, fn: () => unknown): void {
  try {
    fn();
  } catch {
    return;
  }
  throw new Error(`${name} did not throw`);
}

/** One 23-byte func-1 reply carrying `value` and no payload. */
function replyFrame(model: number, subOp: number, value: number, status = 5, payload: readonly number[] = []): number[] {
  const body = [
    0xf0, 0x00, 0x01, 0x74, model, 0x01,
    ...encode14(subOp),
    0x00, 0x00,
    0x00, 0x00,
    ...pack5Septet32(value),
    ...encode14(status),
    ...encode14(payload.length),
    ...encodeSeptetStream(payload),
  ];
  return [...body, fractalChecksum(body), 0xf7];
}

const cases: Array<() => void> = [];

// 1. Builders: five bare 23-byte func-1 frames, only the sub-op set.
cases.push(() => {
  const golden: Array<[number, number[], string]> = [
    [SUB_TRANSFER_SESSION_STATE_READ, buildTransferSessionStateRead(FM3), 'f000017411016900000000000000000000000000007cf7'],
    [SUB_TRANSFER_SESSION_MODE_READ, buildTransferSessionModeRead(FM3), 'f000017411016a00000000000000000000000000007ff7'],
    [SUB_TRANSFER_SESSION_TOTAL_READ, buildTransferSessionTotalRead(FM3), 'f000017411016b00000000000000000000000000007ef7'],
    [SUB_TRANSFER_SESSION_CURSOR_READ, buildTransferSessionCursorRead(FM3), 'f000017411016c000000000000000000000000000079f7'],
    [SUB_TRANSFER_SESSION_AUX_READ, buildTransferSessionAuxRead(FM3), 'f000017411016d000000000000000000000000000078f7'],
  ];
  for (const [subOp, frame, want] of golden) {
    assert(frame.length === 23, `0x${subOp.toString(16)} request is ${frame.length} bytes`);
    assert(toHex(frame) === want, `0x${subOp.toString(16)} request ${toHex(frame)} != ${want}`);
    for (let i = 1; i < frame.length - 1; i++) {
      assert(frame[i]! <= 0x7f, `0x${subOp.toString(16)} emitted a non-7-bit byte at ${i}`);
    }
  }
  // Generic builder agrees with the named wrappers and refuses a non-peek sub / foreign model.
  assert(toHex(buildTransferSessionPeek(0x6b, FM3)) === golden[2][2], 'the generic builder disagrees with 0x6B');
  expectThrow('0x6E is not a session peek', () => buildTransferSessionPeek(0x6e, FM3));
  for (const model of [0x15, 0x00, 0x7f]) {
    expectThrow(`model 0x${model.toString(16)}`, () => buildTransferSessionStateRead(model));
  }
  for (const model of [III, FM3, FM9]) {
    assert(buildTransferSessionStateRead(model)[4] === model, `model ${model} was not carried verbatim`);
  }
  // C13: VP4 is its own fn-1 plane, and no VP4 evidence exists for 0x69-0x6D
  // (its transfer triads are 60/6A/71/7D) — the session peeks refuse it.
  expectThrow('session peek on VP4', () => buildTransferSessionStateRead(VP4));
});

// 2. Field decoding: state ordinals, mode, total, cursor, aux.
cases.push(() => {
  const stateNames = ['idle', 'active', 'error', 'complete'];
  for (let state = 0; state < stateNames.length; state++) {
    const read = parseTransferSessionState(replyFrame(FM3, SUB_TRANSFER_SESSION_STATE_READ, state), FM3);
    assert(read.stateValue === state, `state value ${read.stateValue}`);
    assert(read.state === stateNames[state], `state ${state} decoded as ${read.state}`);
    assert(read.subOp === SUB_TRANSFER_SESSION_STATE_READ, `state subOp ${read.subOp}`);
    assert(read.valueU32 === state, `state valueU32 ${read.valueU32}`);
    assert(read.status === 5 && read.statusWordCleared === false, 'the deliberate status-5 convention was lost');
  }
  // An ordinal above the catalogued set stays visible and is NOT invented.
  const unknown = parseTransferSessionState(replyFrame(FM3, SUB_TRANSFER_SESSION_STATE_READ, 4), FM3);
  assert(unknown.stateValue === 4 && unknown.state === null, `an unknown state became ${unknown.state}`);
  assert(GEN3_TRANSFER_SESSION_STATES.length === 4, 'the catalogued state count changed');

  assert(parseTransferSessionMode(replyFrame(FM3, SUB_TRANSFER_SESSION_MODE_READ, 3), FM3).mode === 3, '0x6A mode');
  assert(parseTransferSessionMode(replyFrame(FM3, SUB_TRANSFER_SESSION_MODE_READ, 0xff), FM3).mode === 0xff, '0x6A mode byte');

  const total = parseTransferSessionTotal(replyFrame(FM3, SUB_TRANSFER_SESSION_TOTAL_READ, 0x0fffffff), FM3);
  assert(total.totalSize === 0x0fffffff, `0x6B total ${total.totalSize}`);
  const cursor = parseTransferSessionCursor(replyFrame(FM3, SUB_TRANSFER_SESSION_CURSOR_READ, 123456), FM3);
  assert(cursor.cursor === 123456, `0x6C cursor ${cursor.cursor}`);
  const aux = parseTransferSessionAux(replyFrame(FM3, SUB_TRANSFER_SESSION_AUX_READ, 0xffffffff), FM3);
  assert(aux.aux === 0xffffffff, `0x6D aux ${aux.aux}`);

  // The reply model is carried, and a foreign-model reply is rejected when pinned.
  assert(parseTransferSessionAux(replyFrame(FM9, SUB_TRANSFER_SESSION_AUX_READ, 1), FM9).model === FM9, 'model lost');
  expectThrow('a reply from another model', () =>
    parseTransferSessionAux(replyFrame(FM9, SUB_TRANSFER_SESSION_AUX_READ, 1), FM3),
  );
});

// 3. Status discipline — the conformance vector: non-zero status is NORMAL here.
cases.push(() => {
  for (const status of GEN3_TRANSFER_SESSION_STATUS_CODES) {
    const read = parseTransferSessionState(replyFrame(FM3, SUB_TRANSFER_SESSION_STATE_READ, 1, status), FM3);
    assert(read.status === status, `status ${status} was not carried`);
    assert(read.statusWordCleared === (status === 0), `statusWordCleared wrong for ${status}`);
    assert(read.state === 'active', `the value was lost at status ${status}`);
  }
  assert(GEN3_TRANSFER_SESSION_STATUS_CODES.includes(5), 'status 5 is not accepted');
  // Dispatcher code 1 is not a served reply for this family.
  expectThrow('validity 1', () => parseTransferSessionMode(replyFrame(FM3, SUB_TRANSFER_SESSION_MODE_READ, 0, 1)));
  expectThrow('validity 4', () => parseTransferSessionMode(replyFrame(FM3, SUB_TRANSFER_SESSION_MODE_READ, 0, 4)));

  // A cleared status is legal and reported as such.
  const cleared = parseTransferSessionState(replyFrame(FM3, SUB_TRANSFER_SESSION_STATE_READ, 3, 0), FM3);
  assert(cleared.status === 0 && cleared.statusWordCleared === true && cleared.state === 'complete', 'cleared status');
});

// 4. Strictness: wrong sub, a payload, u8 overflow, truncation.
cases.push(() => {
  expectThrow('0x69 parsed as 0x6A', () =>
    parseTransferSessionMode(replyFrame(FM3, SUB_TRANSFER_SESSION_STATE_READ, 0)),
  );
  expectThrow('a payload on 0x69', () =>
    parseTransferSessionState(replyFrame(FM3, SUB_TRANSFER_SESSION_STATE_READ, 0, 5, [0x41])),
  );
  expectThrow('0x6A value above u8', () =>
    parseTransferSessionMode(replyFrame(FM3, SUB_TRANSFER_SESSION_MODE_READ, 0x100)),
  );
  expectThrow('0x69 value above u8', () =>
    parseTransferSessionState(replyFrame(FM3, SUB_TRANSFER_SESSION_STATE_READ, 0x100)),
  );
  const truncated = replyFrame(FM3, SUB_TRANSFER_SESSION_AUX_READ, 1).slice(0, -2);
  expectThrow('a truncated 0x6D frame', () => parseTransferSessionAux(truncated));
});

// 5. Contract table: five READ ops, FM3 evidence only, no write surface.
cases.push(() => {
  assert(GEN3_TRANSFER_SESSION_CONTRACTS.length === 5, `contract table has ${GEN3_TRANSFER_SESSION_CONTRACTS.length} rows`);
  const subs = GEN3_TRANSFER_SESSION_CONTRACTS.map((c) => c.subOp).sort((a, b) => a - b);
  assert(subs.join(',') === '105,106,107,108,109', `contract subs ${subs.join(',')}`);
  for (const contract of GEN3_TRANSFER_SESSION_CONTRACTS) {
    assert(contract.requestBytes === 23 && contract.replyBytes === 23 && contract.payloadBytes === 0, `${contract.id} geometry`);
    assert(contract.evidence === 'fm3-static-firmware', `${contract.id} evidence class`);
    assert(contract.validatedModels.length === 1 && contract.validatedModels[0] === FM3, `${contract.id} claims another model`);
    assert(contract.unresolved.length > 0, `${contract.id} hides its unknowns`);
    assert(gen3TransferSessionContract(contract.subOp) === contract, `${contract.id} lookup`);
  }
  assert(gen3TransferSessionContract(0x6e) === undefined, '0x6E must not be a transfer-session read');
  assert(GEN3_TRANSFER_SESSION_READ_ONLY === true, 'the read-only marker was lost');

  // No write verb may appear in this module's exported surface.
  const exported = Object.keys(transferSession);
  for (const name of exported) {
    assert(
      !/(?:^|_)(?:set|write|begin|chunk|commit|abort|upload|send)/i.test(name.replace(/^SUB_TRANSFER_SESSION_/, '')),
      `the transfer-session module exports a write-like symbol: ${name}`,
    );
  }
  const built = exported.filter((name) => /^build/.test(name));
  assert(built.length === 6, `expected 6 read builders (5 named + generic), found ${built.length}: ${built.join(', ')}`);
  assert(built.every((name) => /Read$|Peek$/.test(name)), `a builder is not a read: ${built.join(', ')}`);
});

export const GEN3_TRANSFER_SESSION_CASE_COUNT = cases.length;

export function runGen3TransferSessionTests(): void {
  cases.forEach((run, i) => {
    try {
      run();
    } catch (err) {
      throw new Error(`gen3/common transfer-session case ${i + 1}/${cases.length} failed: ${(err as Error).message}`);
    }
  });
}
