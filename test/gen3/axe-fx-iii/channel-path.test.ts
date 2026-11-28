/**
 * CHANNEL-SET PATH GUARD — audit D-06 / catalogue `func:0x01/sub:0x16`.
 *
 * The catalogue records func-1 sub 0x16 as a CONSTANT STATUS-5 STUB on FM3
 * firmware 13.00-beta-3 (C-03, M-17): the handler never runs, so a channel
 * write sent that way is rejected and nothing changes. The supported channel
 * write is func 0x0B SET (`func:0x0B`, hardware-exercised).
 *
 * This suite pins the gate:
 *   - 0x16 is on `GEN3_GATED_SUBOPS` with a reason pointing at func 0x0B;
 *   - the production codec has NO `buildSetChannelNative` member;
 *   - the package barrel does NOT export the 0x16 builder;
 *   - the real channel writes (`buildSetChannel` / `buildGetChannel`) use
 *     func 0x0B, and the production writer calls that op;
 *   - the captured 0x16 frame stays reproducible offline (module-local only).
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildSetChannel,
  buildGetChannel,
  createModernFractalCodec,
  FN_SET_GET_CHANNEL,
} from '../../../src/gen3/axe-fx-iii/index.js';
import * as iiiBarrel from '../../../src/gen3/axe-fx-iii/index.js';
import { GEN3_GATED_SUBOPS } from '../../../src/gen3/common/index.js';
import { buildSetChannelNativeUnverified } from '../../../src/gen3/axe-fx-iii/setParam.js';
import { fractalChecksum } from '../../../src/shared/checksum.js';

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'src');

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(msg);
}

function hex(bytes: readonly number[]): string {
  return bytes.map((b) => b.toString(16).padStart(2, '0')).join('');
}

const cases: Array<() => void> = [];

// 1. 0x16 is gated, and the gate points at the working op.
cases.push(() => {
  const gate = GEN3_GATED_SUBOPS.find((g) => g.subOp === 0x16);
  assert(gate !== undefined, 'func-1 sub 0x16 is not on GEN3_GATED_SUBOPS');
  assert(gate!.id === 'func:0x01/sub:0x16', `gate id ${gate!.id} is not the catalogue id`);
  assert(gate!.reason.length > 0, 'the 0x16 gate has no reason');
  assert(gate!.reason.includes('status-5'), `the 0x16 gate must name the FW13S status-5 reject: ${gate!.reason}`);
  assert(gate!.reason.includes('0x0B'), `the 0x16 gate must point at the func 0x0B channel path: ${gate!.reason}`);
});

// 2. No 0x16 builder on the production codec (all three grid model bytes).
cases.push(() => {
  for (const model of [0x10, 0x11, 0x12] as const) {
    const codec = createModernFractalCodec(model);
    assert(!('buildSetChannelNative' in codec), `codec 0x${model.toString(16)} still exposes the gated 0x16 builder`);
    assert(typeof codec.buildSetChannel === 'function', `codec 0x${model.toString(16)} lost the func 0x0B channel builder`);
  }
});

// 3. The package barrel no longer exports the 0x16 builder or its sub-op const.
cases.push(() => {
  assert(!('buildSetChannelNative' in iiiBarrel), 'the package barrel still exports buildSetChannelNative (0x16)');
  assert(!('buildSetChannelNativeUnverified' in iiiBarrel), 'the gated 0x16 builder leaked into the barrel');
  assert(!('SUB_ACTION_SET_CHANNEL_NATIVE' in iiiBarrel), 'the barrel still advertises the rejected 0x16 sub-op constant');
});

// 4. The real channel SET is func 0x0B `[eid:14LE, channel]`, never func 0x01.
cases.push(() => {
  const frame = buildSetChannel(58, 1, 0x11);
  const want = 'f0000174110b3a000124f7';
  assert(hex(frame) === want, `buildSetChannel(58,1,0x11)\n  got:  ${hex(frame)}\n  want: ${want}`);
  assert(frame[5] === FN_SET_GET_CHANNEL, `channel SET func byte 0x${frame[5].toString(16)} is not 0x0B`);
  assert(frame[5] !== 0x01, 'channel SET must not use the func-1 envelope');
  assert(frame[8] === 1, 'channel selector byte must carry the channel index');
  assert(frame[frame.length - 2] === fractalChecksum(frame.slice(0, -2)), 'channel SET checksum must validate');

  const get = buildGetChannel(58, 0x11);
  assert(get[5] === FN_SET_GET_CHANNEL, 'channel GET must use func 0x0B');
  assert(get[8] === 0x7f, 'channel GET selector must be the 0x7F query sentinel');
});

// 5. The production writer drives the func 0x0B builder — a source-level guard.
cases.push(() => {
  const writer = readFileSync(join(SRC, 'devices', 'gen3', 'writer.ts'), 'utf8');
  assert(writer.includes('codec.buildSetChannel('), 'gen3 writer no longer calls codec.buildSetChannel (func 0x0B)');
  assert(!writer.includes('buildSetChannelNative'), 'gen3 writer references the gated 0x16 builder');
});

// 6. The captured 0x16 frame is preserved for offline research only.
cases.push(() => {
  const frame = buildSetChannelNativeUnverified(58, 1, 0x11);
  const want = 'f0000174110116003a00000001000000000000000038f7';
  assert(hex(frame) === want, `captured 0x16 frame drifted\n  got:  ${hex(frame)}\n  want: ${want}`);
  assert(frame[5] === 0x01 && frame[6] === 0x16 && frame[7] === 0x00, '0x16 captured frame must stay the fn-1 sub 16 00 shape');
});

export const GEN3_CHANNEL_PATH_CASE_COUNT = cases.length;

export function runGen3ChannelPathTests(): void {
  cases.forEach((run, i) => {
    try {
      run();
    } catch (err) {
      throw new Error(`gen-3 channel-path case ${i + 1}/${cases.length} failed: ${(err as Error).message}`);
    }
  });
}
