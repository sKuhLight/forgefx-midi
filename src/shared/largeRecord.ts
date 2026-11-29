/**
 * Gen-3 generic large-record group — the ONE `0x5A/0x5B/0x5C` payload codec.
 *
 * Canonical contract (`gen3-protocol-spec.json` v2.0.0, func `0x5A`/`0x5B`/
 * `0x5C`; audit defect D-18):
 *
 *   - `0x5A` header, 6-byte payload: `destination` (1x7), `index` (2x7 LE),
 *     `wordCount` (3x7 LE, 21-bit). Opens a record-write session.
 *   - `0x5B` chunk, 258-byte payload: 2-byte word count (256) + 256 u32 words
 *     as 5 LSB-first septets each. Byte-identical in layout to the `0x68` read
 *     chunk.
 *   - `0x5C` footer, 5-byte payload: XOR32 of every record word as 5 LSB-first
 *     septets. Byte-identical in layout to the `0x69` read footer. This frame
 *     COMMITS (irreversible overwrite).
 *
 * The group is the cab-record WRITE family, not a "scene blob": the first
 * header byte is a destination (`0x0800>>10 = 2` selects the user-cab bank;
 * `0x7F` is the scratchpad sentinel), not a scene number. `cabGroup.ts` is its
 * canonical builder; the `buildSceneBlob*` names in the III codec are retired
 * aliases over this codec.
 *
 * MODEL SCOPE: the family is absent from the FM3 (`0x11`) 127-entry function
 * table, so an FM3 answers error 5 to every frame (`unsupportedRequests` in the
 * catalogue). `assertLargeRecordGroupSupported` gates it; the catalogue lists
 * `axefx3` and `fm9` as the implementing devices.
 *
 * Pure code, browser-safe.
 */

import { pack5Septet32 } from './septet32.js';

export const LARGE_RECORD_FUNCS = Object.freeze({
  header: 0x5a,
  chunk: 0x5b,
  footer: 0x5c,
});

export const LARGE_RECORD_HEADER_PAYLOAD_LEN = 6;
export const LARGE_RECORD_CHUNK_WORDS = 256;
export const LARGE_RECORD_CHUNK_PAYLOAD_LEN = 2 + LARGE_RECORD_CHUNK_WORDS * 5;
export const LARGE_RECORD_FOOTER_PAYLOAD_LEN = 5;
/** `0x0800 >> 10` — the user-cab bank's destination field. */
export const LARGE_RECORD_USER_CAB_DEST = 2;
/** Scratchpad / standalone sentinel (`0x7F`, `0x3FFF`). */
export const LARGE_RECORD_SCRATCHPAD = Object.freeze({ destination: 0x7f, index: 0x3fff });

/** Model bytes whose function table carries the group (III `0x10`, FM9 `0x12`). */
export const LARGE_RECORD_GROUP_MODELS: readonly number[] = Object.freeze([0x10, 0x12]);

export interface LargeRecordHeader {
  /** Destination bank/region (1x7; `2` = user cabs, `0x7F` = scratchpad). */
  readonly destination: number;
  /** Record index inside the destination (14-bit). */
  readonly index: number;
  /** u32 word count of the record that follows (21-bit). */
  readonly wordCount: number;
}

/** True when `modelId` implements the `0x5A/0x5B/0x5C` write group. */
export function isLargeRecordGroupSupported(modelId: number): boolean {
  return LARGE_RECORD_GROUP_MODELS.includes(modelId);
}

/**
 * Refuse a model the catalogue records as not implementing the family. The FM3
 * is a table default: sending it wastes a round-trip and returns error 5.
 */
export function assertLargeRecordGroupSupported(modelId: number, what: string): void {
  if (!isLargeRecordGroupSupported(modelId)) {
    const hex = '0x' + (modelId & 0xff).toString(16).padStart(2, '0');
    throw new Error(
      `${what}: the 0x5A/0x5B/0x5C large-record group is absent from model ${hex}'s function ` +
        'table, so the device answers error 5 (catalogue unsupportedRequests). Supported models: ' +
        LARGE_RECORD_GROUP_MODELS.map((m) => '0x' + m.toString(16)).join(', ') + '.',
    );
  }
}

function assertUint(value: number, max: number, what: string): void {
  if (!Number.isInteger(value) || value < 0 || value > max) {
    throw new Error(`${what}: ${value} is out of range (0..${max})`);
  }
}

/**
 * `0x5A` payload: `dest:1x7 | index:2x7 LE | wordCount:3x7 LE` (6 septets).
 */
export function encodeLargeRecordHeaderPayload(header: LargeRecordHeader): number[] {
  assertUint(header.destination, 0x7f, 'large-record destination');
  assertUint(header.index, 0x3fff, 'large-record index');
  assertUint(header.wordCount, 0x1f_ffff, 'large-record wordCount');
  return [
    header.destination,
    header.index & 0x7f,
    (header.index >> 7) & 0x7f,
    header.wordCount & 0x7f,
    (header.wordCount >> 7) & 0x7f,
    (header.wordCount >> 14) & 0x7f,
  ];
}

/** Inverse of {@link encodeLargeRecordHeaderPayload}; validates septets. */
export function decodeLargeRecordHeaderPayload(
  payload: ArrayLike<number>,
  what = 'decodeLargeRecordHeaderPayload',
): LargeRecordHeader {
  if (payload.length < LARGE_RECORD_HEADER_PAYLOAD_LEN) {
    throw new Error(
      `${what}: header payload is ${payload.length} bytes, expected ${LARGE_RECORD_HEADER_PAYLOAD_LEN}`,
    );
  }
  for (let i = 0; i < LARGE_RECORD_HEADER_PAYLOAD_LEN; i++) {
    if ((payload[i] ?? 0) > 0x7f) throw new Error(`${what}: septet ${i} is not 7-bit`);
  }
  return {
    destination: payload[0] ?? 0,
    index: ((payload[1] ?? 0) | ((payload[2] ?? 0) << 7)) & 0x3fff,
    wordCount:
      ((payload[3] ?? 0) | ((payload[4] ?? 0) << 7) | ((payload[5] ?? 0) << 14)) & 0x1f_ffff,
  };
}

/** `0x5C` payload: XOR32 as 5 LSB-first septets (top septet carries bits 28..31). */
export function encodeLargeRecordFooterPayload(xor32: number): number[] {
  return pack5Septet32(xor32);
}

/** Inverse of {@link encodeLargeRecordFooterPayload}; validates the 5 septets. */
export function decodeLargeRecordFooterPayload(
  payload: ArrayLike<number>,
  what = 'decodeLargeRecordFooterPayload',
): number {
  if (payload.length < LARGE_RECORD_FOOTER_PAYLOAD_LEN) {
    throw new Error(
      `${what}: footer payload is ${payload.length} bytes, expected ${LARGE_RECORD_FOOTER_PAYLOAD_LEN}`,
    );
  }
  for (let i = 0; i < 4; i++) {
    if ((payload[i] ?? 0) > 0x7f) throw new Error(`${what}: septet ${i} is not 7-bit`);
  }
  if ((payload[4] ?? 0) > 0x0f) {
    throw new Error(`${what}: footer XOR has non-zero high septet bits`);
  }
  return (
    ((payload[0] ?? 0) |
      ((payload[1] ?? 0) << 7) |
      ((payload[2] ?? 0) << 14) |
      ((payload[3] ?? 0) << 21) |
      ((payload[4] ?? 0) << 28)) >>>
    0
  );
}

/**
 * Options for {@link decodeLargeRecordChunkPayload}.
 */
export interface LargeRecordChunkDecodeOptions {
  /** Require this declared element count (the 14-bit prefix). */
  readonly expectedWordCount?: number;
  /**
   * Accept the archive/reader's sign-extended fifth septet (`0x78..0x7F` for a
   * word with bit 31 set) in addition to the masked `0x00..0x0F` form.
   * Default `true`.
   */
  readonly allowSignExtendedHighSeptet?: boolean;
  /** Error prefix. */
  readonly what?: string;
}

/** A decoded `2-byte count + 5-septet words` payload. */
export interface DecodedLargeRecordChunk {
  /** Declared element count (14-bit LSB-first prefix). */
  readonly wordCount: number;
  /** The u32 values (the fifth septet's high bits beyond bit 31 are masked off). */
  readonly words: Uint32Array;
  /** How many words carried the sign-extended `0x78..0x7F` fifth septet. */
  readonly signExtendedWords: number;
}

/** Lean check for an unsigned 32-bit integer without the `Number.isInteger` detour. */
function isUint32(value: number): boolean {
  return Number.isInteger(value) && value >= 0 && value <= 0xffffffff;
}

/**
 * `0x5B` / `0x68` / `0x7B` chunk payload: `count:2x7 LE` followed by `count`
 * u32 words as 5 LSB-first septets each.
 *
 * The FIFTH septet is written the way the reference archive writer writes it
 * (verified byte-identical over all 4,096 chunks of the 512-record FM3 user-cab
 * fixture): a word with bit 31 clear carries its high nibble (`0x00..0x07`); a
 * word with bit 31 set carries that nibble sign-extended (`0x78..0x7F`) because
 * the writer shifts a signed 32-bit value. The device reader masks back to
 * 32 bits, so both forms are legal on the wire.
 */
export function encodeLargeRecordChunkPayload(words: ArrayLike<number>): Uint8Array {
  const wordCount = words.length;
  if (!Number.isInteger(wordCount) || wordCount < 1 || wordCount > 0x3fff) {
    throw new Error(
      `encodeLargeRecordChunkPayload: word count ${wordCount} does not fit the 14-bit prefix`,
    );
  }
  const out = new Uint8Array(2 + wordCount * 5);
  out[0] = wordCount & 0x7f;
  out[1] = (wordCount >> 7) & 0x7f;
  for (let i = 0; i < wordCount; i++) {
    const word = words[i];
    if (!isUint32(word)) {
      throw new Error(`encodeLargeRecordChunkPayload: word ${i} is not a uint32`);
    }
    const off = 2 + i * 5;
    out[off] = word & 0x7f;
    out[off + 1] = (word >>> 7) & 0x7f;
    out[off + 2] = (word >>> 14) & 0x7f;
    out[off + 3] = (word >>> 21) & 0x7f;
    const high = (word >>> 28) & 0x0f;
    out[off + 4] = (word & 0x80000000) !== 0 ? (high | 0x78) & 0x7f : high;
  }
  return out;
}

/**
 * Inverse of {@link encodeLargeRecordChunkPayload}. Validates the declared
 * count against the payload length, every septet's 7-bit range, and the two
 * canonical fifth-septet forms. A fifth septet in `0x08..0x77` is neither the
 * masked nor the sign-extended form of the word it belongs to, so it is
 * rejected instead of being silently masked (it could not be re-encoded
 * losslessly).
 */
export function decodeLargeRecordChunkPayload(
  payload: ArrayLike<number>,
  options: LargeRecordChunkDecodeOptions = {},
): DecodedLargeRecordChunk {
  const what = options.what ?? 'decodeLargeRecordChunkPayload';
  if (payload.length < 2) {
    throw new Error(`${what}: chunk payload is ${payload.length} bytes, expected at least 2`);
  }
  const wordCount = ((payload[0] ?? 0) | ((payload[1] ?? 0) << 7)) & 0x3fff;
  if (options.expectedWordCount !== undefined && wordCount !== options.expectedWordCount) {
    throw new Error(
      `${what}: chunk declares ${wordCount} words, expected ${options.expectedWordCount}`,
    );
  }
  if (wordCount < 1) {
    throw new Error(`${what}: chunk declares ${wordCount} words; a chunk needs at least one`);
  }
  if (payload.length !== 2 + wordCount * 5) {
    throw new Error(
      `${what}: payload is ${payload.length} bytes, expected ${2 + wordCount * 5} for ${wordCount} words`,
    );
  }
  const allowSignExtended = options.allowSignExtendedHighSeptet ?? true;
  const words = new Uint32Array(wordCount);
  let signExtendedWords = 0;
  for (let i = 0; i < wordCount; i++) {
    const off = 2 + i * 5;
    for (let s = 0; s < 5; s++) {
      if ((payload[off + s] ?? 0) > 0x7f) {
        throw new Error(`${what}: word ${i} septet ${s} is not 7-bit`);
      }
    }
    const high = payload[off + 4] ?? 0;
    const word =
      ((payload[off] ?? 0) |
        ((payload[off + 1] ?? 0) << 7) |
        ((payload[off + 2] ?? 0) << 14) |
        ((payload[off + 3] ?? 0) << 21) |
        ((high & 0x0f) << 28)) >>>
      0;
    const masked = (word >>> 28) & 0x0f;
    const signExtended = ((masked | 0x78) & 0x7f);
    const canonical =
      high === masked ||
      (allowSignExtended && (word & 0x80000000) !== 0 && high === signExtended);
    if (!canonical) {
      throw new Error(
        `${what}: word ${i} has non-canonical fifth septet 0x${high.toString(16)} ` +
          `(word 0x${word.toString(16).padStart(8, '0')}); expected 0x${masked
            .toString(16)
            .padStart(2, '0')} or the sign-extended 0x${signExtended
            .toString(16)
            .padStart(2, '0')}`,
      );
    }
    if (high > 0x0f) signExtendedWords += 1;
    words[i] = word;
  }
  return { wordCount, words, signExtendedWords };
}

/** XOR32 over every record word (the `0x5C` footer / `0x69` footer value). */
export function xor32Words(words: ArrayLike<number>): number {
  let xor = 0;
  for (let i = 0; i < words.length; i++) xor = (xor ^ (words[i] ?? 0)) >>> 0;
  return xor >>> 0;
}

/** Frames in a group: header + ceil(wordCount/256) chunks + footer. */
export function largeRecordFrameCount(wordCount: number): number {
  assertUint(wordCount, 0x1f_ffff, 'largeRecordFrameCount');
  return 2 + Math.ceil(wordCount / LARGE_RECORD_CHUNK_WORDS);
}
