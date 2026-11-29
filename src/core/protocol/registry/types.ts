/**
 * Multi-device capability-registry types (W-CORE C1).
 *
 * These are the typed views of `multidevice/core/device-profiles.json` +
 * `capability-registry.schema.json`. The profile holds FACTS (model byte,
 * transport, parameter-plane shape, topology, limits, catalogue reference,
 * telemetry, availability, qualification); catalogues stay in the device
 * modules and are referenced by path, never inlined.
 *
 * Evidence discipline (charter ground rules 5–7):
 *   - every fact carries `e` (evidence class), `pv` (physical-validated on THIS
 *     device only) and `src` (citation);
 *   - availability is FIVE-state, and `unknown` is never collapsed into
 *     `confirmed-unsupported`;
 *   - topology is a discriminated union, so `rows` does not exist on a linear
 *     device at the type level.
 */

/** Stable device keys — identifiers, never display names. */
export type DeviceSlug = 'fm3' | 'fm9' | 'axe-fx-iii' | 'am4' | 'vp4';

/**
 * Evidence ladder. Rank order is meaningful:
 * Physical > Offline > Dynamically-observed > Statically-identified >
 * Documented > Editor-only > Hypothesis > Blocked.
 */
export type EvidenceClass =
  | 'Physical-device-validated'
  | 'Offline-validated'
  | 'Dynamically-observed(offline)'
  | 'Statically-identified'
  | 'Documented'
  | 'Editor-only'
  | 'Hypothesis'
  | 'Blocked/Unresolved'
  | 'Not-applicable';

/**
 * Five-state availability. `unknown` and `discovery-blocked` are DISTINCT and
 * neither implies `confirmed-unsupported` (W-CORE C10).
 */
export type Availability =
  | 'supported'
  | 'confirmed-unsupported'
  | 'unknown'
  | 'discovery-blocked'
  | 'not-applicable';

/** Evidence tag carried by every protocol fact. */
export interface EvidenceRef {
  readonly e: EvidenceClass;
  /** True only when this exact field was exercised on this device's hardware. */
  readonly pv: boolean;
  /** Citation into the discovery pack / gen-3 spec. */
  readonly src: string;
}

/** A tagged fact: value + evidence. Structured facts may omit `hex`. */
export interface Fact<T> extends EvidenceRef {
  readonly v: T;
  readonly hex?: string;
}

/** An explicit unknown — absence of a field never means "no". */
export interface UnknownFact {
  /** unknown = no artifact can decide it; discovery-blocked = the artifact is missing. */
  readonly state: 'unknown' | 'discovery-blocked';
  readonly what: string;
  /** The cheapest artifact/capture that would resolve it. */
  readonly closingEvidence: string;
  readonly hazardIfGuessed?: string;
}

export interface GridTopology {
  readonly kind: 'grid';
  readonly rows: number;
  readonly cols: number;
  readonly cells: number;
  readonly cellOrdering?: string;
  readonly cellEncoding: {
    readonly state: 'validated' | 'contested' | 'unknown';
    readonly layout?: string | null;
  };
  readonly statusPayloadBytes: number;
  readonly statusFrameBytes: number;
  readonly evidence: EvidenceRef;
}

export interface LinearTopology {
  readonly kind: 'linear';
  readonly slots: number;
  readonly instancesPerSlot?: number;
  readonly routingOptions?: string;
  readonly note?: string;
  readonly evidence: EvidenceRef;
}

/**
 * Discriminated topology union. `rows` is unrepresentable for a linear device,
 * so a VP4/AM4 cannot acquire a grid by default (W-CORE C6).
 */
export type Topology = GridTopology | LinearTopology;

export type ContainerProfile = 'P650' | 'P490' | 'unknown';

export interface TransportProfile {
  readonly containerProfile: ContainerProfile;
  readonly media: readonly string[];
  readonly oneRequestInFlight: Fact<boolean | null>;
  readonly pacingMs?: Fact<number | null>;
  readonly timeoutMs?: Fact<number | null>;
  readonly unsolicitedTraffic: Fact<'none' | 'yes' | 'unknown'>;
  readonly evidence: EvidenceRef;
}

export type ParameterPlaneKind = 'gen3-subop' | 'am4-action-header' | 'vp4-length-header';

export interface ValueCodecProfile {
  readonly name: 'f32-5septet' | 'sliding-8to7' | '7bit-groups' | 'open';
  readonly state: 'validated' | 'static' | 'open';
  readonly detail?: string;
}

export interface ParameterPlaneProfile {
  readonly kind: ParameterPlaneKind;
  readonly readWriteSelector: string;
  readonly valueCodec: ValueCodecProfile;
  readonly evidence: EvidenceRef;
}

/**
 * One begin/block/end triple on one device (W-CORE C5).
 *
 * The firmware of every device in this campaign implements the `⟨x⟩D/⟨x⟩E/⟨x⟩F`
 * three-phase idiom with ONE shared begin/block/end handler set (FM3 `7D/7E/7F`;
 * AM4 five triads sharing `0x80011194/0x80011134/0x8001110C`; VP4 four triads
 * sharing `0x8000e7c8/…/0x8000e8d8`). The triples themselves are per-device data:
 * a device that has no `5D/5E/5F` must not inherit one.
 */
export interface TransferTriadProfile {
  /** Stable short id: `preset` · `system` · `block` · `user-cab` · `5d` · `60` · `6a` · `6d` · `71` · `7d`. */
  readonly id: string;
  /** Catalogued payload family; `unclassified` when the firmware gives no semantics. */
  readonly payloadKind: string;
  readonly begin: number;
  readonly block: number;
  readonly end: number;
  readonly evidence: EvidenceRef;
}

/**
 * Storage/transfer shape — the parameters the ONE transfer engine is instantiated
 * with (W-CORE C5). Nothing here is defaulted: a fact the evidence does not pin
 * is a `Fact<null>` plus an entry in the profile's `unknowns`.
 */
export interface TransferProfile {
  readonly containerProfile: ContainerProfile;
  /** Septets in one container block: 640 (P650) / 480 (P490). */
  readonly blockSeptets: Fact<number | null>;
  /** Septets of the container header payload: 8 (P650) / 5 (P490). */
  readonly headerPayloadSeptets: Fact<number | null>;
  /** What the header's declared count counts: P650 words, P490 bytes. */
  readonly countUnit: Fact<'words' | 'bytes' | null>;
  /** Container integrity rule: P650 CRC-32 trailer; no CRC-32 identified elsewhere. */
  readonly integrity: Fact<'crc32' | 'none-identified' | null>;
  /** Reassembly bound in bytes when the firmware establishes one (VP4 0x4000). */
  readonly maxBytes: Fact<number | null>;
  /** Result codes the device emits on an overflow, when observed (VP4 0x11/0x15). */
  readonly overflowCodes: readonly number[];
  /** Chunk-family triads — C5's list (upload/packed/word/firmware). */
  readonly triads: readonly TransferTriadProfile[];
  /** Restore families with their own trio (preset / system / block / user-cab). */
  readonly restoreFamilies: readonly TransferTriadProfile[];
  /** Triads the build proves ABSENT — gate, never inherit from a sibling device. */
  readonly absentTriads: readonly { readonly begin: number; readonly basis: string }[];
  /** Is the `0x64` ack model byte observed on this build? (`observed` gates execution.) */
  readonly ackModel: Fact<'observed' | 'partial' | 'unknown'>;
  /** Is the commit/end finalisation characterised well enough to write? */
  readonly finalization: Fact<'settled' | 'partial' | 'unknown'>;
  readonly evidence: EvidenceRef;
}

export interface LimitProfile {
  readonly presetSlots: Fact<number | null>;
  readonly scenes: Fact<number | null>;
  readonly channels: Fact<readonly string[] | null>;
}

export interface BlockProfile {
  /** false = the device's effect-ID table is an alias of another device's. */
  readonly perDeviceTableEarned: Fact<boolean>;
  /** Set when block identity is not an effect-ID roster (AM4 pidLow, VP4 typecodes). */
  readonly rosterAlternative?: string;
  /** null = unknown; callers must refuse instance-addressed writes rather than guess. */
  readonly instanceCounts: Readonly<Record<string, number | null>> | null;
  readonly instanceCountsUnknown?: UnknownFact;
}

export interface CatalogueProfile {
  readonly ref: string;
  readonly counts: Readonly<Record<string, number>>;
  readonly definitionsFromDevice: boolean;
  readonly evidence: EvidenceRef;
}

export type TelemetryOpState =
  | 'present-validated'
  | 'present-editor'
  | 'no-evidence'
  | 'confirmed-absent';

export interface TelemetryOpProfile {
  readonly state: TelemetryOpState;
  readonly detail?: string;
  readonly physicalValidated: boolean;
  readonly evidence: EvidenceClass;
  readonly src: string;
}

export interface TelemetryProfile {
  readonly ops: Readonly<Record<string, TelemetryOpProfile>>;
  readonly pushesEdits: Fact<boolean | null>;
  readonly evidence: EvidenceRef;
  readonly cpuField?: Fact<string>;
}

/** One availability record. `confirmed-unsupported` requires a build-scoped basis. */
export interface AvailabilityEntry extends EvidenceRef {
  readonly state: Availability;
  readonly unsupportedBasis?: string;
}

export interface QualificationProfile {
  readonly physicalValidated: boolean;
  readonly physicalScope?: string;
  readonly notValidated?: string;
  readonly evidence: EvidenceRef;
}

export interface RestrictionProfile {
  readonly id: string;
  readonly rule: string;
  readonly kind?:
    | 'denylist'
    | 'encoding-trap'
    | 'hardware-gate'
    | 'timing'
    | 'error-model'
    | 'semantic';
  readonly evidence: EvidenceClass;
}

export interface DiscoveryProfile {
  readonly hostCpu?: string;
  readonly dsp?: string;
  readonly parserLocation?: string;
  readonly dispatchTableLocated: boolean;
  readonly dispatchTableAddress?: string | null;
  readonly evidenceRoute: string;
  readonly builds: readonly {
    readonly build: string;
    readonly role: string;
    readonly evidence: EvidenceClass;
    readonly note?: string;
  }[];
  /** Per-device error/ACK model — never a global enum (W-CORE C11). */
  readonly errorVocabulary: Fact<Readonly<Record<string, string>>>;
}

/** A complete, frozen per-device profile. */
export interface DeviceProfile {
  readonly slug: DeviceSlug;
  readonly displayName: string;
  readonly modelByte: Fact<number> & { readonly hex: string };
  readonly generationVerdict: Fact<string>;
  readonly discovery: DiscoveryProfile;
  readonly transport: TransportProfile;
  readonly transfer: TransferProfile;
  readonly parameterPlane: ParameterPlaneProfile;
  readonly topology: Topology;
  readonly limits: LimitProfile;
  readonly blocks: BlockProfile;  readonly catalogue: CatalogueProfile;
  readonly telemetry: TelemetryProfile;
  /** Namespace-qualified operation id (`func:0x5D`, `func:0x01/sub:0x2E`, …) → availability. */
  readonly availability: Readonly<Record<string, AvailabilityEntry>>;
  readonly qualification: QualificationProfile;
  readonly restrictions: readonly RestrictionProfile[];
  readonly globalSettings: { readonly state: 'mapped' | 'partial' | 'unknown'; readonly note?: string };
  readonly unknowns: readonly UnknownFact[];
}

/** The result of a structured availability query. */
export interface AvailabilityResult {
  readonly state: Availability;
  /** False when the operation was not assessed at all — still `unknown`, never unsupported. */
  readonly assessed: boolean;
  readonly evidence?: EvidenceClass;
  readonly basis?: string;
}

/**
 * Positional namespace of a protocol operation (W-CORE C8).
 *
 * A `func` number alone is provably ambiguous: the canonical spec's
 * `namespaceCollisions` list contains 13 numbers that mean different things at
 * different frame positions (top-level vs fn-1 sub vs monitor address vs
 * internal IPC vs editor path). Every table/lookup that names an operation is
 * keyed by this namespace + the number(s), never by the number alone.
 *
 * `editor_cab_path` and `event` were added by C8: the editor's cab/IR record
 * path (conflict C-01 OPEN) and UI control events emitted inside replies were
 * already participating in the collision list without a namespace member.
 */
export interface OperationKeyParts {
  readonly namespace:
    | 'external_top'
    | 'func1_sub'
    | 'monitor_addr'
    | 'parameter_plane'
    | 'pseudo_block'
    | 'internal_ipc'
    | 'firmware_container'
    | 'transfer'
    | 'editor_cab_path'
    | 'event';
  readonly func: number;
  readonly sub?: number;
}
