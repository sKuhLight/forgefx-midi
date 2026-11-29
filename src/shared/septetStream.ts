/**
 * Continuous MSB-first 7-bit stream ↔ bytes.
 *
 * A gen-3 `fn 0x01` request/reply can carry a byte payload whose length is
 * declared separately from the frame: the bytes are packed into one continuous
 * septet stream (not per-value groups), most significant bits first. The
 * receiver unpacks exactly `len` bytes from the payload start.
 *
 * This is the container used by the block graph-curve channel (`sub 0x23`), the
 * Looper waveform, and every `fn 0x01` reply that declares a byte count
 * (`0x20`/`0x21` grid levels, `0x4D` control inputs, `0x2E` status block).
 *
 * `decodeSeptetStream` returns a SHORT view when the wire ends before `nbytes`
 * bytes were produced — callers that require a full payload must check
 * `length`. `encodeSeptetStream` is the exact inverse and emits
 * `septetStreamLength(n)` septets.
 *
 * NOT the AM4 sliding-window codecs in `packValue.ts` (N raw → N+1 septets,
 * restarted every 7 bytes): different wire shape for payloads ≥ 8 bytes.
 *
 * C3 ROLES: `encodeSeptetStream` returns the CONTAINER brand
 * (`ContainerSeptets`); package 1 left it a plain `Uint8Array`, which is how it
 * became interchangeable with the AM4 VALUE packer. New callers should use the
 * canonical named codec `shared/codecs.pack8to7Msb` / `unpack8to7Msb`.
 */
import type { ContainerSeptets } from './codecBrands.js';

/** Septets needed to carry `nbytes` raw bytes: `ceil(nbytes * 8 / 7)`. */
export function septetStreamLength(nbytes: number): number {
  if (!Number.isInteger(nbytes) || nbytes < 0) {
    throw new Error(`septetStreamLength: ${nbytes} is not a byte count`);
  }
  return Math.ceil((nbytes * 8) / 7);
}

/** Continuous MSB-first septet stream → bytes. */
export function decodeSeptetStream(
  wire: Uint8Array | readonly number[],
  nbytes: number,
  start = 0,
): Uint8Array {
  const out = new Uint8Array(nbytes);
  let acc = 0;
  let nbits = 0;
  let offset = 0;
  for (let i = start; i < wire.length && offset < nbytes; i++) {
    acc = (acc << 7) | ((wire[i] ?? 0) & 0x7f);
    nbits += 7;
    if (nbits >= 8) {
      nbits -= 8;
      out[offset++] = (acc >>> nbits) & 0xff;
    }
  }
  return offset < nbytes ? out.subarray(0, offset) : out;
}

/**
 * Bytes → continuous MSB-first 7-bit stream (inverse of `decodeSeptetStream`).
 *
 * Emits exactly `septetStreamLength(bytes.length)` septets, zero-padded in the
 * low bits of the final septet. Gen-3 `fn 0x01` payloads use this shape: the
 * `len` field declares the RAW byte count and the body carries the septets.
 */
export function encodeSeptetStream(bytes: Uint8Array | readonly number[]): ContainerSeptets {
  const out = new Uint8Array(septetStreamLength(bytes.length));
  let acc = 0;
  let nbits = 0;
  let offset = 0;
  for (let i = 0; i < bytes.length; i++) {
    acc = ((acc << 8) | ((bytes[i] ?? 0) & 0xff)) & 0xffffff;
    nbits += 8;
    while (nbits >= 7) {
      nbits -= 7;
      out[offset++] = (acc >>> nbits) & 0x7f;
    }
  }
  if (nbits > 0) out[offset] = (acc << (7 - nbits)) & 0x7f;
  return out as ContainerSeptets;
}
