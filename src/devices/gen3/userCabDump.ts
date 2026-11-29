/**
 * User CAB / IR dump+restore CODEC — the `0x19` read trigger and the
 * `0x7A/0x7B/0x7C` record group (8 KB, 2,048 u32 words).
 *
 * This is the transport-independent OFFLINE codec. It parses a captured frame
 * stream into structured records and rebuilds byte-identical frames from those
 * records. It contains no transport, no session state machine and — by design —
 * **no device-write path**: replaying `0x7A/0x7B/0x7C` at a device commits an
 * irreversible user-cab slot overwrite (see `USER_CAB_DEVICE_RESTORE_GATE`).
 *
 * Contract (canonical spec `gen3-protocol-spec.json` v2.0.0, `func:0x19`,
 * `func:0x7A/0x7B/0x7C`; storage format `formats/03-cab-ir.md` §2):
 *
 *   request   F0 00 01 74 11 19 <id:2x7 LE> <xor7> F7            (10 B, FM3)
 *   header    F0 00 01 74 11 7A <id:2x7 LE> <words:2x7 LE> …     (12 B)
 *   chunk     F0 00 01 74 11 7B <n:2x7 LE> <n × 5x7 u32> …       (10 + 5n B)
 *   footer    F0 00 01 74 11 7C <xor32:5x7> <xor7> F7            (13 B)
 *
 * One canonical record is 1 header + 8 chunks (n = 256) + 1 footer = 10 frames
 * / 10,345 bytes. The parser COUNTS frames and reads each chunk's declared
 * element count instead of assuming 256 (the FM9/III writer can emit 32-word
 * chunks); it only requires the counts to sum to the header's word count.
 *
 * Record layout (2,048 words = 8,192 B, words little-endian):
 *   words 0..7   32-byte name: 31 printable ASCII bytes, space-padded, byte 31 =
 *                marker `0xA0` (XTEA-encrypted 8 KB profile), `0x80` (plain),
 *                `0xFF` (empty, all words `0xFFFFFFFF`) or `0xB0` (FullRes
 *                profile — 32 KB class, BLOCKED here; this codec only flags it).
 *   words 8..    2,040 opaque words. For `0xA0` these are ciphertext; this codec
 *                preserves them VERBATIM and exposes no key/decrypt path.
 *
 * Lossless round-trip: a parsed record carries the raw wire payloads; the
 * builder reuses them when they still encode the record's words, so an
 * input → parse → build cycle is byte-identical (proven over the 512-record
 * FM3 fixture). When the words were edited, the builder re-packs with the
 * canonical codec in `shared/largeRecord.ts` and recomputes the XOR32 footer.
 *
 * Cross-device: the `0x19` trigger is FM3-qualified (spec `devices: [fm3]`).
 * The FM9/III trigger and the FullRes `0x67/0x68/0x69` family stay BLOCKED;
 * this module refuses an unqualified model instead of guessing.
 *
 * Destination range: the parser/builder handle the container's full 14-bit
 * `0x7A` destination so a scratchpad export (`0x3FFF`, S52) round-trips, while
 * `USER_CAB_RESTORE_SLOT_MIN/MAX` document the range the device's write handler
 * accepts (`0x0800..0x0A0F`). Building bytes is not a device write.
 *
 * Pure code, browser-safe.
 */

import { buildFractalFrame, readFractalFrame } from './frame.js';
import {
  decodeLargeRecordChunkPayload,
  decodeLargeRecordFooterPayload,
  encodeLargeRecordChunkPayload,
  encodeLargeRecordFooterPayload,
  xor32Words,
} from '../../shared/largeRecord.js';
import { encode14 } from '../../shared/septet16.js';

/** Top-level functions of the user-cab record family. */
export const USER_CAB_FUNCS = Object.freeze({
  request: 0x19,
  header: 0x7a,
  chunk: 0x7b,
  footer: 0x7c,
});

/** The only model byte the `0x19` cab-read trigger is qualified for (FM3). */
export const USER_CAB_READ_MODEL_FM3 = 0x11;

export const USER_CAB_REQUEST_BYTES = 10;
export const USER_CAB_HEADER_PAYLOAD_LEN = 4;
export const USER_CAB_CHUNK_PAYLOAD_LEN = 2 + 256 * 5; // 1,282
export const USER_CAB_FOOTER_PAYLOAD_LEN = 5;

/** Element count the FM3 fixture uses in every chunk; NOT a parse assumption. */
export const USER_CAB_CHUNK_WORDS = 256;
export const USER_CAB_CHUNKS = 8;
export const USER_CAB_TOTAL_WORDS = 2048;
export const USER_CAB_RECORD_BYTES = USER_CAB_TOTAL_WORDS * 4; // 8,192
export const USER_CAB_FRAMES = 1 + USER_CAB_CHUNKS + 1; // 10
export const USER_CAB_GROUP_BYTES = 12 + USER_CAB_CHUNKS * (10 + 5 * USER_CAB_CHUNK_WORDS) + 13; // 10,345

/** First destination in user-cab bank 1 (`0x0800..0x09FF`). */
export const USER_CAB_BANK_BASE = 0x800;
/** Slots in user-cab bank 1. */
export const USER_CAB_BANK_SIZE = 512;
/** The `0x19` handler rejects an id >= 0xA00 with error `0x16`. */
export const USER_CAB_READ_ID_LIMIT = 0xa00;
/** The `0x7A` header's destination range per the handler contract. */
export const USER_CAB_RESTORE_SLOT_MIN = 0x800;
export const USER_CAB_RESTORE_SLOT_MAX = 0xa0f;

/** Name / body geometry of one 8 KB record. */
export const USER_CAB_LAYOUT = Object.freeze({
  nameWords: 8,
  nameBytes: 31,
  markerOffset: 31,
  bodyFirstWord: 8,
});

/** Record markers (byte 31 of word 7). */
export const USER_CAB_MARKER = Object.freeze({
  encrypted: 0xa0,
  plain: 0x80,
  empty: 0xff,
  fullres: 0xb0,
});

/**
 * What the marker means for this codec. `fullres-blocked` is deliberately a
 * distinct kind: a `0xB0` record is a 32 KB FullRes profile whose crypto and
 * name/sample element type are unresolved (`formats/03-cab-ir.md` §3), so the
 * container is preserved but nothing is decoded.
 */
export type UserCabMarkerKind =
  | 'encrypted'
  | 'plain'
  | 'empty'
  | 'fullres-blocked'
  | 'unknown';

/** Raw wire payloads, kept so a parse → build cycle cannot lose a wire byte. */
export interface UserCabWirePayloads {
  readonly header: Uint8Array;
  readonly chunks: readonly Uint8Array[];
  readonly footer: Uint8Array;
}

/** One structured user-cab record. */
export interface UserCabRecord {
  /** `0x7A` destination (`0x0800 + index` in user-cab bank 1). */
  readonly slot: number;
  /** `0x7A` total u32 word count (2,048 for a canonical 8 KB record). */
  readonly wordCount: number;
  /** The record's words, little-endian; body words stay opaque. */
  readonly words: Uint32Array;
  /** The same words as an 8,192-byte little-endian image. */
  readonly recordBytes: Uint8Array;
  /** The 31 plaintext name bytes (byte 31, the marker, is not included). */
  readonly nameBytes: Uint8Array;
  /** Printable ASCII name, NUL-terminated and space-trimmed; empty for an empty slot. */
  readonly name: string;
  /** Byte 31 of word 7 (`USER_CAB_MARKER`). */
  readonly marker: number;
  readonly markerKind: UserCabMarkerKind;
  /** The footer's XOR32 (verified equal to `xor32Words(words)` on parse). */
  readonly footerXor: number;
  /** Declared element count of each chunk, in arrival order. */
  readonly chunkWordCounts: readonly number[];
  /** Raw wire payloads for lossless rebuilding; absent on a hand-built record. */
  readonly wire?: UserCabWirePayloads;
}

/** A parsed group: one record plus the bytes it consumed. */
export interface ParsedUserCabGroup {
  readonly record: UserCabRecord;
  readonly modelId: number;
  readonly byteLength: number;
}

/** A parsed multi-record bank (a bare concatenation of groups). */
export interface ParsedUserCabBank {
  readonly modelId: number;
  readonly records: readonly UserCabRecord[];
  readonly byteLength: number;
}

/**
 * The device-restore path is NOT part of this codec. Replaying
 * `0x7A/0x7B/0x7C` opens a session, streams 8 KB into the staging buffer and the
 * `0x7C` footer COMMITS an irreversible overwrite of a user-cab slot. It needs
 * operator authorization and a hardware receipt before any API may exist.
 */
export const USER_CAB_DEVICE_RESTORE_GATE = Object.freeze({
  gated: true as const,
  qualified: false as const,
  kind: 'device-write' as const,
  frames: USER_CAB_FUNCS,
  reason:
    '0x7C commits an irreversible user-cab slot overwrite; a successful ack is not proof of a ' +
    'correct IR (the 0xA0 body is ciphertext and cursor != total is a silent non-commit).',
  requirements: Object.freeze([
    'explicit operator authorization for device writes',
    'a hardware receipt (started / completed / downgraded) from a real unit',
    'a session + write API outside this offline codec',
  ]),
});

/** Absolute destination of user-cab bank 1, index 0..511. */
export function userCabSlot(index: number): number {
  if (!Number.isInteger(index) || index < 0 || index >= USER_CAB_BANK_SIZE) {
    throw new Error(
      `userCabSlot: index ${index} is out of range (0..${USER_CAB_BANK_SIZE - 1})`,
    );
  }
  return USER_CAB_BANK_BASE + index;
}

/** Bank-1 index of an absolute destination, 0..511. */
export function userCabIndex(slot: number): number {
  if (!Number.isInteger(slot) || slot < USER_CAB_BANK_BASE || slot >= USER_CAB_BANK_BASE + USER_CAB_BANK_SIZE) {
    throw new Error(
      `userCabIndex: slot ${slot} is outside user-cab bank 1 ` +
        `(0x${USER_CAB_BANK_BASE.toString(16)}..0x${(
          USER_CAB_BANK_BASE +
          USER_CAB_BANK_SIZE -
          1
        ).toString(16)})`,
    );
  }
  return slot - USER_CAB_BANK_BASE;
}

function hex(n: number): string {
  return '0x' + (n & 0xff).toString(16).padStart(2, '0');
}

/**
 * Build the `0x19` user-cab read trigger: `F0 00 01 74 11 19 <id:2x7> cs F7`.
 *
 * `slot` is the absolute record id. The handler accepts anything below 0xA00
 * and answers error `0x16` above it; the user-cab bank destinations
 * (`0x0800..0x09FF`, see `userCabSlot`) are the fixture-proven ids. FM3 only —
 * the FM9/III trigger is not qualified, so another model byte is refused.
 *
 * The model byte is REQUIRED (C2/R11): there is no FM3 default. A caller that
 * omitted it used to emit an FM3 frame by inheritance, which is exactly the
 * silent cross-device default the de-hardcode campaign forbids — even though
 * this builder only accepts the FM3 value, the caller must state it.
 */
export function buildUserCabDumpRequest(
  slot: number,
  modelId: number,
): Uint8Array {
  if (modelId !== USER_CAB_READ_MODEL_FM3) {
    throw new Error(
      `buildUserCabDumpRequest: the 0x19 cab-read trigger is FM3-qualified (model ` +
        `${hex(USER_CAB_READ_MODEL_FM3)}); model ${hex(modelId)} has no captured 0x19 ` +
        'request/response pair (FM9 0xA4 / III 0x68 are the bank-record sub-ops, not this trigger)',
    );
  }
  assertUint(slot, USER_CAB_READ_ID_LIMIT - 1, 'buildUserCabDumpRequest slot');
  return buildFractalFrame(modelId, USER_CAB_FUNCS.request, Uint8Array.from(encode14(slot)));
}

function assertUint(value: number, max: number, what: string): void {
  if (!Number.isInteger(value) || value < 0 || value > max) {
    throw new Error(`${what}: ${value} is out of range (0..${max})`);
  }
}

/** Frames in one group, driven by the record's word count and chunk size. */
export function userCabFrameCount(wordCount: number, chunkWords = USER_CAB_CHUNK_WORDS): number {
  assertUint(wordCount, 0x3fff, 'userCabFrameCount wordCount');
  assertUint(chunkWords, 0x3fff, 'userCabFrameCount chunkWords');
  if (wordCount < 1) throw new Error('userCabFrameCount: a record needs at least one word');
  if (chunkWords < 1) throw new Error('userCabFrameCount: a chunk needs at least one word');
  return 2 + Math.ceil(wordCount / chunkWords);
}

function decodeNameField(words: Uint32Array): {
  readonly nameBytes: Uint8Array;
  readonly name: string;
  readonly marker: number;
  readonly allOnes: boolean;
} {
  const raw = new Uint8Array(32);
  for (let i = 0; i < USER_CAB_LAYOUT.nameWords; i++) {
    const word = words[i] ?? 0;
    raw[i * 4] = word & 0xff;
    raw[i * 4 + 1] = (word >>> 8) & 0xff;
    raw[i * 4 + 2] = (word >>> 16) & 0xff;
    raw[i * 4 + 3] = (word >>> 24) & 0xff;
  }
  const marker = raw[USER_CAB_LAYOUT.markerOffset] ?? 0;
  let allOnes = true;
  for (let i = 0; i < words.length; i++) {
    if (words[i] !== 0xffffffff) {
      allOnes = false;
      break;
    }
  }
  const nameBytes = raw.slice(0, USER_CAB_LAYOUT.nameBytes);
  let name = '';
  if (!allOnes) {
    for (let i = 0; i < nameBytes.length; i++) {
      const byte = nameBytes[i] ?? 0;
      if (byte === 0) break;
      name += byte >= 0x20 && byte <= 0x7e ? String.fromCharCode(byte) : '?';
    }
    name = name.replace(/\s+$/, '');
  }
  return { nameBytes, name, marker, allOnes };
}

function markerKindOf(marker: number, allOnes: boolean): UserCabMarkerKind {
  if (allOnes) return 'empty';
  if (marker === USER_CAB_MARKER.encrypted) return 'encrypted';
  if (marker === USER_CAB_MARKER.plain) return 'plain';
  if (marker === USER_CAB_MARKER.fullres) return 'fullres-blocked';
  return 'unknown';
}

function wordsToBytes(words: Uint32Array): Uint8Array {
  const bytes = new Uint8Array(words.length * 4);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < words.length; i++) view.setUint32(i * 4, words[i] ?? 0, true);
  return bytes;
}

/**
 * Parse ONE `0x7A/0x7B/0x7C` group starting at `offset`.
 *
 * Strict validation: frame envelope + XOR7 checksums, the 0x7A→(0x7B)+→0x7C
 * order, one model byte, each chunk's declared count against its payload, the
 * counts summing to the header's word count, and the footer XOR32. Unknown or
 * malformed structures throw rather than being repaired.
 */
export function parseUserCabGroup(
  bytes: Uint8Array,
  offset = 0,
  expectedModelId?: number,
): ParsedUserCabGroup {
  if (!Number.isInteger(offset) || offset < 0 || offset >= bytes.length) {
    throw new Error(`parseUserCabGroup: invalid offset ${offset} for a ${bytes.length}-byte buffer`);
  }
  const header = readFractalFrame(bytes, offset, 'user-cab header (0x7A)', expectedModelId);
  const modelId = expectedModelId ?? header.modelId;
  if (header.func !== USER_CAB_FUNCS.header) {
    throw new Error(
      `user-cab header: expected func ${hex(USER_CAB_FUNCS.header)} at offset ${offset}, ` +
        `got ${hex(header.func)}`,
    );
  }
  if (header.payload.length !== USER_CAB_HEADER_PAYLOAD_LEN) {
    throw new Error(
      `user-cab header: payload is ${header.payload.length} bytes, ` +
        `expected ${USER_CAB_HEADER_PAYLOAD_LEN}`,
    );
  }
  for (let i = 0; i < USER_CAB_HEADER_PAYLOAD_LEN; i++) {
    if ((header.payload[i] ?? 0) > 0x7f) {
      throw new Error(`user-cab header: septet ${i} is not 7-bit`);
    }
  }
  const slot = ((header.payload[0] ?? 0) | ((header.payload[1] ?? 0) << 7)) & 0x3fff;
  const wordCount = ((header.payload[2] ?? 0) | ((header.payload[3] ?? 0) << 7)) & 0x3fff;
  if (wordCount < USER_CAB_LAYOUT.nameWords) {
    throw new Error(
      `user-cab header: declares ${wordCount} words; the name header needs at least ` +
        `${USER_CAB_LAYOUT.nameWords}`,
    );
  }

  let cursor = offset + header.length;
  const chunkPayloads: Uint8Array[] = [];
  const words: number[] = [];
  let footerPayload: Uint8Array | undefined;
  for (;;) {
    if (cursor >= bytes.length) {
      throw new Error(
        `user-cab record 0x${slot.toString(16)}: ran out of bytes before the 0x7C footer ` +
          `(${words.length} of ${wordCount} words assembled)`,
      );
    }
    if (cursor + 6 > bytes.length) {
      throw new Error(
        `user-cab record 0x${slot.toString(16)}: truncated frame at offset ${cursor} ` +
          `(${words.length} of ${wordCount} words assembled)`,
      );
    }
    const func = bytes[cursor + 5] ?? 0;
    if (func === USER_CAB_FUNCS.footer) {
      const footer = readFractalFrame(bytes, cursor, 'user-cab footer (0x7C)', modelId);
      footerPayload = footer.payload;
      cursor += footer.length;
      break;
    }
    const index = chunkPayloads.length + 1;
    const what = `user-cab chunk ${index} (0x7B)`;
    const chunk = readFractalFrame(bytes, cursor, what, modelId);
    if (chunk.func !== USER_CAB_FUNCS.chunk) {
      throw new Error(`${what}: expected func ${hex(USER_CAB_FUNCS.chunk)}, got ${hex(chunk.func)}`);
    }
    const decoded = decodeLargeRecordChunkPayload(chunk.payload, { what });
    if (words.length + decoded.wordCount > wordCount) {
      throw new Error(
        `${what}: ${decoded.wordCount} words would overflow the header's ${wordCount}-word record ` +
          `(${words.length} already assembled)`,
      );
    }
    for (let i = 0; i < decoded.words.length; i++) words.push(decoded.words[i] ?? 0);
    chunkPayloads.push(chunk.payload);
    cursor += chunk.length;
  }
  if (chunkPayloads.length === 0) {
    throw new Error(`user-cab record 0x${slot.toString(16)}: no 0x7B chunk frames before the footer`);
  }
  if (words.length !== wordCount) {
    throw new Error(
      `user-cab record 0x${slot.toString(16)}: chunks assembled ${words.length} words, ` +
        `header declares ${wordCount}`,
    );
  }

  const footer = footerPayload as Uint8Array;
  if (footer.length !== USER_CAB_FOOTER_PAYLOAD_LEN) {
    throw new Error(
      `user-cab footer: payload is ${footer.length} bytes, expected ${USER_CAB_FOOTER_PAYLOAD_LEN}`,
    );
  }
  const footerXor = decodeLargeRecordFooterPayload(footer, 'user-cab footer');
  const wordArray = Uint32Array.from(words);
  const computedXor = xor32Words(wordArray);
  if (computedXor !== footerXor) {
    throw new Error(
      `user-cab record 0x${slot.toString(16)}: footer XOR 0x${footerXor
        .toString(16)
        .padStart(8, '0')} does not match the assembled words 0x${computedXor
        .toString(16)
        .padStart(8, '0')}`,
    );
  }

  const { nameBytes, name, marker, allOnes } = decodeNameField(wordArray);
  const record: UserCabRecord = {
    slot,
    wordCount,
    words: wordArray,
    recordBytes: wordsToBytes(wordArray),
    nameBytes,
    name,
    marker,
    markerKind: markerKindOf(marker, allOnes),
    footerXor,
    chunkWordCounts: chunkPayloads.map((payload) => ((payload[0] ?? 0) | ((payload[1] ?? 0) << 7)) & 0x3fff),
    wire: {
      header: header.payload,
      chunks: chunkPayloads,
      footer,
    },
  };
  return { record, modelId, byteLength: cursor - offset };
}

/**
 * Parse a bare concatenation of groups (a user-cab bank export has no wrapper;
 * the FM3 bank-1 fixture is 512 × 10,345 bytes). Every byte must belong to a
 * group, so a truncated or foreign stream is rejected.
 */
export function parseUserCabBank(bytes: Uint8Array, expectedModelId?: number): ParsedUserCabBank {
  if (bytes.length === 0) throw new Error('parseUserCabBank: empty buffer');
  const records: UserCabRecord[] = [];
  let modelId: number | undefined = expectedModelId;
  let cursor = 0;
  while (cursor < bytes.length) {
    const parsed = parseUserCabGroup(bytes, cursor, modelId);
    if (modelId === undefined) modelId = parsed.modelId;
    records.push(parsed.record);
    cursor += parsed.byteLength;
  }
  return { modelId: modelId as number, records, byteLength: cursor };
}

/** True when the preserved chunk payloads still encode exactly `record.words`. */
function wireChunksMatchWords(record: UserCabRecord): boolean {
  const wire = record.wire;
  if (wire === undefined) return false;
  if (wire.chunks.length !== record.chunkWordCounts.length) return false;
  if (wire.chunks.length === 0) return false;
  let offset = 0;
  for (let i = 0; i < wire.chunks.length; i++) {
    let decoded: ReturnType<typeof decodeLargeRecordChunkPayload>;
    try {
      decoded = decodeLargeRecordChunkPayload(wire.chunks[i], {
        what: `user-cab chunk ${i + 1}`,
      });
    } catch {
      return false;
    }
    if (decoded.wordCount !== record.chunkWordCounts[i]) return false;
    for (let w = 0; w < decoded.wordCount; w++) {
      if (decoded.words[w] !== record.words[offset + w]) return false;
    }
    offset += decoded.wordCount;
  }
  return offset === record.wordCount;
}

/** The chunk size to re-pack with: the parsed one when uniform, else 256. */
function repackChunkWords(record: UserCabRecord): number {
  const counts = record.chunkWordCounts;
  if (counts.length === 0) return USER_CAB_CHUNK_WORDS;
  const first = counts[0] ?? 0;
  if (first < 1) return USER_CAB_CHUNK_WORDS;
  // Every chunk but the last must share the size; the last may be the remainder.
  for (let i = 0; i < counts.length - 1; i++) {
    if (counts[i] !== first) return USER_CAB_CHUNK_WORDS;
  }
  const last = counts[counts.length - 1] ?? 0;
  if (last < 1 || last > first) return USER_CAB_CHUNK_WORDS;
  return first;
}

/**
 * Rebuild one `0x7A/0x7B/0x7C` group from a structured record.
 *
 * **Offline only.** The returned bytes are a file/backup stream; sending them to
 * a device is the gated restore path (`USER_CAB_DEVICE_RESTORE_GATE`). Parsed
 * records rebuild byte-identically because their preserved chunk payloads are
 * reused while they still match `record.words`; edited records are re-packed and
 * the footer XOR32 is recomputed.
 */
export function buildUserCabGroup(record: UserCabRecord, modelId: number): Uint8Array {
  assertUint(record.slot, 0x3fff, 'buildUserCabGroup slot');
  assertUint(record.wordCount, 0x3fff, 'buildUserCabGroup wordCount');
  if (record.words.length !== record.wordCount) {
    throw new Error(
      `buildUserCabGroup: record has ${record.words.length} words, declares ${record.wordCount}`,
    );
  }
  const header = buildFractalFrame(
    modelId,
    USER_CAB_FUNCS.header,
    Uint8Array.from([...encode14(record.slot), ...encode14(record.wordCount)]),
  );

  const preserveWire = wireChunksMatchWords(record);
  const chunkPayloads: readonly Uint8Array[] = preserveWire
    ? (record.wire as UserCabWirePayloads).chunks
    : (() => {
        const chunkWords = repackChunkWords(record);
        const out: Uint8Array[] = [];
        for (let offset = 0; offset < record.words.length; offset += chunkWords) {
          const slice = record.words.subarray(
            offset,
            Math.min(offset + chunkWords, record.words.length),
          );
          out.push(encodeLargeRecordChunkPayload(slice));
        }
        return out;
      })();
  const chunks = chunkPayloads.map((payload) =>
    buildFractalFrame(modelId, USER_CAB_FUNCS.chunk, payload),
  );

  const xor = xor32Words(record.words);
  let footerPayload: Uint8Array | undefined;
  const wireFooter = record.wire?.footer;
  if (wireFooter !== undefined && wireFooter.length === USER_CAB_FOOTER_PAYLOAD_LEN) {
    try {
      if (decodeLargeRecordFooterPayload(wireFooter, 'user-cab footer') === xor) {
        footerPayload = wireFooter;
      }
    } catch {
      // A stale/invalid preserved footer is rebuilt below.
    }
  }
  const footer = buildFractalFrame(
    modelId,
    USER_CAB_FUNCS.footer,
    footerPayload ?? Uint8Array.from(encodeLargeRecordFooterPayload(xor)),
  );

  const total = header.length + chunks.reduce((sum, frame) => sum + frame.length, 0) + footer.length;
  const out = new Uint8Array(total);
  let cursor = 0;
  out.set(header, cursor);
  cursor += header.length;
  for (const frame of chunks) {
    out.set(frame, cursor);
    cursor += frame.length;
  }
  out.set(footer, cursor);
  return out;
}

/** Rebuild a bank as the bare concatenation of each record's group. */
export function buildUserCabBank(records: readonly UserCabRecord[], modelId: number): Uint8Array {
  if (records.length === 0) throw new Error('buildUserCabBank: at least one record is required');
  const groups = records.map((record) => buildUserCabGroup(record, modelId));
  const total = groups.reduce((sum, group) => sum + group.length, 0);
  const out = new Uint8Array(total);
  let cursor = 0;
  for (const group of groups) {
    out.set(group, cursor);
    cursor += group.length;
  }
  return out;
}
