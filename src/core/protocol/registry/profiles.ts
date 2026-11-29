/**
 * Per-device profiles — the single source of device facts (W-CORE C1).
 *
 * Transcribed from `fas-re/sysex-evaluation/multidevice/core/device-profiles.json`
 * (W-CORE synthesis, 2026-11-29) and the five per-device discovery packs.
 * Every value keeps its evidence class, physical-validated flag and citation.
 * Nothing is defaulted: a missing fact is an explicit unknown in `unknowns`.
 *
 * DO NOT add catalogue data here. Catalogues stay in the device modules and are
 * referenced by `catalogue.ref`.
 */
import type {
  AvailabilityEntry,
  DeviceProfile,
  DeviceSlug,
  EvidenceClass,
  EvidenceRef,
  Fact,
  TransferTriadProfile,
} from './types.js';

// ── small builders ───────────────────────────────────────────────────────────

function fact<T>(v: T, e: EvidenceClass, pv: boolean, src: string, hex?: string): Fact<T> {
  return Object.freeze(hex === undefined ? { v, e, pv, src } : { v, e, pv, src, hex });
}

function ev(e: EvidenceClass, pv: boolean, src: string): EvidenceRef {
  return Object.freeze({ e, pv, src });
}

/** A numeric fact whose hex rendering is mandatory (model bytes). */
function modelFact(
  v: number,
  e: EvidenceClass,
  pv: boolean,
  src: string,
  hex: string,
): Fact<number> & { readonly hex: string } {
  return Object.freeze({ v, e, pv, src, hex });
}

function av(
  state: AvailabilityEntry['state'],
  e: EvidenceClass,
  pv: boolean,
  src: string,
  unsupportedBasis?: string,
): AvailabilityEntry {
  return Object.freeze(
    unsupportedBasis === undefined ? { state, e, pv, src } : { state, e, pv, src, unsupportedBasis },
  );
}

const CHANNELS_ABCD = Object.freeze(['A', 'B', 'C', 'D'] as const);

/** One begin/block/end triple (C5). Evidence is per triple, never family-wide. */
function triad(
  id: string,
  payloadKind: string,
  funcs: readonly [number, number, number],
  e: EvidenceClass,
  src: string,
): TransferTriadProfile {
  return Object.freeze({
    id,
    payloadKind,
    begin: funcs[0],
    block: funcs[1],
    end: funcs[2],
    evidence: ev(e, false, src),
  });
}

/** Recursively freeze a profile so a consumer cannot mutate a shared fact. */
function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value as Record<string, unknown>)) {
      deepFreeze((value as Record<string, unknown>)[key]);
    }
  }
  return value;
}

// ── FM3 ──────────────────────────────────────────────────────────────────────

const FM3: DeviceProfile = {
  slug: 'fm3',
  displayName: 'Fractal FM3',
  modelByte: modelFact(0x11, 'Physical-device-validated', true, 'SPEC §devices.fm3; DP §2.1', '0x11'),
  generationVerdict: fact(
    'gen-3 reference profile; the only hardware-qualified device',
    'Physical-device-validated',
    true,
    'LEDGER; DP §0.1',
  ),
  discovery: {
    hostCpu: 'ARM Cortex-A5 (ARMv7-A) host + SHARC+ ADSP-SC58x',
    dsp: 'ADI SHARC+ (ADSP-SC58x)',
    parserLocation: 'host ARM stream in the DSP update image',
    dispatchTableLocated: true,
    dispatchTableAddress: '0xC44526D4 (127 entries, fw 13.00-beta-3)',
    evidenceRoute:
      'ARM stream present in the DSP update image => full static dispatch; live unit => physical reads',
    builds: [
      { build: '12.0', role: 'physical read validation', evidence: 'Physical-device-validated' },
      { build: '13.00-beta-3', role: 'static dispatch analysis', evidence: 'Statically-identified' },
      { build: '13.0', role: 'physical read validation (live)', evidence: 'Physical-device-validated' },
    ],
    errorVocabulary: fact(
      { frame: 'F0 00 01 74 11 64 <func> <code> <cs> F7', codes: '0,1,3,5,6,0xF,0x10,0x11,0x13,0x3E' },
      'Physical-device-validated',
      true,
      'DP §2.7/§2.8',
    ),
  },
  transport: {
    containerProfile: 'P650',
    media: Object.freeze(['usb-cdc-serial', 'usb-midi', 'din-midi']),
    oneRequestInFlight: fact(true, 'Physical-device-validated', true, 'SPEC §transport.session'),
    pacingMs: fact(3, 'Physical-device-validated', true, 'SPEC §transport.session'),
    timeoutMs: fact(3000, 'Physical-device-validated', true, 'SPEC §transport.session'),
    unsolicitedTraffic: fact('none', 'Physical-device-validated', true, 'DP §2.7 (5 s passive listen = 0 bytes)'),
    evidence: ev('Physical-device-validated', true, 'SPEC §transport.per_device.fm3; DP §2.1'),
  },
  transfer: {
    containerProfile: 'P650',
    blockSeptets: fact(640, 'Offline-validated', false, 'SPEC §codecs.fw_container_5of4 (650 B frame = 10 + 5 x 128 septets)'),
    headerPayloadSeptets: fact(8, 'Offline-validated', false, 'SPEC §codecs.fw_container_5of4 (header payload: [0] version, [4..7] word count)'),
    countUnit: fact('words', 'Offline-validated', false, 'SPEC §codecs.fw_container_5of4; the preset/system fixtures count u16 words'),
    integrity: fact('crc32', 'Offline-validated', false, 'SPEC §codecs.fw_container_5of4 (CRC-32 trailer)'),
    maxBytes: fact(null, 'Blocked/Unresolved', false, 'no FM3 container reassembly bound is stated in the artifacts'),
    overflowCodes: Object.freeze([]),
    triads: Object.freeze([
      triad('5d', 'packed-upload', [0x5d, 0x5e, 0x5f], 'Statically-identified', 'SPEC §namespaces (chunked upload 0x5D/0x5E/0x5F)'),
      triad('6a', 'word-upload', [0x6a, 0x6b, 0x6c], 'Statically-identified', 'SPEC §namespaces (word upload 0x6A/0x6B/0x6C)'),
      triad('71', 'word-upload', [0x71, 0x72, 0x73], 'Statically-identified', 'SPEC §namespaces (word upload 0x71/0x72/0x73)'),
      triad('7d', 'firmware-container', [0x7d, 0x7e, 0x7f], 'Statically-identified', 'SPEC §namespaces (firmware 0x7D/0x7E/0x7F)'),
    ]),
    restoreFamilies: Object.freeze([
      triad('preset', 'preset-body', [0x77, 0x78, 0x79], 'Offline-validated', 'package-11 preset bank-A fixture round-trip'),
      triad('system', 'system-body', [0x51, 0x52, 0x53], 'Offline-validated', 'package-11 system+gb+fc fixture round-trip'),
      triad('block', 'block-page', [0x74, 0x75, 0x76], 'Statically-identified', 'SPEC; D-09 head reconciled, the restore page field stays unpinned'),
      triad('user-cab', 'cab-record', [0x7a, 0x7b, 0x7c], 'Offline-validated', 'package-11 user-cab bank fixture round-trip'),
    ]),
    absentTriads: Object.freeze([]),
    ackModel: fact('observed', 'Physical-device-validated', true, 'SPEC §errorCodes (… model 0x11, 0x64, echoed func, code …)'),
    finalization: fact('partial', 'Offline-validated', false, 'preset/system/cab footers round-trip offline; 0x5F/0x6C/0x73 finalisation unresolved'),
    evidence: ev('Offline-validated', false, 'SPEC §codecs; DP §2.5; package-11 fixture round-trips'),
  },
  parameterPlane: {
    kind: 'gen3-subop',
    readWriteSelector: 'sub-op + request-dependent routing (local typed block vs DSP mailbox)',
    valueCodec: { name: 'f32-5septet', state: 'validated', detail: 'v=b0|b1<<7|b2<<14|b3<<21|b4<<28' },
    evidence: ev('Physical-device-validated', true, 'SPEC §codecs.f32_5septet; DP §2.4'),
  },
  topology: {
    kind: 'grid',
    rows: 4,
    cols: 12,
    cells: 48,
    cellOrdering: 'column-major, gridPos=(col-1)*rows+(row-1)',
    cellEncoding: { state: 'validated', layout: '32-bit LE: low u16 effectId (shunt 0x400+index), high u16 0x0002 when occupied' },
    statusPayloadBytes: 496,
    statusFrameBytes: 590,
    evidence: ev('Physical-device-validated', true, 'DP §2.2/§2.6'),
  },
  limits: {
    presetSlots: fact(512, 'Physical-device-validated', true, 'DP §2.5'),
    scenes: fact(8, 'Physical-device-validated', true, 'DP §2.5'),
    channels: fact(CHANNELS_ABCD, 'Physical-device-validated', true, 'DP §2.5'),
  },
  blocks: {
    perDeviceTableEarned: fact(true, 'Physical-device-validated', true, 'DP §2.3'),
    instanceCounts: Object.freeze({ input: 1, output: 1, most_audio: 4, multiplexer: 3, virtual_singleton: 1 }),
  },
  catalogue: {
    ref: 'catalog/fm3.json',
    counts: Object.freeze({ params: 2021, families: 47, range_sections: 39 }),
    definitionsFromDevice: true,
    evidence: ev('Offline-validated', false, 'DP §2.4'),
  },
  telemetry: {
    ops: Object.freeze({
      'func:0x01/sub:0x19': { state: 'present-validated', detail: 'monitor read: addr x field -> one f32', physicalValidated: true, evidence: 'Physical-device-validated', src: 'DP §2.7' },
      'func:0x01/sub:0x20': { state: 'present-validated', detail: 'grid INPUT level, 2 x f32 L/R', physicalValidated: true, evidence: 'Physical-device-validated', src: 'DP §2.7' },
      'func:0x01/sub:0x21': { state: 'present-validated', detail: 'grid OUTPUT level', physicalValidated: true, evidence: 'Physical-device-validated', src: 'DP §2.7' },
      'func:0x01/sub:0x2E': { state: 'present-validated', detail: 'status + grid blob, 496 B / 590 B frame', physicalValidated: true, evidence: 'Physical-device-validated', src: 'DP §2.6/§2.7' },
      'func:0x01/sub:0x2F': { state: 'present-validated', detail: '48 cells, 243 B / plen 192', physicalValidated: true, evidence: 'Physical-device-validated', src: 'DP §2.7' },
      'func:0x01/sub:0x31': { state: 'present-validated', detail: 'selector read', physicalValidated: true, evidence: 'Physical-device-validated', src: 'DP §2.7' },
      'func:0x01/sub:0x4C': { state: 'present-validated', detail: 'connector meters, 16 f32 words', physicalValidated: true, evidence: 'Physical-device-validated', src: 'DP §2.7' },
      'func:0x01/sub:0x4D': { state: 'present-validated', detail: '4 x u16 LE 10-bit ADC', physicalValidated: true, evidence: 'Physical-device-validated', src: 'DP §2.7' },
      'func:0x01/sub:0x79': { state: 'present-validated', detail: 'block-instance flag byte', physicalValidated: true, evidence: 'Physical-device-validated', src: 'DP §2.7' },
      'func:0x01/sub:0x9B': { state: 'present-validated', detail: 'CPU-limit-muted, encoded 1B 01', physicalValidated: true, evidence: 'Physical-device-validated', src: 'DP §2.7' },
      'func:0x01/sub:0x23': { state: 'present-validated', detail: 'graph curve / looper waveform / RTA bands', physicalValidated: true, evidence: 'Physical-device-validated', src: 'DP §2.7' },
    }),
    pushesEdits: fact(false, 'Physical-device-validated', true, 'DP §2.7 (5 s passive listen = 0 bytes)'),
    cpuField: fact('f32 at status payload +0x0C (71.84 % golden)', 'Physical-device-validated', true, 'DP §2.7'),
    evidence: ev('Physical-device-validated', true, 'DP §2.7'),
  },
  availability: Object.freeze({
    'func:0x01': av('supported', 'Physical-device-validated', true, 'DP §2.4'),
    'func:0x03': av('supported', 'Physical-device-validated', true, 'DP §2.5 (preset dump)'),
    'func:0x08': av('supported', 'Physical-device-validated', true, 'DP §0.1 physical scope'),
    'func:0x0A': av('supported', 'Physical-device-validated', true, 'DP §0.1 physical scope'),
    'func:0x0C': av('supported', 'Physical-device-validated', true, 'DP §0.1 physical scope'),
    'func:0x13': av('supported', 'Physical-device-validated', true, 'DP §0.1 physical scope'),
    'func:0x15': av('supported', 'Physical-device-validated', true, 'DP §0.1 physical scope'),
    'func:0x1F': av('supported', 'Physical-device-validated', true, 'DP §0.1 physical scope'),
    'func:0x04': av('supported', 'Statically-identified', false, 'DP §2.8 (SysEx re-emit primitive)'),
    'func:0x09': av('confirmed-unsupported', 'Statically-identified', false, 'SPEC §unsupportedRequests', 'fw 13.00-beta-3 dispatch table has no fn 0x09; rename uses fn 0x01 sub 0x28'),
    'func:0x3F': av('confirmed-unsupported', 'Statically-identified', false, 'EXTERNAL-PATH-COMPLETE §top table (0x3F | 0xC44527CC | 0xC4452938 | const-err5)', 'fw 13.00-beta-3: a two-instruction stub that returns error 5 (const-err5), not a function'),
    'func:0x40': av('confirmed-unsupported', 'Statically-identified', false, 'EXTERNAL-PATH-COMPLETE §top table (0x40 | const-err5)', 'fw 13.00-beta-3: a two-instruction stub that returns error 5 (const-err5), not a function'),
    'func:unmapped/*': av('confirmed-unsupported', 'Statically-identified', false, 'EXTERNAL-PATH-COMPLETE §5 (unknown/unhandled func -> error 5)', 'the parser default answers error 5 for every func the 127-entry table does not map; a wildcard group, not one operation'),
    'func:0x5A': av('confirmed-unsupported', 'Statically-identified', false, 'SPEC §unsupportedRequests', 'absent from the fw 13.00-beta-3 127-entry table'),
    'func:0x5B': av('confirmed-unsupported', 'Statically-identified', false, 'SPEC §unsupportedRequests', 'absent from the fw 13.00-beta-3 127-entry table'),
    'func:0x5C': av('confirmed-unsupported', 'Statically-identified', false, 'SPEC §unsupportedRequests', 'absent from the fw 13.00-beta-3 127-entry table'),
    'func:0x67': av('confirmed-unsupported', 'Statically-identified', false, 'SPEC §unsupportedRequests', 'absent from the fw 13.00-beta-3 table (build-scoped, not family-level)'),
    'func:0x68': av('confirmed-unsupported', 'Statically-identified', false, 'SPEC §unsupportedRequests', 'absent from the fw 13.00-beta-3 table (build-scoped, not family-level)'),
    'func:0x69': av('confirmed-unsupported', 'Statically-identified', false, 'SPEC §unsupportedRequests', 'absent from the fw 13.00-beta-3 table (build-scoped, not family-level)'),
    'func:0x01/sub:0x2E': av('supported', 'Physical-device-validated', true, 'DP §2.6/§2.7'),
    'func:0x01/sub:0x4C': av('supported', 'Physical-device-validated', true, 'DP §2.7; telemetry.ops["func:0x01/sub:0x4C"] connector meters (present-validated, fw 13.00-beta-3)'),
    'func:0x01/sub:0x9B': av('supported', 'Physical-device-validated', true, 'DP §2.7'),
    'func:0x5D': av('supported', 'Statically-identified', false, 'DP §2.9 transfer triad 5D/5E/5F (chunk upload A); SPEC §namespaceCollisions 0x5D'),
    'func:0x5E': av('supported', 'Statically-identified', false, 'DP §2.9 transfer triad 5D/5E/5F (chunk upload A)'),
    'func:0x5F': av('supported', 'Statically-identified', false, 'DP §2.9 transfer triad 5D/5E/5F (chunk upload A)'),
    'func:0x01/sub:0x9F': av('supported', 'Statically-identified', false, 'src/gen3/common/presetHeader.ts 0x130 header codec (PACKAGE 9); U2 round 2 resolved C-01 — one handler on fw 13.00-beta-3'),
  }),
  qualification: {
    physicalValidated: true,
    physicalScope:
      'framing/model; fn01 SET/GET discrete+continuous; 0x0A/0x0C; 0x03 dump; 0x08; 0x13; 0x1F; store ACK; sub 0x19/0x20/0x21/0x2E/0x2F/0x31/0x4C/0x4D/0x79/0x9B/0x23; 4x12 grid; 429-dump body parity; tuner Hz; tempo via param write',
    notValidated:
      'writes are 0 device-qualified; enum/roster drift; 0x9F reply; 0x39/0x4B/0x56/0x7B payload semantics; 0x4D jack binding; no captured 0x0B request',
    evidence: ev('Physical-device-validated', true, 'LEDGER; DP §0.1'),
  },
  restrictions: Object.freeze([
    { id: 'fm3-one-in-flight', rule: 'One request in flight; the mailbox is a single slot (no-timeout spin hazard).', kind: 'timing', evidence: 'Physical-device-validated' },
    { id: 'fm3-rta-freeze', rule: 'eids 174-177 exist in the catalogue but forcing 174 freezes the unit; no usable live RTA.', kind: 'hardware-gate', evidence: 'Physical-device-validated' },
    { id: 'fm3-high-subop', rule: 'sub-op >= 0x80 must be two septets (0x9B -> 1B 01); a bare 9B dispatches sub 0x1B.', kind: 'encoding-trap', evidence: 'Physical-device-validated' },
  ]),
  globalSettings: { state: 'partial', note: 'system/FC dumps exist; not exhaustively mapped in the registry' },
  unknowns: Object.freeze([
    { state: 'unknown', what: 'tuner note/cents/octave are serviced with validity 0 (stale); only Hz works', closingEvidence: 'a tuner capture with a valid note/cents frame', hazardIfGuessed: 'the UI would show a stale note' },
  ]),
};

// ── FM9 ──────────────────────────────────────────────────────────────────────

const FM9: DeviceProfile = {
  slug: 'fm9',
  displayName: 'Fractal FM9',
  modelByte: modelFact(0x12, 'Physical-device-validated', true, 'P-FM9 §1/§3 (9,971 live frames)', '0x12'),
  generationVerdict: fact(
    'Gen-3 family: shared specification/source line, different transport target and device data — not a byte-for-byte FM3 reuse',
    'Offline-validated',
    false,
    'G-FM9 §0',
  ),
  discovery: {
    hostCpu: 'SHARC+ ADSP-2158x class (no ARM stream)',
    dsp: 'ADI SHARC+ (two load streams: Core1, Core2)',
    parserLocation: 'SHARC+ Core 2 (the SysEx validator is not on an MCU)',
    dispatchTableLocated: false,
    dispatchTableAddress: null,
    evidenceRoute:
      'protocol module compiled onto SHARC+ Core 2; located by string->immediate xrefs; PC/short-word window unresolved so no call graph',
    builds: [
      { build: '12.00', role: 'offline container/catalogue analysis', evidence: 'Offline-validated' },
      { build: '11.0', role: 'community owner probe (model echo, scene, continuous set/get)', evidence: 'Physical-device-validated' },
    ],
    errorVocabulary: fact(
      { strings: 'MIDI_ERROR_BAD_MSG_LENGTH, MIDI_ERROR_BAD_CHKSUM located', frame: 'the carrying frame is NOT observed' },
      'Blocked/Unresolved',
      false,
      'P-FM9 §2/§6 item 4',
    ),
  },
  transport: {
    containerProfile: 'P650',
    media: Object.freeze(['usb-midi']),
    oneRequestInFlight: fact(null, 'Blocked/Unresolved', false, 'not tested on FM9; do not inherit the FM3 fact'),
    unsolicitedTraffic: fact('yes', 'Statically-identified', false, 'DP §3.7 (0x74/0x75/0x76 burst on front-panel edits)'),
    evidence: ev('Offline-validated', false, 'X-FM9 §1; G-FM9 §1.2'),
  },
  transfer: {
    containerProfile: 'P650',
    blockSeptets: fact(640, 'Offline-validated', false, 'X-FM9 §1 (decodes byte-identically with the FM3 codec at model 0x12)'),
    headerPayloadSeptets: fact(8, 'Offline-validated', false, 'inherited P650 header shape; only the dump header 0x77 payload was observed'),
    countUnit: fact('words', 'Offline-validated', false, 'P650 container law (X-FM9 §1); preset dump declares u16 words'),
    integrity: fact('crc32', 'Offline-validated', false, 'X-FM9 §1 (P650 CRC-32 trailer)'),
    maxBytes: fact(null, 'Blocked/Unresolved', false, 'no FM9 container reassembly bound is stated'),
    overflowCodes: Object.freeze([]),
    triads: Object.freeze([
      triad('7d', 'firmware-container', [0x7d, 0x7e, 0x7f], 'Statically-identified', 'P-FM9 §6 item 1 — the only triple evidenced on FM9 (0x5D/0x6A/0x71 are NOT evidenced and must not be inherited from FM3)'),
    ]),
    restoreFamilies: Object.freeze([
      triad('preset', 'preset-body', [0x77, 0x78, 0x79], 'Offline-validated', 'DP §3.5 (preset dump read shape verified); no write receipt'),
    ]),
    absentTriads: Object.freeze([]),
    ackModel: fact('unknown', 'Blocked/Unresolved', false, 'P-FM9 §6 item 4 — two error strings located, the 0x64 carrying frame is not observed (D-23)'),
    finalization: fact('unknown', 'Blocked/Unresolved', false, 'P-FM9 §6 — no commit/end handler was decoded'),
    evidence: ev('Offline-validated', false, 'X-FM9 §1; DP §3.5'),
  },
  parameterPlane: {
    kind: 'gen3-subop',
    readWriteSelector: 'inherited sub-op model; independently proven only on the continuous path',
    valueCodec: { name: 'f32-5septet', state: 'validated', detail: 'same 15-byte header as FM3 on the continuous path' },
    evidence: ev('Physical-device-validated', true, 'P-FM9 §3/§4; DP §3A.2'),
  },
  topology: {
    kind: 'grid',
    rows: 6,
    cols: 14,
    cells: 84,
    cellEncoding: { state: 'contested', layout: null },
    statusPayloadBytes: 640,
    statusFrameBytes: 755,
    evidence: ev('Physical-device-validated', true, 'DP §3.2 (10 captured sub 0x2E responses)'),
  },
  limits: {
    presetSlots: fact(512, 'Documented', false, 'DP §3.5 (the code itself calls it a beta assumption)'),
    scenes: fact(8, 'Physical-device-validated', true, 'DP §3.1 (0x0C round-trip)'),
    channels: fact(CHANNELS_ABCD, 'Physical-device-validated', true, 'DP §3.1'),
  },
  blocks: {
    perDeviceTableEarned: fact(false, 'Statically-identified', false, 'DP §3.3/§3A.3 — the table is a literal alias of FM3_EFFECT_ID_TABLE'),
    instanceCounts: null,
    instanceCountsUnknown: {
      state: 'unknown',
      what: 'per-family instance counts (FM9 currently inherits the FM3/III roster)',
      closingEvidence: 'an instance-addressed 0x1C/0x1F sweep on FM9 hardware',
      hazardIfGuessed: 'an instance-addressed write could land on a nonexistent instance',
    },
  },
  catalogue: {
    ref: 'catalog/fm9.json',
    counts: Object.freeze({ params: 2063, families: 47, range_sections: 40, enum_families: 39, enum_lists: 539 }),
    definitionsFromDevice: true,
    evidence: ev('Offline-validated', false, 'DP §3.4; P-FM9 catalogue-draft'),
  },
  telemetry: {
    ops: Object.freeze({
      'func:0x01/sub:0x2E': { state: 'present-validated', detail: 'grid decode P; CPU f32 at +0x0C (static)', physicalValidated: true, evidence: 'Physical-device-validated', src: 'DP §3A.2' },
      'func:0x01/sub:0x19': { state: 'present-editor', detail: '23-byte reply, cnt=0, f32 in header c — value/state read, not the FM3 meter family', physicalValidated: false, evidence: 'Statically-identified', src: 'DP §3A.2' },
      'func:0x01/sub:0x2F': { state: 'no-evidence', physicalValidated: false, evidence: 'Blocked/Unresolved', src: 'DP §3A.2' },
      'func:0x01/sub:0x31': { state: 'no-evidence', physicalValidated: false, evidence: 'Blocked/Unresolved', src: 'DP §3.7' },
      'func:0x01/sub:0x4C': { state: 'no-evidence', detail: 'not an FM9-Edit candidate; do not infer from FM3', physicalValidated: false, evidence: 'Blocked/Unresolved', src: 'DP §3.7' },
      'func:0x01/sub:0x4D': { state: 'no-evidence', physicalValidated: false, evidence: 'Blocked/Unresolved', src: 'DP §3.7' },
      'func:0x01/sub:0x9B': { state: 'no-evidence', physicalValidated: false, evidence: 'Blocked/Unresolved', src: 'DP §3.7' },
    }),
    pushesEdits: fact(true, 'Statically-identified', false, 'DP §3.7'),
    cpuField: fact('f32 at +0x0C (static); copied only when the rest of the blob changes', 'Statically-identified', false, 'DP §3.6'),
    evidence: ev('Physical-device-validated', true, 'DP §3A.2 (scoped)'),
  },
  availability: Object.freeze({
    'func:0x01': av('supported', 'Physical-device-validated', true, 'P-FM9 §3'),
    'func:0x0C': av('supported', 'Physical-device-validated', true, 'DP §3.1 scene round-trip'),
    'func:0x13': av('supported', 'Physical-device-validated', true, 'DP §0.1 framing'),
    'func:0x01/sub:0x1C': av('supported', 'Physical-device-validated', true, 'P-FM9 §3 (parameter-definition read)'),
    'func:0x01/sub:0x1F': av('supported', 'Physical-device-validated', true, 'P-FM9 §3 (block bulk read)'),
    'func:0x01/sub:0x2E': av('supported', 'Physical-device-validated', true, 'DP §3.2'),
    'func:0x1F': av('confirmed-unsupported', 'Physical-device-validated', true, 'P-FM9 catalogue-draft correction #1', 'FM9 block bulk read is fn 0x01 sub 0x1F, not top-level fn 0x1F (6,928 observed)'),
    'func:0x01/sub:0x4C': av('unknown', 'Blocked/Unresolved', false, 'DP §3.7'),
    'func:0x01/sub:0x4D': av('unknown', 'Blocked/Unresolved', false, 'DP §3.7'),
    'func:0x01/sub:0x9B': av('unknown', 'Blocked/Unresolved', false, 'DP §3.7'),
    'func:0x01/sub:0x2F': av('unknown', 'Blocked/Unresolved', false, 'DP §3A.2'),
    'func:0x01/sub:0x31': av('unknown', 'Blocked/Unresolved', false, 'DP §3.7'),
    'func:0x09': av('unknown', 'Blocked/Unresolved', false, 'no FM9 error frame observed — cannot prove absence'),
    'func:0x67': av('supported', 'Statically-identified', false, 'ARCHITECTURE §7.2 row 0x67/68/69 (FM9 FullRes family is live; the SPEC-v2 coverage universe does not enumerate the group)'),
    'func:0x68': av('supported', 'Statically-identified', false, 'ARCHITECTURE §7.2 row 0x67/68/69 (FM9 FullRes family is live)'),
    'func:0x69': av('supported', 'Statically-identified', false, 'ARCHITECTURE §7.2 row 0x67/68/69 (FM9 FullRes family is live)'),
  }),
  qualification: {
    physicalValidated: true,
    physicalScope:
      'model-byte echo; fn 0x01 continuous set/get and channel reads; fn 0x0C scene round-trip; fn 0x13 framing; preset-dump read shape; sub 0x2E live grid (10 responses); fw 12.0 definition/enum/roster capture; bank select CC0/MSB',
    notValidated:
      'per-family effect IDs; instance counts; 0x19/0x20/0x21/0x4C/0x4D/0x9B values; 0x2E CPU; 0x2F/0x31/0x79; cell-word layout; storage limits; body layout; 0x9F/0xA4 cab reply; store ACK; tempo',
    evidence: ev('Physical-device-validated', true, 'DP §7.1 (scoped)'),
  },
  restrictions: Object.freeze([
    { id: 'fm9-cell-word', rule: 'The 0x2E cell word is contested: bit-packed 14x6 vs 32-bit LE low-u16 effectId. Both cannot be right.', kind: 'semantic', evidence: 'Blocked/Unresolved' },
    { id: 'fm9-no-error-frame', rule: 'A missing ACK must be a warning, not a failure: the carrying error frame is unobserved.', kind: 'error-model', evidence: 'Blocked/Unresolved' },
  ]),
  globalSettings: { state: 'partial', note: 'foot-controller and modifier bases are mapped; not the full settings surface' },
  unknowns: Object.freeze([
    { state: 'discovery-blocked', what: 'FM9 MCU/host image that would carry the top-level function table and validator flow', closingEvidence: 'the missing host/MCU image (Core-2 window unresolved)', hazardIfGuessed: 'a func-only key would classify live functions dead' },
    { state: 'unknown', what: '0x2E cell-word layout (14x6 bit-packed vs 32-bit LE)', closingEvidence: 'a differentiated 0x2E capture with a known non-trivial grid', hazardIfGuessed: 'wrong block/cable placement decode' },
  ]),
};

// ── Axe-Fx III ───────────────────────────────────────────────────────────────

const AXE_FX_III: DeviceProfile = {
  slug: 'axe-fx-iii',
  displayName: 'Axe-Fx III',
  modelByte: modelFact(0x10, 'Physical-device-validated', true, 'P-III §1 (single value across 202,352 frames)', '0x10'),
  generationVerdict: fact(
    'Gen 3 is a shared host-facing envelope and service model — not a shared binary format and not a shared DSP architecture',
    'Offline-validated',
    false,
    'G-III §0',
  ),
  discovery: {
    hostCpu: 'host application (not in any artifact on disk) + TI C64x+/C674x DSP',
    dsp: 'TI C64x+ / C674x (SYS/BIOS c64p)',
    parserLocation: 'host application — external SysEx is parsed outside the DSP image',
    dispatchTableLocated: false,
    dispatchTableAddress: null,
    evidenceRoute:
      'artifact = DSP program + parameter/label database; no host parser => container/token layer + parameter-service semantics only',
    builds: [
      { build: '33.01', role: 'firmware image analysis (no definition capture)', evidence: 'Offline-validated' },
      { build: '32.06', role: 'definition/enum capture', evidence: 'Physical-device-validated' },
    ],
    errorVocabulary: fact(
      { frame: 'none on disk', note: 'not one error frame exists in the artifacts; FM3 codes must not classify III functions' },
      'Blocked/Unresolved',
      false,
      'P-III §5',
    ),
  },
  transport: {
    containerProfile: 'P490',
    media: Object.freeze(['usb-midi', 'din-midi']),
    oneRequestInFlight: fact(false, 'Physical-device-validated', true, 'P-III §4.2 (replies echo ids; out-of-order correlation)'),
    unsolicitedTraffic: fact('yes', 'Statically-identified', false, 'DP §4.7 (0x74 burst on front-panel edits)'),
    evidence: ev('Offline-validated', false, 'G-III §2.1; P-III §2.1'),
  },
  transfer: {
    containerProfile: 'P490',
    blockSeptets: fact(480, 'Offline-validated', false, 'G-III §2.1; X-III §2-3 (5/5 size identity)'),
    headerPayloadSeptets: fact(5, 'Offline-validated', false, 'X-III §2 (5-septet header: [0]=0, [1..4] total byte count)'),
    countUnit: fact('bytes', 'Offline-validated', false, 'X-III §2 (P490 header counts raw bytes, not words)'),
    integrity: fact('none-identified', 'Offline-validated', false, 'G-III §2.1; X-III §2 (no CRC-32 identified)'),
    maxBytes: fact(null, 'Blocked/Unresolved', false, 'no III container reassembly bound is stated'),
    overflowCodes: Object.freeze([]),
    triads: Object.freeze([
      triad('5d', 'dynacab-container', [0x5d, 0x5e, 0x5f], 'Statically-identified', 'P-III §2.1 (0x5D/0x5E/0x5F DynaCab pack)'),
      triad('6d', 'usb-firmware-container', [0x6d, 0x6e, 0x6f], 'Statically-identified', 'P-III §2.1 (0x6D/0x6E/0x6F USB firmware)'),
      triad('7d', 'dsp-firmware-container', [0x7d, 0x7e, 0x7f], 'Statically-identified', 'P-III §2.1 (0x7D/0x7E/0x7F DSP firmware)'),
    ]),
    restoreFamilies: Object.freeze([
      triad('preset', 'preset-body', [0x77, 0x78, 0x79], 'Offline-validated', 'DP §4.5 (preset dump 1 + 16 x 0x78 + 1); no write receipt'),
    ]),
    absentTriads: Object.freeze([]),
    ackModel: fact('unknown', 'Blocked/Unresolved', false, 'P-III §5 — not one error frame exists on disk, so the 0x64 model/format is unknown'),
    finalization: fact('unknown', 'Blocked/Unresolved', false, 'P-III §3 — the host parser is not in any artifact; no end-handler semantics'),
    evidence: ev('Offline-validated', false, 'G-III §2.1; X-III §2-3'),
  },
  parameterPlane: {
    kind: 'gen3-subop',
    readWriteSelector: 'sub-op + request shape (0x52 continuous set, 0x09 typed set)',
    valueCodec: { name: 'f32-5septet', state: 'validated', detail: 'continuous SET hardware-confirmed (owner test 2026-06-17)' },
    evidence: ev('Physical-device-validated', true, 'P-III §2.2; DP §4.2'),
  },
  topology: {
    kind: 'grid',
    rows: 6,
    cols: 14,
    cells: 84,
    cellEncoding: { state: 'unknown', layout: null },
    statusPayloadBytes: 640,
    statusFrameBytes: 755,
    evidence: ev('Documented', false, 'DP §4.2/§4.6'),
  },
  limits: {
    presetSlots: fact(1024, 'Documented', false, 'DP §4.5'),
    scenes: fact(8, 'Documented', false, 'DP §4.5'),
    channels: fact(CHANNELS_ABCD, 'Documented', false, 'DP §4.5'),
  },
  blocks: {
    perDeviceTableEarned: fact(true, 'Statically-identified', false, 'DP §4A.3 (47-row III table, not an FM3 alias)'),
    instanceCounts: Object.freeze({ input: 5, output: 4, most_audio: 4, multiplexer: 4, singleton: 1 }),
  },
  catalogue: {
    ref: 'catalog/axe-fx-iii.json',
    counts: Object.freeze({ params: 2216, families: 48, range_sections: 45, enum_families: 44, enum_lists: 591 }),
    definitionsFromDevice: true,
    evidence: ev('Offline-validated', false, 'DP §4.4; G-III §1 #8'),
  },
  telemetry: {
    ops: Object.freeze({
      'func:0x01/sub:0x2E': { state: 'present-editor', detail: '640 B status + grid blob; CPU f32 at +0x0C', physicalValidated: false, evidence: 'Statically-identified', src: 'DP §4.6/§4.9' },
      'func:0x01/sub:0x19': { state: 'present-editor', detail: 'get_param read path hardware-confirmed; 0x19 values never captured', physicalValidated: false, evidence: 'Statically-identified', src: 'DP §4.7' },
      'func:0x01/sub:0x20': { state: 'present-editor', detail: 'editor builder candidate', physicalValidated: false, evidence: 'Statically-identified', src: 'DP §4.7' },
      'func:0x01/sub:0x21': { state: 'present-editor', detail: 'editor builder candidate', physicalValidated: false, evidence: 'Statically-identified', src: 'DP §4.7' },
      'func:0x01/sub:0x4C': { state: 'present-editor', detail: 'editor builder candidate; no meter run', physicalValidated: false, evidence: 'Statically-identified', src: 'DP §4.7' },
      'func:0x01/sub:0x4D': { state: 'no-evidence', physicalValidated: false, evidence: 'Blocked/Unresolved', src: 'DP §4.7' },
      'func:0x01/sub:0x9B': { state: 'no-evidence', physicalValidated: false, evidence: 'Blocked/Unresolved', src: 'DP §4.7' },
      'func:0x01/sub:0x23': { state: 'present-editor', detail: 'RTA/cab graph, 512-B reply cap', physicalValidated: false, evidence: 'Statically-identified', src: 'DP §4.9' },
    }),
    pushesEdits: fact(true, 'Statically-identified', false, 'DP §4.7'),
    cpuField: fact('f32 at +0x0C; no separate CPU/meter message family exists', 'Statically-identified', false, 'DP §4.9 item 2'),
    evidence: ev('Statically-identified', false, 'DP §4.7'),
  },
  availability: Object.freeze({
    'func:0x01': av('supported', 'Physical-device-validated', true, 'P-III §2.2; DP §4.2'),
    'func:0x01/sub:0x1C': av('supported', 'Physical-device-validated', true, 'P-III §2.2 (3,724 replies)'),
    'func:0x01/sub:0x1F': av('supported', 'Physical-device-validated', true, 'P-III §2.2 (14,729 replies)'),
    'func:0x01/sub:0x2E': av('supported', 'Statically-identified', false, 'DP §4.6'),
    'func:0x1C': av('unknown', 'Blocked/Unresolved', false, 'P-III §3 — only fn 0x01 was exercised; no evidence either way'),
    'func:0x1F': av('unknown', 'Blocked/Unresolved', false, 'P-III §3 — only fn 0x01 was exercised'),
    'func:0x4C': av('unknown', 'Blocked/Unresolved', false, 'DP §4.7 — editor candidate only'),
    'func:0x09': av('unknown', 'Blocked/Unresolved', false, 'P-III §5 — no error frame exists, so absence cannot be proven'),
  }),
  qualification: {
    physicalValidated: true,
    physicalScope:
      'model byte; fn 0x01 continuous set/get (owner test 2026-06-17); fw 32.6 definition/enum capture; tuner push DIN-only',
    notValidated:
      'live grid read; 0x19/0x20/0x21/0x4C/0x4D/0x9B; 0x2E CPU value; storage checks; effect-ID/instance mapping as device facts; body layout; firmware dispatch',
    evidence: ev('Physical-device-validated', true, 'DP §7.1 (scoped)'),
  },
  restrictions: Object.freeze([
    { id: 'iii-length-regime', rule: 'Transfer families carry frame[6]|frame[7]<<7 as a length; the 0x01 parameter service uses that slot for the SUB-OP — never run a 0x7E-style length parse over a 0x01 frame.', kind: 'encoding-trap', evidence: 'Offline-validated' },
    { id: 'iii-label-encoding', rule: 'The 0x1F payload is not ASCII (max byte 0x68); do not print it as text.', kind: 'encoding-trap', evidence: 'Blocked/Unresolved' },
  ]),
  globalSettings: { state: 'partial', note: 'FC/modifier bases mapped; full settings surface not exhaustively mapped' },
  unknowns: Object.freeze([
    { state: 'discovery-blocked', what: 'III host application image that would carry the 127-entry function table', closingEvidence: 'the host binary (not on disk); the DSP image has no protocol vocabulary', hazardIfGuessed: 'a func-only key would present live functions as absent' },
    { state: 'unknown', what: '0x2E cell-word layout (never captured)', closingEvidence: 'one III 0x2E response over a known grid', hazardIfGuessed: 'silent wrong block placement' },
    { state: 'unknown', what: 'error/ACK frame vocabulary (none on disk)', closingEvidence: 'any III error frame captured', hazardIfGuessed: 'FM3 error codes would mark live III functions dead' },
  ]),
};

// ── AM4 ──────────────────────────────────────────────────────────────────────

const AM4: DeviceProfile = {
  slug: 'am4',
  displayName: 'Fractal AM4',
  modelByte: modelFact(0x15, 'Statically-identified', false, 'P-AM4 §1 (instruction-level gate at 0x7FFE3200)', '0x15'),
  generationVerdict: fact(
    'Gen-3 protocol family lineage on a non-Gen-3 silicon platform, with a DEVICE-SPECIFIC parameter plane — not a Gen-3 device profile, not a protocol island',
    'Statically-identified',
    false,
    'G-AM4 verdict',
  ),
  discovery: {
    hostCpu: 'TI 66AK2G (Keystone II): ARM Cortex-A15 app + C66x DSP + PRU-ICSS',
    dsp: 'TI C66x',
    parserLocation: 'ARM A32 application (fully static)',
    dispatchTableLocated: true,
    dispatchTableAddress: '0x7FFE3280 (127 x u32, 45 distinct)',
    evidenceRoute:
      'ARM A32 code present in the image => full static dispatch; no captures => nothing behaviour-qualified',
    builds: [{ build: '2.02', role: 'firmware image analysis', evidence: 'Offline-validated' }],
    errorVocabulary: fact(
      { shape: 'numeric status, not the editor error enum', badChecksum: 'code 1', midiStrings: 'not present in firmware (editor-only)' },
      'Statically-identified',
      false,
      'P-AM4 §2/§5; G-AM4 §3',
    ),
  },
  transport: {
    containerProfile: 'P490',
    media: Object.freeze([]),
    oneRequestInFlight: fact(null, 'Blocked/Unresolved', false, 'no AM4 capture'),
    unsolicitedTraffic: fact('unknown', 'Blocked/Unresolved', false, 'no AM4 capture'),
    evidence: ev('Offline-validated', false, 'X-AM4 §2; G-AM4 §2.2'),
  },
  transfer: {
    containerProfile: 'P490',
    blockSeptets: fact(480, 'Offline-validated', false, 'X-AM4 §2 (7,159 frames, 480 septets)'),
    headerPayloadSeptets: fact(5, 'Offline-validated', false, 'X-AM4 §2 (continuous 7-bit MSB-first stream, 5-septet header)'),
    countUnit: fact('bytes', 'Offline-validated', false, 'X-AM4 §2 (P490 header counts raw bytes)'),
    integrity: fact('none-identified', 'Offline-validated', false, 'G-AM4 §2.2 (no CRC-32 identified)'),
    maxBytes: fact(null, 'Blocked/Unresolved', false, 'no AM4 container reassembly bound is stated'),
    overflowCodes: Object.freeze([]),
    triads: Object.freeze([
      triad('5d', 'unclassified', [0x5d, 0x5e, 0x5f], 'Statically-identified', 'P-AM4 §3 (five triads share begin 0x80011194 / block 0x80011134 / end 0x8001110C; payload semantics not decoded)'),
      triad('60', 'unclassified', [0x60, 0x61, 0x62], 'Statically-identified', 'P-AM4 §3 (same shared handlers)'),
      triad('6a', 'unclassified', [0x6a, 0x6b, 0x6c], 'Statically-identified', 'P-AM4 §3 (same shared handlers)'),
      triad('71', 'unclassified', [0x71, 0x72, 0x73], 'Statically-identified', 'P-AM4 §3 (same shared handlers)'),
      triad('7d', 'firmware-container', [0x7d, 0x7e, 0x7f], 'Statically-identified', 'P-AM4 §3 (same shared handlers; the update path is not a separate bootloader mode)'),
    ]),
    restoreFamilies: Object.freeze([]),
    absentTriads: Object.freeze([
      { begin: 0x6d, basis: 'P-AM4 §2: 0x6D/0x6E/0x6F are rejected before dispatch (0x7FFE3C1C path)' },
    ]),
    ackModel: fact('unknown', 'Statically-identified', false, 'P-AM4 §2/§5 — numeric status (bad checksum = 1); the 0x64 carrying frame is not observed'),
    finalization: fact('unknown', 'Blocked/Unresolved', false, 'P-AM4 §3/§7 — the shared end handler 0x8001110C is located, its finalisation is not decoded'),
    evidence: ev('Statically-identified', false, 'P-AM4 §3 (transfer triad table); G-AM4 §2.2'),
  },
  parameterPlane: {
    kind: 'am4-action-header',
    readWriteSelector:
      'action field; only action==1 is branched, and only on pidLow 0xCE — ordinary params appear to apply regardless of action',
    valueCodec: {
      name: 'sliding-8to7',
      state: 'static',
      detail: 'septet count = ceil(hdr4*8/7); hdr4 is the raw byte count, not count-1',
    },
    evidence: ev('Statically-identified', false, 'P-AM4 §4'),
  },
  topology: {
    kind: 'linear',
    slots: 4,
    instancesPerSlot: 1,
    routingOptions: 'fixed serial chain; block identity is pidLow (no effect-id roster)',
    note: 'editor/library-derived topology; firmware does not contain the topology table',
    evidence: ev('Editor-only', false, 'G-AM4 §2.2; P-AM4 §6'),
  },
  limits: {
    presetSlots: fact(null, 'Blocked/Unresolved', false, 'not established'),
    scenes: fact(null, 'Blocked/Unresolved', false, 'fn 0x0C is live but its semantics are not decoded'),
    channels: fact(null, 'Blocked/Unresolved', false, 'no channel op decoded'),
  },
  blocks: {
    perDeviceTableEarned: fact(false, 'Statically-identified', false, 'no separate effect-ID roster — block identity IS pidLow'),
    rosterAlternative: 'pidLow is the block type (amp 0x3A, delay 0x46, …); 18 editor block types',
    instanceCounts: Object.freeze({}),
  },
  catalogue: {
    ref: 'src/am4 + editor cache effectDefinitions_15_2p0.cache',
    counts: Object.freeze({ known_params: 908, enums: 17, block_types: 18 }),
    definitionsFromDevice: false,
    evidence: ev('Editor-only', false, 'P-AM4 §6; AM4 catalogue-draft'),
  },
  telemetry: {
    ops: Object.freeze({}),
    pushesEdits: fact(null, 'Blocked/Unresolved', false, 'no AM4 capture'),
    evidence: ev('Blocked/Unresolved', false, 'P-AM4 §7'),
  },
  availability: Object.freeze({
    'func:0x01': av('supported', 'Statically-identified', false, 'P-AM4 §3/§4'),
    'func:0x0C': av('supported', 'Statically-identified', false, 'P-AM4 §3 (semantics undecoded)'),
    'func:0x5D': av('supported', 'Statically-identified', false, 'P-AM4 §3 (transfer triad 5D/5E/5F)'),
    'func:0x60': av('supported', 'Statically-identified', false, 'P-AM4 §3 (transfer triad 60/61/62)'),
    'func:0x6D': av('confirmed-unsupported', 'Statically-identified', false, 'P-AM4 §2', 'explicitly rejected before dispatch (0x7FFE3C1C path)'),
    'func:0x6E': av('confirmed-unsupported', 'Statically-identified', false, 'P-AM4 §2', 'explicitly rejected before dispatch (0x7FFE3C1C path)'),
    'func:0x6F': av('confirmed-unsupported', 'Statically-identified', false, 'P-AM4 §2', 'explicitly rejected before dispatch (0x7FFE3C1C path)'),
    'func:0x02': av('unknown', 'Blocked/Unresolved', false, 'editor action namespace; firmware has no branch table'),
    'func:0xCE': av('unknown', 'Statically-identified', false, 'pseudo-block: only actions 0x0A/0x0D at action==1 are decoded'),
  }),
  qualification: {
    physicalValidated: false,
    physicalScope: 'none',
    notValidated: 'no AM4 capture or hardware in this campaign',
    evidence: ev('Blocked/Unresolved', false, 'P-AM4 preamble'),
  },
  restrictions: Object.freeze([
    { id: 'am4-generic-default', rule: '82 of 127 slots route to a generic reply builder ("accepted but handled generically"); this is NOT the VP4/FM3 error 5.', kind: 'error-model', evidence: 'Statically-identified' },
    { id: 'am4-action-namespace', rule: 'Only action==1 is branched, and only on pidLow 0xCE; SET_NORM/INCR/DECR/TOGGLE stay editor-derived.', kind: 'semantic', evidence: 'Blocked/Unresolved' },
    { id: 'am4-read-only', rule: 'The AM4 READ / definition-walk path is read-only: it builds only action 0x0D/0x12 frames and has no write twin. The DEVICE is not read-only — 11+ legacy write builders and the hardware-validated AM4_DESCRIPTOR.writer are exported; those writes remain unqualified.', kind: 'hardware-gate', evidence: 'Statically-identified' },
  ]),
  globalSettings: { state: 'unknown' },
  unknowns: Object.freeze([
    { state: 'unknown', what: 'action namespace semantics (0x02-0x1B)', closingEvidence: 'an AM4 capture sweeping action codes', hazardIfGuessed: 'a guessed SET/INCR/DECR could corrupt state' },
    { state: 'unknown', what: 'preset slot count, scene count, channel count', closingEvidence: 'AM4 hardware capture / editor cache field map', hazardIfGuessed: 'invented counts would mis-address presets' },
    { state: 'unknown', what: 'any telemetry/monitor op', closingEvidence: 'an AM4 monitor capture', hazardIfGuessed: 'a meter path could be presented as live' },
    { state: 'unknown', what: 'transfer-family payload semantics (5D/60/6A/71/7D) and the restore families (0x51-0x53/0x74-0x7C): only the shared begin/block/end handlers and the live func numbers are proven', closingEvidence: 'an AM4 transfer capture', hazardIfGuessed: 'a guessed field map would stage the wrong bytes into an irreversible write' },
  ]),
};

// ── VP4 ──────────────────────────────────────────────────────────────────────

const VP4: DeviceProfile = {
  slug: 'vp4',
  displayName: 'Fractal VP4',
  modelByte: modelFact(0x14, 'Statically-identified', false, 'P-VP4 §1; G-VP4 §D2', '0x14'),
  generationVerdict: fact(
    'YES at the protocol layer — a genuine gen-3 member, but a reduced/variant member; gen-3 is a software-lineage claim, not a hardware one',
    'Statically-identified',
    false,
    'G-VP4 verdict',
  ),
  discovery: {
    hostCpu: 'ARMv7-A + NEON + divide extension (A7/A15/A17 class)',
    dsp: 'TI C674x (C64x+), TI SYS/BIOS',
    parserLocation: 'ARM A32 application (static dispatch table)',
    dispatchTableLocated: true,
    dispatchTableAddress: '0x80010A68 (127 slots, 42 implemented)',
    evidenceRoute:
      'ARM A32 code in the image => full static dispatch table + handler entries + ack shapes; handler bodies largely undecoded',
    builds: [{ build: '4.04', role: 'firmware image analysis (version from file name only)', evidence: 'Offline-validated' }],
    errorVocabulary: fact(
      {
        frame: 'F0 00 01 74 14 64 <echoed func> <code> <xor> F7 (10 bytes)',
        codes: '0x00 OK, 0x01 bad checksum, 0x05 unsupported function, 0x10 unknown, 0x11 framing, 0x15 value/transfer overflow',
        absentVsFm3: '6, 0xF, 0x13, 0x3E',
        note: '0x64 is outbound-only; a foreign model byte is SILENTLY DROPPED (FM3 answers error 3)',
      },
      'Statically-identified',
      false,
      'P-VP4 §2/§3/§4',
    ),
  },
  transport: {
    containerProfile: 'P490',
    media: Object.freeze([]),
    oneRequestInFlight: fact(null, 'Blocked/Unresolved', false, 'no VP4 capture'),
    unsolicitedTraffic: fact('none', 'Hypothesis', false, 'P-VP4 §7 — static-only; absence of an unsolicited path is weaker than a positive find'),
    evidence: ev('Offline-validated', false, 'X-VP4 §2; G-VP4 §D1'),
  },
  transfer: {
    containerProfile: 'P490',
    blockSeptets: fact(480, 'Offline-validated', false, 'X-VP4 §2 (480 septets = 420 payload bytes, block prefix "60 03")'),
    headerPayloadSeptets: fact(5, 'Offline-validated', false, 'X-VP4 §2 (header payload "00 7c 74 0e 01")'),
    countUnit: fact('bytes', 'Offline-validated', false, 'P490 container law; the block prefix declares 480 septets little-endian base-128'),
    integrity: fact('none-identified', 'Offline-validated', false, 'G-VP4 §D1; X-VP4 §2 (no CRC-32 identified)'),
    maxBytes: fact(0x4000, 'Statically-identified', false, 'P-VP4 §6 (cmp r1,#0x4000 reassembly bound; 2 KiB packet cmp r3,#0x800)'),
    overflowCodes: Object.freeze([0x11, 0x15]),
    triads: Object.freeze([
      triad('60', 'unclassified', [0x60, 0x61, 0x62], 'Statically-identified', 'P-VP4 §6 (start 0x8000e7c8, data in-line 0x80010d74, end 0x8000e8d8; payload semantics not decoded)'),
      triad('6a', 'unclassified', [0x6a, 0x6b, 0x6c], 'Statically-identified', 'P-VP4 §6 (same three handlers)'),
      triad('71', 'unclassified', [0x71, 0x72, 0x73], 'Statically-identified', 'P-VP4 §6 (same three handlers)'),
      triad('7d', 'firmware-container', [0x7d, 0x7e, 0x7f], 'Statically-identified', 'P-VP4 §6 (same generic engine; not a separate bootloader mode)'),
    ]),
    restoreFamilies: Object.freeze([]),
    absentTriads: Object.freeze([
      { begin: 0x5d, basis: 'P-VP4 §6/§9: slot 0x5D is the error-5 default; 0x60/0x61/0x62 replaces it' },
      { begin: 0x6d, basis: 'P-VP4 §9: 0x6D/0x6E/0x6F are dropped before dispatch' },
    ]),
    ackModel: fact('partial', 'Statically-identified', false, 'P-VP4 §3 (frame shape + six-code vocabulary located; 0x64 is outbound-only and its handler is not decoded)'),
    finalization: fact('unknown', 'Blocked/Unresolved', false, 'P-VP4 §10 — end handler 0x8000e8d8 located, body undecoded'),
    evidence: ev('Statically-identified', false, 'P-VP4 §6 (four triads, three handlers); X-VP4 §2'),
  },
  parameterPlane: {
    kind: 'vp4-length-header',
    readWriteSelector: 'len == 0 => READ; len != 0 => WRITE',
    valueCodec: {
      name: 'open',
      state: 'open',
      detail:
        'VP4-F7: two self-consistent readings — 4-in-5 LSB with the top two septets swapped gives 0.515625; the same bytes as an MSB-first 8->7 bitstream give exactly 1.0f',
    },
    evidence: ev('Statically-identified', false, 'P-VP4 §5'),
  },
  topology: {
    kind: 'linear',
    slots: 4,
    instancesPerSlot: 1,
    routingOptions: 'serial FX1->FX2->FX3->FX4 chain, each slot single-instance, optional parallel tap on slots 2-4',
    note: 'there is no 2-D grid and no row count on the VP4 (firmware strings FX1..FX4, Scene 1..4)',
    evidence: ev('Statically-identified', false, 'P-VP4 §8; G-VP4 §D5'),
  },
  limits: {
    presetSlots: fact(null, 'Blocked/Unresolved', false, 'not established'),
    scenes: fact(4, 'Statically-identified', false, "P-VP4 §8 ('Scene 1'..'Scene 4', no 5-8)"),
    channels: fact(CHANNELS_ABCD, 'Statically-identified', false, "P-VP4 §8 ('Reset Channel A'..'Reset Channel D')"),
  },
  blocks: {
    perDeviceTableEarned: fact(false, 'Statically-identified', false, 'a 180-slot typecode space is not a block roster (G-VP4 shared-list item 8)'),
    rosterAlternative: 'typecode space: 180 slots, selector 2..0xB5, default x135, 13 distinct; plus a 31-slot second-level dispatch',
    instanceCounts: Object.freeze({}),
  },
  catalogue: {
    ref: 'src/gen3/vp4/params.ts',
    counts: Object.freeze({
      params_in_file: 1690,
      hostable_families: 42,
      quarantined_families: 6,
      quarantined_params: 423,
    }),
    definitionsFromDevice: false,
    evidence: ev('Statically-identified', false, 'G-VP4 catalogue findings #4/#7/#9'),
  },
  telemetry: {
    ops: Object.freeze({}),
    pushesEdits: fact(null, 'Blocked/Unresolved', false, 'P-VP4 §7 (static absence only)'),
    evidence: ev('Blocked/Unresolved', false, 'SPEC §deviceScopedSurfaces.vp4; P-VP4 §10'),
  },
  availability: Object.freeze({
    'func:0x01': av('supported', 'Statically-identified', false, 'P-VP4 §5'),
    'func:0x0C': av('supported', 'Statically-identified', false, 'P-VP4 §4 (handler implemented; payload semantics undecoded)'),
    'func:0x60': av('supported', 'Statically-identified', false, 'P-VP4 §6 (replaces 0x5D as the first transfer triad)'),
    'func:0x61': av('supported', 'Statically-identified', false, 'P-VP4 §6'),
    'func:0x62': av('supported', 'Statically-identified', false, 'P-VP4 §6'),
    'func:0x7F': av('supported', 'Statically-identified', false, 'P-VP4 §3 (broadcast answered before the model gate)'),
    'func:0x5D': av('confirmed-unsupported', 'Statically-identified', false, 'P-VP4 §4/§9', 'VP4 fw 4.04: slot 0x5D routes to the default (error 5); 0x60/0x61/0x62 replaces it'),
    'func:0x5E': av('confirmed-unsupported', 'Statically-identified', false, 'P-VP4 §4/§9', 'VP4 fw 4.04: slot 0x5E routes to the default (error 5)'),
    'func:0x5F': av('confirmed-unsupported', 'Statically-identified', false, 'P-VP4 §4/§9', 'VP4 fw 4.04: slot 0x5F routes to the default (error 5)'),
    'func:0x04': av('confirmed-unsupported', 'Statically-identified', false, 'P-VP4 §9', 'no SysEx re-emit primitive exists in the VP4 image'),
    'func:0x6D': av('confirmed-unsupported', 'Statically-identified', false, 'P-VP4 §9', 'pre-table silent drop: unreachable by any frame even though it is in the error-5 set'),
    'func:0x6E': av('confirmed-unsupported', 'Statically-identified', false, 'P-VP4 §9', 'pre-table silent drop: unreachable by any frame'),
    'func:0x6F': av('confirmed-unsupported', 'Statically-identified', false, 'P-VP4 §9', 'pre-table silent drop: unreachable by any frame'),
    'func:0x1B': av('unknown', 'Blocked/Unresolved', false, 'P-VP4 §10 item 3 (VP4-only handler 0x8000f2dc, unreverse-engineered)'),
  }),
  qualification: {
    physicalValidated: false,
    physicalScope: 'none',
    notValidated:
      'no VP4 capture exists; handler bodies 0x0C/0x19/0x1B/0x43/0x51-0x53/0x74-0x76/0x77-0x7C; typecode selector semantics; preset slots; VP4-F7',
    evidence: ev('Blocked/Unresolved', false, 'P-VP4 preamble'),
  },
  restrictions: Object.freeze([
    { id: 'vp4-silent-drop', rule: 'A foreign model byte is silently dropped (no error 3). A probe loop must use a timeout, never an error-3 branch.', kind: 'error-model', evidence: 'Statically-identified' },
    { id: 'vp4-no-grid', rule: 'Topology is a linear 4-slot chain; a row/column path must throw, never default to 6 rows.', kind: 'semantic', evidence: 'Statically-identified' },
    { id: 'vp4-f7-open', rule: 'The value bit order is OPEN (0.515625 vs 1.0f). Write values must not be presented as qualified.', kind: 'encoding-trap', evidence: 'Blocked/Unresolved' },
    { id: 'vp4-0x1b-collision', rule: 'TC_SAVE=0x1B (an fn-1 tc value) and top-level func 0x1B are unrelated firmware objects.', kind: 'semantic', evidence: 'Statically-identified' },
  ]),
  globalSettings: { state: 'unknown' },
  unknowns: Object.freeze([
    { state: 'unknown', what: 'VP4-F7 value bit order (4-in-5 LSB + swap vs MSB-first 8->7)', closingEvidence: 'one capture with a non-round value', hazardIfGuessed: 'wrong values written to the device' },
    { state: 'unknown', what: 'cab/IR surface — the image ships IR-editing strings ("IR 1:", "Select IR", "1x4..4x12", "Downloading Dyna-Cabs…"); live block or dead shared UI text', closingEvidence: 'a VP4 capture touching the IR/cab surface, or the editor’s block list', hazardIfGuessed: 'asserting "no cab" could hide a real block' },
    { state: 'unknown', what: 'top-level func 0x1B semantics (handler 0x8000f2dc)', closingEvidence: 'a targeted 0x1B capture or a handler-body disassembly', hazardIfGuessed: 'unknown VP4-only operation treated as benign' },
    { state: 'unknown', what: 'preset slot count', closingEvidence: 'a VP4 preset-select capture', hazardIfGuessed: 'invented slots would refuse valid locations' },
    { state: 'unknown', what: 'typecode 180-slot / 31-slot selector semantics', closingEvidence: 'a definition walk against VP4 hardware', hazardIfGuessed: 'selector values mapped as sub-ops would mis-dispatch' },
    { state: 'unknown', what: 'transfer-family payload semantics (60/6A/71/7D) and the commit finalisation: the four triads share three handlers, the block bodies are undecoded', closingEvidence: 'a VP4 transfer capture (start/data/end)', hazardIfGuessed: 'the wrong field map staged before an irreversible commit' },
  ]),
};

// ── registry ─────────────────────────────────────────────────────────────────

const PROFILES: Readonly<Record<DeviceSlug, DeviceProfile>> = Object.freeze({
  fm3: deepFreeze(FM3),
  fm9: deepFreeze(FM9),
  'axe-fx-iii': deepFreeze(AXE_FX_III),
  am4: deepFreeze(AM4),
  vp4: deepFreeze(VP4),
});

/** All five supported model bytes, in registry order. */
export const SUPPORTED_MODEL_BYTES: readonly number[] = Object.freeze([0x10, 0x11, 0x12, 0x14, 0x15]);

/** Slugs in registry order. */
export const DEVICE_SLUGS: readonly DeviceSlug[] = Object.freeze([
  'axe-fx-iii',
  'fm3',
  'fm9',
  'vp4',
  'am4',
]);

export const DEVICE_PROFILES: Readonly<Record<DeviceSlug, DeviceProfile>> = PROFILES;

const BY_MODEL_BYTE: ReadonlyMap<number, DeviceProfile> = new Map(
  Object.values(PROFILES).map((p) => [p.modelByte.v, p] as const),
);

export function profileBySlug(slug: string): DeviceProfile | undefined {
  return (PROFILES as Record<string, DeviceProfile | undefined>)[slug];
}

export function profileByModelByte(modelByte: number): DeviceProfile | undefined {
  return BY_MODEL_BYTE.get(modelByte);
}
