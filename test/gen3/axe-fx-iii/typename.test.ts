/**
 * Gen-3 ENUM LABEL AT ORDINAL (fn=0x01 sub=0x1F) + the `displayName` field on
 * `parseGen3SetValueEcho`.
 *
 * The catalogue defines sub 0x1F as ONE ENUM LABEL AT ORDINAL SS
 * (`func:0x01/sub:0x1F`): the ordinal rides the 5-septet `value` field and the
 * reply payload is the label string. This suite pins that contract. The old
 * "GET CURRENT TYPE NAME" reading was a misnomer (audit D-11) — its builder
 * always sent ordinal 0 — and is kept only as a deprecated, byte-compatible
 * alias.
 *
 * Request goldens are hand-computed byte literals (checksum = 7-bit XOR over
 * F0..last-payload). The displayName parse cases reuse the real-hardware FM9
 * GET captures already goldened in `setparam.test.ts` (model 0x12); those were
 * `09 00` GET replies, not `1F 00` — recorded here so nobody re-attributes them
 * to the enum-label op.
 */
import {
  buildRequestEnumLabel,
  SUB_ACTION_ENUM_LABEL,
  buildRequestCurrentTypeName,
  SUB_ACTION_GET_TYPE_NAME,
  parseEnumLabelResponse,
  parseGen3SetValueEcho,
  parseGetParameterResponse,
  buildSetParameter,
  createModernFractalCodec,
} from '../../../src/gen3/axe-fx-iii/index.js';
import { buildFunc1Request } from '../../../src/gen3/common/container.js';

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(msg);
}
function hexStr(bytes: readonly number[]): string {
  return bytes.map((b) => b.toString(16).padStart(2, '0')).join(' ');
}
function parseHex(s: string): number[] {
  return s.trim().split(/\s+/).map((h) => parseInt(h, 16));
}
function assertBytes(got: readonly number[], want: readonly number[], label: string): void {
  assert(
    got.length === want.length && got.every((b, i) => b === want[i]),
    `${label}\n  got:  [${hexStr(got)}]\n  want: [${hexStr(want)}]`,
  );
}

const III = 0x10;
const FM9 = 0x12;

const cases: Array<() => void> = [];

// Case 1: exact 23-byte request frame at ordinal 0, model III (0x10), effectId 110, paramId 0.
cases.push(() => {
  const got = buildRequestEnumLabel(110, 0, 0, III);
  const want = parseHex('f0 00 01 74 10 01 1f 00 6e 00 00 00 00 00 00 00 00 00 00 00 00 65 f7');
  assertBytes(got, want, 'buildRequestEnumLabel III eid=110 pid=0 ordinal=0');
  assert(got.length === 23, `enum-label request must be 23 bytes, got ${got.length}`);
  assert(got[6] === SUB_ACTION_ENUM_LABEL, 'sub-action byte must be 0x1F at pos 6');
  assert(got[7] === 0x00, 'sub-action high byte must be 0x00 at pos 7');
});

// Case 2: SUB_ACTION_ENUM_LABEL const, and the deprecated alias is the same op.
cases.push(() => {
  assert(SUB_ACTION_ENUM_LABEL === 0x1f, `SUB_ACTION_ENUM_LABEL must be 0x1f, got 0x${SUB_ACTION_ENUM_LABEL.toString(16)}`);
  assert(SUB_ACTION_GET_TYPE_NAME === SUB_ACTION_ENUM_LABEL, 'the deprecated GET_TYPE_NAME alias must be the same 0x1F sub-op');
});

// Case 3: model-byte propagation — FM9 frame differs only at byte 4 + checksum.
cases.push(() => {
  const iii = buildRequestEnumLabel(110, 0, 0, III);
  const fm9 = buildRequestEnumLabel(110, 0, 0, FM9);
  const wantFm9 = parseHex('f0 00 01 74 12 01 1f 00 6e 00 00 00 00 00 00 00 00 00 00 00 00 67 f7');
  assertBytes(fm9, wantFm9, 'buildRequestEnumLabel FM9 eid=110 pid=0 ordinal=0');
  for (let i = 0; i < fm9.length; i++) {
    if (i === 4 || i === 21) continue;
    assert(fm9[i] === iii[i], `FM9 vs III byte[${i}] must match outside model+checksum`);
  }
});

// Case 4: septet-LE effectId + paramId fields (nonzero, both spilling a high septet).
cases.push(() => {
  const eid = 200; // 0xc8 -> lo 0x48, hi 0x01
  const pid = 130; // 0x82 -> lo 0x02, hi 0x01
  const got = buildRequestEnumLabel(eid, pid, 0, III);
  assert(got[8] === (eid & 0x7f) && got[9] === ((eid >> 7) & 0x7f), 'effectId septet-LE at bytes 8-9');
  assert(got[10] === (pid & 0x7f) && got[11] === ((pid >> 7) & 0x7f), 'paramId septet-LE at bytes 10-11');
});

// Case 5: THE ORDINAL RIDES THE 5-SEPTET VALUE FIELD (the defect D-11 fix).
// Ordinal 3 -> 5 LSB-first septets [03,00,00,00,00]; ordinal 300 (0x12C)
// spreads across two septets. The old "type name" builder could only emit 0.
cases.push(() => {
  const d3 = buildRequestEnumLabel(66, 6, 3, 0x11);
  assert(d3[12] === 0x03, `ordinal 3 must be the first value septet, got 0x${d3[12].toString(16)}`);
  for (let i = 13; i <= 16; i++) assert(d3[i] === 0, `ordinal 3 value septet[${i}] must be 0`);
  const d300 = buildRequestEnumLabel(66, 6, 300, 0x11);
  assert(d300[12] === (300 & 0x7f) && d300[13] === ((300 >> 7) & 0x7f), 'ordinal 300 must be septet-LE in the value field');
  const legacy = buildRequestCurrentTypeName(66, 6, 0x11);
  assertBytes(legacy, buildRequestEnumLabel(66, 6, 0, 0x11), 'deprecated alias must equal ordinal 0 (byte-compatible)');
});

// Case 6: PARSE THE REPLY AS THE ENUM LABEL AT THE ORDINAL.
// The func-1 request and reply bodies share one layout; a request with
// tail=0 (status 0) and payload=label IS the byte shape of a status-0 reply.
cases.push(() => {
  const label = 'Medium Spring';
  const bytes = Array.from(label, (c) => c.charCodeAt(0));
  const reply = buildFunc1Request({
    model: 0x11,
    subOp: SUB_ACTION_ENUM_LABEL,
    effectId: 66,
    paramId: 6,
    value: 3, // the ordinal echo
    payload: [...bytes, 0x00, 0x00], // fixed-width NUL padding
  });
  const parsed = parseEnumLabelResponse(reply, 0x11);
  assert(parsed.subOp === SUB_ACTION_ENUM_LABEL, `sub-op ${parsed.subOp} !== 0x1F`);
  assert(parsed.effectId === 66 && parsed.paramId === 6, 'eid/pid echo must decode');
  assert(parsed.ordinal === 3, `echoed ordinal ${parsed.ordinal} !== 3`);
  assert(parsed.status === 0, `status ${parsed.status} !== 0`);
  assert(parsed.label === label, `label ${JSON.stringify(parsed.label)} !== ${JSON.stringify(label)}`);
  // The model-bound codec exposes the same parser (no default model guess).
  const bound = createModernFractalCodec(0x11).parseEnumLabelResponse(reply);
  assert(bound.label === label && bound.ordinal === 3, 'codec.parseEnumLabelResponse must bound the model byte');

  // A frame for a different sub-op is not an enum-label reply.
  const notLabel = buildFunc1Request({ model: 0x11, subOp: 0x09, effectId: 66, paramId: 6, value: 3 });
  let rejected = false;
  try {
    parseEnumLabelResponse(notLabel, 0x11);
  } catch {
    rejected = true;
  }
  assert(rejected, 'parseEnumLabelResponse must reject a non-0x1F frame');
  // A foreign model byte is rejected too.
  let modelRejected = false;
  try {
    parseEnumLabelResponse(reply, 0x12);
  } catch {
    modelRejected = true;
  }
  assert(modelRejected, 'parseEnumLabelResponse must reject a foreign model byte');
});

// Case 7: parseGen3SetValueEcho surfaces `displayName` for a discrete type/model
// GET reply. Real-hardware FM9 GET captures (model 0x12) — the same frames
// goldened in setparam.test.ts. displayName must equal the frame's own display
// string and the numeric value field decodes to 0.0 (float value is the wrong
// thing to read for a type selector — the NAME is the answer).
// NOTE: these are `09 00` GET replies, NOT sub 0x1F enum-label replies.
cases.push(() => {
  const GET_AMP = [0xf0,0x00,0x01,0x74,0x12,0x01,0x09,0x00,0x3a,0x00,0x05,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x20,0x00,0x22,0x53,0x48,0x74,0x0a,0x1d,0x0a,0x44,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x14,0xf7];
  const GET_DLY = [0xf0,0x00,0x01,0x74,0x12,0x01,0x09,0x00,0x46,0x00,0x11,0x00,0x00,0x00,0x00,0x78,0x03,0x00,0x00,0x20,0x00,0x18,0x0b,0x46,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x46,0xf7];
  for (const [label, frame, eff, pid] of [
    ['GET_AMP', GET_AMP, 58, 5],
    ['GET_DLY', GET_DLY, 70, 17],
  ] as const) {
    const echo = parseGen3SetValueEcho(frame);
    const ref = parseGetParameterResponse(frame, 0x12).displayString;
    assert(echo.effectId === eff, `${label}: effectId ${echo.effectId} !== ${eff}`);
    assert(echo.paramId === pid, `${label}: paramId ${echo.paramId} !== ${pid}`);
    assert(echo.displayName === ref, `${label}: displayName ${JSON.stringify(echo.displayName)} !== ${JSON.stringify(ref)}`);
    assert(typeof echo.displayName === 'string' && echo.displayName.length > 0, `${label}: displayName must be non-empty`);
    assert(/^[\x20-\x7e]+$/.test(echo.displayName!), `${label}: displayName must be printable`);
  }
});

// Case 8: a plain 23-byte SET-echo carries NO display string — displayName undefined.
cases.push(() => {
  const setEcho = buildSetParameter(66, 0, 100, 0x10);
  const echo = parseGen3SetValueEcho(setEcho);
  assert(echo.displayName === undefined, `SET-echo must not surface a displayName, got ${JSON.stringify(echo.displayName)}`);
  assert(echo.effectId === 66 && echo.paramId === 0, 'SET-echo effectId/paramId still decode');
});

export const GEN3_TYPENAME_CASE_COUNT = cases.length;

export function runGen3TypeNameTests(): void {
  cases.forEach((run, i) => {
    try {
      run();
    } catch (err) {
      throw new Error(`gen-3 enum-label case ${i + 1}/${cases.length} failed: ${(err as Error).message}`);
    }
  });
}
