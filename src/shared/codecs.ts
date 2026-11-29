/**
 * THE FOUR NAMED SEPTET CODECS (W-CORE C3) — one role, one name, one brand.
 *
 *   role                       canonical pair                          brand
 *   -------------------------  --------------------------------------  -------------------
 *   7-bit integer              encodeSeptet7 / decodeSeptet7           Septet7
 *   14-bit LE word             encodeSeptet14Le / decodeSeptet14Le     Septet14Le
 *   5-septet f32 VALUE         encodeF32in5Septets / decodeF32in5...   ParamValueSeptets
 *   8→7 CONTAINER packer       pack8to7Msb / unpack8to7Msb             ContainerSeptets
 *
 * The P650 container (FM3/FM9 650-byte frame) is the same ROLE with a different
 * LAW: `pack5to4Lsb` / `unpack5to4Lsb` (groups of 5 septets → 4 raw bytes). The
 * P490 container (III/AM4/VP4 490-byte frame) is the continuous 8→7 bitstream,
 * exposed as `packP490Block` / `unpackP490Block` at the profile block geometry
 * (480 septets ↔ 420 raw bytes, an exact 3360-bit fit).
 *
 * This module is additive at the wire level: every packer keeps the exact bit
 * operations already shipped in `shared/septetStream.ts` (P490) and
 * `shared/packValue.ts` (AM4 value plane). The brands are compile-time only, so
 * FM3/FM9 goldens are byte-identical by construction.
 *
 * The *value plane* also contains AM4's sliding-window payload codec
 * (`packSliding8to7` / `unpackSliding8to7`, branded `ValuePayloadSeptets`).
 * It is deliberately NOT `ContainerSeptets`; that distinction is the C3 fix.
 *
 * Pure code, browser-safe (no Node imports).
 */
import {
  asContainerSeptets,
  asImageBytes,
  asParamValueSeptets,
  asSeptet7,
  asValuePayloadSeptets,
  type ContainerImageBytes,
  type ContainerSeptets,
  type ParamValueSeptets,
  type Septet7,
  type Septet14Le,
  type ValuePayloadSeptets,
} from './codecBrands.js';
import { decode14, encode14 } from './septet16.js';
import { decode5SeptetFloat32, encode5SeptetFloat32, float32Bits, pack5Septet32 } from './septet32.js';
import { decodeSeptetStream, encodeSeptetStream } from './septetStream.js';
import { packValueChunked, unpackValueChunked } from './packValue.js';

export type {
  ContainerImageBytes,
  ContainerSeptets,
  ParamValueSeptets,
  Septet7,
  Septet14Le,
  ValuePayloadSeptets,
} from './codecBrands.js';
export {
  asContainerSeptets,
  asImageBytes,
  asParamValueSeptets,
  asSeptet7,
  asSeptet14Le,
  asValuePayloadSeptets,
} from './codecBrands.js';

// ── 1. 7-bit integer ─────────────────────────────────────────────────────────

/**
 * The SysEx data-byte codec: one integer `0..0x7F`. Rejects (never masks) an
 * out-of-range value — silent masking is how the 0x9B sub-op trap happened.
 */
export function encodeSeptet7(value: number): Septet7 {
  return asSeptet7(value, 'encodeSeptet7');
}

/** Inverse of {@link encodeSeptet7}; the brand guarantees the range. */
export function decodeSeptet7(septet: Septet7): number {
  return septet;
}

// ── 2. 14-bit little-endian pair ─────────────────────────────────────────────

/** Encode a 14-bit word as `[low 7 bits, high 7 bits]`. */
export function encodeSeptet14Le(value: number): Septet14Le {
  return encode14(value);
}

/** Decode the branded 14-bit pair back to its word. */
export function decodeSeptet14Le(pair: Septet14Le): number {
  return decode14(pair[0], pair[1]);
}

// ── 3. value plane — 5-septet f32 ────────────────────────────────────────────

/**
 * Encode an IEEE-754 float32 as the gen-3 five LSB-first septets
 * (`v = s0 | s1<<7 | s2<<14 | s3<<21 | s4<<28`).
 */
export function encodeF32in5Septets(value: number): ParamValueSeptets {
  return pack5Septet32(float32Bits(value));
}

/** Decode a branded 5-septet VALUE field back to its float32. */
export function decodeF32in5Septets(value: ParamValueSeptets): number {
  const [s0, s1, s2, s3, s4] = value;
  return decode5SeptetFloat32(s0, s1, s2, s3, s4);
}

/**
 * Adopt a frame's 5 value septets as the VALUE brand. Use this at reply bytes
 * 12..16 instead of casting a raw block; the length check is what keeps a
 * container block out.
 */
export function adoptF32in5Septets(septets: ArrayLike<number>): ParamValueSeptets {
  return asParamValueSeptets(septets, 'adoptF32in5Septets');
}

/**
 * AM4 value-plane payload codec: sliding-window 8→7. `ceil(n*8/7)` septets,
 * with the carry restarted every 7 raw bytes (firmware-confirmed at
 * `0x7FFE3C40` / loops `0x7FFE3CAC`/`0x7FFE3CF0`). The result is a VALUE
 * payload, not a container block.
 */
export function packSliding8to7(raw: Uint8Array | readonly number[]): ValuePayloadSeptets {
  return asValuePayloadSeptets(packValueChunked(Uint8Array.from(raw)), 'packSliding8to7');
}

/** Inverse of {@link packSliding8to7}; `rawLength` is the header's raw byte count. */
export function unpackSliding8to7(
  wire: ValuePayloadSeptets,
  rawLength: number,
): Uint8Array {
  if (!Number.isInteger(rawLength) || rawLength < 0) {
    throw new Error(`unpackSliding8to7: rawLength ${rawLength} is not a byte count`);
  }
  return unpackValueChunked(Uint8Array.from(wire), rawLength);
}

// ── 4. container plane — the two profile packers ─────────────────────────────

/** P650 (FM3/FM9) block geometry: 5 septets → 4 bytes, 640 septets = 512 bytes. */
export const P650_BLOCK_SEPTETS = 640;
/** P490 (III/AM4/VP4) block geometry: 480 septets = 420 bytes (exact 3360 bits). */
export const P490_BLOCK_SEPTETS = 480;

/**
 * P650 container packer: 5 septets → 4 bytes, LSB-first,
 * `value = s0 | s1<<7 | s2<<14 | s3<<21 | s4<<28`, and the fifth septet must be
 * `≤ 0x0F`. This is the FM3/FM9 650-byte-frame law, NOT the f32 value field
 * (which is the same 5 septets but a VALUE role) and NOT the P490 bitstream.
 *
 * `raw` must be a whole number of 4-byte groups (the 512-byte frame payload).
 */
export function pack5to4Lsb(raw: ContainerImageBytes): ContainerSeptets {
  if (raw.length % 4 !== 0) {
    throw new Error(
      `pack5to4Lsb: ${raw.length} raw bytes is not a whole number of 4-byte groups ` +
        '(a P650 payload is 512 bytes = 128 groups)',
    );
  }
  const out = new Uint8Array((raw.length / 4) * 5);
  for (let group = 0; group < raw.length / 4; group++) {
    const base = group * 4;
    const value =
      (raw[base] | (raw[base + 1] << 8) | (raw[base + 2] << 16) | (raw[base + 3] << 24)) >>> 0;
    out[group * 5] = value & 0x7f;
    out[group * 5 + 1] = (value >>> 7) & 0x7f;
    out[group * 5 + 2] = (value >>> 14) & 0x7f;
    out[group * 5 + 3] = (value >>> 21) & 0x7f;
    out[group * 5 + 4] = (value >>> 28) & 0x0f;
  }
  return asContainerSeptets(out, 'pack5to4Lsb');
}

/**
 * P650 inverse. Rejects a stream whose length is not a multiple of 5 or whose
 * fifth septet carries bits above 0x0F — a P490 block fails that check on real
 * data (roughly half its groups), which is the documented cross-profile
 * negative test.
 */
export function unpack5to4Lsb(septets: ContainerSeptets): ContainerImageBytes {
  if (septets.length % 5 !== 0) {
    throw new Error(
      `unpack5to4Lsb: ${septets.length} septets is not a whole number of 5-septet groups ` +
        '(a P650 block is 640 septets = 128 groups)',
    );
  }
  const out = new Uint8Array((septets.length / 5) * 4);
  for (let group = 0; group < septets.length / 5; group++) {
    const base = group * 5;
    const fifth = septets[base + 4] ?? 0;
    if (fifth > 0x0f) {
      throw new Error(
        `unpack5to4Lsb: group ${group} has a fifth septet of 0x${fifth.toString(16)} (> 0x0F) — ` +
          'this is not a P650 5-to-4 block (a P490 continuous 8-to-7 block fails here)',
      );
    }
    const value =
      ((septets[base] ?? 0) |
        ((septets[base + 1] ?? 0) << 7) |
        ((septets[base + 2] ?? 0) << 14) |
        ((septets[base + 3] ?? 0) << 21) |
        (fifth << 28)) >>>
      0;
    out[group * 4] = value & 0xff;
    out[group * 4 + 1] = (value >>> 8) & 0xff;
    out[group * 4 + 2] = (value >>> 16) & 0xff;
    out[group * 4 + 3] = (value >>> 24) & 0xff;
  }
  return asImageBytes(out, 'unpack5to4Lsb');
}

/**
 * P490 container packer: ONE continuous MSB-first 7-bit bitstream,
 * `ceil(n*8/7)` septets. This is the III/AM4/VP4 490-byte-frame law and the codec
 * selected by `containerProfile: 'P490'` in the registry.
 *
 * It shares the bit loop with `shared/septetStream.encodeSeptetStream` (the
 * gen-3 func-1 payload container has the same law); it adds the CONTAINER brand
 * and the profile block geometry check in {@link packP490Block}.
 */
export function pack8to7Msb(raw: ContainerImageBytes): ContainerSeptets {
  return encodeSeptetStream(raw) as ContainerSeptets;
}

/**
 * P490 inverse. `rawLength` defaults to the full bitstream capacity; a container
 * block passes its declared 420-byte payload count. A truncated stream throws.
 */
export function unpack8to7Msb(
  septets: ContainerSeptets,
  rawLength?: number,
): ContainerImageBytes {
  const capacity = Math.floor((septets.length * 7) / 8);
  const nbytes = rawLength ?? capacity;
  if (!Number.isInteger(nbytes) || nbytes < 0 || nbytes > capacity) {
    throw new Error(
      `unpack8to7Msb: declared ${nbytes} raw bytes does not fit ${septets.length} septets ` +
        `(capacity ${capacity})`,
    );
  }
  const out = decodeSeptetStream(septets, nbytes);
  if (out.length !== nbytes) {
    throw new Error(`unpack8to7Msb: truncated — ${out.length} of ${nbytes} bytes`);
  }
  return asImageBytes(out, 'unpack8to7Msb');
}

/** Profile-law geometry for one container block. */
export interface ContainerBlockShape {
  readonly profile: 'P650' | 'P490';
  readonly blockSeptets: number;
  readonly payloadBytes: number;
}

/**
 * Resolve the block geometry for a profile. The registry supplies
 * `blockSeptets`; this validates that the selected packer's law divides it
 * exactly, so a wrong profile cannot produce a silently short block.
 */
export function containerBlockShape(
  profile: 'P650' | 'P490',
  blockSeptets: number,
): ContainerBlockShape {
  if (!Number.isInteger(blockSeptets) || blockSeptets <= 0) {
    throw new Error(`containerBlockShape: blockSeptets ${blockSeptets} is not a positive count`);
  }
  let payloadBytes: number;
  if (profile === 'P650') {
    if (blockSeptets % 5 !== 0) {
      throw new Error(
        `containerBlockShape: P650 block size ${blockSeptets} is not a multiple of 5 septets`,
      );
    }
    payloadBytes = (blockSeptets / 5) * 4;
  } else {
    if ((blockSeptets * 7) % 8 !== 0) {
      throw new Error(
        `containerBlockShape: P490 block size ${blockSeptets} does not encode whole bytes ` +
          '(blockSeptets*7 must be divisible by 8)',
      );
    }
    payloadBytes = (blockSeptets * 7) / 8;
  }
  return Object.freeze({ profile, blockSeptets, payloadBytes });
}

/**
 * Pack ONE P490 container block (default: the 490-byte profile's 480 septets ↔
 * 420 bytes). Rejects any other raw length — a P650 512-byte payload cannot be
 * packed as a P490 block.
 */
export function packP490Block(
  raw: ContainerImageBytes,
  blockSeptets: number = P490_BLOCK_SEPTETS,
): ContainerSeptets {
  const shape = containerBlockShape('P490', blockSeptets);
  if (raw.length !== shape.payloadBytes) {
    throw new Error(
      `packP490Block: ${raw.length} raw bytes != the P490 block's ${shape.payloadBytes} bytes ` +
        `(${shape.blockSeptets} septets)`,
    );
  }
  const out = pack8to7Msb(raw);
  if (out.length !== shape.blockSeptets) {
    throw new Error(
      `packP490Block: emitted ${out.length} septets, expected ${shape.blockSeptets}`,
    );
  }
  return out;
}

/** Unpack ONE P490 container block (default 480 septets → 420 bytes). */
export function unpackP490Block(
  septets: ContainerSeptets,
  blockSeptets: number = P490_BLOCK_SEPTETS,
): ContainerImageBytes {
  const shape = containerBlockShape('P490', blockSeptets);
  if (septets.length !== shape.blockSeptets) {
    throw new Error(
      `unpackP490Block: ${septets.length} septets != the P490 block's ${shape.blockSeptets} ` +
        '(this is not a 490-profile block)',
    );
  }
  return unpack8to7Msb(septets, shape.payloadBytes);
}

/** Pack ONE P650 container block (default 640 septets ↔ 512 bytes). */
export function packP650Block(
  raw: ContainerImageBytes,
  blockSeptets: number = P650_BLOCK_SEPTETS,
): ContainerSeptets {
  const shape = containerBlockShape('P650', blockSeptets);
  if (raw.length !== shape.payloadBytes) {
    throw new Error(
      `packP650Block: ${raw.length} raw bytes != the P650 block's ${shape.payloadBytes} bytes ` +
        `(${shape.blockSeptets} septets)`,
    );
  }
  return pack5to4Lsb(raw);
}

/** Unpack ONE P650 container block (default 640 septets → 512 bytes). */
export function unpackP650Block(
  septets: ContainerSeptets,
  blockSeptets: number = P650_BLOCK_SEPTETS,
): ContainerImageBytes {
  const shape = containerBlockShape('P650', blockSeptets);
  if (septets.length !== shape.blockSeptets) {
    throw new Error(
      `unpackP650Block: ${septets.length} septets != the P650 block's ${shape.blockSeptets}`,
    );
  }
  return unpack5to4Lsb(septets);
}

// ── C3 type-level gates (checked by `npm run build`) ─────────────────────────
//
// These aliases emit no JavaScript. If any of the four roles ever collapses into
// another, the conditional type becomes `true` and `AssertFalse<true>` fails the
// build — the "comment-only" guarantee from package 1 becomes a compile error.

type Extends<A, B> = [A] extends [B] ? true : false;
type AssertFalse<T extends false> = T;

/** A container block is not a value field, and vice versa. */
type _ContainerIsNotParamValue = AssertFalse<Extends<ContainerSeptets, ParamValueSeptets>>;
type _ParamValueIsNotContainer = AssertFalse<Extends<ParamValueSeptets, ContainerSeptets>>;
/** The sliding VALUE payload is not a container block. */
type _ValuePayloadIsNotContainer = AssertFalse<Extends<ValuePayloadSeptets, ContainerSeptets>>;
/** A 14-bit word tuple is neither a value nor a container. */
type _Septet14IsNotParamValue = AssertFalse<Extends<Septet14Le, ParamValueSeptets>>;
type _Septet14IsNotContainer = AssertFalse<Extends<Septet14Le, ContainerSeptets>>;
/** A bare septet is not a 14-bit word. */
type _Septet7IsNotSeptet14 = AssertFalse<Extends<Septet7, Septet14Le>>;
/** The value decoder cannot be handed a container block (or 14-bit pair). */
type _DecodeF32RejectsContainer = AssertFalse<
  Extends<ContainerSeptets, Parameters<typeof decodeF32in5Septets>[0]>
>;
type _DecodeF32RejectsSeptet14 = AssertFalse<
  Extends<Septet14Le, Parameters<typeof decodeF32in5Septets>[0]>
>;
/** The container decoders cannot be handed a value field or 14-bit pair. */
type _Unpack8to7RejectsParamValue = AssertFalse<
  Extends<ParamValueSeptets, Parameters<typeof unpack8to7Msb>[0]>
>;
type _Unpack8to7RejectsSeptet14 = AssertFalse<
  Extends<Septet14Le, Parameters<typeof unpack8to7Msb>[0]>
>;
type _Unpack5to4RejectsParamValue = AssertFalse<
  Extends<ParamValueSeptets, Parameters<typeof unpack5to4Lsb>[0]>
>;

// Keep the assertions referenced so no future linter strips them as dead types.
export type CodecBrandAssertions =
  | _ContainerIsNotParamValue
  | _ParamValueIsNotContainer
  | _ValuePayloadIsNotContainer
  | _Septet14IsNotParamValue
  | _Septet14IsNotContainer
  | _Septet7IsNotSeptet14
  | _DecodeF32RejectsContainer
  | _DecodeF32RejectsSeptet14
  | _Unpack8to7RejectsParamValue
  | _Unpack8to7RejectsSeptet14
  | _Unpack5to4RejectsParamValue;

// ── C3 call-site gates (real calls, never executed) ──────────────────────────
//
// These are actual function calls so the check is on the SIGNATURE, not just on
// the alias shape. `declare` emits nothing and `if (false)` never runs, so the
// module stays side-effect-free; if a brand ever collapses, the `@ts-expect-error`
// becomes unused and `tsc` fails the build.
declare const typeProbeContainer: ContainerSeptets;
declare const typeProbeValue: ParamValueSeptets;
declare const typeProbeSeptet14: Septet14Le;
if (false) {
  // @ts-expect-error a CONTAINER block is not a value field
  decodeF32in5Septets(typeProbeContainer);
  // @ts-expect-error a value field is not a CONTAINER block
  unpack8to7Msb(typeProbeValue);
  // @ts-expect-error a value field cannot be packed as a P490 container block
  packP490Block(typeProbeValue);
  // @ts-expect-error a 14-bit word is not a value field
  decodeF32in5Septets(typeProbeSeptet14);
  // @ts-expect-error a 14-bit word is not a container block
  unpack5to4Lsb(typeProbeSeptet14);
}

// Re-export the underlying value codecs under their canonical names for callers
// that already hold raw frame septets (the branded forms above are preferred).
export { encode5SeptetFloat32, decode5SeptetFloat32 };
