/**
 * C7 — the PARAMETER-PLANE gate.
 *
 * ## The finding this encodes
 *
 * AM4 (model `0x15`) is **not a Gen-3 parameter-plane variant**. Its fn-1 frame
 * has five fixed 14-bit fields, `(pidLow, pidHigh, action, reserved, byteCount)`;
 * `pidLow` **is** the block type, there is no sub-op, and values use the
 * 8->7 sliding-window codec (ARCHITECTURE §4; P-AM4 §4). A bare `0x15` frame
 * handed to the gen-3 func-1 container would be read as
 * `sub=pidLow, eid=pidHigh, pid=action` — a silent, plausible-looking
 * misinterpretation. Before C7 nothing stopped that: the container's model gate
 * is the ENVELOPE gate, and every one of the five devices shares the envelope.
 *
 * ## The three planes, one shared envelope
 *
 * | plane (registry `parameterPlane.kind`) | devices | fn-1 shape |
 * |---|---|---|
 * | `gen3-subop` | FM3 / FM9 / III | 14-bit sub-op + eid + pid + value |
 * | `vp4-length-header` | VP4 | five fields; `len` selects read/write |
 * | `am4-action-header` | AM4 | five fields; `action`; `pidLow` = block type |
 *
 * ONLY `gen3-subop` is served by the fn-1 container below. The container emits
 * `sub + eid + pid + value + tail + len`; that layout interprets a VP4 frame's
 * `eid` as a sub-op and its `len` as part of the value word (and vice versa), so
 * a "served" VP4 model would be a silently misfielded frame — not a read.
 *
 * What stays shared (and is gated separately, by {@link assertTransferPlaneModel}):
 * the envelope, the checksum and the transfer plane — AM4 and VP4 genuinely share
 * the `⟨x⟩D/⟨x⟩E/⟨x⟩F` triad idiom and the preset/cab/system function families
 * with the family (G-AM4 §2.1; P-AM4 §3; P-VP4 §6).
 *
 * ## VP4 is a gen-3 member with its OWN fn-1 plane (C13)
 *
 * VP4's registry plane is `vp4-length-header`. Its five fn-1 fields are
 * `(eid, pid, tc, field3, len)` with no sub-op, and the firmware selects READ vs
 * WRITE on `len` (fw 4.04 `0x8001113c`; `multidevice/vp4/PROTOCOL-DISCOVERY.md`
 * §5). None of the container's ops match that shape, so VP4 is NOT admitted
 * here: reads go through `src/am4/readFrame.ts` (zero-payload only) and
 * `src/gen3/vp4/structureBlob.ts`, writes through `src/gen3/vp4/setParam.ts`,
 * and transfers through the shared transfer plane. Dropping VP4 from the served
 * set does NOT weaken the VP4 read surface — no VP4 read ever used this
 * container (verified in `test/gen3/common/plane-gate.test.ts` case 6).
 *
 * Pure code, browser-safe.
 */
import { deviceProfile } from '../../core/protocol/registry/index.js';
import type { DeviceSlug, ParameterPlaneKind } from '../../core/protocol/registry/index.js';

/** The AM4 fn-1 plane kind (the one this gate refuses outright). */
export const AM4_PARAMETER_PLANE: ParameterPlaneKind = 'am4-action-header';
/** The gen-3 sub-op plane kind (the container's native shape). */
export const GEN3_PARAMETER_PLANE: ParameterPlaneKind = 'gen3-subop';
/** The VP4 length-header plane kind. */
export const VP4_PARAMETER_PLANE: ParameterPlaneKind = 'vp4-length-header';

/**
 * Planes the shared gen-3 fn-1 container may serve.
 *
 * ONLY the container's own plane (`gen3-subop`). VP4 (`vp4-length-header`) was
 * listed here as C13 debt and is now REMOVED: its fn-1 frame has no sub-op and
 * its `len` field selects read/write, so the container's `sub + eid + pid +
 * value + tail + len` layout is a different contract (see the module note). The
 * VP4 read/write surface has its own builders and keeps working.
 */
export const GEN3_FN1_SERVED_PLANES: readonly ParameterPlaneKind[] = Object.freeze([
  GEN3_PARAMETER_PLANE,
]);

/**
 * Raised when an operation is routed through a plane its device does not have —
 * e.g. an AM4 fn-1 frame handed to the gen-3 sub-op container. Carries the
 * registry facts so a caller can present the correct route instead of guessing.
 */
export class PlaneMismatchError extends Error {
  readonly modelByte: number;
  readonly device: DeviceSlug;
  readonly operationPlane: string;
  readonly actual: ParameterPlaneKind;
  readonly expected: readonly ParameterPlaneKind[];

  constructor(operationPlane: string, modelByte: number, device: DeviceSlug, actual: ParameterPlaneKind, expected: readonly ParameterPlaneKind[]) {
    const hex = `0x${(modelByte & 0xff).toString(16).toUpperCase().padStart(2, '0')}`;
    super(
      `${operationPlane}: model ${hex} (${device}) has parameter plane '${actual}', which the ${operationPlane} ` +
        `does not implement (serves: ${expected.join(', ')}). ` +
        (actual === AM4_PARAMETER_PLANE
          ? 'AM4 is its own plane: five fixed fields (pidLow/pidHigh/action/reserved/byteCount), pidLow IS the ' +
            'block type, and there is no sub-op — route it through src/am4/readFrame.ts (W-CORE C7; ' +
            'ARCHITECTURE §4; P-AM4 §4). The shared TRANSFER plane remains available (assertTransferPlaneModel).'
          : actual === VP4_PARAMETER_PLANE
            ? 'VP4 fn-1 is its own length-header plane: five fixed fields (eid/pid/tc/field3/len), no sub-op, ' +
              'and len selects READ vs WRITE (fw 4.04 0x8001113c) — route zero-payload reads through ' +
              'src/am4/readFrame.ts and the eid-206 structure blob, writes through src/gen3/vp4/setParam.ts ' +
              '(W-CORE C13; P-VP4 §5). The shared ENVELOPE and TRANSFER plane remain available.'
            : 'Use the device\'s own plane builder.'),
    );
    this.name = 'PlaneMismatchError';
    this.modelByte = modelByte;
    this.device = device;
    this.operationPlane = operationPlane;
    this.actual = actual;
    this.expected = expected;
  }
}

/** The registry parameter-plane kind for a model byte (throws UnsupportedModelError). */
export function parameterPlaneKindOf(model: number): ParameterPlaneKind {
  return deviceProfile(model).parameterPlane.kind;
}

/** The registry device slug for a model byte (throws UnsupportedModelError). */
export function deviceSlugOf(model: number): DeviceSlug {
  return deviceProfile(model).slug;
}

/** True when the model's own registry plane may use the shared gen-3 fn-1 container. */
export function servesGen3ParameterPlane(model: number): boolean {
  return GEN3_FN1_SERVED_PLANES.includes(parameterPlaneKindOf(model));
}

/**
 * Assert the model is on a plane this operation implements. `expected` defaults
 * to the gen-3 fn-1 served set; pass an explicit list for another plane.
 */
export function assertParameterPlane(
  model: number,
  expected: readonly ParameterPlaneKind[],
  what: string,
): number {
  const profile = deviceProfile(model);
  const actual = profile.parameterPlane.kind;
  if (!expected.includes(actual)) {
    throw new PlaneMismatchError(what, model, profile.slug, actual, expected);
  }
  return model;
}

/**
 * The gen-3 fn-1 gate. Throws {@link PlaneMismatchError} for AM4 (`0x15`), VP4
 * (`0x14`) and any future device with a non-`gen3-subop` parameter plane: the
 * container only implements the sub-op-header layout.
 */
export function assertGen3ParameterPlane(model: number, what: string): number {
  return assertParameterPlane(model, GEN3_FN1_SERVED_PLANES, what);
}

/** True when `model` may use the gen-3 fn-1 container (no throw for unknown bytes? no — throws). */
export function isGen3ParameterPlaneModel(model: number): boolean {
  try {
    return servesGen3ParameterPlane(model);
  } catch {
    return false;
  }
}

/**
 * The TRANSFER-plane gate: every registry device shares the transfer plane
 * (envelope + triad idiom + preset/cab/system families), AM4 included. This
 * exists so the shared transfer path can state that it accepted a device for the
 * right reason instead of relying on a model-agnostic integer check.
 */
export function assertTransferPlaneModel(model: number, what: string): number {
  deviceProfile(model); // throws UnsupportedModelError for a non-registry byte
  return model;
}
