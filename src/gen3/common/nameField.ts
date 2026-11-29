/**
 * ONE decoder for the fixed-width gen-3 name fields.
 *
 * The device stores names as 32 bytes of ASCII padded with NULs and/or spaces;
 * the leading NUL-terminated run is the name. The same 8 x 0x20 array backs the
 * `0x2E` status record (`+0x10` preset name, `+0x30` scene names) and the
 * `0x29` / `0x2A` / `0x2C` / `0x2D` name reads, so the trimming rule lives
 * here once instead of in each codec.
 *
 * NOT modelled here: the `<EMPTY>` slot literal (`0x2A`) and its buffer
 * residue, and the width/encoding of any non-ASCII field — see `localReads`.
 *
 * Pure code, browser-safe, transport-independent.
 */

/** Wire width of one gen-3 name field (0x20 bytes). */
export const GEN3_NAME_FIELD_BYTES = 0x20;

/**
 * Decode one fixed-width name at `offset`: bytes up to the first NUL, trailing
 * spaces trimmed. A field that is empty or starts with NUL decodes to `''`.
 */
export function decodeGen3NameField(
  bytes: ArrayLike<number>,
  offset = 0,
  length = GEN3_NAME_FIELD_BYTES,
): string {
  let out = '';
  for (let i = 0; i < length; i++) {
    const byte = bytes[offset + i] ?? 0;
    if (byte === 0) break;
    out += String.fromCharCode(byte);
  }
  return out.trimEnd();
}
