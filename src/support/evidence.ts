/**
 * support/evidence.ts — the per-device structured support evidence.
 *
 * THIS FILE IS THE SOURCE OF TRUTH for `catalog/<device>.json.support_status`.
 * The label is produced by `renderSupportStatus()` (see ./status.ts) from the
 * capability states below; it is never hand-written. Edit a capability's state
 * or caveat and the shipped label follows mechanically.
 *
 * Evidence classes are assigned per evidence body, never per product line
 * (AM4/VP4-INTEGRATION-SPEC §3.2). `capture:<id>` names material that is NOT
 * committed to this package (third-party pcaps, donor rig captures, firmware
 * images); everything else is a repo-relative path and is existence-checked by
 * `test/catalog/support-status.test.ts`.
 *
 * Honesty rules applied here:
 *   - A capability is `wire-verified` only where a named operation was
 *     qualified on real hardware. Everything else is weaker or absent.
 *   - Display calibration is `editor-derived` where it came from a vendor
 *     editor cache, however complete it looks.
 *   - `blocked` records a known negative (dead opcode, undecoded namespace).
 *   - No statement or caveat may claim device-wide scope; the renderer throws.
 */
import {
  SUPPORT_SCHEMA,
  capabilities,
  type CapabilityState,
  type CapabilityStatus,
  type EvidenceCategory,
  type EvidenceRef,
  type SupportStatus,
} from './status.js';

const HW = 'historical-hardware-observations' as const satisfies EvidenceCategory;
const CAP = 'community-captures' as const satisfies EvidenceCategory;
const ED = 'editor-derived-metadata' as const satisfies EvidenceCategory;
const FW = 'firmware-derived-facts' as const satisfies EvidenceCategory;
const OFF = 'offline-tested-impl' as const satisfies EvidenceCategory;
const OPQ = 'operation-specific-hw-qual' as const satisfies EvidenceCategory;

function ref(
  category: EvidenceCategory,
  artifact: string,
  scope: string,
  extra: { date?: string; firmware?: string | null } = {},
): EvidenceRef {
  return { category, artifact, scope, ...extra };
}

function cap(
  state: CapabilityState,
  statement: string,
  evidence: readonly EvidenceRef[],
): CapabilityStatus {
  return { state, statement, evidence };
}

// ── AM4 (0x15) ──────────────────────────────────────────────────────────────
//
// One operation-scoped hardware qualification exists — the fn 0x1F per-block
// atomic read plus the parameter addressing it exercises (founder rig, session
// 122 / 2026-05-22; accepted as legitimate historical evidence even though the
// receipt is not archived as a findings file). Writes carry capture shapes and
// founder probes but no scored write receipt, so they stay unqualified. Display
// calibration is AM4-Edit cache data with a small capture-annotated subset.
//
// SCOPE NOTE (M7): the AM4 is NOT a read-only device. The read-only claim applies
// to the NEW read/definition-walk path only (`src/am4/readFrame.ts` +
// `src/am4/definitionWalk.ts`: actions 0x0D/0x12, no write twin). The AM4 subpath
// re-exports 11+ legacy write builders and `AM4_DESCRIPTOR.writer` is a live,
// hardware-validated write surface. Never read this capability list as "AM4 reads
// only".
export const AM4_SUPPORT: SupportStatus = {
  schema: SUPPORT_SCHEMA,
  device: 'am4',
  firmware_basis: [
    '2.00 (founder-rig read/write/save/switch probes)',
    '2.02 (firmware image)',
    'unrecorded (third-party AM4-Edit USB captures)',
  ],
  capabilities: capabilities({
    'envelope.checksum': cap(
      'wire-verified',
      'envelope + XOR/0x7F checksum are byte-exact in three third-party AM4-Edit captures and across the fw 2.02 firmware envelope',
      [
        ref(CAP, 'capture:am4-edit-pcaps-2026-07-02', 'three fn 0x01 pcaps (1,780 / 966 / 2,104 frames); firmware not recorded', { date: '2026-07-02' }),
        ref(FW, 'capture:AM4_firmware_v2p02.syx', '1 + N×480-septet + 1 envelope, every checksum valid', { firmware: '2.02' }),
      ],
    ),
    'parameter.addressing': cap(
      'wire-verified',
      '`(pidLow,pidHigh)` addressing is hardware-qualified by the founder-rig reads and the fn 0x1F per-block atomic read, 53/53 chunks across 17 blocks; the other catalogue rows are AM4-Edit cache addresses, not individually probed',
      [
        ref(OPQ, 'capture:HW-AM4-FN1F-2026-05-22', 'session 122 amp probe + all-blocks probe, 53/53 chunks across 17 audio blocks', { date: '2026-05-22', firmware: '2.00' }),
        ref(HW, 'src/devices/am4/shared/readOps.ts', 'fn 0x1F triple reassembly + channel-blocked chunk layout'),
        ref(ED, 'src/am4/params.ts', 'the catalogue rows: AM4-Edit cache `(pidLow,pidHigh)` addresses'),
      ],
    ),
    'parameter.read': cap(
      'wire-verified',
      'short/long reads (HW-044), READ_PRESET_NAME (HW-070) and the fn 0x1F GET_ALL_PARAMS triple (0x74/0x75/0x76) are hardware-qualified; the tuner read was observed on 2026-07-05',
      [
        ref(OPQ, 'capture:am4-founder-hw-probes-2026-04-19..2026-07-05', 'HW-044 general param read, HW-070 preset-name read, fn 0x1F block reads, tuner read', { firmware: '2.00' }),
        ref(HW, 'src/am4/readFrame.ts', 'read response framing + edited-bit decode'),
        ref(HW, 'docs/AM4-LIVE-POLLS.md', 'live poll shapes and what is still unmapped'),
      ],
    ),
    'parameter.write.continuous': cap(
      'capture-verified',
      'SET / SET_NORM / INCR / DECR / TOGGLE frame shapes are byte-exact in AM4-Edit captures and in founder-rig write probes, but no write receipt is scored — writes are not hardware-qualified',
      [
        ref(CAP, 'capture:am4-edit-pcaps-2026-07-02', 'AM4-Edit fn 0x01 param writes', { date: '2026-07-02' }),
        ref(OPQ, 'capture:am4-founder-write-probes-2026-06-03', 'SET_NORM / INCR / DECR / TOGGLE probes; receipts not archived as a findings file', { date: '2026-06-03', firmware: '2.00' }),
        ref(OFF, 'src/am4/setParam.ts', 'encoder + fixed-point internals covered by goldens'),
      ],
    ),
    'parameter.write.discrete': cap(
      'capture-verified',
      "enum writes are confirmed only for the captured registers (amp.type 201 = '1987X Treble'); not every enum selector was exercised",
      [
        ref(CAP, 'capture:am4-edit-pcaps-2026-07-02', 'amp.type discrete write observed in the AM4-Edit capture', { date: '2026-07-02' }),
        ref(ED, 'src/am4/params.ts', 'enum rosters the captured values resolve against'),
      ],
    ),
    'parameter.display-calibration': cap(
      'editor-derived',
      'units, display min/max and enum rosters come from the AM4-Edit cache; about 28 capture-annotated params carry hardware-observed values, the rest are name-inferred, and in GLOBAL only USBLEVEL1 and TAP_TEMPO_MODE are hardware-verified',
      [
        ref(ED, 'src/am4/params.ts', 'the 908-row cache-derived catalogue (unit / displayMin / displayMax / enumValues)'),
        ref(ED, 'src/am4/cacheEnums.ts', '17 type rosters from the same cache'),
        ref(HW, 'capture:am4-params-capture-annotations', '~28 annotation sites inside src/am4/params.ts that record hardware-observed values'),
      ],
    ),
    'block.placement': cap(
      'wire-verified',
      'slot placement uses action 0xCE with pidHigh 0x0F+slot and was observed on hardware (factory A1 = DRV/AMP/DLY/REV)',
      [
        ref(HW, 'src/am4/blockLayout.ts', 'slot register + block layout tables'),
        ref(OPQ, 'capture:am4-founder-block-layout-probe', 'factory A1 placement observed on the founder unit', { firmware: '2.00' }),
      ],
    ),
    'scene.switch': cap(
      'wire-verified',
      'scene select 0xCE/0x0D is byte-exact in the AM4-Edit captures and on the founder unit',
      [ref(CAP, 'capture:am4-edit-pcaps-2026-07-02', 'scene select frames', { date: '2026-07-02' })],
    ),
    'preset.switch': cap(
      'wire-verified',
      'location select 0xCE/0x0A (float32 index) is byte-exact in the AM4-Edit captures',
      [ref(CAP, 'capture:am4-edit-pcaps-2026-07-02', 'preset switch frames', { date: '2026-07-02' })],
    ),
    'preset.save': cap(
      'wire-verified',
      'store action 0x1B (u32 index) is byte-exact in the founder Z04 save capture',
      [ref(OPQ, 'capture:am4-founder-save-z04', 'save action 0x1B with a u32 location index', { firmware: '2.00' })],
    ),
    'preset.dump.framing': cap(
      'wire-verified',
      'the 12,352-byte 0x77/0x78/0x79 framing round-trips offline and the fn 0x03 dump request answers byte-exactly (stored-location H1, 2026-06-10); same-location replay is the hardware-verified restore primitive',
      [
        ref(OPQ, 'capture:am4-fn03-dump-2026-06-10', 'fn 0x03 request answered byte-exactly for stored location H1', { date: '2026-06-10' }),
        ref(OFF, 'src/am4/presetDump.ts', '12,352-byte framing encode/decode round-trip'),
      ],
    ),
    'preset.body.decode': cap(
      'offline-tested',
      'the deterministic record chain decodes offline; the protocol module keeps the body opaque by design and the container decoder is layered on top',
      [ref(OFF, 'src/am4/presetBinary.ts', 'record-chain container decoder')],
    ),
    'cab.name-read': cap(
      'wire-verified',
      'action 0x12 with pidLow 0x3E / pidHigh 0x0C and a u32 slot selects a cab name',
      [ref(HW, 'src/am4/params.ts', 'cab-name register constants')],
    ),
    'telemetry.meters': cap(
      'blocked',
      'GET_METER is wire-confirmed dead; gain monitors are capture-correlated candidates without decoded semantics',
      [
        ref(HW, 'docs/AM4-LIVE-POLLS.md', 'diagnostic decoder labels; GET_METER dead'),
        ref(OFF, 'src/am4/liveDecode.ts', 'candidate payload decoders, unbound'),
      ],
    ),
    'telemetry.tuner': cap(
      'wire-verified',
      'block 0x23 absolute float32 is self-consistent on a capture taken 2026-07-05',
      [ref(OPQ, 'capture:am4-tuner-2026-07-05', 'note/cents consistency on a real frame', { date: '2026-07-05', firmware: '2.00' })],
    ),
    'firmware.envelope': cap(
      'offline-tested',
      'the fw 2.01/2.02 envelope is 1 + N×480-septet + 1 with every checksum valid',
      [ref(OFF, 'src/am4/firmware.ts', 'firmware envelope encode/decode'), ref(FW, 'capture:AM4_firmware_v2p02.syx', 'decoded image', { firmware: '2.02' })],
    ),
    'firmware.image.decode': cap(
      'offline-tested',
      'the continuous 7→8 MSB-first unpack reproduces image sha256 a2becee5…b8, re-run 2026-11-29',
      [ref(FW, 'capture:AM4_firmware_v2p02.syx', '3,005,940-byte decoded stream, MSTR/RPRC present', { firmware: '2.02' })],
    ),
    'dispatch.table': cap(
      'firmware-derived',
      'the 127×u32 dispatch table sits at 0x7FFE3280 with 45 distinct targets and 3 explicit rejects',
      [ref(FW, 'capture:AM4_firmware_v2p02.syx', 'dispatch table read statically out of the image', { firmware: '2.02' })],
    ),
    'dispatch.action-semantics': cap(
      'blocked',
      'only action == 1 is branched, and only on pidLow 0xCE; the action namespace 0x02-0x1B has no branch table',
      [ref(FW, 'capture:AM4_firmware_v2p02.syx', 'dispatch body: no branch table over 0x02-0x1B', { firmware: '2.02' })],
    ),
    'editor.metadata': cap(
      'editor-derived',
      'the AM4-Edit Mar 2026 build is in-repo; the Sep 2026 build recovered 7 ids and 11 label changes',
      [
        ref(ED, 'src/am4/editorControlLabels.ts', 'Mar 2026 editor control labels'),
        ref(ED, 'src/am4/editorLayouts.generated.ts', 'generated editor layouts'),
      ],
    ),
  }),
  headline: {
    tier_from: 'parameter.addressing',
    verified_states: ['wire-verified', 'capture-verified'],
    caveats: [
      'parameter addressing + the fn 0x1F block read are hardware-qualified by the founder rig at fw 2.00, 53/53 chunks across 17 blocks',
      'writes (SET/SET_NORM/INCR/DECR/TOGGLE and discrete enum selects) are not hardware-qualified — capture shapes only, no scored write receipt',
      'display calibration is editor-derived, not hardware-qualified — it comes from the AM4-Edit cache with a ~28-param capture-annotated subset',
      'the firmware dispatch action namespace 0x02-0x1B is undecoded',
    ],
  },
};

// ── Axe-Fx II (0x07) — out of campaign scope; label preserved verbatim ──────
export const AXEFX2_SUPPORT: SupportStatus = {
  schema: SUPPORT_SCHEMA,
  device: 'axe-fx-ii',
  firmware_basis: ['Quantum 8.02 (XL+)'],
  capabilities: capabilities({
    'envelope.checksum': cap(
      'wire-verified',
      'envelope + checksum are byte-exact in the XL+ Quantum 8.02 set-parameter goldens',
      [ref(HW, 'src/gen2/axe-fx-ii/setParam.ts', 'set-parameter goldens', { firmware: 'Quantum 8.02' })],
    ),
    'parameter.addressing': cap(
      'wire-verified',
      'paramId + controlType + enumValues addressing is hardware-confirmed on an XL+ at Quantum 8.02',
      [ref(HW, 'src/gen2/axe-fx-ii/params.ts', 'wiki SysEx tables + Axe-Edit block layout, hardware-confirmed addressing', { firmware: 'Quantum 8.02' })],
    ),
    'parameter.read': cap(
      'wire-verified',
      'parameter reads are hardware-confirmed on an XL+ at Quantum 8.02',
      [ref(HW, 'src/gen2/axe-fx-ii/setParam.ts', 'read/write goldens', { firmware: 'Quantum 8.02' })],
    ),
    'parameter.write.continuous': cap(
      'wire-verified',
      'continuous writes are hardware-confirmed on an XL+ at Quantum 8.02',
      [ref(HW, 'src/gen2/axe-fx-ii/setParam.ts', 'continuous write goldens', { firmware: 'Quantum 8.02' })],
    ),
    'parameter.display-calibration': cap(
      'editor-derived',
      'display min/max and enum vocabularies come from the wiki SysEx tables and the Axe-Edit block-layout XML',
      [ref(ED, 'src/gen2/axe-fx-ii/params.ts', 'display ranges + enum values per param')],
    ),
    'editor.metadata': cap(
      'editor-derived',
      'labels and value vocabularies come from the wiki SysEx tables and the Axe-Edit parameter tables',
      [ref(ED, 'src/gen2/axe-fx-ii/paramAliases.ts', 'alias surface over the editor tables')],
    ),
  }),
  headline: {
    tier_from: 'parameter.addressing',
    verified_states: ['wire-verified'],
    caveats: ['XL+, firmware Quantum 8.02'],
  },
};

// ── Axe-Fx III (0x10) ───────────────────────────────────────────────────────
export const AXEFX3_SUPPORT: SupportStatus = {
  schema: SUPPORT_SCHEMA,
  device: 'axe-fx-iii',
  firmware_basis: ['32.6 (effectDefinitions cache + 2026-06-17 owner test)'],
  capabilities: capabilities({
    'envelope.checksum': cap(
      'wire-verified',
      'the model byte is hardware-confirmed and fn 0x01 continuous frames were exercised in the 2026-06-17 owner test',
      [
        ref(OPQ, 'capture:axe-fx-iii-owner-test-2026-06-17', 'model byte + fn 0x01 continuous set/get', { date: '2026-06-17', firmware: '32.6' }),
        ref(HW, 'src/gen3/axe-fx-iii/setParam.ts', 'fn 0x01 set-parameter codec'),
      ],
    ),
    'parameter.addressing': cap(
      'capture-verified',
      'fn 0x01 continuous set/get was exercised in the 2026-06-17 owner test at fw 32.6, but no end-to-end addressing qualification is scored',
      [ref(CAP, 'capture:axe-fx-iii-owner-test-2026-06-17', 'owner test, continuous set/get', { date: '2026-06-17', firmware: '32.6' })],
    ),
    'parameter.read': cap(
      'capture-verified',
      'fn 0x01 GET was exercised in the owner test; the live grid read and the 0x19/0x20/0x21/0x4C/0x4D/0x9B values are not validated on the III',
      [ref(CAP, 'capture:axe-fx-iii-owner-test-2026-06-17', 'fn 0x01 GET', { date: '2026-06-17', firmware: '32.6' })],
    ),
    'parameter.write.continuous': cap(
      'capture-verified',
      'fn 0x01 continuous SET was exercised in the owner test; no write receipt is scored',
      [ref(CAP, 'capture:axe-fx-iii-owner-test-2026-06-17', 'continuous SET', { date: '2026-06-17', firmware: '32.6' })],
    ),
    'parameter.write.discrete': cap(
      'offline-tested',
      'discrete writes are golden-tested offline only, through the gen-3 discrete overlay',
      [ref(OFF, 'src/gen3/axe-fx-iii/discreteOverlay.ts', 'discrete set codec + goldens')],
    ),
    'parameter.display-calibration': cap(
      'editor-derived',
      'ranges, enum vocabularies and type rosters come from the Axe-Edit III 32.6 effectDefinitions cache; placeholder all-zero float rows mirror unused wire slots',
      [
        ref(ED, 'src/gen3/axe-fx-iii/ranges.generated.ts', 'device-true display ranges from the 32.6 cache'),
        ref(ED, 'src/gen3/axe-fx-iii/enumOverrides.generated.ts', 'device-true enum vocabulary from the 32.6 cache'),
      ],
    ),
    'block.placement': cap(
      'unverified',
      'the live grid read is not validated on the III; placement is codec-side only',
      [ref(OFF, 'src/gen3/axe-fx-iii/gridLayout.ts', 'grid layout codec without a live read capture')],
    ),
    'scene.switch': cap('unverified', 'no III scene-switch frame is cited as captured', []),
    'preset.switch': cap('unverified', 'no III preset-switch frame is cited as captured', []),
    'preset.save': cap('unverified', 'storage checks are not validated on the III', []),
    'preset.dump.framing': cap(
      'offline-tested',
      'the shared gen-3 0x03 / 0x9F framing codec is offline-tested; the storage checks are unvalidated',
      [ref(OFF, 'src/gen3/common/presetHeader.ts', 'gen-3 preset-header framing')],
    ),
    'preset.body.decode': cap(
      'offline-tested',
      "the cross-model 'Devs Gift Of Tone' preset pair calibrated body decode offline — single-preset evidence",
      [ref(OFF, 'test/gen3/modern-family/blockparams-cross.test.ts', 'cross-model body goldens')],
    ),
    'cab.name-read': cap('unverified', 'no III cab-name read is cited as captured', []),
    'telemetry.meters': cap(
      'unverified',
      'the 0x19/0x20/0x21/0x4C/0x4D/0x9B value semantics are not validated on the III',
      [],
    ),
    'telemetry.tuner': cap(
      'capture-verified',
      'the tuner push was observed DIN-only on an owner unit',
      [ref(CAP, 'capture:axe-fx-iii-owner-test-2026-06-17', 'tuner push, DIN-only', { date: '2026-06-17', firmware: '32.6' })],
    ),
    'firmware.envelope': cap('unverified', 'no III firmware image was decoded in the campaign', []),
    'firmware.image.decode': cap('unverified', 'only a DSP image is available; the transport image was not decoded', []),
    'dispatch.table': cap('unverified', 'no III firmware dispatch table was audited', []),
    'dispatch.action-semantics': cap('unverified', 'no III firmware action semantics were audited', []),
    'editor.metadata': cap(
      'editor-derived',
      'ranges, enums, rosters and cab IR names come from the Axe-Edit III 32.6 effectDefinitions cache',
      [ref(ED, 'src/gen3/axe-fx-iii/params.ts', 'device-true parameter catalogue')],
    ),
  }),
  headline: {
    tier_from: 'parameter.addressing',
    verified_states: ['wire-verified'],
    caveats: [
      'decoded fw 32.6: the model byte and fn 0x01 continuous set/get were exercised in the 2026-06-17 owner test',
      'no live grid read was captured; block placement, scene/preset switch and storage checks are unvalidated',
      'ranges, enums and rosters come from the Axe-Edit III 32.6 effectDefinitions cache',
      'the firmware dispatch table is undecoded',
    ],
  },
};

// ── FM3 (0x11) — the reference profile ──────────────────────────────────────
// 37 physically-qualified ops, 21 implemented-and-qualified: the strongest body
// of hardware evidence in the family. Writes are still 0 hardware-qualified.
export const FM3_SUPPORT: SupportStatus = {
  schema: SUPPORT_SCHEMA,
  device: 'fm3',
  firmware_basis: ['13.0 (reference-profile capture; 13.00β3/13.0)'],
  capabilities: capabilities({
    'envelope.checksum': cap(
      'wire-verified',
      'the model byte and framing are hardware-qualified on an FM3 at fw 13.0',
      [ref(OPQ, 'capture:fm3-reference-profile', 'model byte + framing, 107+ mailbox frames', { firmware: '13.0' })],
    ),
    'parameter.addressing': cap(
      'wire-verified',
      'discrete set-by-name and striped reads were hardware-confirmed by a community collaborator; fn 0x01 GET addressing and the fn 0x1F atomic read are physically exercised',
      [
        ref(OPQ, 'capture:fm3-reference-profile', 'discrete set-by-name + striped read, community collaborator', { firmware: '13.0' }),
        ref(HW, 'src/gen3/fm3/params.ts', 'model-true paramIds (never reused from the III)'),
      ],
    ),
    'parameter.read': cap(
      'wire-verified',
      'fn 0x01 GET and the fn 0x1F atomic read are hardware-qualified, and the 0x20/0x21/0x4C/0x4D/0x9B/0x79 telemetry reads have golden FM3 captures',
      [
        ref(OPQ, 'capture:fm3-reference-profile', 'fn 0x01 GET + fn 0x1F', { firmware: '13.0' }),
        ref(HW, 'test/gen3/common/telemetry-reads.test.ts', 'telemetry builders reproduce the hardware requests byte-for-byte'),
      ],
    ),
    'parameter.write.continuous': cap(
      'capture-verified',
      'continuous SET frames are implemented and golden-tested, but the ledger still scores 0 hardware-qualified writes',
      [ref(OFF, 'src/gen3/common/writeOps.ts', 'continuous write builders + acks, frames only')],
    ),
    'parameter.write.discrete': cap(
      'capture-verified',
      'discrete set-by-name was reported hardware-confirmed by a community collaborator; no write receipt is archived',
      [ref(CAP, 'capture:fm3-reference-profile', 'discrete set-by-name reported', { firmware: '13.0' })],
    ),
    'parameter.display-calibration': cap(
      'editor-derived',
      'ranges, rosters and enum labels come from the FM3 editor UI configuration, hardware-unverified beyond the anchors',
      [
        ref(ED, 'src/gen3/fm3/ranges.generated.ts', 'display ranges from the editor UI configuration'),
        ref(ED, 'src/gen3/fm3/rosters.generated.ts', 'model lists per block'),
        ref(ED, 'src/gen3/fm3/enumOverrides.ts', 'device-true enum labels'),
      ],
    ),
    'block.placement': cap(
      'wire-verified',
      'the 4x12 grid read is hardware-qualified',
      [ref(OPQ, 'capture:fm3-reference-profile', '4x12 grid read', { firmware: '13.0' })],
    ),
    'scene.switch': cap(
      'wire-verified',
      'the fn 0x0C scene SET/GET round-trip is implemented-and-qualified',
      [ref(OPQ, 'capture:fm3-reference-profile', 'fn 0x0C scene round-trip', { firmware: '13.0' })],
    ),
    'preset.switch': cap('unverified', 'no FM3 preset-switch frame is cited as captured', []),
    'preset.save': cap('unverified', 'store ACK is not validated on the FM3', []),
    'preset.dump.framing': cap(
      'wire-verified',
      'fn 0x03 dump and the 0x9F preset header are implemented-and-qualified, with body parity measured on a 429-dump',
      [
        ref(OPQ, 'capture:fm3-reference-profile', 'fn 0x03 dump + 0x9F header', { firmware: '13.0' }),
        ref(OFF, 'src/gen3/common/presetHeader.ts', 'gen-3 preset-header framing'),
      ],
    ),
    'preset.body.decode': cap(
      'offline-tested',
      'full-body synthesis round-trips offline against the fw 12.0 walk profile',
      [ref(OFF, 'test/gen3/fm3/preset-synth-ir.test.ts', 'full-body synthesis round-trip')],
    ),
    'cab.name-read': cap(
      'offline-tested',
      'user-cab dump framing (0x19 trigger, 0x7A/0x7B/0x7C) round-trips against a fixture',
      [ref(OFF, 'test/gen3/user-cab-dump.test.ts', 'cab dump fixture round-trip')],
    ),
    'telemetry.meters': cap(
      'wire-verified',
      'the 0x20/0x21/0x4C/0x4D meter codecs reproduce FM3 hardware goldens',
      [ref(HW, 'src/gen3/fm3/meters.ts', 'meter codecs'), ref(HW, 'test/gen3/common/telemetry-reads.test.ts', 'hardware golden captures')],
    ),
    'telemetry.tuner': cap(
      'wire-verified',
      'tuner Hz and note/cents are observed on the FM3 reference profile',
      [ref(OPQ, 'capture:fm3-reference-profile', 'tuner Hz', { firmware: '13.0' })],
    ),
    'firmware.envelope': cap('unverified', 'no FM3 firmware image was decoded in the campaign', []),
    'firmware.image.decode': cap('unverified', 'no FM3 firmware image was decoded in the campaign', []),
    'dispatch.table': cap('unverified', 'no FM3 firmware dispatch table was audited', []),
    'dispatch.action-semantics': cap('unverified', 'no FM3 firmware action semantics were audited', []),
    'editor.metadata': cap(
      'editor-derived',
      'labels, rosters and enum vocabularies come from the FM3 editor UI configuration',
      [ref(ED, 'src/gen3/fm3/params.ts', 'model-true parameter catalogue')],
    ),
  }),
  headline: {
    tier_from: 'parameter.addressing',
    verified_states: ['wire-verified', 'capture-verified'],
    caveats: [
      'fw 13.0: model byte, framing, fn 0x01 reads and the fn 0x1F atomic read are hardware-qualified; discrete set-by-name and striped reads were hardware-confirmed by a community collaborator',
      'writes are implemented and golden-tested but none are hardware-qualified',
      'ranges, rosters and enum labels are derived from the FM3 editor UI configuration and are hardware-anchored only',
    ],
  },
};

// ── FM9 (0x12) ──────────────────────────────────────────────────────────────
export const FM9_SUPPORT: SupportStatus = {
  schema: SUPPORT_SCHEMA,
  device: 'fm9',
  firmware_basis: ['12.0 (definition/enum/roster capture)', '2026-07-17 rig captures'],
  capabilities: capabilities({
    'envelope.checksum': cap(
      'wire-verified',
      'the model-byte echo and fn 0x13 framing were captured on the 2026-07-17 rig at fw 12.0',
      [ref(OPQ, 'capture:fm9-rig-2026-07-17', 'model-byte echo + fn 0x13 framing', { date: '2026-07-17', firmware: '12.0' })],
    ),
    'parameter.addressing': cap(
      'capture-verified',
      'fn 0x01 continuous set/get and channel reads were exercised on the 2026-07-17 rig, but no end-to-end addressing qualification is scored and writes are 0 hardware-qualified',
      [
        ref(CAP, 'capture:fm9-rig-2026-07-17', 'fn 0x01 continuous set/get + channel reads', { date: '2026-07-17', firmware: '12.0' }),
        ref(HW, 'src/gen3/fm9/params.ts', 'model-true paramIds (never reused from the III)'),
      ],
    ),
    'parameter.read': cap(
      'capture-verified',
      'fn 0x01 reads and the live 0x2E grid returned responses on the rig; per-family sub-op payload semantics remain unvalidated',
      [ref(CAP, 'capture:fm9-rig-2026-07-17', 'fn 0x01 reads + 0x2E grid, 10 responses', { date: '2026-07-17', firmware: '12.0' })],
    ),
    'parameter.write.continuous': cap(
      'capture-verified',
      'continuous SET frames were exercised in the 2026-07-17 rig captures; no scored write receipt exists',
      [ref(CAP, 'capture:fm9-rig-2026-07-17', 'continuous SET', { date: '2026-07-17', firmware: '12.0' })],
    ),
    'parameter.write.discrete': cap(
      'offline-tested',
      'discrete writes are golden-tested offline only',
      [ref(OFF, 'src/gen3/fm9/discreteOverlay.ts', 'discrete set codec + goldens')],
    ),
    'parameter.display-calibration': cap(
      'editor-derived',
      'ranges, enum vocabularies and rosters come from the FM9-Edit 76p0 effectDefinitions cache',
      [
        ref(ED, 'src/gen3/fm9/ranges.generated.ts', 'display ranges from the 76p0 cache'),
        ref(ED, 'src/gen3/fm9/enumOverrides.generated.ts', 'device-true enum vocabulary from the 76p0 cache'),
      ],
    ),
    'block.placement': cap(
      'capture-verified',
      'the live 0x2E grid read returned 10 responses on the rig; the cell-word layout is still unvalidated',
      [ref(CAP, 'capture:fm9-rig-2026-07-17', '0x2E live grid, 10 responses', { date: '2026-07-17', firmware: '12.0' })],
    ),
    'scene.switch': cap(
      'wire-verified',
      'the fn 0x0C scene round-trip is implemented-and-qualified',
      [ref(OPQ, 'capture:fm9-rig-2026-07-17', 'fn 0x0C scene round-trip', { date: '2026-07-17', firmware: '12.0' })],
    ),
    'preset.switch': cap(
      'capture-verified',
      'bank select CC0/MSB was captured; no SysEx preset-switch frame was exercised',
      [ref(CAP, 'capture:fm9-rig-2026-07-17', 'bank select CC0/MSB', { date: '2026-07-17', firmware: '12.0' })],
    ),
    'preset.save': cap('unverified', 'the store ACK is not validated on the FM9', []),
    'preset.dump.framing': cap(
      'capture-verified',
      'the preset-dump read shape was captured; the store ACK was not',
      [ref(CAP, 'capture:fm9-rig-2026-07-17', 'preset-dump read shape', { date: '2026-07-17', firmware: '12.0' })],
    ),
    'preset.body.decode': cap(
      'offline-tested',
      "the cross-model 'Devs Gift Of Tone' pair calibrated body decode offline — single-preset evidence",
      [ref(OFF, 'test/gen3/modern-family/blockparams-cross.test.ts', 'FM9 + III body goldens')],
    ),
    'cab.name-read': cap('unverified', 'the 0x9F/0xA4 cab reply is not validated on the FM9', []),
    'telemetry.meters': cap(
      'unverified',
      'the 0x19/0x20/0x21/0x4C/0x4D/0x9B values are not validated on the FM9',
      [],
    ),
    'telemetry.tuner': cap('unverified', 'no FM9 tuner frame is cited as captured', []),
    'firmware.envelope': cap('unverified', 'no FM9 firmware image was decoded in the campaign', []),
    'firmware.image.decode': cap('unverified', 'no FM9 firmware image was decoded in the campaign', []),
    'dispatch.table': cap(
      'unverified',
      '37 of 53 dispatch slots are unresolved — no dispatch table is claimed',
      [],
    ),
    'dispatch.action-semantics': cap('unverified', 'dispatch action semantics were not audited', []),
    'editor.metadata': cap(
      'editor-derived',
      'ranges, enums, rosters and cab IR names come from the FM9-Edit 76p0 effectDefinitions cache',
      [ref(ED, 'src/gen3/fm9/params.ts', 'model-true parameter catalogue')],
    ),
  }),
  headline: {
    tier_from: 'parameter.addressing',
    verified_states: ['wire-verified'],
    caveats: [
      'captured on the 2026-07-17 rig at fw 12.0: model-byte echo, fn 0x01 continuous set/get, channel reads and the live 0x2E grid',
      'writes are implemented but none are hardware-qualified',
      'ranges, enums and rosters come from the FM9-Edit 76p0 effectDefinitions cache',
      'the firmware dispatch table has 37 of 53 slots unresolved',
    ],
  },
};

// ── VP4 (0x14) ──────────────────────────────────────────────────────────────
export const VP4_SUPPORT: SupportStatus = {
  schema: SUPPORT_SCHEMA,
  device: 'vp4',
  firmware_basis: ['4.03 (community capture sessions)', '4.04 (firmware image)'],
  capabilities: capabilities({
    'envelope.checksum': cap(
      'capture-verified',
      'the envelope + checksum are consistent across the fw 4.03 VP4-Edit capture sessions and the fw 4.04 firmware envelope',
      [
        ref(CAP, 'capture:vp4-fw-4p03-editor-sessions', 'two pcaps, 392 structure queries', { firmware: '4.03' }),
        ref(FW, 'capture:VP4_firmware_v4p04.syx', '1 + N×480-septet + 1 envelope, every checksum valid', { firmware: '4.04' }),
      ],
    ),
    'parameter.addressing': cap(
      'editor-derived',
      'the 1,267 paramIds come from VP4-Edit data and were never probed on a unit; the gen-3 0x2E grid read is an error-5 slot on VP4',
      [
        ref(ED, 'src/gen3/vp4/params.ts', '1,267 model-true paramIds from VP4-Edit'),
        ref(CAP, 'capture:vp4-fw-4p03-editor-sessions', 'editor query frames; no addressing probe', { firmware: '4.03' }),
      ],
    ),
    'parameter.read': cap(
      'capture-verified',
      'only the captured VP4-Edit query frames and the structure blob are read evidence; the gen-3 grid read path is refused by VP4',
      [
        ref(CAP, 'capture:vp4-fw-4p03-editor-sessions', 'VP4-Edit queries + 392 structure queries', { firmware: '4.03' }),
        ref(OFF, 'src/gen3/vp4/structureBlob.ts', 'structure-blob parse'),
      ],
    ),
    'parameter.write.continuous': cap(
      'capture-verified',
      'continuous-knob write frames were decoded from the fw 4.03 capture but never sent by this library; the VP4-F7 5-septet float bit order is unresolved',
      [
        ref(CAP, 'capture:vp4-fw-4p03-editor-sessions', 'continuous-knob write frames', { firmware: '4.03' }),
        ref(OFF, 'src/gen3/vp4/setParam.ts', 'set-parameter goldens, no hardware send'),
      ],
    ),
    'parameter.write.discrete': cap(
      'blocked',
      'no discrete-set decode exists for VP4; only continuous knob writes were recovered',
      [ref(OFF, 'src/gen3/vp4/setParam.ts', 'continuous path only')],
    ),
    'parameter.display-calibration': cap(
      'unverified',
      '0 of 1,267 params are calibrated — no ranges and no scaling words; wire values pass through as raw 0..65534',
      [
        ref(ED, 'src/gen3/vp4/params.ts', 'labels present, no displayMin/displayMax/scaling'),
        ref(ED, 'src/gen3/vp4/catalogSurface.ts', 'catalogue quarantine surface'),
      ],
    ),
    'block.placement': cap(
      'capture-verified',
      'the serial 4-slot chain was recovered from the structure blob in the fw 4.03 capture; it was never validated against a unit',
      [ref(CAP, 'capture:vp4-fw-4p03-editor-sessions', 'structure blob, 392 queries', { firmware: '4.03' })],
    ),
    'scene.switch': cap('unverified', 'no VP4 scene-switch frame is cited as captured', []),
    'preset.switch': cap('unverified', 'no VP4 preset-switch frame is cited as captured', []),
    'preset.save': cap('blocked', 'VP4 save/store semantics are not decoded', []),
    'preset.dump.framing': cap(
      'unverified',
      'the shared gen-3 preset-dump framing accepts model 0x14 but was never validated against a VP4',
      [],
    ),
    'preset.body.decode': cap('blocked', 'the VP4 preset body is not decoded', []),
    'cab.name-read': cap(
      'blocked',
      'VP4 is a serial 4-slot chain with no amp/cab blocks, so there is no cab-name surface',
      [],
    ),
    'telemetry.meters': cap('unverified', 'no VP4 meter frame is decoded', []),
    'telemetry.tuner': cap('unverified', 'no VP4 tuner frame is decoded', []),
    'firmware.envelope': cap(
      'offline-tested',
      'the fw 4.04 envelope is 1 + N×480-septet + 1 with every checksum valid',
      [ref(FW, 'capture:VP4_firmware_v4p04.syx', 'firmware envelope', { firmware: '4.04' })],
    ),
    'firmware.image.decode': cap(
      'offline-tested',
      'the continuous 7→8 MSB-first unpack reproduces image sha256 7740d2d2…72, re-run 2026-11-29',
      [ref(FW, 'capture:VP4_firmware_v4p04.syx', '2,341,500-byte decoded stream', { firmware: '4.04' })],
    ),
    'dispatch.table': cap(
      'firmware-derived',
      '127 dispatch slots are read out of the image, 42 of them implemented',
      [ref(FW, 'capture:VP4_firmware_v4p04.syx', 'dispatch slot table', { firmware: '4.04' })],
    ),
    'dispatch.action-semantics': cap(
      'blocked',
      'the VP4 action namespace is not decoded beyond the implemented slots',
      [],
    ),
    'editor.metadata': cap(
      'editor-derived',
      'labels, 9 effect-type tables and per-context label alternates come from VP4-Edit data; display-only and unqualified',
      [
        ref(ED, 'src/gen3/vp4/params.ts', '1,031 display labels'),
        ref(ED, 'src/gen3/vp4/firmwareModelNames.ts', 'model names from the editor data'),
      ],
    ),
  }),
  headline: {
    tier_from: 'parameter.addressing',
    verified_states: ['wire-verified', 'capture-verified'],
    caveats: [
      'reads + continuous-knob writes decoded from a fw 4.03 community capture; no VP4 write was sent by this library and the gen-3 0x2E grid read is an error-5 slot on VP4',
      'display calibration absent — 0 of 1267 params calibrated; wire values pass through as raw 0..65534',
      'VP4-F7 5-septet float bit order unresolved (0.515625 vs 1.0)',
    ],
  },
};

// ── Axe-Fx gen-1 (0x01) — out of campaign scope; label preserved verbatim ───
export const GEN1_SUPPORT: SupportStatus = {
  schema: SUPPORT_SCHEMA,
  device: 'axe-fx-gen1',
  firmware_basis: [],
  capabilities: capabilities({
    'envelope.checksum': cap(
      'offline-tested',
      'the envelope + checksum are decoded from the published gen-1 SysEx document, not from a unit',
      [ref(OFF, 'src/gen1/patchDump.ts', 'patch-dump framing from the published spec')],
    ),
    'parameter.addressing': cap(
      'offline-tested',
      'paramId addressing is decoded byte-exactly from the published gen-1 SysEx document and its 0..255 conversion table',
      [ref(OFF, 'src/gen1/params.ts', 'published table + conversion table')],
    ),
    'parameter.read': cap(
      'offline-tested',
      'read requests are decoded from the published spec only',
      [ref(OFF, 'src/gen1/readParam.ts', 'read request/response codec')],
    ),
    'parameter.write.continuous': cap(
      'offline-tested',
      'set-parameter requests are decoded from the published spec only',
      [ref(OFF, 'src/gen1/setParam.ts', 'set-parameter codec + goldens')],
    ),
    'parameter.display-calibration': cap(
      'unverified',
      'params whose scaling is "pending" require raw wire values; the display curve is unknown',
      [ref(OFF, 'src/gen1/params.ts', 'scaling: "pending" rows')],
    ),
  }),
  headline: {
    tier_from: 'parameter.addressing',
    verified_states: ['wire-verified', 'capture-verified'],
    caveats: [
      'decoded byte-exactly from the published gen-1 SysEx spec',
      'not hardware-verified',
      'params with scaling "pending" require raw wire values',
    ],
  },
};
