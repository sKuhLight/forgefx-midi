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
 * What stays shared (and is gated separately, by {@link assertTransferPlaneModel}):
 * the envelope, the checksum and the transfer plane — AM4 genuinely shares the
 * `⟨x⟩D/⟨x⟩E/⟨x⟩F` triads and the preset/cab/system function families with the
 * family (G-AM4 §2.1; P-AM4 §3).
 *
 * ## The VP4 caveat, stated rather than hidden
 *
 * VP4's registry plane is already `vp4-length-header`, but the shipped gen-3
 * family read/write codecs still accept `0x14` (its own fn-1 write codec lives
 * in `src/gen3/vp4/setParam.ts`, and the shared read envelope in
 * `src/am4/readFrame.ts`). Tightening VP4 to its own plane is **C13's** scope;
 * doing it here would change existing gen-3-family call sites without a
 * device-specific decision. C7's invariant is narrower and absolute: nothing
 * under `src/gen3/**` may construct or accept the **AM4** plane (DEHARDCODE §8).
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
 * Planes the shared gen-3 fn-1 container may serve today.
 *
 * `gen3-subop` is the container's own plane. `vp4-length-header` is listed
 * because VP4 is still on the gen-3 family read/write path (see the module note);
 * removing it is C13's one-line data change, not a C7 decision.
 */
export const GEN3_FN1_SERVED_PLANES: readonly ParameterPlaneKind[] = Object.freeze([
  GEN3_PARAMETER_PLANE,
  VP4_PARAMETER_PLANE,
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
 * The gen-3 fn-1 gate. Throws {@link PlaneMismatchError} for AM4 (`0x15`) and
 * for any future device with a non-gen-3 parameter plane.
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
