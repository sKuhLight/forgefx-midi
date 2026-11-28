/**
 * FM3 UNSUPPORTED-FUNCTION PROFILE — the negative capability flags.
 *
 * Worker U2 round 2 proved the FM3 `fw13.complete.bin` has:
 *   - no `0x5A/0x5B/0x5C` large-record group (0 frames in 265,422; not in the
 *     127-entry top-level function table -> status 5);
 *   - no `0x67/0x68/0x69` FullRes group and no XTEA (`0x9E3779B9`, `XTEA`,
 *     `FullRes` all absent; 0 frames; no 0x220/0x2B0 reply-length store).
 *
 * The library records `unsupported` for the FM3 ONLY. Axe-Fx III and FM9 are
 * `unclaimed` — this campaign has no image or capture for either, so they are
 * neither supported nor unsupported.
 *
 * This suite also pins the executable refusal: the existing `0x5A/0x5B/0x5C`
 * builder refuses FM3, and the FullRes module remains parser-only (no builder
 * for the absent family exists to expose).
 */
import * as devicesGen3 from '../../../src/devices/gen3/index.js';
import {
  GEN3_FM3_ABSENT_FUNCS,
  GEN3_FM3_ABSENT_FUNC_BYTES,
  GEN3_FM3_UNSUPPORTED_STATUS,
  assertGen3FuncNotUnsupportedOnModel,
  gen3FuncAbsence,
  gen3ModelFuncSupport,
  isGen3FuncUnsupportedOnFm3,
} from '../../../src/gen3/common/funcCapabilities.js';
import {
  buildCabGroupChunk,
  buildCabGroupFooter,
  buildCabGroupHeader,
} from '../../../src/devices/gen3/cabGroup.js';
import {
  assertLargeRecordGroupSupported,
  isLargeRecordGroupSupported,
} from '../../../src/shared/largeRecord.js';

const III = 0x10;
const FM3 = 0x11;
const FM9 = 0x12;
const AM4 = 0x15;
const VP4 = 0x14;

const EXPECTED_FUNCS = [0x5a, 0x5b, 0x5c, 0x67, 0x68, 0x69];

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(msg);
}

function expectThrow(name: string, fn: () => unknown): void {
  try {
    fn();
  } catch {
    return;
  }
  throw new Error(`${name} did not throw`);
}

const cases: Array<() => void> = [];

// 1. The table: exactly the six functions, all status 5 on FM3, all static evidence.
cases.push(() => {
  assert(GEN3_FM3_ABSENT_FUNCS.length === 6, `table has ${GEN3_FM3_ABSENT_FUNCS.length} entries`);
  assert(GEN3_FM3_ABSENT_FUNC_BYTES.join(',') === EXPECTED_FUNCS.join(','), `func list ${GEN3_FM3_ABSENT_FUNC_BYTES.join(',')}`);
  assert(GEN3_FM3_UNSUPPORTED_STATUS === 5, `unsupported status ${GEN3_FM3_UNSUPPORTED_STATUS}`);
  for (const func of EXPECTED_FUNCS) {
    const entry = gen3FuncAbsence(func);
    assert(entry !== undefined, `0x${func.toString(16)} is not in the absence table`);
    assert(entry!.func === func, `0x${func.toString(16)} func mismatch`);
    assert(entry!.fm3Status === 5, `0x${func.toString(16)} status ${entry!.fm3Status}`);
    assert(entry!.evidence === 'fm3-static-firmware', `0x${func.toString(16)} evidence ${entry!.evidence}`);
    assert(entry!.note.length > 0, `0x${func.toString(16)} has no evidence note`);
    assert(isGen3FuncUnsupportedOnFm3(func), `0x${func.toString(16)} is not unsupported on FM3`);
  }
  // The two families are identified, and 0x5A-0x5C vs 0x67-0x69 are not conflated.
  assert(gen3FuncAbsence(0x5a)!.family === 'large-record-write', '0x5A family');
  assert(gen3FuncAbsence(0x67)!.family === 'fullres-ir-read', '0x67 family');
  assert(gen3FuncAbsence(0x68)!.id === 'func:0x68', '0x68 id (top-level, not sub 0x68)');
  assert(gen3FuncAbsence(0x70) === undefined, '0x70 must not be in the absence table');
});

// 2. Per-model claims: FM3 unsupported; III/FM9 unclaimed; nothing else.
cases.push(() => {
  for (const func of EXPECTED_FUNCS) {
    assert(gen3ModelFuncSupport(func, FM3) === 'unsupported', `0x${func.toString(16)} on FM3`);
    for (const model of [III, FM9]) {
      assert(
        gen3ModelFuncSupport(func, model) === 'unclaimed',
        `0x${func.toString(16)} on 0x${model.toString(16)} is ${gen3ModelFuncSupport(func, model)} — ` +
          'III/FM9 must stay unclaimed, never unsupported',
      );
    }
    for (const model of [VP4, AM4, 0x00, 0x7f]) {
      assert(
        gen3ModelFuncSupport(func, model) === undefined,
        `0x${func.toString(16)} got a claim for unregistered model 0x${model.toString(16)}`,
      );
    }
  }
  // A func outside the table has no claim on any model.
  assert(gen3ModelFuncSupport(0x70, FM3) === undefined, 'an unknown func got an FM3 claim');
});

// 3. The assertion refuses FM3 and lets III/FM9 (unclaimed) through.
cases.push(() => {
  for (const func of EXPECTED_FUNCS) {
    expectThrow(`FM3 0x${func.toString(16)}`, () => assertGen3FuncNotUnsupportedOnModel(func, FM3, 'test'));
    assertGen3FuncNotUnsupportedOnModel(func, III, 'test');
    assertGen3FuncNotUnsupportedOnModel(func, FM9, 'test');
  }
  // A func outside the table is not this assertion's business.
  assertGen3FuncNotUnsupportedOnModel(0x70, FM3, 'test');
});

// 4. The executable refusal already in the codec: 0x5A/0x5B/0x5C builders.
cases.push(() => {
  assert(!isLargeRecordGroupSupported(FM3), 'the large-record codec still claims FM3');
  expectThrow('assertLargeRecordGroupSupported(FM3)', () => assertLargeRecordGroupSupported(FM3, 'test'));
  expectThrow('buildCabGroupHeader(FM3)', () =>
    buildCabGroupHeader({ destination: 2, index: 0, wordCount: 8192 }, FM3),
  );
  expectThrow('buildCabGroupChunk(FM3)', () => buildCabGroupChunk(new Array(256).fill(0), FM3));
  expectThrow('buildCabGroupFooter(FM3)', () => buildCabGroupFooter(0, FM3));

  // III / FM9 remain buildable (unclaimed, not unsupported) — the gate must not over-reach.
  for (const model of [III, FM9]) {
    assert(isLargeRecordGroupSupported(model), `0x${model.toString(16)} lost the large-record group`);
    assert(buildCabGroupHeader({ destination: 2, index: 0, wordCount: 8192 }, model).length > 0, `0x${model.toString(16)} header`);
    assert(buildCabGroupChunk(new Array(256).fill(0), model).length > 0, `0x${model.toString(16)} chunk`);
    assert(buildCabGroupFooter(0, model).length > 0, `0x${model.toString(16)} footer`);
  }
});

// 5. No FM3 builder exists for the FullRes family, and the barrel exposes none.
cases.push(() => {
  const exported = Object.keys(devicesGen3);
  // The FullRes module is RECEIVE-ONLY: parsers, constants and the frame counter, no builder.
  for (const name of exported) {
    assert(!/^build.*fullres/i.test(name), `the gen3 barrel exports a FullRes builder: ${name}`);
  }
  const fullResSurface = exported.filter((name) => /fullres/i.test(name));
  assert(fullResSurface.length > 0, 'the FullRes surface disappeared');
  assert(
    fullResSurface.every((name) => /^(?:parse|decrypt|FULLRES|fullResIrFrameCount)/.test(name)),
    `a non-parse symbol appeared in the FullRes surface: ${fullResSurface.join(', ')}`,
  );

  // The six absent funcs are not exposed as builders under their own names either.
  for (const name of exported) {
    assert(
      !/^build.*(?:largeRecord|large_record|cabgroup).*(?:fm3)/i.test(name),
      `an FM3 builder was exported: ${name}`,
    );
  }
});

export const GEN3_FUNC_CAPABILITIES_CASE_COUNT = cases.length;

export function runGen3FuncCapabilitiesTests(): void {
  cases.forEach((run, i) => {
    try {
      run();
    } catch (err) {
      throw new Error(`gen3/common func-capabilities case ${i + 1}/${cases.length} failed: ${(err as Error).message}`);
    }
  });
}
