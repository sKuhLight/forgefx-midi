/**
 * C9 — per-device effect-ID tables and the nullable instance count.
 *
 * Acceptance list (multidevice/core/DEHARDCODE-REQUIREMENTS.md §10):
 *   1. `FM9_EFFECT_ID_TABLE !== FM3_EFFECT_ID_TABLE` and
 *      `AXE3_EFFECT_ID_TABLE !== FM3_EFFECT_ID_TABLE` (identity, content may equal).
 *   2. `blockInstances(0x11,'input') === 1`, `(0x10,'input') === 5`,
 *      `(0x12,'input') === null`.
 *   3. an instance-addressed write on FM9 throws BEFORE emitting a frame.
 *   4. `liveWalk` / `blockMap` for 0x10/0x12 does not reach the FM3 table as a
 *      runtime instance source (`effectIdSpansForModel` yields no FM3 maxima).
 *
 * The pre-C9 defect this locks out: the FM9 table was (and, for instance
 * COUNTS, still is) an FM3-shaped placeholder, and every write path resolved
 * `instance > 1` to `firstId + (instance - 1)` from the shared/III roster — so
 * an FM9 "Amp 2" write emitted an effect id whose existence on the device was
 * never established. `blocks.instanceCounts` is `null` for FM9 in the registry;
 * the writer now refuses such a write with `capability_not_supported` before any
 * frame exists (`assertInstanceAddressable`). Instance 1 (the family's first id)
 * stays usable, and FM3/III writes are byte-identical to before.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  FM9_DESCRIPTOR,
  FM3_DESCRIPTOR,
  blockInstances,
  assertInstanceAddressable,
  UnknownInstanceCountError,
} from '../../../src/devices/gen3/index.js';
import { DispatchError } from '../../../src/core/protocol-generic/types.js';
import type { DispatchCtx } from '../../../src/core/protocol-generic/types.js';
import {
  AXE3_EFFECT_ID_TABLE,
} from '../../../src/gen3/axe-fx-iii/effectIds.js';
import {
  FM3_EFFECT_ID_TABLE,
} from '../../../src/gen3/fm3/effectIds.js';
import {
  FM9_EFFECT_ID_TABLE,
  FM9_EFFECT_ID_TABLE_EVIDENCE,
  FM9_EFFECT_IDS,
} from '../../../src/gen3/fm9/effectIds.js';
import { effectIdSpansForModel, effectIdSpanEvidenceForModel } from '../../../src/cache/blockMap.js';
import { deviceProfile } from '../../../src/core/protocol/registry/index.js';

const III = 0x10;
const FM3 = 0x11;
const FM9 = 0x12;
const VP4 = 0x14;

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(msg);
}
function eq(actual: unknown, expected: unknown, what: string): void {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${what}: ${a} !== expected ${e}`);
}

/**
 * Fake connection: records outbound frames and answers "no reply" immediately
 * (the device's silent-accept case). Enough for every write op under test — the
 * gate cases must produce zero frames, the allowed cases exactly one.
 */
function makeCtx(): { ctx: DispatchCtx; sent: number[][] } {
  const sent: number[][] = [];
  const conn = {
    send: (bytes: number[]) => {
      sent.push([...bytes]);
    },
    receiveSysEx: () => Promise.reject(new Error('no reply')),
    receiveSysExMatching: () => Promise.reject(new Error('no reply')),
    onMessage: () => () => {},
    hasInput: false,
    close: () => {},
  };
  return { ctx: { conn, descriptor: {} } as unknown as DispatchCtx, sent };
}

const cases: Array<() => Promise<void>> = [];

// 1. Identity: one device's table can be corrected without touching another.
cases.push(async () => {
  assert(FM9_EFFECT_ID_TABLE !== FM3_EFFECT_ID_TABLE, 'FM9 table must be its own object, not the FM3 table');
  assert(AXE3_EFFECT_ID_TABLE !== FM3_EFFECT_ID_TABLE, 'III table must be its own object, not the FM3 table');
  assert(AXE3_EFFECT_ID_TABLE !== FM9_EFFECT_ID_TABLE, 'III and FM9 tables must be distinct objects');
  // The FM9 copy is frozen; the III/FM3 tables are `readonly` views of their
  // own module arrays. Identity — not freezing — is the C9 requirement.
  assert(Object.isFrozen(FM9_EFFECT_ID_TABLE), 'FM9 table frozen');
  // Content may start equal for the FM9 — but every row says it is a placeholder,
  // and the III table carries the III's own instance spans (Input 5, not FM3's 1).
  assert(
    FM9_EFFECT_ID_TABLE.every((e) => e.confidence === 'fm3-derived-placeholder'),
    'every FM9 row must be labelled fm3-derived-placeholder',
  );
  eq(FM9_EFFECT_ID_TABLE_EVIDENCE.source, 'fm3-derived-placeholder', 'FM9 evidence source');
  eq(FM9_EFFECT_ID_TABLE_EVIDENCE.literalAlias, false, 'FM9 table is a copy, not an alias');
  eq(FM9_EFFECT_ID_TABLE_EVIDENCE.instancesVerified, false, 'FM9 instance counts are unverified');
  const iiiInput = AXE3_EFFECT_ID_TABLE.find((e) => e.family === 'INPUT');
  const fm3Input = FM3_EFFECT_ID_TABLE.find((e) => e.family === 'INPUT');
  assert(iiiInput !== undefined && fm3Input !== undefined, 'INPUT rows missing');
  eq([iiiInput!.instances, fm3Input!.instances], [5, 1], 'III vs FM3 Input instance counts are device-true');
});

// 2. Model-aware instance counts are the registry's, not the shared roster's.
cases.push(async () => {
  eq(blockInstances(FM3, 'input'), 1, "blockInstances(FM3,'input')");
  eq(blockInstances(III, 'input'), 5, "blockInstances(III,'input')");
  eq(blockInstances(FM9, 'input'), null, "blockInstances(FM9,'input')");
  // Unknown for every FM9 family, not just Input.
  eq(blockInstances(FM9, 'amp'), null, "blockInstances(FM9,'amp')");
  eq(blockInstances(FM9, 'reverb'), null, "blockInstances(FM9,'reverb')");
  // A linear topology reports its per-slot instance count (one each).
  eq(blockInstances(VP4, 'amp'), 1, "blockInstances(VP4,'amp')");
  // The legacy 1-argument form is the shared III roster and stays unchanged.
  eq(blockInstances('input'), 5, "blockInstances('input') legacy shared-roster span");
  eq(blockInstances('nonexistent'), 4, "blockInstances('nonexistent') legacy default");
  // The registry says exactly this.
  eq(deviceProfile(FM9).blocks.instanceCounts, null, 'FM9 registry instanceCounts is null');
  eq(deviceProfile(FM3).blocks.instanceCounts?.['input'], 1, 'FM3 registry input count');
  eq(deviceProfile(III).blocks.instanceCounts?.['input'], 5, 'III registry input count');
});

// 3. The gate itself: unknown count ⇒ instance > 1 refuses, instance 1 passes.
cases.push(async () => {
  let threw = false;
  try {
    assertInstanceAddressable('test', FM9, 'amp', 2);
  } catch (err) {
    threw = true;
    assert(err instanceof UnknownInstanceCountError, `wrong error type: ${(err as Error).name}`);
    const typed = err as UnknownInstanceCountError;
    eq([typed.modelByte, typed.block, typed.instance], [FM9, 'Amp', 2], 'gate error carries the facts');
    assert(/instance count is UNKNOWN/.test(typed.message), `message names the unknown count: ${typed.message}`);
    assert(/Closing evidence:/.test(typed.message), 'message names the closing evidence');
  }
  assert(threw, 'FM9 instance 2 must throw');
  // Instance 1 / undefined is always allowed; a known count is left to the resolver.
  assertInstanceAddressable('test', FM9, 'amp', 1);
  assertInstanceAddressable('test', FM9, 'amp', undefined);
  assertInstanceAddressable('test', FM3, 'amp', 2);
  assertInstanceAddressable('test', III, 'input', 5);
  assertInstanceAddressable('test', VP4, 'amp', 1);
  // An unresolvable block ref makes no claim here (the resolver reports it).
  assertInstanceAddressable('test', FM9, 'not-a-block', 2);
});

// 4. End-to-end: the FM9 writer throws BEFORE a frame, and FM3 is unchanged.
cases.push(async () => {
  const fm9 = makeCtx();
  let code: string | undefined;
  let threw = false;
  try {
    await FM9_DESCRIPTOR.writer.setBypass!(fm9.ctx, 'Amp', true, 2);
  } catch (err) {
    threw = true;
    assert(err instanceof DispatchError, `expected DispatchError, got ${(err as Error).name}`);
    code = (err as DispatchError).code;
  }
  assert(threw, 'FM9 set_bypass instance 2 must throw');
  eq(code, 'capability_not_supported', 'FM9 refusal code');
  eq(fm9.sent.length, 0, 'no frame may be emitted for an unknown-instance write');

  // set_param and set_block take the same gate (they resolve an effect id too).
  for (const [label, op] of [
    ['set_param', () => FM9_DESCRIPTOR.writer.setParam!(fm9.ctx, 'amp', 'gain', 0.5, undefined, 2)],
    ['set_block', () => FM9_DESCRIPTOR.writer.setBlock!(fm9.ctx, { row: 2, col: 2 }, { block_type: 'Amp', instance: 2 })],
  ] as const) {
    let gated = false;
    try {
      await op();
    } catch (err) {
      gated = err instanceof DispatchError && (err as DispatchError).code === 'capability_not_supported';
    }
    assert(gated, `FM9 ${label} instance 2 must be gated as capability_not_supported`);
  }
  eq(fm9.sent.length, 0, 'still no frames after set_param / set_block instance-2 attempts');

  // Instance 1 is allowed and emits the family's FIRST id (Amp = 58).
  const fm9One = await FM9_DESCRIPTOR.writer.setBypass!(fm9.ctx, 'Amp', true, 1);
  assert(fm9One.acked === true, 'FM9 instance 1 must be sent (silent accept)');
  eq(fm9.sent.length, 1, 'exactly one frame for instance 1');
  eq([fm9.sent[0]![4], fm9.sent[0]![6], fm9.sent[0]![7]], [FM9, 0x3a, 0x00], 'FM9 Amp 1 = effect id 58');

  // FM3 instance 2 is NOT gated: its counts are device-true (byte-identical).
  const fm3 = makeCtx();
  const fm3Two = await FM3_DESCRIPTOR.writer.setBypass!(fm3.ctx, 'Amp', true, 2);
  assert(fm3Two.acked === true, 'FM3 Amp 2 must still be sent');
  eq(fm3.sent.length, 1, 'exactly one FM3 frame');
  eq([fm3.sent[0]![4], fm3.sent[0]![6], fm3.sent[0]![7]], [FM3, 0x3b, 0x00], 'FM3 Amp 2 = effect id 59 (unchanged)');
});

// 5. Runtime no-FM3-instance-source: blockMap/effectIdSpansForModel(0x12)
//    yields NO instance maxima, and 0x10 yields the III's own spans.
cases.push(async () => {
  const fm9 = effectIdSpansForModel(FM9);
  assert(fm9 !== null, 'FM9 spans missing');
  eq(fm9!.instanceLimits, {}, 'FM9 instanceLimits must be empty (no FM3 maxima may leak)');
  // Every family the FM9 table names is still owned at its FIRST id only.
  eq(Object.keys(fm9!.familyFirstEid).sort(), Object.keys(FM9_EFFECT_IDS).sort(), 'FM9 family keys');
  for (const [family, firstId] of Object.entries(FM9_EFFECT_IDS)) {
    eq(fm9!.familyFirstEid[family], firstId, `FM9 first id for ${family}`);
  }
  eq(effectIdSpanEvidenceForModel(FM9), 'unknown', 'FM9 instance evidence class');

  const iii = effectIdSpansForModel(III);
  eq(iii!.instanceLimits['INPUT'], 5, 'III INPUT is the III span (5), never the FM3 count (1)');
  eq(effectIdSpanEvidenceForModel(III), 'iii-addressing-span', 'III instance evidence class');
  const fm3 = effectIdSpansForModel(FM3);
  eq(fm3!.instanceLimits['DISTORT'], 4, 'FM3 DISTORT span is the FM3-validated one');
  eq(effectIdSpanEvidenceForModel(FM3), 'fm3-validated', 'FM3 instance evidence class');

  // Source-level: the model→table map names a DIFFERENT table per model byte.
  // (The C15 import-graph gate covers module imports; this pins the RUNTIME
  // instance source, which a shared import could still alias.)
  const here = dirname(fileURLToPath(import.meta.url));
  const source = readFileSync(join(here, '..', '..', '..', 'src', 'cache', 'blockMap.ts'), 'utf8');
  assert(/\[\s*0x12\s*,\s*FM9_EFFECT_ID_TABLE\s*\]/.test(source), 'blockMap must map 0x12 to the FM9 table');
  assert(/\[\s*0x10\s*,\s*AXE3_EFFECT_ID_TABLE\s*\]/.test(source), 'blockMap must map 0x10 to the III table');
  assert(!/0x12\s*,\s*FM3_EFFECT_ID_TABLE/.test(source), '0x12 must never resolve through the FM3 table');
  assert(!/0x10\s*,\s*FM3_EFFECT_ID_TABLE/.test(source), '0x10 must never resolve through the FM3 table');
});

export const FM9_INSTANCE_WRITE_CASE_COUNT = cases.length;

export async function runFm9InstanceWriteTests(): Promise<void> {
  for (let i = 0; i < cases.length; i++) {
    try {
      await cases[i]!();
    } catch (err) {
      throw new Error(
        `gen3/fm9 instance-write case ${i + 1}/${cases.length} failed: ${(err as Error).message}`,
      );
    }
  }
}
