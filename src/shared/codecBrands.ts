/**
 * TYPE BRANDS FOR THE FOUR SEPTET CODECS (W-CORE C3).
 *
 * The campaign's most expensive recurring defect was not a wrong algorithm but a
 * wrong ROLE: a container block read with a value codec, or a value read with the
 * container packer (G-III §2.1, G-VP4 §D1, X-AM4 §2 — three devices failed their
 * first decode this way). Package 1 recorded the concrete case: AM4's
 * sliding-window `packValue` (a VALUE-plane codec) and the gen-3 continuous
 * `septetStream` (the CONTAINER-plane packer) were both plain `number[]`, so
 * nothing but a comment kept them apart.
 *
 * This module makes the four roles nominal in the type system:
 *
 *   Septet7            one wire septet (0..0x7F)
 *   Septet14Le         a 14-bit little-endian word as two septets
 *   ParamValueSeptets  the 5-LSB-first-septet f32 VALUE field
 *   ValuePayloadSeptets a value-plane payload (AM4/VP4 sliding-window bytes)
 *   ContainerSeptets   a CONTAINER-plane septet stream (P650/P490 blocks)
 *   ContainerImageBytes raw CONTAINER payload bytes (before packing)
 *
 * `ParamValueSeptets`/`ValuePayloadSeptets` and `ContainerSeptets` are mutually
 * unassignable, so passing a container packer's output to a value decoder (or the
 * reverse) is a compile error. The aliases are otherwise zero-cost: the brand
 * exists only in the type system and produces no wire change.
 *
 * Deliberately pure and browser-safe (no Node imports).
 */

declare const codecBrand: unique symbol;

/** Attach a nominal role to a structural type. */
type Brand<T, B extends string> = T & { readonly [codecBrand]: B };

/**
 * One 7-bit wire integer. SysEx data bytes are `0..0x7F`; a branded septet is a
 * number the encoder has proven to be in that range.
 */
export type Septet7 = Brand<number, 'Septet7'>;

/** A 14-bit little-endian word: `[low 7 bits, high 7 bits]`. */
export type Septet14Le = [Septet7, Septet7];

/**
 * The five LSB-first septets of a 32-bit VALUE field (`fn 0x01` value,
 * `v = s0 | s1<<7 | s2<<14 | s3<<21 | s4<<28`). This is the *value* plane, not
 * the container: confusing it with `ContainerSeptets` is the C3 defect.
 */
export type ParamValueSeptets = [Septet7, Septet7, Septet7, Septet7, Septet7] &
  Brand<unknown, 'ParamValueSeptets'>;

/**
 * A value-plane payload longer than one float — AM4's sliding-window 8→7 value
 * packing (names, curve blobs, structure blobs). Still a VALUE codec: the
 * operation declares the raw byte count in its header; a container block does
 * not. Distinct from `ContainerSeptets` on purpose.
 */
export type ValuePayloadSeptets = Brand<Uint8Array, 'ValuePayloadSeptets'>;

/**
 * Septets of one CONTAINER block (P650 640-septet / P490 480-septet firmware,
 * IR and transfer payloads). A container is positional and block-sized; it has
 * no per-value raw-byte count. Distinct from every value type above.
 */
export type ContainerSeptets = Brand<Uint8Array, 'ContainerSeptets'>;

/** Raw bytes of a container payload before packing (P650: 512/frame, P490: 420/frame). */
export type ContainerImageBytes = Brand<Uint8Array, 'ContainerImageBytes'>;

function assertByte(value: number, what: string): void {
  if (!Number.isInteger(value) || value < 0 || value > 0xff) {
    throw new Error(`${what}: ${value} is not a byte`);
  }
}

function assertSeptet(value: number, what: string): void {
  if (!Number.isInteger(value) || value < 0 || value > 0x7f) {
    throw new Error(`${what}: ${value} is not a 7-bit septet`);
  }
}

/** Validate one wire integer and brand it as a septet. */
export function asSeptet7(value: number, what = 'asSeptet7'): Septet7 {
  assertSeptet(value, what);
  return value as Septet7;
}

/** Validate/brand a 14-bit little-endian pair. */
export function asSeptet14Le(lo: number, hi: number, what = 'asSeptet14Le'): Septet14Le {
  assertSeptet(lo, `${what} low`);
  assertSeptet(hi, `${what} high`);
  return [lo as Septet7, hi as Septet7];
}

/**
 * Adopt five already-encoded septets as a VALUE field. This is the only legal
 * cast at a frame boundary (e.g. reply bytes 12..16) and it REJECTS a 6-element
 * or non-7-bit input — a container block cannot slip through by shape.
 */
export function asParamValueSeptets(
  septets: ArrayLike<number>,
  what = 'asParamValueSeptets',
): ParamValueSeptets {
  if (septets.length !== 5) {
    throw new Error(`${what}: a value field is exactly 5 septets, got ${septets.length}`);
  }
  const out = [0, 0, 0, 0, 0] as unknown as ParamValueSeptets;
  for (let i = 0; i < 5; i++) {
    const value = septets[i] ?? 0;
    assertSeptet(value, `${what}[${i}]`);
    out[i] = value as Septet7;
  }
  return out;
}

/**
 * Adopt value-plane payload septets (AM4 sliding-window bytes). Every byte must
 * be 7-bit; the result is a COPY so a caller cannot mutate a frame in place.
 */
export function asValuePayloadSeptets(
  wire: ArrayLike<number>,
  what = 'asValuePayloadSeptets',
): ValuePayloadSeptets {
  const out = new Uint8Array(wire.length);
  for (let i = 0; i < wire.length; i++) {
    const value = wire[i] ?? 0;
    assertSeptet(value, `${what}[${i}]`);
    out[i] = value;
  }
  return out as ValuePayloadSeptets;
}

/**
 * Adopt CONTAINER block septets. This is the deliberate boundary between "raw
 * frame bytes I have not classified" and "P490/P650 container payload"; the
 * brand is what stops it being fed to a value decoder.
 */
export function asContainerSeptets(
  septets: ArrayLike<number>,
  what = 'asContainerSeptets',
): ContainerSeptets {
  const out = new Uint8Array(septets.length);
  for (let i = 0; i < septets.length; i++) {
    const value = septets[i] ?? 0;
    assertSeptet(value, `${what}[${i}]`);
    out[i] = value;
  }
  return out as ContainerSeptets;
}

/** Adopt raw container payload bytes (`0..0xFF`) before packing. */
export function asImageBytes(
  bytes: ArrayLike<number>,
  what = 'asImageBytes',
): ContainerImageBytes {
  const out = new Uint8Array(bytes.length);
  for (let i = 0; i < bytes.length; i++) {
    const value = bytes[i] ?? 0;
    assertByte(value, `${what}[${i}]`);
    out[i] = value;
  }
  return out as ContainerImageBytes;
}

/** Copy a branded container stream back to a plain byte array (for frame assembly). */
export function containerSeptetsToArray(septets: ContainerSeptets): number[] {
  return Array.from(septets);
}
