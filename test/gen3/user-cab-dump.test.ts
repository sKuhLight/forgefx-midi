/**
 * User CAB / IR dump+restore CODEC tests — the `0x19` trigger and the
 * `0x7A/0x7B/0x7C` record group.
 *
 * The primary fixtures are REAL device data:
 *
 *   FAS-RE cab-analyse/FM3-261120-072654-user-cab-bank-1.syx
 *     sha256 694ca1044a9f408e583709679dbe5d72cdcccd653a03a7994a0a7dc707febb5b
 *     512 records × 10,345 bytes = 5,296,640 bytes
 *
 * The committed extract `fixtures/user-cab-bank-1.records-215-218.syx` is the
 * contiguous byte range of records 215..218 (offset 215 × 10,345 = 2,224,175,
 * length 4 × 10,345 = 41,380) of that same file, sha256
 * b68e376cc7bba1c7c83b50c09783c9a07bdc00c3835a63e96fca6a86c3950fa4:
 *
 *   215  0x8D7  0xA0 populated  'MIX EQ - CAB 5 - TOP RIGHT 57+4'
 *   216  0x8D8  0xA0 populated  'YA MRSH 212 LM Mix 08'
 *   217  0x8D9  0xFF empty      all 2,048 words = 0xFFFFFFFF
 *   218  0x8DA  0xFF empty
 *
 * Two records are populated and two are empty, so the extract covers marker,
 * name and empty-slot semantics without shipping the whole 5.3 MB bank. The FULL 512-record bank is additionally round-tripped
 * whenever it is reachable from this checkout (the fas-re workspace sibling) or
 * via `FORGEFX_MIDI_CAB_BANK`; absent that fixture the suite prints a SKIP and
 * still proves losslessness on the committed real extract.
 *
 * No IR body is decrypted here: `0xA0` words are opaque ciphertext and the
 * codec keeps them verbatim (no key, no XTEA schedule).
 *
 * This TEST may use `node:fs` / `node:crypto`; `src/` stays browser-safe.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  USER_CAB_BANK_SIZE,
  USER_CAB_BANK_BASE,
  USER_CAB_CHUNK_PAYLOAD_LEN,
  USER_CAB_CHUNK_WORDS,
  USER_CAB_CHUNKS,
  USER_CAB_DEVICE_RESTORE_GATE,
  USER_CAB_FRAMES,
  USER_CAB_FUNCS,
  USER_CAB_GROUP_BYTES,
  USER_CAB_LAYOUT,
  USER_CAB_MARKER,
  USER_CAB_READ_ID_LIMIT,
  USER_CAB_READ_MODEL_FM3,
  USER_CAB_RECORD_BYTES,
  USER_CAB_TOTAL_WORDS,
  buildUserCabBank,
  buildUserCabDumpRequest,
  buildUserCabGroup,
  parseUserCabBank,
  parseUserCabGroup,
  userCabFrameCount,
  userCabIndex,
  userCabSlot,
  type UserCabRecord,
} from '../../src/devices/gen3/userCabDump.js';
import * as userCabModule from '../../src/devices/gen3/userCabDump.js';
import { buildFractalFrame } from '../../src/devices/gen3/frame.js';
import {
  decodeLargeRecordChunkPayload,
  encodeLargeRecordChunkPayload,
  xor32Words,
} from '../../src/shared/largeRecord.js';
import { decode14, encode14 } from '../../src/shared/septet16.js';

export const USER_CAB_DUMP_CASE_COUNT = 20;

function fail(msg: string): never {
  throw new Error(`[gen3/userCabDump] ${msg}`);
}

function expectThrow(fn: () => unknown, pattern: RegExp, label: string): void {
  try {
    fn();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (!pattern.test(message)) fail(`${label}: wrong error: ${message}`);
    return;
  }
  fail(`${label}: did not throw`);
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURE = resolve(HERE, 'fixtures/user-cab-bank-1.records-215-218.syx');
const FIXTURE_SHA256 = 'b68e376cc7bba1c7c83b50c09783c9a07bdc00c3835a63e96fca6a86c3950fa4';
const RECORD_BYTES = USER_CAB_GROUP_BYTES;

const FULL_BANK_NAME = 'FM3-261120-072654-user-cab-bank-1.syx';
const FULL_BANK_SHA256 = '694ca1044a9f408e583709679dbe5d72cdcccd653a03a7994a0a7dc707febb5b';
const DYNA_CABS_NAME = 'dyna_cabs_fm3_1p09.syx';

/** Locate an optional fas-re sibling fixture: env var, then the workspace walk. */
function findSiblingFixture(envName: string, fileName: string): string | undefined {
  const fromEnv = process.env[envName];
  if (fromEnv !== undefined && fromEnv.length > 0) {
    return existsSync(fromEnv) ? fromEnv : undefined;
  }
  let dir = process.cwd();
  for (let depth = 0; depth < 7; depth++) {
    const candidate = resolve(dir, 'fas-re/cab-analyse', fileName);
    if (existsSync(candidate)) return candidate;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return undefined;
}

/** Build a record object with no preserved wire, for synthetic boundary cases. */
function syntheticRecord(
  wordCount: number,
  chunkWords: number,
  bodyWord: (index: number) => number = (index) => (Math.imul(index + 1, 2654435761) >>> 0),
): UserCabRecord {
  const words = new Uint32Array(wordCount);
  for (let i = 0; i < wordCount; i++) words[i] = bodyWord(i);
  // A printable, space-padded name in words 0..7 and the 0xA0 marker in byte 31.
  const name = 'SYNTH CAB';
  const raw = new Uint8Array(32).fill(0x20);
  raw.set([...name].map((c) => c.charCodeAt(0)));
  raw[USER_CAB_LAYOUT.markerOffset] = USER_CAB_MARKER.encrypted;
  for (let i = 0; i < USER_CAB_LAYOUT.nameWords; i++) {
    words[i] =
      (raw[i * 4] | (raw[i * 4 + 1] << 8) | (raw[i * 4 + 2] << 16) | (raw[i * 4 + 3] << 24)) >>> 0;
  }
  const chunks = Math.ceil(wordCount / chunkWords);
  const chunkWordCounts = Array.from(
    { length: chunks },
    (_, i) => Math.min(chunkWords, wordCount - i * chunkWords),
  );
  return {
    slot: USER_CAB_BANK_BASE + 3,
    wordCount,
    words,
    recordBytes: new Uint8Array(0),
    nameBytes: new Uint8Array(raw.subarray(0, USER_CAB_LAYOUT.nameBytes)),
    name,
    marker: USER_CAB_MARKER.encrypted,
    markerKind: 'encrypted',
    footerXor: xor32Words(words),
    chunkWordCounts,
  };
}

/** Recompute one frame's XOR7 after an in-place payload edit. */
function reframeChecksum(bytes: Uint8Array, frameOffset: number, payloadLength: number): void {
  const csIndex = frameOffset + 6 + payloadLength;
  let acc = 0;
  for (let i = frameOffset; i < csIndex; i++) acc ^= bytes[i] ?? 0;
  bytes[csIndex] = acc & 0x7f;
}

export function runUserCabDumpTests(): void {
  // 1 ── family constants
  if (
    USER_CAB_FUNCS.request !== 0x19 ||
    USER_CAB_FUNCS.header !== 0x7a ||
    USER_CAB_FUNCS.chunk !== 0x7b ||
    USER_CAB_FUNCS.footer !== 0x7c
  ) {
    fail('function constants');
  }
  if (
    USER_CAB_CHUNK_WORDS !== 256 ||
    USER_CAB_CHUNKS !== 8 ||
    USER_CAB_TOTAL_WORDS !== 2048 ||
    USER_CAB_RECORD_BYTES !== 8192 ||
    USER_CAB_FRAMES !== 10 ||
    USER_CAB_GROUP_BYTES !== 10345 ||
    USER_CAB_CHUNK_PAYLOAD_LEN !== 1282
  ) {
    fail('geometry constants');
  }
  if (USER_CAB_BANK_BASE !== 0x800 || USER_CAB_BANK_SIZE !== 512 || USER_CAB_READ_ID_LIMIT !== 0xa00) {
    fail('bank constants');
  }
  if (userCabFrameCount(2048) !== 10 || userCabFrameCount(2048, 32) !== 66) {
    fail('frame count');
  }
  if (USER_CAB_DEVICE_RESTORE_GATE.gated !== true || USER_CAB_DEVICE_RESTORE_GATE.qualified !== false) {
    fail('restore gate must stay gated/unqualified');
  }

  // 2 ── the 0x19 read trigger: goldens, bank mapping, FM3-only gate
  const req = buildUserCabDumpRequest(0x800, USER_CAB_READ_MODEL_FM3);
  const reqHex = [...req].map((b) => b.toString(16).padStart(2, '0')).join('');
  if (reqHex !== 'f0000174111900101df7') fail(`0x800 request golden: ${reqHex}`);
  if (req.length !== 10) fail('request length');
  for (let index = 0; index < USER_CAB_BANK_SIZE; index++) {
    if (userCabIndex(userCabSlot(index)) !== index) fail(`slot round-trip ${index}`);
  }
  const last = buildUserCabDumpRequest(USER_CAB_READ_ID_LIMIT - 1, USER_CAB_READ_MODEL_FM3);
  if (decode14(last[6] ?? 0, last[7] ?? 0) !== USER_CAB_READ_ID_LIMIT - 1) fail('max id payload');
  expectThrow(() => buildUserCabDumpRequest(USER_CAB_READ_ID_LIMIT, USER_CAB_READ_MODEL_FM3), /out of range/, 'id 0xA00');
  expectThrow(() => buildUserCabDumpRequest(-1, USER_CAB_READ_MODEL_FM3), /out of range/, 'negative id');
  expectThrow(() => buildUserCabDumpRequest(0x800, 0x12), /FM3-qualified/, 'FM9 trigger');
  expectThrow(() => buildUserCabDumpRequest(0x800, 0x10), /FM3-qualified/, 'III trigger');
  // C2/R11: no FM3 default. An untyped caller that omits the model must NOT get
  // an FM3 frame by inheritance — the FM3-qualified gate refuses it.
  expectThrow(
    () => (buildUserCabDumpRequest as unknown as (slot: number) => Uint8Array)(0x800),
    /FM3-qualified/,
    'omitted model (no default)',
  );
  expectThrow(() => userCabSlot(512), /out of range/, 'index 512');
  expectThrow(() => userCabIndex(0x7ff), /outside user-cab bank 1/, 'slot 0x7FF');

  // 3 ── the committed REAL extract parses into structured records
  const fixture = new Uint8Array(readFileSync(FIXTURE));
  if (fixture.length !== 4 * RECORD_BYTES) fail(`fixture length ${fixture.length}`);
  if (sha256(fixture) !== FIXTURE_SHA256) fail('committed fixture sha256 changed');
  const bank = parseUserCabBank(fixture, USER_CAB_READ_MODEL_FM3);
  if (bank.modelId !== USER_CAB_READ_MODEL_FM3) fail('bank model');
  if (bank.byteLength !== fixture.length || bank.records.length !== 4) fail('bank geometry');
  const expected = [
    { slot: 0x8d7, name: 'MIX EQ - CAB 5 - TOP RIGHT 57+4', marker: 0xa0, kind: 'encrypted', xor: 0xc847c0e0 },
    { slot: 0x8d8, name: 'YA MRSH 212 LM Mix 08', marker: 0xa0, kind: 'encrypted', xor: 0x3f5246fa },
    { slot: 0x8d9, name: '', marker: 0xff, kind: 'empty', xor: 0 },
    { slot: 0x8da, name: '', marker: 0xff, kind: 'empty', xor: 0 },
  ] as const;
  bank.records.forEach((record, i) => {
    const want = expected[i];
    if (want === undefined) fail(`unexpected record ${i}`);
    if (record.slot !== want.slot) fail(`record ${i} slot ${record.slot.toString(16)}`);
    if (record.wordCount !== USER_CAB_TOTAL_WORDS) fail(`record ${i} word count`);
    if (record.words.length !== USER_CAB_TOTAL_WORDS) fail(`record ${i} words`);
    if (record.recordBytes.length !== USER_CAB_RECORD_BYTES) fail(`record ${i} record bytes`);
    if (record.name !== want.name) fail(`record ${i} name '${record.name}'`);
    if (record.marker !== want.marker) fail(`record ${i} marker`);
    if (record.markerKind !== want.kind) fail(`record ${i} marker kind ${record.markerKind}`);
    if (record.footerXor !== want.xor) fail(`record ${i} footer xor ${record.footerXor.toString(16)}`);
    if (record.chunkWordCounts.length !== 8 || record.chunkWordCounts.some((n) => n !== 256)) {
      fail(`record ${i} chunk word counts`);
    }
    if (xor32Words(record.words) !== record.footerXor) fail(`record ${i} XOR32 mismatch`);
    if (record.nameBytes.length !== 31) fail(`record ${i} name bytes`);
  });
  if (bank.records[0]?.wire.chunks[0]?.length !== USER_CAB_CHUNK_PAYLOAD_LEN) fail('chunk payload length');

  // 4 ── LOSSLESS: parse → build must reproduce every fixture byte
  const rebuiltBank = buildUserCabBank(bank.records, USER_CAB_READ_MODEL_FM3);
  if (!bytesEqual(rebuiltBank, fixture)) fail('bank round-trip is not byte-identical');
  for (let i = 0; i < bank.records.length; i++) {
    const group = fixture.subarray(i * RECORD_BYTES, (i + 1) * RECORD_BYTES);
    const rebuilt = buildUserCabGroup(bank.records[i] as UserCabRecord, USER_CAB_READ_MODEL_FM3);
    if (!bytesEqual(rebuilt, group)) fail(`record ${i} group round-trip is not byte-identical`);
    const one = parseUserCabGroup(fixture, i * RECORD_BYTES, USER_CAB_READ_MODEL_FM3);
    if (one.byteLength !== RECORD_BYTES) fail(`record ${i} group byte length`);
    if (one.record.slot !== (expected[i] as { slot: number }).slot) fail(`record ${i} offset parse`);
  }

  // 5 ── the 5-septet element law reproduces the fixture (including the
  //      sign-extended fifth septet the archive writer emits for bit-31 words)
  const rec0 = bank.records[0] as UserCabRecord;
  const chunk0 = rec0.wire.chunks[0] as Uint8Array;
  if (chunk0[0] !== 0x00 || chunk0[1] !== 0x02) fail('14-bit element count prefix (256)');
  const reencoded = encodeLargeRecordChunkPayload(rec0.words.subarray(0, 256));
  if (!bytesEqual(reencoded, chunk0)) fail('chunk re-encode differs from fixture');
  const nameWord = rec0.words[0] ?? 0;
  if (chunk0[2 + 4] !== (nameWord >>> 28)) fail('positive word fifth septet');
  const negativeWord = 0xa0202020;
  const negativeChunk = encodeLargeRecordChunkPayload([negativeWord]);
  if (negativeChunk[6] !== 0x7a) fail(`sign-extended fifth septet: ${negativeChunk[6]?.toString(16)}`);
  const back = decodeLargeRecordChunkPayload(negativeChunk);
  if ((back.words[0] ?? 0) !== negativeWord || back.signExtendedWords !== 1) {
    fail('sign-extended decode');
  }
  const maskedChunk = Uint8Array.from(negativeChunk);
  maskedChunk[6] = 0x0a; // the masked form of the same word is also canonical
  if ((decodeLargeRecordChunkPayload(maskedChunk).words[0] ?? 0) !== negativeWord) {
    fail('masked fifth septet decode');
  }
  const nonCanonical = Uint8Array.from(negativeChunk);
  nonCanonical[6] = 0x10;
  expectThrow(
    () => decodeLargeRecordChunkPayload(nonCanonical),
    /non-canonical fifth septet/,
    'non-canonical fifth septet',
  );

  // 6 ── edited records are re-packed and the footer is recomputed
  const edited = bank.records[0] as UserCabRecord;
  const editedWords = Uint32Array.from(edited.words);
  editedWords[100] = (editedWords[100] ?? 0) ^ 0x01010101;
  const editedRecord: UserCabRecord = { ...edited, words: editedWords, recordBytes: new Uint8Array(0) };
  const editedGroup = buildUserCabGroup(editedRecord, USER_CAB_READ_MODEL_FM3);
  if (bytesEqual(editedGroup, fixture.subarray(0, RECORD_BYTES))) fail('edit was ignored');
  const editedParsed = parseUserCabGroup(editedGroup, 0, USER_CAB_READ_MODEL_FM3);
  if ((editedParsed.record.words[100] ?? 0) !== editedWords[100]) fail('edited word lost');
  if (editedParsed.record.footerXor !== xor32Words(editedWords)) fail('edited footer not recomputed');
  expectThrow(
    () => buildUserCabGroup({ ...editedRecord, wordCount: 2047 }, USER_CAB_READ_MODEL_FM3),
    /words, declares 2047/,
    'word-count mismatch',
  );

  // 7 ── chunk-count boundaries: the parser reads N, it does not assume 256
  const chunkCases: Array<{ words: number; chunk: number; chunks: number }> = [
    { words: 8, chunk: 8, chunks: 1 },
    { words: 300, chunk: 256, chunks: 2 }, // 256 + 44
    { words: 300, chunk: 32, chunks: 10 }, // 9 x 32 + 12 (FM9/III model-split shape)
    { words: 2048, chunk: 256, chunks: 8 },
    { words: 300, chunk: 300, chunks: 1 },
  ];
  for (const c of chunkCases) {
    const record = syntheticRecord(c.words, c.chunk);
    if (record.chunkWordCounts.length !== c.chunks) fail(`synthetic ${c.words}/${c.chunk} chunks`);
    if (userCabFrameCount(c.words, c.chunk) !== c.chunks + 2) fail(`frame count ${c.words}/${c.chunk}`);
    const group = buildUserCabGroup(record, USER_CAB_READ_MODEL_FM3);
    const parsed = parseUserCabGroup(group, 0, USER_CAB_READ_MODEL_FM3);
    if (parsed.record.wordCount !== c.words) fail(`parse word count ${c.words}/${c.chunk}`);
    if (parsed.record.chunkWordCounts.join(',') !== record.chunkWordCounts.join(',')) {
      fail(`parse chunk counts ${c.words}/${c.chunk}`);
    }
    if (parsed.record.recordBytes.length !== c.words * 4) fail(`record bytes ${c.words}/${c.chunk}`);
    const view = new DataView(parsed.record.recordBytes.buffer);
    if (view.getUint32(0, true) !== parsed.record.words[0]) fail(`LE image ${c.words}/${c.chunk}`);
    if (!bytesEqual(buildUserCabGroup(parsed.record, USER_CAB_READ_MODEL_FM3), group)) {
      fail(`synthetic round-trip ${c.words}/${c.chunk}`);
    }
  }
  // 14-bit prefix boundaries: N=1 -> 01 00, N=300 -> 2C 02, N=16383 -> 7F 7F
  if (encodeLargeRecordChunkPayload([0])[1] !== 0x00) fail('N=1 high septet');
  if (encodeLargeRecordChunkPayload(new Uint32Array(300))[1] !== 0x02) fail('N=300 high septet');
  const maxChunk = encodeLargeRecordChunkPayload(new Uint32Array(0x3fff));
  if (maxChunk[0] !== 0x7f || maxChunk[1] !== 0x7f) fail('N=16383 prefix');
  expectThrow(
    () => encodeLargeRecordChunkPayload(new Uint32Array(0x4000)),
    /14-bit prefix/,
    'N=16384',
  );
  expectThrow(() => userCabFrameCount(0, 256), /at least one word/, 'word count 0');
  expectThrow(() => userCabFrameCount(2048, 0), /at least one word/, 'chunk 0');

  // 8 ── a chunk that overflows the header's word count is rejected
  const overflow = syntheticRecord(300, 256);
  const overflowGroup = buildUserCabGroup(overflow, USER_CAB_READ_MODEL_FM3);
  // Rewrite the header to declare one word fewer (300 -> 299) and fix its XOR7.
  overflowGroup[8] = 299 & 0x7f;
  overflowGroup[9] = (299 >> 7) & 0x7f;
  reframeChecksum(overflowGroup, 0, 4);
  expectThrow(
    () => parseUserCabGroup(overflowGroup, 0, USER_CAB_READ_MODEL_FM3),
    /overflow the header's 299-word record/,
    'chunk overflow',
  );

  // 9 ── short / malformed / truncated frames
  const clean = buildUserCabGroup(syntheticRecord(2048, 256), USER_CAB_READ_MODEL_FM3);
  expectThrow(
    () => parseUserCabGroup(clean.subarray(0, clean.length - 1), 0, USER_CAB_READ_MODEL_FM3),
    /terminator|truncated|insufficient/i,
    'truncated footer terminator',
  );
  const noFooter = clean.subarray(0, clean.length - 13);
  expectThrow(
    () => parseUserCabGroup(noFooter, 0, USER_CAB_READ_MODEL_FM3),
    /ran out of bytes|truncated frame/,
    'missing footer',
  );
  const corrupted = Uint8Array.from(clean);
  corrupted[20] = (corrupted[20] ?? 0) ^ 0x01;
  expectThrow(
    () => parseUserCabGroup(corrupted, 0, USER_CAB_READ_MODEL_FM3),
    /checksum/i,
    'corrupted chunk byte',
  );
  const wrongFirst = buildFractalFrame(USER_CAB_READ_MODEL_FM3, USER_CAB_FUNCS.chunk, new Uint8Array([1, 0, 0, 0, 0, 0, 0]));
  expectThrow(
    () => parseUserCabGroup(wrongFirst, 0, USER_CAB_READ_MODEL_FM3),
    /expected func 0x7a/,
    'wrong first func',
  );
  expectThrow(
    () => parseUserCabGroup(clean, 0, 0x12),
    /does not match expected/,
    'foreign model',
  );
  const trailing = new Uint8Array(clean.length + 1);
  trailing.set(clean);
  expectThrow(() => parseUserCabBank(trailing, USER_CAB_READ_MODEL_FM3), /insufficient|expected F0/i, 'trailing byte');
  expectThrow(() => parseUserCabBank(new Uint8Array(0)), /empty buffer/, 'empty bank');

  // 10 ── footer XOR validation (frame checksum stays valid)
  const badFooter = Uint8Array.from(clean);
  const footerOffset = clean.length - 13;
  badFooter[footerOffset + 6] = (badFooter[footerOffset + 6] ?? 0) ^ 0x01;
  reframeChecksum(badFooter, footerOffset, 5);
  expectThrow(
    () => parseUserCabGroup(badFooter, 0, USER_CAB_READ_MODEL_FM3),
    /footer XOR/,
    'footer XOR mismatch',
  );
  // A 0x7C before any chunk is rejected.
  const earlyFooter = Uint8Array.from([
    ...buildFractalFrame(USER_CAB_READ_MODEL_FM3, USER_CAB_FUNCS.header, Uint8Array.from([...encode14(0x800), ...encode14(2048)])),
    ...buildFractalFrame(USER_CAB_READ_MODEL_FM3, USER_CAB_FUNCS.footer, new Uint8Array(5)),
  ]);
  expectThrow(
    () => parseUserCabGroup(earlyFooter, 0, USER_CAB_READ_MODEL_FM3),
    /no 0x7B chunk frames/,
    'footer before chunks',
  );

  // 11 ── a 0xB0 FullRes marker is FLAGGED, never decoded (FullRes stays blocked)
  const fullRes = syntheticRecord(2048, 256);
  const fullResWords = Uint32Array.from(fullRes.words);
  fullResWords[7] = ((fullResWords[7] ?? 0) & 0x00ffffff) | (USER_CAB_MARKER.fullres << 24);
  const fullResGroup = buildUserCabGroup(
    { ...fullRes, words: fullResWords, recordBytes: new Uint8Array(0) },
    USER_CAB_READ_MODEL_FM3,
  );
  const fullResParsed = parseUserCabGroup(fullResGroup, 0, USER_CAB_READ_MODEL_FM3);
  if (fullResParsed.record.markerKind !== 'fullres-blocked') fail('0xB0 marker kind');
  if ((fullResParsed.record.words[8] ?? 0) !== (fullResWords[8] ?? 0)) fail('0xB0 body was altered');
  if (!bytesEqual(buildUserCabGroup(fullResParsed.record, USER_CAB_READ_MODEL_FM3), fullResGroup)) {
    fail('0xB0 container round-trip');
  }

  // 12 ── empty-slot semantics
  const empty = bank.records[2] as UserCabRecord;
  if (empty.name !== '') fail('empty name');
  if (empty.words.some((word) => word !== 0xffffffff)) fail('empty words');
  if (empty.markerKind !== 'empty') fail('empty marker kind');
  if (empty.footerXor !== 0) fail('empty footer xor');

  // 13 ── no device-write / crypto surface exists in the codec module
  const names = Object.keys(userCabModule);
  const functionLike = names.filter((name) => {
    const value = (userCabModule as Record<string, unknown>)[name];
    return typeof value === 'function';
  });
  const forbiddenFunctions = functionLike.filter((name) =>
    /^(send|write|restore|apply|commit|encrypt|decrypt|xtea)/i.test(name),
  );
  if (forbiddenFunctions.length !== 0) {
    fail(`unexpected write/crypto exports: ${forbiddenFunctions.join(',')}`);
  }
  if (names.some((name) => /xtea|decrypt|encrypt/i.test(name))) fail('crypto-named export');
  if (!names.includes('buildUserCabGroup') || !names.includes('parseUserCabGroup')) {
    fail('offline codec surface missing');
  }

  // 14 ── the FULL 512-record real bank, when this checkout can reach it
  const fullBankPath = findSiblingFixture('FORGEFX_MIDI_CAB_BANK', FULL_BANK_NAME);
  if (fullBankPath === undefined) {
    console.log(
      '  SKIP gen3/userCabDump full 512-record bank (fixture absent; ' +
        'set FORGEFX_MIDI_CAB_BANK or run inside the FractalAudio workspace). ' +
        `Committed 4-record real extract still round-trips (${FIXTURE_SHA256.slice(0, 12)}…).`,
    );
  } else {
    const fullBank = new Uint8Array(readFileSync(fullBankPath));
    if (sha256(fullBank) !== FULL_BANK_SHA256) fail('full fixture sha256 changed');
    const parsedFull = parseUserCabBank(fullBank, USER_CAB_READ_MODEL_FM3);
    if (parsedFull.records.length !== 512) fail(`full bank records ${parsedFull.records.length}`);
    if (parsedFull.byteLength !== 512 * RECORD_BYTES) fail('full bank byte length');
    const kinds = parsedFull.records.map((record) => record.markerKind);
    const encrypted = kinds.filter((kind) => kind === 'encrypted').length;
    const empties = kinds.filter((kind) => kind === 'empty').length;
    if (encrypted !== 462 || empties !== 50) fail(`full bank markers: ${encrypted}/${empties}`);
    if (parsedFull.records.some((record, i) => record.slot !== USER_CAB_BANK_BASE + i)) {
      fail('full bank destinations are not contiguous 0x0800..0x09FF');
    }
    if (parsedFull.records.some((record) => xor32Words(record.words) !== record.footerXor)) {
      fail('full bank footer XOR mismatch');
    }
    // Every chunk must also be reproducible from its words alone — this is what
    // lets an EDITED record be re-packed instead of replayed, and it pins the
    // 5-septet writer law (including the sign-extended fifth septet) on 4,096
    // real chunks.
    let chunkTotal = 0;
    for (const record of parsedFull.records) {
      const wire = record.wire;
      if (wire === undefined) fail('parsed record lost its wire payloads');
      let offset = 0;
      for (let i = 0; i < wire.chunks.length; i++) {
        const n = record.chunkWordCounts[i] ?? 0;
        const reencodedChunk = encodeLargeRecordChunkPayload(
          record.words.subarray(offset, offset + n),
        );
        if (!bytesEqual(reencodedChunk, wire.chunks[i] as Uint8Array)) {
          fail(`chunk ${i + 1} re-encode differs (record 0x${record.slot.toString(16)})`);
        }
        offset += n;
        chunkTotal += 1;
      }
      if (offset !== record.wordCount) fail(`record 0x${record.slot.toString(16)} chunk sum`);
    }
    if (chunkTotal !== 4096) fail(`full bank chunk count ${chunkTotal}`);
    const rebuiltFull = buildUserCabBank(parsedFull.records, USER_CAB_READ_MODEL_FM3);
    if (!bytesEqual(rebuiltFull, fullBank)) {
      fail('full 512-record bank round-trip is not byte-identical');
    }
    console.log(
      `  [gen3/userCabDump] full FM3 bank: ${parsedFull.records.length} records, ` +
        `${encrypted} populated / ${empties} empty, ${chunkTotal} chunks re-encoded, ` +
        `${fullBank.length} B parsed -> ${rebuiltFull.length} B rebuilt, byte-identical`,
    );
  }

  // 15 ── the DynaCab vendor fixture (0x5D/0x5E/0x5F) is a DIFFERENT family:
  //       the user-cab parser must refuse it, never silently re-interpret it.
  const dynaPath = findSiblingFixture('FORGEFX_MIDI_DYNA_CABS', DYNA_CABS_NAME);
  if (dynaPath === undefined) {
    console.log(
      '  SKIP gen3/userCabDump DynaCab separation check (dyna_cabs_fm3_1p09.syx absent).',
    );
  } else {
    const dyna = new Uint8Array(readFileSync(dynaPath, { start: 0, end: 64 }));
    if (dyna[5] !== 0x5d) fail(`DynaCab fixture starts with func ${dyna[5]?.toString(16)}, expected 0x5d`);
    expectThrow(
      () => parseUserCabBank(dyna, USER_CAB_READ_MODEL_FM3),
      /expected func 0x7a/,
      'DynaCab family refused by the user-cab parser',
    );
    console.log(
      '  [gen3/userCabDump] dyna_cabs_fm3_1p09.syx is 0x5D/0x5E/0x5F (vendor DynaCab) — refused, not parsed',
    );
  }
}
