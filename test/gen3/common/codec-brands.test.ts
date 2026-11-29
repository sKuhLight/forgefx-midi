/**
 * C3 + C4 + P490 — TYPE-BRANDED CODECS AND THE 490-BYTE CONTAINER PACKER.
 *
 * C3: the four codec ROLES are branded (`Septet7`, `Septet14Le`,
 * `ParamValueSeptets`/`ValuePayloadSeptets`, `ContainerSeptets`). The compile-time
 * gates live in `src/shared/codecs.ts` (`@ts-expect-error` call sites), so
 * `npm run build` proves a container block cannot be passed to a value decoder
 * and vice versa. This suite proves the runtime halves:
 *   - P650 5-to-4 and P490 8-to-7 both round-trip;
 *   - the P490 packer round-trips against a REAL 490-profile block (AM4 fw 2.02,
 *     frame 6,995 of the shipped update stream — 480 septets ↔ 420 bytes);
 *   - each profile's block read with the OTHER profile's packer is rejected;
 *   - FM3/FM9/AM4/VP4 wire hashes are unchanged (byte identity).
 *
 * C4: container PROFILE and value CODEC are independent selectors. A synthetic
 * P650-container + sliding-value profile round-trips both halves; host CPU does
 * not select either; VP4's value codec stays OPEN (both readings pinned).
 *
 * Fixture provenance: `fas-re/sysex-evaluation/multidevice/artifacts/firmware/
 * am4/AM4_firmware_v2p02.syx` (sha256 `20bc0a34…a242aa`, matching the vendor
 * `.sha256`). The fixture below is ONE 490-byte `0x7E` frame (model `0x15`),
 * selected as the highest-entropy block of the 7,157 blocks so the round-trip
 * exercises varied bit patterns rather than a zero-filled erase block.
 */
import { createHash } from 'node:crypto';

import { fractalChecksum } from '../../../src/shared/checksum.js';
import {
  P490_BLOCK_SEPTETS,
  P650_BLOCK_SEPTETS,
  asContainerSeptets,
  asImageBytes,
  asParamValueSeptets,
  decodeF32in5Septets,
  decodeSeptet14Le,
  decodeSeptet7,
  encodeF32in5Septets,
  encodeSeptet14Le,
  encodeSeptet7,
  pack5to4Lsb,
  pack8to7Msb,
  packP490Block,
  packP650Block,
  packSliding8to7,
  unpack5to4Lsb,
  unpack8to7Msb,
  unpackP490Block,
  unpackP650Block,
} from '../../../src/shared/codecs.js';
import { buildFunc1Request } from '../../../src/gen3/common/container.js';
import { buildSetFloatParam } from '../../../src/am4/setParam.js';
import { buildVp4SetParam } from '../../../src/gen3/vp4/setParam.js';
import { DEVICE_PROFILES } from '../../../src/core/protocol/registry/index.js';
import {
  UnknownContainerProfileError,
  ValueCodecOpenError,
  assertCodecProfileConsistency,
  containerOf,
  deviceCodecSelection,
  selectCodecs,
  valueCodecOf,
  type CodecProfileLike,
} from '../../../src/gen3/common/deviceCodecs.js';

/** AM4 fw 2.02 `0x7E` block 6,995 (490 B): F0 00 01 74 15 7E | 60 03 | 480 B | cs F7. */
const AM4_P490_FRAME_HEX = [
  'f0000174157e60031f6e7c242b327775560b573c533a413a1827600b440179361d290e62096e67502a0e6a2c640c7706',
  '2d69073e101a6a3b6c2f73535f0a09081d4d1056296c4b72164e6d0e0060771f3f44473526441a3b0a7400435d797a09',
  '1d5c6c01216e5b470a4e660e49687624080d473a2b63123a403c5563380311325d0f6544456f7942452e757656027616',
  '3e39373d2028233c3f58032b66524c115e0813003d7074347d2e760427127700317037342842393b5f5e0e7b5a527022',
  '5d647e3f2d6a5b69626e4b7e247e75450213772b297b41392c2d612355665b291d2a1401396e3512250e6e416c307702',
  '642a673d2c27223b101b1f335d5078041e18062f696f74477c40273f727f543b39191c135e7b5b471d62393a496c6863',
  '460e621c72787642150f473b1128783b474227335b72042c1d743431796d3158114e6f4f082876356646673a2468203b',
  '53597c5350430f041d09416129693811756e0c4a2f0e73480e53572c361e0f3a5e19571b5066175f5d015d0e1568485e',
  '736e4f463f4e7405040057343654433b2d0c492b580232775d715008656f656d4b2e7519051277040f2c173d51370d3b',
  '68203a1b587877445d41586b3d6c090f572e69213d2676174125373467120d3b23526c0b5a0166385d535800256c6d08',
  '632e57030236750010f7',
].join('');

const AM4_FRAME_SHA256 = 'ba78a8026db7a8017edae73afc2cb3cc8bc60b00b6a4ff8cf17451c93c84450e';
const AM4_PAYLOAD_SHA256 = '8359b9cf7afc9cf296d910889854ea940fff8f64422d458f01e3918f238e5716';
const AM4_RAW420_SHA256 = '7f3692905eccb80f4c227dc0b8cf0a091ee2f22dc281bd9ed5c02501462b597e';

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(msg);
}

function expectThrows(fn: () => unknown, pattern: RegExp, label: string): void {
  let message = '';
  try {
    fn();
  } catch (err) {
    message = (err as Error).message;
    if (!pattern.test(message)) throw new Error(`${label}: wrong error: ${message}`);
    return;
  }
  throw new Error(`${label}: expected a throw, got none`);
}

function parseHex(hex: string): Uint8Array {
  if (hex.length % 2 !== 0) throw new Error('odd hex length');
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function hexOf(bytes: ArrayLike<number>): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** Deterministic P650 payload (512 bytes) — varied bytes, no external fixture. */
function p650Payload(): Uint8Array {
  const out = new Uint8Array(512);
  for (let i = 0; i < out.length; i++) out[i] = (i * 37 + 11) & 0xff;
  return out;
}

function fact<T>(v: T): { v: T; e: 'Offline-validated'; pv: boolean; src: string } {
  return { v, e: 'Offline-validated', pv: false, src: 'package 17 synthetic mixed profile' };
}

const cases: Array<() => void> = [

  // ── The four roles: named entry points exist and stay in their lane ────────
  () => {
    assert(decodeSeptet7(encodeSeptet7(0x7f)) === 0x7f, '7-bit codec round-trip');
    expectThrows(() => encodeSeptet7(0x80), /7-bit septet/, 'encodeSeptet7(0x80)');
    expectThrows(() => encodeSeptet7(1.5), /7-bit septet/, 'encodeSeptet7(1.5)');

    const pair = encodeSeptet14Le(0x2abd);
    assert(pair.length === 2 && decodeSeptet14Le(pair) === 0x2abd, '14-bit LE pair round-trip');
    expectThrows(() => encodeSeptet14Le(0x4000), /out of range/, 'encodeSeptet14Le(0x4000)');

    const value = encodeF32in5Septets(1.0);
    assert(value.length === 5 && decodeF32in5Septets(value) === 1, 'f32-in-5-septet round-trip');
    expectThrows(() => asParamValueSeptets([1, 2, 3, 4]), /exactly 5 septets/, '4-septet value');
  },

  // ── P650 5-to-4 container packer (FM3/FM9 profile) ─────────────────────────
  () => {
    const raw = p650Payload();
    const block = packP650Block(asImageBytes(raw));
    assert(block.length === P650_BLOCK_SEPTETS, `P650 block is ${P650_BLOCK_SEPTETS} septets, got ${block.length}`);
    for (let g = 0; g < block.length / 5; g++) {
      assert(block[g * 5 + 4] <= 0x0f, `P650 group ${g} fifth septet exceeds 0x0F`);
    }
    assert(hexOf(unpackP650Block(block)) === hexOf(raw), 'P650 block round-trip is byte-identical');
  },

  () => {
    // The 5-to-4 group is the SAME wire shape as a 32-bit value field, but a
    // different ROLE: prove the bytes agree and the brands differ at build time.
    const four = asImageBytes([0xde, 0xad, 0xbe, 0xef]);
    assert(hexOf(pack5to4Lsb(four)) === '5e5b7a7d0e', 'P650 group of DE AD BE EF');
    expectThrows(() => pack5to4Lsb(asImageBytes(new Uint8Array(5))), /4-byte groups/, 'non-group payload');
  },

  // ── P490 8-to-7 container packer, against a REAL AM4 490-profile block ────
  () => {
    const frame = parseHex(AM4_P490_FRAME_HEX);
    assert(frame.length === 490, `fixture frame is 490 bytes, got ${frame.length}`);
    assert(sha256(frame) === AM4_FRAME_SHA256, 'fixture frame sha256 drifted');
    assert(frame[0] === 0xf0 && frame[489] === 0xf7, 'fixture framing');
    assert(frame[4] === 0x15 && frame[5] === 0x7e, 'fixture is AM4 model 0x15 fn 0x7E');
    assert(frame[6] === 0x60 && frame[7] === 0x03, 'fixture payload prefix is 60 03');
    assert(fractalChecksum(Array.from(frame.subarray(0, 488))) === (frame[488] & 0x7f), 'fixture XOR checksum');
  },

  () => {
    const frame = parseHex(AM4_P490_FRAME_HEX);
    const payload = frame.subarray(8, 488);
    assert(payload.length === 480, 'payload is 480 septets');
    assert(sha256(Uint8Array.from(payload)) === AM4_PAYLOAD_SHA256, 'payload sha256 drifted');

    const block = asContainerSeptets(payload);
    const raw = unpackP490Block(block);
    assert(raw.length === 420, `P490 block is 420 raw bytes, got ${raw.length}`);
    assert(sha256(raw) === AM4_RAW420_SHA256, 'unpacked 420-byte sha256 drifted');

    const repacked = packP490Block(raw);
    assert(repacked.length === P490_BLOCK_SEPTETS, 'repacked block is 480 septets');
    assert(hexOf(repacked) === hexOf(payload), 'P490 encode(decode(block)) is BYTE-IDENTICAL to the AM4 block');
    assert(hexOf(unpackP490Block(repacked)) === hexOf(raw), 'P490 decode(encode(raw)) is byte-identical');
  },

  () => {
    const frame = parseHex(AM4_P490_FRAME_HEX);
    const payload = frame.subarray(8, 488);
    const raw = unpackP490Block(asContainerSeptets(payload));
    // Generic (non-block) entry points share the same law.
    const generic = pack8to7Msb(asImageBytes(raw));
    assert(hexOf(generic) === hexOf(payload), 'pack8to7Msb == packP490Block on the 420-byte payload');
    assert(hexOf(unpack8to7Msb(generic)) === hexOf(raw), 'unpack8to7Msb default length is the exact 420 bytes');
    // ceil(n*8/7) law, spot-checked at the block edges and small sizes.
    assert(pack8to7Msb(asImageBytes(new Uint8Array(0))).length === 0, 'empty stream');
    assert(pack8to7Msb(asImageBytes(new Uint8Array(4))).length === 5, '4 bytes -> 5 septets');
    assert(pack8to7Msb(asImageBytes(new Uint8Array(7))).length === 8, '7 bytes -> 8 septets');
    assert(pack8to7Msb(asImageBytes(new Uint8Array(420))).length === 480, '420 bytes -> 480 septets');
    assert(pack8to7Msb(asImageBytes(new Uint8Array(512))).length === 586, '512 bytes -> 586 septets (P650 is NOT this law)');
  },

  // ── Cross-profile rejection (both directions) ──────────────────────────────
  () => {
    const am4Block = asContainerSeptets(parseHex(AM4_P490_FRAME_HEX).subarray(8, 488));
    expectThrows(
      () => unpack5to4Lsb(am4Block),
      /0x0F|fifth septet/,
      'unpack5to4Lsb(AM4 P490 block) must detect the nibble violation',
    );
  },

  () => {
    const p650 = packP650Block(asImageBytes(p650Payload()));
    expectThrows(
      () => unpackP490Block(asContainerSeptets(p650)),
      /P490 block|490-profile/,
      'unpackP490Block(P650 block)',
    );
    const am4Block = asContainerSeptets(parseHex(AM4_P490_FRAME_HEX).subarray(8, 488));
    expectThrows(
      () => unpackP650Block(am4Block),
      /P650 block/,
      'unpackP650Block(AM4 P490 block)',
    );
    expectThrows(
      () => packP490Block(asImageBytes(p650Payload())),
      /420/,
      'packP490Block(512-byte P650 payload)',
    );
    expectThrows(
      () => unpack8to7Msb(asContainerSeptets([0, 0, 0, 0, 0]), 5),
      /does not fit/,
      'unpack8to7Msb(declared length beyond capacity)',
    );
  },

  // ── C4: container profile from the registry ────────────────────────────────
  () => {
    assert(containerOf('fm3') === 'P650', 'fm3 is P650');
    assert(containerOf('fm9') === 'P650', 'fm9 is P650 (C4 acceptance)');
    assert(containerOf('vp4') === 'P490', 'vp4 is P490 (C4 acceptance)');
    assert(containerOf('am4') === 'P490', 'am4 is P490');
    assert(containerOf('axe-fx-iii') === 'P490', 'III is P490');
    assert(containerOf(0x11) === 'P650' && containerOf(0x14) === 'P490', 'model-byte lookup agrees');
  },

  () => {
    const fm3 = deviceCodecSelection('fm3');
    assert(fm3.container.name === 'pack5to4-lsb', 'FM3 selects the P650 packer');
    assert(fm3.container.blockSeptets === 640 && fm3.container.payloadBytes === 512, 'FM3 P650 geometry');
    assert(fm3.container.headerPayloadSeptets === 8, 'FM3 P650 header width');
    assert(fm3.value.name === 'f32-5septet' && fm3.value.qualified, 'FM3 value codec is f32-5septet');
  },

  () => {
    const am4 = deviceCodecSelection('am4');
    assert(am4.container.name === 'pack8to7-msb', 'AM4 selects the P490 packer');
    assert(am4.container.blockSeptets === 480 && am4.container.payloadBytes === 420, 'AM4 P490 geometry');
    assert(am4.container.headerPayloadSeptets === 5, 'AM4 P490 header width');
    assert(am4.value.name === 'sliding-8to7' && am4.value.qualified, 'AM4 value codec is sliding-8to7');

    const wire = am4.value.encodeFloat(0.515625);
    assert(wire instanceof Uint8Array && wire.length === 5, 'AM4 float value packs to 5 septets');
    assert(am4.value.decodeFloat(wire) === 0.515625, 'AM4 value float round-trip');
  },

  () => {
    // Firmware-confirmed count law: hdr4 = 36 -> 42 septets.
    const name = new Uint8Array(36).map((_, i) => (i * 5 + 1) & 0xff);
    assert(packSliding8to7(name).length === 42, '36 raw bytes -> 42 sliding septets');
    assert(packSliding8to7(new Uint8Array(4)).length === 5, '4 raw bytes -> 5 sliding septets');
  },

  // ── C4: value codec selection + VP4-F7 stays OPEN ──────────────────────────
  () => {
    const vp4 = deviceCodecSelection('vp4');
    assert(vp4.value.name === 'open' && vp4.value.state === 'open', 'VP4 value codec is open');
    assert(!vp4.value.qualified, 'VP4 values are not qualified');
    assert(vp4.value.readings.length === 2, 'both VP4 readings are exposed');
    assert(valueCodecOf('vp4').state === 'open', 'valueCodecOf agrees with the registry');
    expectThrows(() => vp4.value.encodeFloat(1), /OPEN/, 'VP4 encode must refuse');
    let openErr: unknown;
    try {
      vp4.value.decodeFloat(asParamValueSeptets([0, 0, 0x10, 0x03, 0x78]));
    } catch (err) {
      openErr = err;
    }
    assert(openErr instanceof ValueCodecOpenError, 'VP4 decode throws ValueCodecOpenError');
  },

  () => {
    const captured = asParamValueSeptets([0x00, 0x00, 0x10, 0x03, 0x78]);
    const readings = deviceCodecSelection('vp4').value.readings;
    assert(readings[0].decode(captured) === 0.515625, 'swapped 4-in-5 reading pins 0.515625');
    assert(readings[1].decode(captured) === 1.0, 'continuous 8-to-7 reading pins exactly 1.0f');
  },

  // ── C4: the two selectors are INDEPENDENT (synthetic mixed profile) ────────
  () => {
    const mixed: CodecProfileLike = {
      transport: { containerProfile: 'P650' },
      transfer: { containerProfile: 'P650', blockSeptets: fact(640), headerPayloadSeptets: fact(8) },
      parameterPlane: { valueCodec: { name: 'sliding-8to7', state: 'validated' } },
    };
    const selection = selectCodecs(mixed);
    assert(selection.container.profile === 'P650', 'mixed profile keeps P650 container');
    assert(selection.value.name === 'sliding-8to7', 'mixed profile keeps sliding value codec');

    const raw = p650Payload();
    assert(
      hexOf(selection.container.unpack(selection.container.pack(asImageBytes(raw)))) === hexOf(raw),
      'mixed profile: P650 container round-trips 512 bytes',
    );
    const wire = selection.value.encodeFloat(0.25);
    assert(selection.value.decodeFloat(wire) === 0.25, 'mixed profile: sliding value round-trips');
  },

  () => {
    // Flip ONE selector and prove the other is untouched.
    const p650f32: CodecProfileLike = {
      transport: { containerProfile: 'P650' },
      transfer: { containerProfile: 'P650', blockSeptets: fact(640), headerPayloadSeptets: fact(8) },
      parameterPlane: { valueCodec: { name: 'f32-5septet', state: 'validated' } },
    };
    const p490f32: CodecProfileLike = {
      transport: { containerProfile: 'P490' },
      transfer: { containerProfile: 'P490', blockSeptets: fact(480), headerPayloadSeptets: fact(5) },
      parameterPlane: { valueCodec: { name: 'f32-5septet', state: 'validated' } },
    };
    assert(selectCodecs(p650f32).container.name === 'pack5to4-lsb', 'P650 container, regardless of value');
    assert(selectCodecs(p490f32).container.name === 'pack8to7-msb', 'P490 container, regardless of value');
    assert(selectCodecs(p650f32).value.name === 'f32-5septet', 'value codec unaffected by container 1');
    assert(selectCodecs(p490f32).value.name === 'f32-5septet', 'value codec unaffected by container 2');
  },

  () => {
    const unknown: CodecProfileLike = {
      transport: { containerProfile: 'unknown' },
      transfer: { containerProfile: 'unknown', blockSeptets: fact(null), headerPayloadSeptets: fact(null) },
      parameterPlane: { valueCodec: { name: 'open', state: 'open' } },
    };
    let err: unknown;
    try {
      selectCodecs(unknown);
    } catch (e) {
      err = e;
    }
    assert(err instanceof UnknownContainerProfileError, 'unknown container profile throws explicitly');
    expectThrows(() => selectCodecs(unknown, 'probe'), /no packer|does not pin blockSeptets/, 'unknown stays explicit');
  },

  () => {
    // hostCpu/dsp are DISCOVERY facts; they must not select the container law.
    assert(
      DEVICE_PROFILES.fm3.discovery.hostCpu.includes('ARM') && DEVICE_PROFILES.am4.discovery.hostCpu.includes('ARM'),
      'FM3 and AM4 are both ARM-hosted',
    );
    assert(
      DEVICE_PROFILES.fm3.transport.containerProfile === 'P650' &&
        DEVICE_PROFILES.am4.transport.containerProfile === 'P490',
      'yet they sit on different container profiles — "650=ARM" is not encoded',
    );
    const swapped = {
      ...DEVICE_PROFILES.am4,
      discovery: { ...DEVICE_PROFILES.am4.discovery, hostCpu: 'a deliberately different CPU' },
    };
    assert(containerOf('am4') === selectCodecs(swapped).container.profile, 'hostCpu change does not move the container');
    assert(selectCodecs(swapped).container.profile === 'P490', 'AM4 stays P490 after a hostCpu edit');
    assertCodecProfileConsistency();
  },

  // ── BYTE IDENTITY: the wire hashes of the shipped codecs do not move ──────
  () => {
    const fm3len0 = buildFunc1Request({ model: 0x11, subOp: 0x2e, effectId: 0, paramId: 0 });
    assert(fm3len0.length === 23, 'FM3 func1 len-0 frame is 23 bytes');
    assert(
      sha256(Uint8Array.from(fm3len0)) === '8aa844069f5f01dbea8f2c0d6dc98ef7af366b69cb46ba367cd4255223216ba7',
      'FM3 func1 len-0 byte identity',
    );

    const fm3payload = buildFunc1Request({
      model: 0x11,
      subOp: 0x2e,
      effectId: 1,
      paramId: 2,
      value: 0x3f800000,
      tail: 7,
      payload: Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8, 9]),
    });
    assert(
      sha256(Uint8Array.from(fm3payload)) === 'da652ede7cc0be083b9ff94082e039c954645820ec38276f3b477a847ffda548',
      'FM3 func1 payload byte identity',
    );

    const fm9payload = buildFunc1Request({
      model: 0x12,
      subOp: 0x2e,
      payload: Uint8Array.from([9, 8, 7, 6, 5, 4, 3, 2, 1]),
    });
    assert(
      sha256(Uint8Array.from(fm9payload)) === '7cd661210a22255598c8f9cea32cbce13903dd7bb2f7f2be49c591788dd27e38',
      'FM9 func1 payload byte identity',
    );

    const am4 = buildSetFloatParam({ pidLow: 5, pidHigh: 2 }, 5.5);
    assert(
      sha256(Uint8Array.from(am4)) === 'e378152a72445acea2cf7cdcf3d2b4f1afc98228f66b8332515543dd03af4795',
      'AM4 value frame byte identity',
    );

    const vp4 = buildVp4SetParam(7, 3, 0.515625);
    assert(
      sha256(Uint8Array.from(vp4)) === '1e594d00330c0f653c99e195e508bde6377359de9a11b3b576cfab12edffc295',
      'VP4 value frame byte identity',
    );
  },
];

export const CODEC_BRANDS_CASE_COUNT = cases.length;

export async function runCodecBrandsTests(): Promise<void> {
  for (let i = 0; i < cases.length; i++) {
    try {
      cases[i]();
    } catch (err) {
      throw new Error(
        `gen3/common codec brands case ${i + 1}/${cases.length} failed: ${(err as Error).message}`,
      );
    }
  }
}
