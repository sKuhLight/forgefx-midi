/**
 * C4 — TWO INDEPENDENT CODEC SELECTORS, both from the device profile.
 *
 * The transport profile is a DEVICE fact (`profile.transport.containerProfile`:
 * P650 or P490) and selects the frame/container packer. The value codec is an
 * OPERATION fact (`profile.parameterPlane.valueCodec`: f32-5septet, sliding-8to7,
 * or the still-open VP4 rule) and selects how a parameter VALUE is encoded.
 *
 * Bundling them is the documented bug (`if (device === 'am4') useSliding()` in
 * builders): AM4 is P490 *and* sliding, but FM3 is P650 *and* f32-5septet; the
 * two facts merely happen to agree per device today. {@link selectCodecs}
 * accepts them as separate inputs, and the test suite round-trips a synthetic
 * P650-container + sliding-value profile to prove neither selector reads the
 * other.
 *
 * No per-device packer literal lives here: the container profile, block size and
 * header width come from `DeviceProfile`, and the packer law is chosen by the
 * profile value (P650 → 5-to-4, P490 → continuous 8-to-7). An unknown profile is
 * an explicit throw, never an FM3 fallback.
 *
 * VP4-F7 STAYS OPEN: this module selects the value codec *role*, but a
 * `state: 'open'` codec refuses to encode/decode values until a capture with a
 * non-round value disambiguates the bit order. Both readings are exposed for
 * inspection only. This package adds the PACKER, not AM4/VP4 op semantics.
 */
import {
  DEVICE_PROFILES,
  deviceProfile,
  deviceProfileBySlug,
  type ContainerProfile,
  type DeviceProfile,
  type DeviceSlug,
  type Fact,
  type ValueCodecProfile,
} from '../../core/protocol/registry/index.js';
import {
  containerBlockShape,
  encodeF32in5Septets,
  decodeF32in5Septets,
  packP490Block,
  packP650Block,
  packSliding8to7,
  unpackP490Block,
  unpackP650Block,
  unpackSliding8to7,
  type ContainerImageBytes,
  type ContainerSeptets,
  type ParamValueSeptets,
  type ValuePayloadSeptets,
} from '../../shared/codecs.js';
import { decodeVp4Float } from '../vp4/setParam.js';

/** The 4 little-endian bytes of an IEEE-754 float32 (input to a value packer). */
function float32LeBytes(value: number): Uint8Array {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setFloat32(0, value, true);
  return out;
}

/** Raised when a profile does not name a packer/law this build implements. */
export class UnknownContainerProfileError extends Error {
  readonly profile: string;
  constructor(profile: string, what: string) {
    super(
      `${what}: container profile '${profile}' has no packer — the registry records it as ` +
        'unknown, and no FM3/P650 fallback exists (W-CORE C1/C4).',
    );
    this.name = 'UnknownContainerProfileError';
    this.profile = profile;
  }
}

/** Raised when a value codec is selected but its wire rule is still OPEN. */
export class ValueCodecOpenError extends Error {
  readonly codec: string;
  constructor(codec: string, what: string) {
    super(
      `${what}: value codec '${codec}' is OPEN in the registry — encode/decode is refused until ` +
        'a capture disambiguates the rule. Both readings are available via valueCodecReadings().',
    );
    this.name = 'ValueCodecOpenError';
    this.codec = codec;
  }
}

/**
 * The profile fields the two selectors actually read. A `DeviceProfile` is
 * structurally assignable; tests may build a synthetic mixed profile.
 */
export interface CodecProfileLike {
  readonly transport: { readonly containerProfile: ContainerProfile };
  readonly transfer: {
    readonly containerProfile: ContainerProfile;
    readonly blockSeptets: Fact<number | null>;
    readonly headerPayloadSeptets: Fact<number | null>;
  };
  readonly parameterPlane: { readonly valueCodec: ValueCodecProfile };
}

function resolveProfile(device: number | DeviceSlug): DeviceProfile {
  return typeof device === 'number' ? deviceProfile(device) : deviceProfileBySlug(device);
}

/**
 * The device's container PROFILE (C4 selector #1). Reads
 * `transport.containerProfile` only — `discovery.hostCpu`/`dsp` can never change
 * it (the "650 = ARM / 490 = TI" claim is not encoded anywhere).
 */
export function containerOf(device: number | DeviceSlug): ContainerProfile {
  return resolveProfile(device).transport.containerProfile;
}

/** The device's value CODEC fact (C4 selector #2), straight from the profile. */
export function valueCodecOf(device: number | DeviceSlug): ValueCodecProfile {
  return resolveProfile(device).parameterPlane.valueCodec;
}

/** A container binding resolved from the profile (packer + block geometry). */
export interface ContainerCodecBinding {
  readonly profile: 'P650' | 'P490';
  /** Registry codec name (`pack5to4-lsb` / `pack8to7-msb`). */
  readonly name: 'pack5to4-lsb' | 'pack8to7-msb';
  /** Septets in one block (profile value; 640 P650 / 480 P490). */
  readonly blockSeptets: number;
  /** Raw payload bytes one block carries (512 P650 / 420 P490). */
  readonly payloadBytes: number;
  /** Header payload septets (8 P650 / 5 P490), when the profile pins them. */
  readonly headerPayloadSeptets: number | null;
  /** Pack exactly one block; the raw length must equal `payloadBytes`. */
  pack(raw: ContainerImageBytes): ContainerSeptets;
  /** Unpack exactly one block; the septet length must equal `blockSeptets`. */
  unpack(septets: ContainerSeptets): ContainerImageBytes;
}

/** One reading of an OPEN value codec, for inspection only. */
export interface ValueCodecReading {
  /** Stable id (`vp4-f32-5septet-swapped`, `vp4-continuous-8to7-msb`). */
  readonly id: string;
  /** What this reading implies (the captured bypass value, etc.). */
  readonly note: string;
  /** The captured 5 wire septets decoded under this reading. */
  decode(captured: ParamValueSeptets): number;
}

/** A value binding resolved from the profile (codec + qualification state). */
export interface ValueCodecBinding {
  readonly name: ValueCodecProfile['name'];
  readonly state: ValueCodecProfile['state'];
  /** False for an OPEN rule: values must not be presented as qualified. */
  readonly qualified: boolean;
  readonly detail?: string;
  /** Readings for an OPEN codec; empty for a qualified one. */
  readonly readings: readonly ValueCodecReading[];
  /**
   * Encode an IEEE-754 float32 value in this plane's value codec. The result is
   * a VALUE brand (`ParamValueSeptets` or `ValuePayloadSeptets`) — never
   * `ContainerSeptets`. Throws `ValueCodecOpenError` when the rule is open.
   */
  encodeFloat(value: number): ParamValueSeptets | ValuePayloadSeptets;
  /** Decode the corresponding value brand back to a float32. */
  decodeFloat(wire: ParamValueSeptets | ValuePayloadSeptets): number;
}

/** The two independent selections for one profile. */
export interface DeviceCodecSelection {
  readonly container: ContainerCodecBinding;
  readonly value: ValueCodecBinding;
}

function containerBinding(profile: CodecProfileLike, what: string): ContainerCodecBinding {
  const containerProfile = profile.transport.containerProfile;
  if (containerProfile !== profile.transfer.containerProfile) {
    throw new Error(
      `${what}: the profile disagrees with itself — transport says ${containerProfile}, ` +
        `transfer says ${profile.transfer.containerProfile} (one device, one container law).`,
    );
  }
  if (containerProfile !== 'P650' && containerProfile !== 'P490') {
    throw new UnknownContainerProfileError(containerProfile, `${what} container`);
  }
  const blockSeptets = profile.transfer.blockSeptets.v;
  if (blockSeptets === null) {
    throw new Error(
      `${what}: the ${containerProfile} profile does not pin blockSeptets — refusing to guess ` +
        'a block size (the transfer profile is a device fact).',
    );
  }
  const shape = containerBlockShape(containerProfile, blockSeptets);
  const header = profile.transfer.headerPayloadSeptets.v;
  if (containerProfile === 'P650') {
    return Object.freeze({
      profile: 'P650',
      name: 'pack5to4-lsb',
      blockSeptets: shape.blockSeptets,
      payloadBytes: shape.payloadBytes,
      headerPayloadSeptets: header,
      pack: (raw: ContainerImageBytes) => packP650Block(raw, shape.blockSeptets),
      unpack: (septets: ContainerSeptets) => unpackP650Block(septets, shape.blockSeptets),
    });
  }
  return Object.freeze({
    profile: 'P490',
    name: 'pack8to7-msb',
    blockSeptets: shape.blockSeptets,
    payloadBytes: shape.payloadBytes,
    headerPayloadSeptets: header,
    pack: (raw: ContainerImageBytes) => packP490Block(raw, shape.blockSeptets),
    unpack: (septets: ContainerSeptets) => unpackP490Block(septets, shape.blockSeptets),
  });
}

/**
 * VP4-F7: the two self-consistent readings of the captured bypass bytes
 * `00 00 10 03 78`. The shipped code uses the swapped 4-in-5 reading (0.515625);
 * the firmware's running-bit-position loop is consistent with the continuous
 * 8→7 reading (exactly 1.0f). Neither is qualified.
 */
export function vp4ValueCodecReadings(): readonly ValueCodecReading[] {
  return Object.freeze([
    Object.freeze({
      id: 'vp4-f32-5septet-swapped',
      note: 'shipped 4-in-5 LSB reading with the top two septets swapped: 00 00 10 03 78 => 0.515625',
      decode: (captured: ParamValueSeptets) => decodeVp4Float(captured),
    }),
    Object.freeze({
      id: 'vp4-continuous-8to7-msb',
      note: 'continuous MSB-first 8-to-7 reading: 00 00 10 03 78 => exactly 1.0f',
      decode: (captured: ParamValueSeptets) => {
        const raw = new Uint8Array(4);
        let acc = 0;
        let nbits = 0;
        let out = 0;
        for (const septet of captured) {
          acc = (acc << 7) | (septet & 0x7f);
          nbits += 7;
          if (nbits >= 8) {
            nbits -= 8;
            raw[out++] = (acc >>> nbits) & 0xff;
          }
        }
        return new DataView(raw.buffer).getFloat32(0, true);
      },
    }),
  ]);
}

function valueBinding(profile: CodecProfileLike, what: string): ValueCodecBinding {
  const codec = profile.parameterPlane.valueCodec;
  const qualified = codec.state !== 'open';

  const openError = (): never => {
    throw new ValueCodecOpenError(codec.name, `${what} value`);
  };

  const readings = codec.state === 'open' && (codec.name === 'open' || codec.name === '7bit-groups')
    ? vp4ValueCodecReadings()
    : Object.freeze([] as ValueCodecReading[]);

  const base = {
    name: codec.name,
    state: codec.state,
    qualified,
    ...(codec.detail !== undefined ? { detail: codec.detail } : {}),
    readings,
  } as const;

  switch (codec.name) {
    case 'f32-5septet':
      return Object.freeze({
        ...base,
        encodeFloat: (value: number): ParamValueSeptets => encodeF32in5Septets(value),
        decodeFloat: (wire: ParamValueSeptets | ValuePayloadSeptets): number => {
          if (wire instanceof Uint8Array) {
            throw new Error(
              `${what} value: a sliding-window payload is not an f32-in-5-septet value field`,
            );
          }
          return decodeF32in5Septets(wire);
        },
      });
    case 'sliding-8to7':
      return Object.freeze({
        ...base,
        // The float is 4 raw bytes FIRST; the sliding window then takes 4 -> 5
        // septets. (Packing the already-packed 5 wire septets would double-encode.)
        encodeFloat: (value: number): ValuePayloadSeptets =>
          packSliding8to7(float32LeBytes(value)),
        decodeFloat: (wire: ParamValueSeptets | ValuePayloadSeptets): number => {
          if (!(wire instanceof Uint8Array)) {
            throw new Error(
              `${what} value: an f32-in-5-septet field is not a sliding-window value payload`,
            );
          }
          const raw = unpackSliding8to7(wire, 4);
          return new DataView(raw.buffer, raw.byteOffset, 4).getFloat32(0, true);
        },
      });
    case '7bit-groups':
    case 'open':
      return Object.freeze({
        ...base,
        encodeFloat: openError,
        decodeFloat: openError,
      });
    default: {
      const exhaustive: never = codec.name;
      throw new Error(`${what}: unknown value codec ${String(exhaustive)}`);
    }
  }
}

/**
 * Resolve BOTH independent selections from any profile-shaped input. Changing
 * the container profile never changes the value codec, and vice versa.
 */
export function selectCodecs(profile: CodecProfileLike, what = 'selectCodecs'): DeviceCodecSelection {
  return Object.freeze({
    container: containerBinding(profile, what),
    value: valueBinding(profile, what),
  });
}

/** Convenience: the two selections for a registry device (model byte or slug). */
export function deviceCodecSelection(device: number | DeviceSlug): DeviceCodecSelection {
  return selectCodecs(resolveProfile(device), 'deviceCodecSelection');
}

/** Container binding for a registry device (model byte or slug). */
export function containerCodecOf(device: number | DeviceSlug): ContainerCodecBinding {
  return deviceCodecSelection(device).container;
}

/** Value binding for a registry device (model byte or slug). */
export function valueCodecBindingOf(device: number | DeviceSlug): ValueCodecBinding {
  return deviceCodecSelection(device).value;
}

/**
 * Regression guard for C4: every registry device's container profile is the
 * same in `transport` and `transfer`, and the profile→packer mapping is total for
 * the five known devices. (An unknown device never reaches here: the registry
 * throws.)
 */
export function assertCodecProfileConsistency(): void {
  for (const slug of Object.keys(DEVICE_PROFILES) as DeviceSlug[]) {
    const profile = resolveProfile(slug);
    if (profile.transport.containerProfile !== profile.transfer.containerProfile) {
      throw new Error(
        `assertCodecProfileConsistency: ${slug} transport=${profile.transport.containerProfile} ` +
          `transfer=${profile.transfer.containerProfile}`,
      );
    }
    const selection = selectCodecs(profile, `assertCodecProfileConsistency(${slug})`);
    if (selection.container.profile !== profile.transport.containerProfile) {
      throw new Error(`assertCodecProfileConsistency: ${slug} selected the wrong packer`);
    }
  }
}

// Re-export the brand types a consumer of the selector layer needs.
export type {
  ContainerImageBytes,
  ContainerSeptets,
  ParamValueSeptets,
  ValuePayloadSeptets,
} from '../../shared/codecs.js';
