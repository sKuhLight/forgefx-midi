/**
 * Capability-registry document builder (W-CORE C1/C15).
 *
 * `buildRegistryDocument()` renders the schema-shaped document
 * (`capability-registry.schema.json`) from the typed profiles. The checked-in
 * `capability-registry.json` is generated from this function by
 * `scripts/export-registry.ts`; the drift test fails if the two disagree, so
 * there is exactly one direction of truth: profiles → document.
 *
 * The document keeps the schema's `fact` leaves (`v`/`e`/`pv`/`src`) so
 * ForgeFX/AXIS can consume evidence-scoped data without TypeScript.
 */
import type { DeviceProfile, DeviceSlug } from './types.js';
import { DEVICE_SLUGS, DEVICE_PROFILES } from './profiles.js';

type Json = Record<string, unknown>;

const EVIDENCE_ORDER = [
  'Physical-device-validated',
  'Offline-validated',
  'Dynamically-observed(offline)',
  'Statically-identified',
  'Documented',
  'Editor-only',
  'Hypothesis',
  'Blocked/Unresolved',
  'Not-applicable',
] as const;

const FACETS: ReadonlyArray<{ facet: string; definition: string }> = [
  { facet: 'discovery', definition: 'The operation is known to exist from an artifact (static or captured).' },
  { facet: 'wire-format', definition: 'Frame fields and layout are decoded for this device.' },
  { facet: 'codec', definition: 'The value/container packing is identified and round-trip checked.' },
  { facet: 'semantic', definition: 'The meaning of the fields (what the device does) is understood.' },
  { facet: 'api', definition: 'A library entry point exposes the operation.' },
  { facet: 'offline-test', definition: 'An offline golden/fixture pins the encoding.' },
  { facet: 'editor-evidence', definition: 'The vendor editor carries the operation (never device proof).' },
  { facet: 'firmware-evidence', definition: 'The device firmware carries the handler or data table.' },
  { facet: 'captured-behaviour', definition: 'A device capture shows the operation executing.' },
  { facet: 'physical-qualification', definition: 'The operation was exercised on this device’s own hardware.' },
  { facet: 'transfer-state-machine', definition: 'The begin/block/end behaviour was observed and its errors understood.' },
];

const SHARED_CORE = {
  components: [
    {
      name: 'envelope + manufacturer id',
      sharedBy: ['fm3', 'fm9', 'axe-fx-iii', 'am4', 'vp4'],
      counterexample: 'model byte differs per device; VP4 silently drops a foreign model while FM3 answers error 3',
    },
    {
      name: 'XOR & 0x7F checksum with masked receive compare',
      sharedBy: ['fm3', 'fm9', 'axe-fx-iii', 'am4', 'vp4'],
      counterexample: 'none observed — the algorithm is identical; only the frame sizes differ',
    },
    {
      name: '127-slot pc-indexed func space',
      sharedBy: ['fm3', 'fm9', 'axe-fx-iii', 'am4', 'vp4'],
      counterexample: 'AM4 routes 82 slots to a generic reply builder; VP4 has 42 implemented and 85 default',
    },
    {
      name: 'xD/xE/xF three-phase transfer idiom',
      sharedBy: ['fm3', 'fm9', 'axe-fx-iii', 'am4', 'vp4'],
      counterexample: 'VP4 moves the first triad from 5D/5E/5F to 60/61/62; AM4 has five triads and no CRC-32',
    },
    {
      name: 'error/ACK frame shape',
      sharedBy: ['fm3', 'fm9', 'axe-fx-iii', 'am4', 'vp4'],
      counterexample: 'AM4 uses a numeric status; III has no error frame on disk; FM9’s carrying frame is unobserved',
    },
    {
      name: 'container profile',
      sharedBy: ['fm3', 'fm9', 'axe-fx-iii', 'am4', 'vp4'],
      counterexample: 'P650 (4-in-5 word packing) for FM3/FM9 vs P490 (8→7 MSB stream) for III/AM4/VP4',
    },
    {
      name: 'parameter plane',
      sharedBy: [],
      counterexample: 'NOT shared: gen3-subop (FM3/FM9/III), am4-action-header (AM4), vp4-length-header (VP4)',
    },
    {
      name: 'topology',
      sharedBy: ['fm3', 'fm9', 'axe-fx-iii'],
      counterexample: 'VP4 and AM4 are linear slot chains with no row dimension',
    },
  ],
};

function facetFor(evidence: string): string {
  if (evidence === 'Physical-device-validated') return 'captured-behaviour';
  if (evidence === 'Offline-validated' || evidence === 'Dynamically-observed(offline)') return 'offline-test';
  if (evidence === 'Editor-only') return 'editor-evidence';
  if (evidence === 'Documented') return 'semantic';
  if (evidence === 'Hypothesis') return 'discovery';
  if (evidence === 'Blocked/Unresolved') return 'discovery';
  return 'firmware-evidence';
}

function operationEntry(id: string, entry: DeviceProfile['availability'][string]): Json {
  const [head, sub] = id.split('/sub:');
  const func = head.replace('func:', '');
  const namespace = id.startsWith('func:') ? (sub === undefined ? 'external_top' : 'func1_sub') : 'parameter_plane';
  const json: Json = {
    id,
    namespace,
    func: id.startsWith('func:') ? func : null,
    subOp: sub ?? null,
    direction: 'both',
    operationClass: entry.state === 'supported' ? 'available' : 'capability-gated',
    availability: entry.state,
    facets: {
      [facetFor(entry.e)]: { class: entry.e, sources: [entry.src] },
    },
    evidence: [entry.src],
  };
  if (entry.unsupportedBasis !== undefined) json.unsupportedBasis = entry.unsupportedBasis;
  return json;
}

function topologyEntry(profile: DeviceProfile): Json {
  const t = profile.topology;
  if (t.kind === 'grid') {
    return {
      kind: 'grid',
      rows: t.rows,
      cols: t.cols,
      cellOrdering: t.cellOrdering,
      cellEncoding: {
        state: t.cellEncoding.state,
        layout: t.cellEncoding.layout ?? null,
        evidence: profile.topology.evidence.e,
      },
      statusPayloadBytes: t.statusPayloadBytes,
      statusFrameBytes: t.statusFrameBytes,
      evidence: t.evidence.e,
      physicalValidated: t.evidence.pv,
    };
  }
  const json: Json = {
    kind: 'linear',
    slots: t.slots,
    evidence: t.evidence.e,
    physicalValidated: t.evidence.pv,
  };
  if (t.instancesPerSlot !== undefined) json.instancesPerSlot = t.instancesPerSlot;
  if (t.routingOptions !== undefined) json.routingOptions = t.routingOptions;
  if (t.note !== undefined) json.note = t.note;
  return json;
}

function parameterPlaneEntry(profile: DeviceProfile): Json {
  const p = profile.parameterPlane;
  const fields: Json[] =
    p.kind === 'gen3-subop'
      ? [
          { name: 'subOp', wireBytes: 'body 0-1', widthBits: 14, meaning: '14-bit sub-op (two septets; >= 0x80 split)', evidence: p.evidence.e },
          { name: 'effectId', wireBytes: 'body 2-3', widthBits: 14, meaning: 'block/effect id', evidence: p.evidence.e },
          { name: 'paramId', wireBytes: 'body 4-5', widthBits: 14, meaning: 'parameter id', evidence: p.evidence.e },
          { name: 'value', wireBytes: 'body 6+', widthBits: 32, meaning: 'f32 as five septets', evidence: p.evidence.e },
        ]
      : p.kind === 'am4-action-header'
        ? [
            { name: 'hdr0', wireBytes: '6-7', widthBits: 14, meaning: 'pidLow — block type', evidence: p.evidence.e },
            { name: 'hdr1', wireBytes: '8-9', widthBits: 14, meaning: 'pidHigh — parameter index / sub-op', evidence: p.evidence.e },
            { name: 'hdr2', wireBytes: '10-11', widthBits: 14, meaning: 'action', evidence: p.evidence.e },
            { name: 'hdr3', wireBytes: '12-13', widthBits: 14, meaning: 'reserved', evidence: p.evidence.e },
            { name: 'hdr4', wireBytes: '14-15', widthBits: 14, meaning: 'raw value byte count', evidence: p.evidence.e },
          ]
        : [
            { name: 'eid', wireBytes: '6-7', widthBits: 14, meaning: 'effect id', evidence: p.evidence.e },
            { name: 'pid', wireBytes: '8-9', widthBits: 14, meaning: 'parameter id', evidence: p.evidence.e },
            { name: 'tc', wireBytes: '10-11', widthBits: 14, meaning: 'type code (1 discrete, 2 continuous, 0x1B save, 0x1F structure)', evidence: p.evidence.e },
            { name: 'field3', wireBytes: '12-13', widthBits: 14, meaning: '0 in every documented case', evidence: p.evidence.e },
            { name: 'len', wireBytes: '14-15', widthBits: 14, meaning: 'value length in 8-bit words; 0 = read, != 0 = write', evidence: p.evidence.e },
            { name: 'value', wireBytes: '16+', widthBits: 32, meaning: 'len words as 7-bit groups', evidence: p.evidence.e },
          ];
  const json: Json = {
    shape: p.kind,
    fields,
    readWriteSelector: p.readWriteSelector,
    valueCodec: {
      name: p.valueCodec.name,
      state: p.valueCodec.state,
      ...(p.valueCodec.detail !== undefined ? { detail: p.valueCodec.detail } : {}),
    },
    evidence: p.evidence.e,
  };
  if (profile.slug === 'am4') {
    json.pseudoBlocks = [
      {
        selector: 'pidLow==0xCE && action==1',
        selectors: { '0x0A': 'preset switch', '0x0D': 'scene switch' },
        guard: 'action==1',
        evidence: 'Statically-identified',
      },
    ];
  }
  if (profile.slug === 'vp4') {
    json.pseudoBlocks = [
      {
        selector: 'eid==0xCE && tc==1',
        selectors: { '0x0A': 'preset switch', '0x0D': 'scene switch' },
        guard: 'tc==1',
        evidence: 'Statically-identified',
      },
    ];
  }
  return json;
}

function telemetryEntry(profile: DeviceProfile): Json {
  const t = profile.telemetry;
  const ops: Json = {};
  for (const [key, op] of Object.entries(t.ops)) {
    ops[key] = {
      state: op.state,
      ...(op.detail !== undefined ? { detail: op.detail } : {}),
      physicalValidated: op.physicalValidated,
      evidence: op.evidence,
    };
  }
  const json: Json = {
    ops,
    pushesEdits: t.pushesEdits,
    evidence: t.evidence.e,
  };
  if (t.cpuField !== undefined) json.cpuField = t.cpuField;
  return json;
}

function blocksEntry(profile: DeviceProfile): Json {
  const b = profile.blocks;
  const json: Json = {
    evidence: b.perDeviceTableEarned.e,
    perDeviceTableEarned: {
      v: b.perDeviceTableEarned.v,
      e: b.perDeviceTableEarned.e,
      src: b.perDeviceTableEarned.src,
    },
  };
  if (b.rosterAlternative !== undefined) json.rosterAlternative = b.rosterAlternative;
  if (b.instanceCounts !== null && Object.keys(b.instanceCounts).length > 0) {
    json.instanceCounts = b.instanceCounts;
  } else if (b.instanceCountsUnknown !== undefined) {
    json.instanceCounts = b.instanceCountsUnknown;
  }
  return json;
}

function deviceEntry(profile: DeviceProfile): Json {
  const operations: Json = {};
  for (const [id, entry] of Object.entries(profile.availability)) {
    operations[id] = operationEntry(id, entry);
  }

  return {
    displayName: profile.displayName,
    modelByte: profile.modelByte,
    generationVerdict: profile.generationVerdict,
    discovery: {
      ...(profile.discovery.hostCpu !== undefined ? { hostCpu: profile.discovery.hostCpu } : {}),
      ...(profile.discovery.dsp !== undefined ? { dsp: profile.discovery.dsp } : {}),
      ...(profile.discovery.parserLocation !== undefined ? { parserLocation: profile.discovery.parserLocation } : {}),
      dispatchTableLocated: profile.discovery.dispatchTableLocated,
      dispatchTableAddress: profile.discovery.dispatchTableAddress ?? null,
      evidenceRoute: profile.discovery.evidenceRoute,
      builds: profile.discovery.builds,
      errorVocabulary: profile.discovery.errorVocabulary,
    },
    transport: {
      containerProfile: profile.transport.containerProfile,
      media: [...profile.transport.media],
      ...(profile.transport.pacingMs !== undefined ? { pacingMs: profile.transport.pacingMs } : {}),
      ...(profile.transport.timeoutMs !== undefined ? { timeoutMs: profile.transport.timeoutMs } : {}),
      oneRequestInFlight: profile.transport.oneRequestInFlight,
      unsolicitedTraffic: profile.transport.unsolicitedTraffic,
      evidence: profile.transport.evidence.e,
    },
    parameterPlane: parameterPlaneEntry(profile),
    topology: topologyEntry(profile),
    blocks: blocksEntry(profile),
    catalogue: {
      ref: profile.catalogue.ref,
      counts: profile.catalogue.counts,
      definitionsFromDevice: profile.catalogue.definitionsFromDevice,
      evidence: profile.catalogue.evidence.e,
    },
    telemetry: telemetryEntry(profile),
    presets: {
      presetSlots: profile.limits.presetSlots,
      scenes: profile.limits.scenes,
      channels: profile.limits.channels,
      evidence: profile.limits.scenes.e,
    },
    storage: {
      containerCodec: {
        name: profile.transport.containerProfile === 'P650' ? 'pack5to4-lsb' : profile.transport.containerProfile === 'P490' ? 'pack8to7-msb' : 'unknown',
        ...(profile.transfer.blockSeptets.v !== null
          ? { blockSeptets: profile.transfer.blockSeptets.v }
          : {}),
        integrity: profile.transfer.integrity.v ?? 'unknown',
      },
      transferTriads: [
        ...profile.transfer.restoreFamilies,
        ...profile.transfer.triads,
      ].map((triad) => ({
        begin: '0x' + triad.begin.toString(16).toUpperCase().padStart(2, '0'),
        block: '0x' + triad.block.toString(16).toUpperCase().padStart(2, '0'),
        end: '0x' + triad.end.toString(16).toUpperCase().padStart(2, '0'),
        payloadKind: triad.payloadKind,
        evidence: triad.evidence.e,
      })),
      evidence: profile.transfer.evidence.e,
    },
    operations,
    restrictions: profile.restrictions.map((r) => ({ ...r })),
    globalSettings: { ...profile.globalSettings },
    qualification: {
      physicalValidated: profile.qualification.physicalValidated,
      ...(profile.qualification.physicalScope !== undefined ? { physicalScope: profile.qualification.physicalScope } : {}),
      ...(profile.qualification.notValidated !== undefined ? { notValidated: profile.qualification.notValidated } : {}),
      evidence: profile.qualification.evidence.e,
    },
    unknowns: profile.unknowns.map((u) => ({ ...u })),
  };
}

/** Schema-shaped capability-registry document (deterministic key order). */
export function buildRegistryDocument(): Json {
  const devices: Json = {};
  for (const slug of DEVICE_SLUGS as readonly DeviceSlug[]) {
    devices[slug] = deviceEntry(DEVICE_PROFILES[slug]);
  }
  return {
    registryVersion: '1.0.0',
    generatedAt: '2026-11-29',
    generatedBy: 'W-CORE synthesis transcribed into forgefx-midi (package 14)',
    $comment:
      'Device facts only. Catalogues are referenced, never inlined. Availability is five-state: unknown and discovery-blocked must never be read as confirmed-unsupported.',
    evidenceLadder: {
      order: [...EVIDENCE_ORDER],
      note: 'Rank order is meaningful. Editor-only is weaker than Documented for protocol purposes: an editor string is not device behaviour.',
    },
    facets: FACETS.map((f) => ({ ...f })),
    sharedCore: {
      components: SHARED_CORE.components.map((c) => ({ ...c, sharedBy: [...c.sharedBy] })),
    },
    devices,
  };
}
