/**
 * 0x9F NAMESPACE / CONTEXT GATE — resolves the coverage report's split finding
 * (`spec/COVERAGE-REPORT.md` §5.3: "0x9F is listed in GEN3_GATED_SUBOPS while
 * the FM3 cache walk still emits it as cabBankSub").
 *
 * The same 14-bit number means two different things (canonical conflict C-01):
 *   - the UNQUALIFIED func-1 "preset header" read (slot -> 0x130-byte header
 *     with a 0x100-byte decompressed tail whose field names are unknown; no
 *     captured reply, error 6 on magic mismatch) — GATED;
 *   - the FM3-Edit cab/IR bank record walk (stride 0x220) used by
 *     `cache/gen3WalkModel.ts` — a legitimate, different reading, NOT gated.
 *
 * This suite asserts both halves: the cab-bank walk still builds and decodes,
 * and no preset-header production builder is exposed anywhere.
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
  gen3GatedSubOp,
  gen3TelemetryOp,
  isGen3SubOpGated,
} from '../../../src/gen3/common/index.js';
import { buildCabBankQuery, gen3WalkProfile } from '../../../src/cache/gen3WalkModel.js';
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

// 1. The gate entry is namespace-keyed, and 0x9F's gated reading is the preset header.
cases.push(() => {
  const gate = GEN3_GATED_SUBOPS.find((g) => g.subOp === 0x9f);
  assert(gate !== undefined, '0x9F is not on GEN3_GATED_SUBOPS');
  assert(gate!.id === 'func:0x01/sub:0x9F', `0x9F gate id is ${gate!.id}`);
  assert(gate!.namespace === GEN3_NAMESPACE_PRESET_HEADER, `0x9F gate namespace is ${gate!.namespace}`);
  assert(
    gate!.exemptContexts?.includes(GEN3_NAMESPACE_CAB_BANK_WALK) === true,
    'the cab-bank walk context is not carved out of the 0x9F gate',
  );
  assert(gate!.reason.length > 0, 'the 0x9F gate has no reason');
  assert(
    /cab\/IR|cab-bank|cab bank/.test(gate!.reason),
    `the 0x9F gate must name the exempt cab-bank reading: ${gate!.reason}`,
  );
  // Unqualified lookup still sees the gate (back-compat with every existing consumer).
  assert(gen3GatedSubOp(0x9f) === gate, 'unqualified gen3GatedSubOp(0x9F) no longer returns the gate');
  assert(isGen3SubOpGated(0x9f), 'unqualified isGen3SubOpGated(0x9F) is false');
  assert(isGen3SubOpGated(0x9f, GEN3_NAMESPACE_PRESET_HEADER), '0x9F is not gated in its preset-header namespace');
});

// 2. The cab-bank walk context is exempt; the exemption is per-context, not global.
cases.push(() => {
  assert(!isGen3SubOpGated(0x9f, GEN3_NAMESPACE_CAB_BANK_WALK), '0x9F is still gated in the cab-bank walk context');
  assert(gen3GatedSubOp(0x9f, GEN3_NAMESPACE_CAB_BANK_WALK) === undefined, 'the walk lookup returned a gate');
  // The exemption does not leak: 0xA0 has no exempt context in any namespace.
  for (const context of [GEN3_NAMESPACE_GENERIC, GEN3_NAMESPACE_PRESET_HEADER, GEN3_NAMESPACE_CAB_BANK_WALK]) {
    assert(isGen3SubOpGated(0xa0, context), `0xA0 is not gated in ${context}`);
  }
  // An op that is not in the list is never gated in any context.
  assert(!isGen3SubOpGated(0x2e), '0x2E is reported gated');
  for (const entry of GEN3_GATED_SUBOPS) {
    assert(entry.reason.length > 0, `${entry.id} has no gate reason`);
    assert(typeof entry.namespace === 'string' && entry.namespace.length > 0, `${entry.id} has no namespace`);
  }
});

// 3. The FM3 cab-bank walk still works: the 14-bit sub `1F 01`, the pinned frame,
//    and the raw-record decoder all survive the gate split.
cases.push(() => {
  const fm3 = buildCabBankQuery(FM3, 0);
  const want = 'f000017411011f01000000000000000000000000000bf7';
  assert(toHex(fm3) === want, `FM3 cab-bank query drifted: ${toHex(fm3)}`);
  assert(fm3[6] === 0x1f && fm3[7] === 0x01, '0x9F must travel as the two septets 1F 01');
  assert(fm3[6] !== 0x9f, 'a bare 0x9F byte must never appear on the wire');

  // Same for the other two models' cab-bank subs (0x68 / 0xA4) — the generic
  // walk must not be blocked by the FM3-specific gate.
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
});

// 4. No preset-header production builder is exposed — barrel OR source.
cases.push(() => {
  for (const name of Object.keys(commonBarrel)) {
    const value = (commonBarrel as Record<string, unknown>)[name];
    assert(
      !(typeof value === 'function' && /preset.?header/i.test(name)),
      `the gen3/common barrel exports a preset-header function: ${name}`,
    );
  }
  assert(gen3TelemetryOp(0x9f) === undefined, '0x9F leaked into GEN3_TELEMETRY_OPS');
  for (const file of readdirSync(SRC_COMMON)) {
    if (!file.endsWith('.ts')) continue;
    const text = readFileSync(join(SRC_COMMON, file), 'utf8');
    assert(
      !/(?:export\s+)?(?:function|const)\s+(?:build|parse|read|decode)[A-Za-z]*PresetHeader/.test(text),
      `${file} defines a preset-header builder/parser`,
    );
  }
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
