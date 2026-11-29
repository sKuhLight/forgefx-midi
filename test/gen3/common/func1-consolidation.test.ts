/**
 * BYTE-IDENTITY GUARD for the D-08 func-1 consolidation (package 4).
 *
 * Every func-1 request author that was migrated onto the shared container
 * (`src/gen3/common/container.ts`) is pinned here to the frame it emitted
 * BEFORE the migration. The literals below were captured from the pre-migration
 * tree over a 5208-frame input sweep (a temporary harness, not committed) and
 * the two dumps diffed to zero; this table is the durable subset of that proof,
 * so a future change that alters the header, the sub-op encoding or the value
 * packing fails here first.
 *
 * Migrated authors covered:
 *   - gen3/axe-fx-iii/setParam.ts  SET (0x09/0x52), GET, 0x1F enum label, 0x1B
 *     raw GET is readPolls; 0x26 store, 0x27 switch, 0x32 grid insert,
 *     0x30/0x33 selector, 0x28/0x2B name writes, and the gated 0x16 captured
 *     frame (kept module-local, never a production builder)
 *   - gen3/axe-fx-iii/telemetry.ts 0x19 tuner / output-meter / block-monitor polls
 *   - gen3/axe-fx-iii/readPolls.ts 0x1B raw value, 0x01/0x1A point reads
 *   - cache/liveWalk.ts + cache/gen3WalkModel.ts self-describe queries
 *     (definition 0x1C, value 0x00, enum 0x1F, 0x4B preset name, 0x9F/0x68/0xA4
 *      cab-bank — the last ones prove the >0x7F two-septet sub path)
 *
 * gen3/axe-fx-iii/gridLayout.ts is not listed: package 3 already routed its
 * 0x2E poll through `gen3/common/statusRecord.ts` -> `buildFunc1Request`.
 *
 * `buildSetGridRouting` (fn 0x01 sub 0x35) is included too: its three tail
 * bytes are the canonical 8-to-7 encoding of the declared 2-byte edge record
 * (`len = 2`), so the container reproduces the 26-byte frame exactly.
 */
import {
  buildSetParameter,
  buildSetParameterContinuous,
  buildGetParameter,
  buildRequestEnumLabel,
  buildSetGridCell,
  buildSetGridRouting,
  buildSetGridSelector,
  buildGridClearCell,
  buildRenamePreset,
  buildSetSceneName,
  buildStorePreset,
  buildSwitchPresetSysEx,
  buildTunerPoll,
  buildOutputMeterPoll,
  buildBlockMonitorPoll,
  GEN3_OUTPUT_METERS,
  buildGetRawParamValue,
  buildBlockDescriptorRead,
  buildParamInfoRead,
} from '../../../src/gen3/axe-fx-iii/index.js';
// 0x16 is GATED (not exported by the barrel): the frame is pinned as a captured
// record only, never as a production builder. See `channel-path.test.ts`.
import { buildSetChannelNativeUnverified } from '../../../src/gen3/axe-fx-iii/setParam.js';
import { buildDefQuery, buildValueQuery, buildEnumQuery } from '../../../src/cache/liveWalk.js';
import {
  buildBlockDescriptorQuery,
  buildPresetNameQuery,
  buildCabBankQuery,
} from '../../../src/cache/gen3WalkModel.js';
import { buildFunc1Request } from '../../../src/gen3/common/container.js';
import { decodeSeptetStream } from '../../../src/shared/septetStream.js';

export const GEN3_FUNC1_CONSOLIDATION_CASE_COUNT = 29;

function hex(bytes: readonly number[]): string {
  return bytes.map((b) => b.toString(16).padStart(2, '0')).join('');
}

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(msg);
}

function assertHex(built: readonly number[], want: string, label: string): void {
  const got = hex(built);
  assert(got === want, `${label}\n  got:  ${got}\n  want: ${want}`);
}

function assertBytes(a: readonly number[], b: readonly number[], label: string): void {
  assert(a.length === b.length && a.every((x, i) => x === b[i]), `${label} is not byte-identical`);
}

interface Case {
  readonly label: string;
  readonly built: () => ArrayLike<number>;
  readonly want: string;
}

const cases: Case[] = [
  // ── setParam.ts ──────────────────────────────────────────────────────────
  {
    label: 'buildSetParameter FM3 reverb type ordinal 16 (0x09 typed SET, float32 value)',
    built: () => buildSetParameter(66, 0, 16, 0x11),
    want: 'f000017411010900420000000000000c040000000056f7',
  },
  {
    label: 'buildSetParameterContinuous FM3 amp gain norm 0.4984084367752075 (0x52 drag SET)',
    built: () => buildSetParameterContinuous(58, 7, 0.4984084367752075, 0x11),
    want: 'f0000174110152003a000700645e7c77030000000048f7',
  },
  {
    label: 'buildGetParameter FM3 reverb param 0 (value/f5/len all zero)',
    built: () => buildGetParameter(66, 0, 0x11),
    want: 'f000017411010900420000000000000000000000005ef7',
  },
  {
    label: 'buildRequestEnumLabel FM3 reverb (0x1F sub-op, ordinal 0)',
    built: () => buildRequestEnumLabel(66, 6, 0, 0x11),
    want: 'f000017411011f00420006000000000000000000004ef7',
  },
  {
    label: 'buildStorePreset FM3 preset 475 (0x26, value field)',
    built: () => buildStorePreset(475, 0x11),
    want: 'f000017411012600000000005b03000000000000006bf7',
  },
  {
    label: 'buildSwitchPresetSysEx FM3 preset 475 (0x27)',
    built: () => buildSwitchPresetSysEx(475, 0x11),
    want: 'f000017411012700000000005b03000000000000006af7',
  },
  {
    label: 'buildSetChannelNativeUnverified FM3 channel C (GATED 0x16 captured frame, not production)',
    built: () => buildSetChannelNativeUnverified(1, 2, 0x11),
    want: 'f0000174110116000100000002000000000000000000f7',
  },
  {
    label: 'buildSetGridCell FM3 r6c14 block 300 (0x32, blockId=effectId, gridPos=value)',
    built: () => buildSetGridCell({ row: 6, col: 14, blockId: 300, rows: 6 }, 0x11),
    want: 'f0000174110132002c0200005300000000000000005af7',
  },
  {
    label: 'buildSetGridCell FM3 r2c3 block 0x3FFF (4-row stride)',
    built: () => buildSetGridCell({ row: 2, col: 3, blockId: 0x3fff, rows: 4 }, 0x11),
    want: 'f0000174110132007f7f00000900000000000000002ef7',
  },
  {
    label: 'buildSetGridSelector FM3 index 0x2F (0x30, value = selector index)',
    built: () => buildSetGridSelector({ index: 0x2f }, 0x11),
    want: 'f000017411013000000000002f00000000000000000af7',
  },
  {
    label: 'buildGridClearCell FM3 r6c14 (0x33 companion)',
    built: () => buildGridClearCell({ row: 6, col: 14 }, 0x11),
    want: 'f0000174110133000000000053000000000000000075f7',
  },
  {
    label: 'buildRenamePreset FM3 "<EMPTY>" (0x28, 32-byte payload -> 37 septets)',
    built: () => buildRenamePreset('<EMPTY>', 0x11),
    want: 'f000017411012800000000000000000000000020001e1129550251323e100804020100402010080402010040201008040201004020100804020050f7',
  },
  {
    label: 'buildRenamePreset FM3 "BLUES RIG 2" (space pad, len=32)',
    built: () => buildRenamePreset('BLUES RIG 2', 0x11),
    want: 'f0000174110128000000000000000000000000200021130a542a4c4052245164031100402010080402010040201008040201004020100804020078f7',
  },
  {
    label: 'buildSetSceneName FM3 scene 5 (0x2B, index rides paramId)',
    built: () => buildSetSceneName(5, 'BLUES RIG 2', 0x11),
    want: 'f000017411012b000000050000000000000000200021130a542a4c405224516403110040201008040201004020100804020100402010080402007ef7',
  },

  {
    label: 'buildSetGridRouting III r2c3->r2c4 connect (0x35, 2-byte edge record + 3 septets)',
    built: () => buildSetGridRouting({ op: 1, srcRow: 2, srcCol: 3, destRow: 2, destCol: 4, rows: 6 }, 0x10),
    want: 'f0000174100135000000000001000000000000020006442040f7',
  },

  // ── readPolls.ts / telemetry.ts ──────────────────────────────────────────
  {
    label: 'buildGetRawParamValue FM3 eid 199 pid 300 (0x1B raw value)',
    built: () => buildGetRawParamValue(199, 300, 0x11),
    want: 'f000017411011b0047012c0200000000000000000066f7',
  },
  {
    label: 'buildBlockDescriptorRead FM3 eid 66 (0x01)',
    built: () => buildBlockDescriptorRead(66, 0, 0x11),
    want: 'f0000174110101004200000000000000000000000056f7',
  },
  {
    label: 'buildParamInfoRead FM3 eid 66 pid 6 (0x1A)',
    built: () => buildParamInfoRead(66, 6, 0x11),
    want: 'f000017411011a00420006000000000000000000004bf7',
  },
  {
    label: 'buildTunerPoll FM3 (0x19, eid 0x23 / pid 0x02)',
    built: () => buildTunerPoll(0x11),
    want: 'f000017411011900230002000000000000000000002df7',
  },
  {
    label: 'buildOutputMeterPoll FM3 out2R (0x19, eid 0x2B / pid 0x11)',
    built: () => buildOutputMeterPoll({ addr: 0x2b, sub: 0x11 }, 0x11),
    want: 'f0000174110119002b00110000000000000000000036f7',
  },
  {
    label: 'buildBlockMonitorPoll FM3 eid 300 pid 255 (14-bit split across septets)',
    built: () => buildBlockMonitorPoll(300, 255, 0x11),
    want: 'f0000174110119002c027f010000000000000000005cf7',
  },

  // ── cache walk queries ───────────────────────────────────────────────────
  {
    label: 'buildDefQuery FM3 block 0 (0x1C definition)',
    built: () => buildDefQuery(0x11, 0, 0),
    want: 'f000017411011c000000000000000000000000000009f7',
  },
  {
    label: 'buildValueQuery FM3 eid 46 (0x00 formatted-value view)',
    built: () => buildValueQuery(0x11, 46, 0),
    want: 'f0000174110100002e0000000000000000000000003bf7',
  },
  {
    label: 'buildEnumQuery FM3 eid 46 ordinal 2 (0x1F label, c word in value septets)',
    built: () => buildEnumQuery(0x11, 46, 3, 2),
    want: 'f000017411011f002e00030002000000000000000025f7',
  },
  {
    label: 'buildBlockDescriptorQuery FM3 block 130 (effectId >= 128 split)',
    built: () => buildBlockDescriptorQuery(0x11, 130),
    want: 'f0000174110101000201000000000000000000000017f7',
  },
  {
    label: 'buildPresetNameQuery FM3 slot word 0x1000 (0x4B, c word low septets)',
    built: () => buildPresetNameQuery(0x11, 0x1000),
    want: 'f000017411014b00000000000020000000000000007ef7',
  },
  {
    label: 'buildCabBankQuery FM3 index 100 (0x9F -> two septets 1F 01, the 7-bit trap)',
    built: () => buildCabBankQuery(0x11, 100),
    want: 'f000017411011f01000000006400000000000000006ff7',
  },
  {
    label: 'buildCabBankQuery III index 100 (0x68 single-septet sub)',
    built: () => buildCabBankQuery(0x10, 100),
    want: 'f0000174100168000000000064000000000000000018f7',
  },
  {
    label: 'buildCabBankQuery FM9 index 1 (0x24 single-septet sub)',
    built: () => buildCabBankQuery(0x12, 1),
    want: 'f0000174120124010000000001000000000000000032f7',
  },
];

export function runGen3Func1ConsolidationTests(): void {
  for (const c of cases) assertHex(Array.from(c.built()), c.want, c.label);

  // The consolidation is structural, not just numeric: each migrated author's
  // output must be exactly what the shared container produces for the same
  // logical fields. If a future edit re-introduces a private header, the
  // literals above catch it first; these assertions name the cause.
  const models = [0x10, 0x11, 0x12];
  for (const model of models) {
    for (const effectId of [0, 1, 127, 128, 300, 0x3fff]) {
      for (const paramId of [0, 1, 127, 128, 300, 0x3fff]) {
        assertBytes(
          buildGetParameter(effectId, paramId, model),
          buildFunc1Request({ model, subOp: 0x09, effectId, paramId }),
          `buildGetParameter(${effectId},${paramId},${model})`,
        );
        assertBytes(
          buildBlockDescriptorRead(effectId, paramId, model),
          buildFunc1Request({ model, subOp: 0x01, effectId, paramId }),
          `buildBlockDescriptorRead(${effectId},${paramId},${model})`,
        );
        assertBytes(
          buildParamInfoRead(effectId, paramId, model),
          buildFunc1Request({ model, subOp: 0x1a, effectId, paramId }),
          `buildParamInfoRead(${effectId},${paramId},${model})`,
        );
        assertBytes(
          buildGetRawParamValue(effectId, paramId, model),
          buildFunc1Request({ model, subOp: 0x1b, effectId, paramId }),
          `buildGetRawParamValue(${effectId},${paramId},${model})`,
        );
        assertBytes(
          buildBlockMonitorPoll(effectId, paramId, model),
          buildFunc1Request({ model, subOp: 0x19, effectId, paramId }),
          `buildBlockMonitorPoll(${effectId},${paramId},${model})`,
        );
        assertBytes(
          Array.from(buildEnumQuery(model, effectId, paramId, 7)),
          buildFunc1Request({ model, subOp: 0x1f, effectId, paramId, value: 7 }),
          `buildEnumQuery(${model},${effectId},${paramId},7)`,
        );
        assertBytes(
          Array.from(buildDefQuery(model, effectId, paramId)),
          buildFunc1Request({ model, subOp: 0x1c, effectId, paramId }),
          `buildDefQuery(${model},${effectId},${paramId})`,
        );
      }
    }
  }
  // C13: VP4 is its own fn-1 plane; every gen-3 container author here refuses it
  // rather than emitting a misfielded (sub-op read as eid) frame.
  for (const build of [
    () => buildGetParameter(1, 2, 0x14),
    () => buildBlockDescriptorRead(1, 2, 0x14),
    () => buildParamInfoRead(1, 2, 0x14),
    () => buildDefQuery(0x14, 1, 2),
  ]) {
    let threw = false;
    try {
      build();
    } catch (err) {
      threw = /vp4-length-header/.test((err as Error).message);
    }
    assert(threw, 'a gen-3 container author emitted a VP4 frame');
  }
  // 0x35: the tail is the container's 2-byte payload re-packed (0d 11 for
  // this shape) — the mapping that keeps the 26-byte frame identical.
  assertBytes(
    buildSetGridRouting({ op: 1, srcRow: 2, srcCol: 3, destRow: 2, destCol: 4, rows: 6 }, 0x10),
    buildFunc1Request({ model: 0x10, subOp: 0x35, value: 1, payload: [0x0d, 0x11] }),
    'buildSetGridRouting 6-row r2c3->r2c4',
  );
  assertBytes(
    buildSetGridRouting({ op: 2, srcRow: 1, srcCol: 1, destRow: 4, destCol: 3, rows: 4 }, 0x10),
    buildFunc1Request({ model: 0x10, subOp: 0x35, value: 2, payload: Array.from(decodeSeptetStream([0x00, 0x01, 0x60], 2)) }),
    'buildSetGridRouting 4-row r1c1->r4c3',
  );

  for (const meter of GEN3_OUTPUT_METERS) {
    for (const model of models) {
      assertBytes(
        buildOutputMeterPoll(meter, model),
        buildFunc1Request({ model, subOp: 0x19, effectId: meter.addr, paramId: meter.sub }),
        `buildOutputMeterPoll(${meter.role},${model})`,
      );
    }
  }
}
