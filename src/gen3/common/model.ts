/**
 * C2 — the ONE model-byte gate for gen-3 frame builders and parsers.
 *
 * The capability registry is the single source of device facts (W-CORE C1):
 * `deviceProfile(modelByte)` returns a frozen profile for `0x10/0x11/0x12/0x14/0x15`
 * and throws `UnsupportedModelError` for anything else — including a byte that
 * merely looks gen-3. Frame builders call this before emitting a byte, so a
 * missing or unknown model can never be papered over by the old
 * `= AXE_FX_III_MODEL_ID` default (audit D2/R11: 65 silent defaults; a frame
 * addressed to the wrong model is silently ignored by the device).
 *
 * This is the ENVELOPE gate: all five registry models share the frame envelope.
 * The narrower gen-3-FAMILY gate used by the read/write codecs is
 * `assertGen3Model` in `./telemetry.ts` (0x10/0x11/0x12/0x14) — that is a
 * capability question, not an envelope question, and deliberately stays
 * narrower. On the func-1 path the PARAMETER-PLANE gate
 * (`assertGen3ParameterPlane`, W-CORE C7/C13) additionally refuses AM4 (`0x15`)
 * and VP4 (`0x14`), whose fn-1 frames are five-field action/length headers rather
 * than sub-op headers.
 */
import { deviceProfile } from '../../core/protocol/registry/index.js';

/**
 * Validate a REQUIRED model byte against the capability registry and return it.
 *
 * Throws for a missing argument (defensive check for untyped/JS callers), a
 * non-integer, or any model the registry does not cover. There is no default
 * and no FM3/III fallback.
 */
export function requireDeviceModel(modelByte: number, what: string): number {
  if (typeof modelByte !== 'number' || !Number.isInteger(modelByte)) {
    throw new Error(
      `${what}: a model byte is REQUIRED (got ${String(modelByte)}) — there is no default ` +
        'device (W-CORE C2/R11). Pass the attached unit\'s model byte explicitly.',
    );
  }
  deviceProfile(modelByte); // throws UnsupportedModelError outside 0x10/0x11/0x12/0x14/0x15
  return modelByte;
}
