/**
 * Canonical 5-septet (35-bit wire / 32-bit value) codecs for the Fractal gen-3
 * `fn 0x01` value field.
 *
 *   v = s0 | s1<<7 | s2<<14 | s3<<21 | s4<<28        (5 LSB-first septets)
 *
 * This is the field at request/reply bytes 12..16 of every gen-3 func-1 frame:
 * the typed SET value, the GET value echo, the `0x4C` connector meter, the
 * `0x79` instance flag byte, the `0x9B` CPU-mute word, and the `0x23` curve
 * revision word. Its float32 reading is `IEEE-754 reinterpretation of the same
 * 32 bits` — engineering units (Hz/dB/ms) OR normalized 0..1, per parameter.
 *
 * This module is the single canonical implementation. The Axe-Fx III codec
 * (`gen3/axe-fx-iii/setParam.ts`) re-exports these functions instead of keeping
 * its own copy (the wire contract is the same, so only the call sites changed).
 *
 * Pure code, browser-safe.
 */
import { asParamValueSeptets, type ParamValueSeptets } from './codecBrands.js';

/**
 * Pack a 32-bit unsigned value into 5 LSB-first 7-bit septets.
 *
 * The return type is the C3 `ParamValueSeptets` brand: this is the VALUE field
 * codec, never a container block and never the AM4 sliding-window payload.
 */
export function pack5Septet32(value: number): ParamValueSeptets {
  if (!Number.isInteger(value) || value < 0 || value > 0xffffffff) {
    throw new Error(`pack5Septet32 input out of range (0..2^32-1): ${value}`);
  }
  return asParamValueSeptets(
    [
      (value >>> 0) & 0x7f,
      (value >>> 7) & 0x7f,
      (value >>> 14) & 0x7f,
      (value >>> 21) & 0x7f,
      (value >>> 28) & 0x7f,
    ],
    'pack5Septet32',
  );
}

/** Inverse of `pack5Septet32`: 5 LSB-first septets → unsigned 32-bit. */
export function unpack5Septet32(s0: number, s1: number, s2: number, s3: number, s4: number): number {
  return (
    (s0 & 0x7f) | ((s1 & 0x7f) << 7) | ((s2 & 0x7f) << 14)
    | ((s3 & 0x7f) << 21) | ((s4 & 0x7f) << 28)
  ) >>> 0;
}

const _f32buf = new ArrayBuffer(4);
const _f32 = new Float32Array(_f32buf);
const _u32 = new Uint32Array(_f32buf);

/**
 * The IEEE-754 bits of `value` as an unsigned 32-bit word — the integer the
 * 5-septet value field actually carries. `IEEE-754(x)` and the same 32 bits
 * read as a u32 are the same wire septets, so this is the bridge between a
 * float-valued request (`fn 0x01` typed/continuous SET) and the container's
 * integer `value` field.
 */
export function float32Bits(value: number): number {
  _f32[0] = value;
  return _u32[0];
}

/** Reinterpret the 32 bits of 5 LSB-first septets as an IEEE-754 float32. */
export function decode5SeptetFloat32(s0: number, s1: number, s2: number, s3: number, s4: number): number {
  _u32[0] = unpack5Septet32(s0, s1, s2, s3, s4);
  return _f32[0];
}

/** Encode an IEEE-754 float32 as 5 LSB-first septets (inverse of the above). */
export function encode5SeptetFloat32(value: number): ParamValueSeptets {
  return pack5Septet32(float32Bits(value));
}
