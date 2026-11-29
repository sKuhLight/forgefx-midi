/**
 * C2 — the model byte is REQUIRED on every gen-3 frame builder.
 *
 * Acceptance (multidevice/core/DEHARDCODE-REQUIREMENTS.md §3):
 *   - a missing model is a TYPE error (the `= AXE_FX_III_MODEL_ID` defaults are
 *     gone — the grep gate below pins that);
 *   - a runtime call without one throws a clear error (defensive check for
 *     untyped/JS callers);
 *   - an UNKNOWN model throws `UnsupportedModelError` from the capability
 *     registry — no FM3/III fallback;
 *   - every builder still emits the same bytes for the same model (the golden
 *     suites prove identity; this suite proves the gate is wired).
 *
 * The grep gate reads the sources directly: `= AXE_FX_III_MODEL_ID` may appear
 * only at the constant definition, and no builder may default to `MODEL_FM3`.
 */
import { readFileSync } from 'node:fs';
import {
  AXE_FX_III_MODEL_ID,
  createModernFractalCodec,
  buildSetParameter,
  buildSetParameterBypass,
  buildSetBypass,
  buildStatusDump,
  buildSetGridCell,
  buildSetGridRouting,
  buildRequestGridLayout,
  buildRequestPresetDump,
  buildSetPresetName,
  buildGetTempo,
  isStatusDumpResponse,
  isGen3BroadcastFrame,
  assembleGen3BlockBulkRead,
  parseStatusDumpResponse,
} from '../../../src/gen3/axe-fx-iii/index.js';
import { buildFunc1Request } from '../../../src/gen3/common/container.js';
import { PlaneMismatchError } from '../../../src/gen3/common/plane.js';
import { NoGridTopologyError } from '../../../src/gen3/common/statusRecord.js';
import { requireDeviceModel } from '../../../src/gen3/common/model.js';
import { UnsupportedModelError } from '../../../src/core/protocol/registry/index.js';
import {
  defaultScaffold,
  defaultScaffoldSyx,
  scaffoldTrailingSize,
} from '../../../src/devices/gen3/presetSynth.js';
import { listBlockTypes } from '../../../src/devices/gen3/presetAuthor.js';
import { makeGen3BroadcastMockResponder } from '../../../src/devices/gen3/parityMock.js';

const III = 0x10;
const FM3 = 0x11;
const FM9 = 0x12;
const VP4 = 0x14;

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(msg);
}

function expectThrow(name: string, fn: () => unknown, match?: RegExp): void {
  try {
    fn();
  } catch (e) {
    if (match && !match.test((e as Error).message)) {
      throw new Error(`${name} threw the wrong error: ${(e as Error).message}`);
    }
    return;
  }
  throw new Error(`${name} did not throw`);
}

const cases: Array<() => void> = [];

// ── 1. a missing model throws at runtime, with a clear message ──────────────
cases.push(() => {
  const required = /model byte is REQUIRED/;
  // envelope builder
  expectThrow('buildStatusDump(undefined)', () => (buildStatusDump as unknown as () => number[])(), required);
  // func-1 container builder
  expectThrow(
    'buildSetParameter(66,0,3,undefined)',
    () => (buildSetParameter as unknown as (a: number, b: number, c: number) => number[])(66, 0, 3),
    required,
  );
  // response predicate
  expectThrow(
    'isStatusDumpResponse(frame,undefined)',
    () => (isStatusDumpResponse as unknown as (f: readonly number[]) => boolean)([]),
    required,
  );
  // parser
  expectThrow(
    'parseStatusDumpResponse(frame,undefined)',
    () => (parseStatusDumpResponse as unknown as (f: readonly number[]) => unknown)([]),
    required,
  );
  // bound codec factory
  expectThrow(
    'createModernFractalCodec(undefined)',
    () => (createModernFractalCodec as unknown as (m?: number) => unknown)(),
    required,
  );
  // raw func-1 container
  expectThrow(
    'buildFunc1Request({model:undefined})',
    () => buildFunc1Request({ model: undefined as unknown as number, subOp: 0x20 }),
    required,
  );
  // authoring scaffold: the removed FM3 default must not silently mean FM3
  expectThrow('defaultScaffold(undefined)', () => (defaultScaffold as unknown as () => unknown)(), required);
  expectThrow('scaffoldTrailingSize(undefined)', () => (scaffoldTrailingSize as unknown as () => number)(), required);
  expectThrow('defaultScaffoldSyx(undefined)', () => (defaultScaffoldSyx as unknown as () => unknown)(), required);
  expectThrow('listBlockTypes("Amp",undefined)', () => (listBlockTypes as unknown as (b: string) => unknown)('Amp'), required);
});

// ── 2. an unknown model throws UnsupportedModelError (no fallback) ──────────
cases.push(() => {
  const unknown = [0x13, 0x99, 0x7f, 0x00];
  for (const bad of unknown) {
    expectThrow(`buildStatusDump(0x${bad.toString(16)})`, () => buildStatusDump(bad), /unsupported model byte/i);
    expectThrow(`buildSetParameter(0x${bad.toString(16)})`, () => buildSetParameter(66, 0, 3, bad), /unsupported model byte/i);
    expectThrow(`buildGetTempo(0x${bad.toString(16)})`, () => buildGetTempo(bad), /unsupported model byte/i);
    expectThrow(`createModernFractalCodec(0x${bad.toString(16)})`, () => createModernFractalCodec(bad), /unsupported model byte/i);
    expectThrow(`buildRequestGridLayout(0x${bad.toString(16)})`, () => buildRequestGridLayout(bad), /unsupported model byte/i);
    expectThrow(`buildRequestPresetDump(0x${bad.toString(16)})`, () => buildRequestPresetDump(5, bad), /unsupported model byte/i);
    expectThrow(`buildSetPresetName(0x${bad.toString(16)})`, () => buildSetPresetName('Name', bad), /unsupported model byte/i);
    expectThrow(
      `buildSetGridCell(0x${bad.toString(16)})`,
      () => buildSetGridCell({ row: 1, col: 1, blockId: 0, rows: 6 }, bad),
      /unsupported model byte/i,
    );
    expectThrow(
      `buildSetGridRouting(0x${bad.toString(16)})`,
      () => buildSetGridRouting({ srcRow: 1, srcCol: 1, destRow: 1, rows: 6 }, bad),
      /unsupported model byte/i,
    );
    expectThrow(
      `isStatusDumpResponse(0x${bad.toString(16)})`,
      () => isStatusDumpResponse([], bad),
      /unsupported model byte/i,
    );
    expectThrow(
      `isGen3BroadcastFrame(0x${bad.toString(16)})`,
      () => isGen3BroadcastFrame([], 0x74, bad),
      /unsupported model byte/i,
    );
    expectThrow(
      `assembleGen3BlockBulkRead(0x${bad.toString(16)})`,
      () => assembleGen3BlockBulkRead([], bad),
      /unsupported model byte/i,
    );
    expectThrow(
      `makeGen3BroadcastMockResponder(0x${bad.toString(16)})`,
      () => makeGen3BroadcastMockResponder({ modelByte: bad }),
      /unsupported model byte/i,
    );
  }
  // the error is the registry's own type and lists the five supported bytes
  try {
    buildStatusDump(0x99);
  } catch (e) {
    assert(e instanceof UnsupportedModelError, `expected UnsupportedModelError, got ${(e as Error).name}`);
    for (const b of ['0x10', '0x11', '0x12', '0x14', '0x15']) {
      assert((e as Error).message.includes(b), `UnsupportedModelError message omits ${b}: ${(e as Error).message}`);
    }
  }
});

// ── 3. every registered gen-3 model byte is honoured ON ITS OWN PLANE ───────
cases.push(() => {
  // III/FM3/FM9 are the gen-3 sub-op plane: every builder carries its model byte.
  for (const m of [III, FM3, FM9]) {
    for (const [name, frame] of [
      ['buildStatusDump', buildStatusDump(m)],
      ['buildGetTempo', buildGetTempo(m)],
      ['buildSetBypass', buildSetBypass(58, true, m)],
      ['buildSetParameter', buildSetParameter(58, 1, 3, m)],
      ['buildRequestGridLayout', buildRequestGridLayout(m)],
      ['buildSetPresetName', buildSetPresetName('Name', m)],
    ] as const) {
      assert(frame[0] === 0xf0, `${name}(0x${m.toString(16)}): not a SysEx frame`);
      assert(frame[4] === m, `${name}(0x${m.toString(16)}): emitted model 0x${frame[4]?.toString(16)}`);
    }
  }
  // VP4 is a gen-3 member with its OWN planes (C13/C6):
  //  - top-level-func builders (envelope only) still carry 0x14;
  //  - the fn-1 sub-op builders refuse it (PlaneMismatchError);
  //  - the grid builders refuse it (NoGridTopologyError, no grid).
  for (const [name, frame] of [
    ['buildStatusDump', buildStatusDump(VP4)],
    ['buildGetTempo', buildGetTempo(VP4)],
    ['buildSetPresetName', buildSetPresetName('Name', VP4)],
    ['buildSetBypass', buildSetBypass(58, true, VP4)], // top-level fn 0x0A, not the fn-1 container
  ] as const) {
    assert(frame[0] === 0xf0 && frame[4] === VP4, `${name}(0x14): the top-level envelope must carry 0x14`);
  }
  for (const [name, build] of [
    ['buildSetParameter', () => buildSetParameter(58, 1, 3, VP4)],
  ] as const) {
    let err: unknown;
    try {
      build();
    } catch (e) {
      err = e;
    }
    assert(err instanceof PlaneMismatchError, `${name}(0x14) must refuse the gen-3 sub-op plane`);
  }
  let gridErr: unknown;
  try {
    buildRequestGridLayout(VP4);
  } catch (e) {
    gridErr = e;
  }
  assert(gridErr instanceof NoGridTopologyError, 'buildRequestGridLayout(0x14) must refuse: VP4 has no grid (M4)');
  assert(requireDeviceModel(VP4, 'test') === VP4, 'requireDeviceModel must return the validated byte');
});

// ── 4. buildSetParameterBypass gained the model (was hard-wired to III) ─────
// Before C2 the fn=0x01 bypass helper took no model and went through the III
// default, so an FM3/FM9/VPS4 caller could not address its own unit. The III
// bytes are unchanged; the other models now frame correctly.
cases.push(() => {
  assert(
    buildSetParameterBypass(66, true, III).map((b) => b.toString(16).padStart(2, '0')).join('') ===
      'f00001741001090042007f010000007c03000000005ef7',
    'buildSetParameterBypass(66,true,III) no longer matches its golden',
  );
  const fm3 = buildSetParameterBypass(66, true, FM3);
  const iii = buildSetParameterBypass(66, true, III);
  assert(fm3[4] === FM3, `buildSetParameterBypass(...,FM3) emitted model 0x${fm3[4]?.toString(16)}`);
  assert(fm3.length === iii.length, 'per-model bypass frames must keep the same length');
  for (let i = 0; i < iii.length; i++) {
    // bytes 4 (model) and the checksum at -2 are the only legal differences
    if (i === 4 || i === iii.length - 2) continue;
    assert(fm3[i] === iii[i], `buildSetParameterBypass(...,FM3) differs from III at byte ${i}`);
  }
});

// ── 5. grep gate: no builder/envelope default model byte remains ─────────────
cases.push(() => {
  const read = (rel: string): string => readFileSync(new URL(rel, import.meta.url), 'utf8');

  // Every production file: `= AXE_FX_III_MODEL_ID` may appear ONLY in the
  // constant declaration itself.
  const srcFiles = [
    '../../../src/gen3/axe-fx-iii/setParam.ts',
    '../../../src/gen3/axe-fx-iii/gridLayout.ts',
    '../../../src/gen3/axe-fx-iii/telemetry.ts',
    '../../../src/gen3/common/container.ts',
    '../../../src/gen3/common/model.ts',
    '../../../src/gen3/common/telemetry.ts',
    '../../../src/gen3/common/statusRecord.ts',
    '../../../src/devices/gen3/parityMock.ts',
    '../../../src/devices/gen3/presetSynth.ts',
    '../../../src/devices/gen3/presetAuthor.ts',
    '../../../src/devices/gen3/presetAuthorIr.ts',
  ];
  for (const rel of srcFiles) {
    const text = read(rel);
    const hits = [...text.matchAll(/=\s*AXE_FX_III_MODEL_ID\b/g)];
    for (const h of hits) {
      const line = text.slice(0, h.index).split('\n').length;
      const source = text.split('\n')[line - 1] ?? '';
      const trimmed = source.trim();
      // Comments and prose may name the removed default; code may not.
      if (trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) continue;
      assert(
        /export const AXE_FX_III_MODEL_ID\s*=\s*0x10/.test(source),
        `${rel}:${line}: a default model byte remains: ${trimmed}`,
      );
    }
    assert(
      !/opts\.modelByte\s*\?\?\s*AXE_FX_III_MODEL_ID/.test(text),
      `${rel}: a "?? AXE_FX_III_MODEL_ID" default remains`,
    );
    assert(
      !/model(?:Byte|Id)\s*:\s*number\s*=\s*(?:AXE_FX_III_MODEL_ID|MODEL_FM3)/.test(text),
      `${rel}: a parameter default model byte remains`,
    );
    assert(
      !/model(?:Byte|Id)\s*=\s*MODEL_FM3/.test(text),
      `${rel}: a "= MODEL_FM3" parameter default remains`,
    );
  }

  // The III constant itself is intact (all five models keep the shared envelope).
  assert(AXE_FX_III_MODEL_ID === 0x10, 'AXE_FX_III_MODEL_ID must stay 0x10');
});

export const MODEL_REQUIRED_CASE_COUNT = cases.length;

export function runModelRequiredTests(): void {
  const failed: string[] = [];
  for (const c of cases) {
    try {
      c();
    } catch (e) {
      failed.push((e as Error).message);
    }
  }
  if (failed.length > 0) {
    throw new Error(`model-required (C2)\n  ${failed.join('\n  ')}`);
  }
}
