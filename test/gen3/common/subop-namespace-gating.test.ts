/**
 * 0x9F NAMESPACE / GATE RECONCILIATION — Worker U2 round 2 closed the C-01
 * "dual role" as a single handler on FM3 fw13.00-beta-3:
 *
 *   - `FUN_c441cbe0` (via local case `0xC441BF18`) is the ONLY `0x9F` handler;
 *   - it takes the `value` field as the preset slot (0..0x1FF);
 *   - it always returns `payloadLen = 0x130` (the preset header);
 *   - no branch can return `0x220`, and no handler stores a `0x220`/`0x2B0`
 *     reply length.
 *
 * Therefore the preset-header reading is no longer gated — it is implemented in
 * `src/gen3/common/presetHeader.ts`. This suite pins the reconciliation:
 *   1. 0x9F is gone from `GEN3_GATED_SUBOPS` and reads ungated in every
 *      namespace, while the other deliberate gates remain;
 *   2. the namespace-keyed lookup still works per context;
 *   3. the FM3 cab-bank walk still emits its byte-pinned `1F 01` frame and its
 *      raw-record decoder still round-trips (the walk keeps byte compatibility,
 *      now labelled `'preset-header-on-fm3'` at the profile level);
 *   4. the preset-header codec is exposed, and it is the ONLY preset-header
 *      builder/parser in the shared layer.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as commonBarrel from '../../../src/gen3/common/index.js';
import {
  GEN3_GATED_SUBOPS,
  GEN3_NAMESPACE_CAB_BANK_WALK,
  GEN3_NAMESPACE_GENERIC,
  GEN3_NAMESPACE_PRESET_HEADER,
  GEN3_PRESET_HEADER_CONTRACT,
  GEN3_PRESET_HEADER_PAYLOAD_BYTES,
  GEN3_PRESET_HEADER_REPLY_BYTES,
  buildPresetHeaderRead,
  gen3GatedSubOp,
  gen3TelemetryOp,
  isGen3SubOpGated,
} from '../../../src/gen3/common/index.js';
import { buildCabBankQuery, gen3CabBankReadMeaning, gen3WalkProfile } from '../../../src/cache/gen3WalkModel.js';
import { decodeCabBankRecordReply } from '../../../src/cache/gen3WalkReplies.js';
import { fractalChecksum } from '../../../src/shared/checksum.js';
import { encodeSeptetStream } from '../../../src/shared/septetStream.js';

const III = 0x10;
const FM3 = 0x11;
const FM9 = 0x12;

const SRC_COMMON = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'src', 'gen3', 'common');

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(msg);
}

const toHex = (b: ArrayLike<number>): string =>
  Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');

/** One func 0x01 self-describe reply carrying `raw` under `sub` (same shape the walk decoder expects). */
function cabReply(model: number, sub: number, c: number, raw: Uint8Array): Uint8Array {
  const inner = new Array<number>(15).fill(0);
  inner[0] = sub & 0x7f;
  inner[1] = (sub >> 7) & 0x7f;
  inner[6] = c & 0x7f;
  inner[7] = (c >> 7) & 0x7f;
  inner[13] = raw.length & 0x7f;
  inner[14] = (raw.length >> 7) & 0x7f;
  const frame = [0xf0, 0x00, 0x01, 0x74, model, 0x01, ...inner, ...encodeSeptetStream(raw)];
  return Uint8Array.from([...frame, fractalChecksum(frame), 0xf7]);
}

const cases: Array<() => void> = [];

// 1. U2 resolved C-01: 0x9F is ungated in every namespace, and the preset-header
//    contract is the one that owns the wire geometry.
cases.push(() => {
  const gate = GEN3_GATED_SUBOPS.find((g) => g.subOp === 0x9f);
  assert(gate === undefined, `0x9F is still on GEN3_GATED_SUBOPS: ${gate?.reason}`);
  for (const context of [GEN3_NAMESPACE_GENERIC, GEN3_NAMESPACE_PRESET_HEADER, GEN3_NAMESPACE_CAB_BANK_WALK]) {
    assert(!isGen3SubOpGated(0x9f, context), `0x9F is still gated in ${context}`);
    assert(gen3GatedSubOp(0x9f, context) === undefined, `0x9F lookup returned a gate in ${context}`);
  }
  // The deliberately gated ops are untouched.
  const gatedIds = GEN3_GATED_SUBOPS.map((g) => g.id);
  for (const id of ['func:0x01/sub:0xA0', 'func:0x01/sub:0x16', 'func:0x01/sub:forwarded-generic']) {
    assert(gatedIds.includes(id), `${id} fell off the gated list`);
  }
  // The preset-header contract carries the decoded geometry and the explicit unknowns.
  assert(GEN3_PRESET_HEADER_CONTRACT.subOp === 0x9f, `contract subOp ${GEN3_PRESET_HEADER_CONTRACT.subOp}`);
  assert(GEN3_PRESET_HEADER_CONTRACT.payloadBytes === 0x130, '0x9F payload length changed');
  assert(GEN3_PRESET_HEADER_REPLY_BYTES === 371, `0x9F reply geometry is ${GEN3_PRESET_HEADER_PAYLOAD_BYTES} payload / ${GEN3_PRESET_HEADER_REPLY_BYTES} reply`);
  assert(GEN3_PRESET_HEADER_CONTRACT.unresolved.length === 2, 'the preset header must keep both unknowns explicit');
  assert(
    GEN3_PRESET_HEADER_CONTRACT.unresolved.some((u) => /\+0x08/.test(u)) &&
      GEN3_PRESET_HEADER_CONTRACT.unresolved.some((u) => /decoded tail/.test(u)),
    'the preset-header unknowns no longer name the +0x08 word and the decoded tail',
  );
});

// 2. The gate lookup is still per-context, and every remaining entry is auditable.
cases.push(() => {
  for (const context of [GEN3_NAMESPACE_GENERIC, GEN3_NAMESPACE_PRESET_HEADER, GEN3_NAMESPACE_CAB_BANK_WALK]) {
    assert(isGen3SubOpGated(0xa0, context), `0xA0 is not gated in ${context}`);
  }
  // An op that is not in the list is never gated in any context.
  assert(!isGen3SubOpGated(0x2e), '0x2E is reported gated');
  const seen = new Set<number>();
  for (const entry of GEN3_GATED_SUBOPS) {
    assert(entry.reason.length > 0, `${entry.id} has no gate reason`);
    assert(typeof entry.namespace === 'string' && entry.namespace.length > 0, `${entry.id} has no namespace`);
    assert(!seen.has(entry.subOp), `${entry.id} duplicates sub-op 0x${entry.subOp.toString(16)}`);
    seen.add(entry.subOp);
  }
});

// 3. The FM3 cab-bank walk still works: the 14-bit sub `1F 01`, the pinned frame,
//    and the raw-record decoder all survive the reconciliation. The profile now
//    labels what the device actually answers.
cases.push(() => {
  const fm3 = buildCabBankQuery(FM3, 0);
  const want = 'f000017411011f01000000000000000000000000000bf7';
  assert(toHex(fm3) === want, `FM3 cab-bank query drifted: ${toHex(fm3)}`);
  assert(fm3[6] === 0x1f && fm3[7] === 0x01, '0x9F must travel as the two septets 1F 01');
  assert(fm3[6] !== 0x9f, 'a bare 0x9F byte must never appear on the wire');

  // Same for the other two models' cab-bank subs (0x68 / 0xA4) — the generic
  // walk must not be blocked by the FM3-specific finding.
  assert(toHex(buildCabBankQuery(III, 0)) === 'f000017410016800000000000000000000000000007cf7', 'III cab query');
  assert(toHex(buildCabBankQuery(FM9, 0)) === 'f0000174120124010000000000000000000000000033f7', 'FM9 cab query');

  const record = new Uint8Array(0x220);
  record[0] = 0x41;
  record[0x21f] = 0x5a;
  const decoded = decodeCabBankRecordReply(cabReply(FM3, gen3WalkProfile(FM3)!.cabBankSub, 7, record), FM3);
  assert(decoded !== null, 'the FM3 cab-bank record reply no longer decodes');
  assert(decoded!.bytes.length === 0x220, `FM3 cab record decoded ${decoded!.bytes.length} bytes`);
  assert(decoded!.echoIndex === 7, `FM3 cab record echo index ${decoded!.echoIndex}`);
  assert(decoded!.expectedRecordSize === 0x220, 'FM3 cab stride changed');
  // The semantic correction is executable: the FM3 answer is a preset header, not a cab record.
  assert(decoded!.meaning === 'preset-header-on-fm3', `FM3 cab meaning ${decoded!.meaning}`);
  assert(gen3CabBankReadMeaning(FM3) === 'preset-header-on-fm3', 'gen3CabBankReadMeaning(FM3) changed');
  assert(gen3CabBankReadMeaning(III) === 'reply-layout-undecoded', 'III cab meaning changed');
  assert(gen3CabBankReadMeaning(FM9) === 'reply-layout-undecoded', 'FM9 cab meaning changed');
  assert(gen3CabBankReadMeaning(0x14) === undefined, 'an unknown model got a cab meaning');
});

// 4. The preset-header codec is exposed — and it is the ONLY one in the shared layer.
cases.push(() => {
  const builders = Object.keys(commonBarrel).filter(
    (name) =>
      /^(?:build|parse)PresetHeader/.test(name) &&
      typeof (commonBarrel as Record<string, unknown>)[name] === 'function',
  );
  assert(builders.includes('buildPresetHeaderRead'), 'the preset-header builder is not in the barrel');
  assert(builders.includes('parsePresetHeader'), 'the preset-header parser is not in the barrel');
  assert(builders.length === 2, `unexpected preset-header exports: ${builders.join(', ')}`);
  assert(gen3TelemetryOp(0x9f) === undefined, '0x9F leaked into GEN3_TELEMETRY_OPS');

  const definingFiles: string[] = [];
  for (const file of readdirSync(SRC_COMMON)) {
    if (!file.endsWith('.ts')) continue;
    const text = readFileSync(join(SRC_COMMON, file), 'utf8');
    if (/(?:export\s+)?(?:function|const)\s+(?:build|parse|read|decode)[A-Za-z]*PresetHeader/.test(text)) {
      definingFiles.push(file);
    }
  }
  assert(
    definingFiles.length === 1 && definingFiles[0] === 'presetHeader.ts',
    `preset-header builders live in ${definingFiles.join(', ') || '(none)'}`,
  );

  // The builder's wire bytes are the 7-bit-trap form `1F 01`, never a bare 0x9F.
  const frame = buildPresetHeaderRead(0, FM3);
  assert(frame[6] === 0x1f && frame[7] === 0x01, `0x9F request sub bytes ${frame[6]},${frame[7]}`);
});

export const GEN3_SUBOP_NAMESPACE_GATING_CASE_COUNT = cases.length;

export function runGen3SubOpNamespaceGatingTests(): void {
  cases.forEach((run, i) => {
    try {
      run();
    } catch (err) {
      throw new Error(`gen3/common sub-op namespace gating case ${i + 1}/${cases.length} failed: ${(err as Error).message}`);
    }
  });
}
