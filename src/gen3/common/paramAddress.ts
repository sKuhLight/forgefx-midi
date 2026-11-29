/**
 * Gen-3 parameter ADDRESS identity — canonical row vs firmware-legacy alias.
 *
 * `(family, paramId)` is the wire address of a gen-3 parameter. On the FM3 and
 * the Axe-Fx III that address is **not unique in the catalog**: the FLANGER
 * family keeps an older symbol next to the current one at the same paramId
 * (FM3 22 groups, III 30 groups — every pair is one `FLANGER_*` current name
 * plus one `OLD_FLANGER_*` / `FLANGER_OLD_*` legacy name). The duplicates are
 * intentional: older presets store under the legacy symbols and both editors'
 * layouts still join the legacy names, so a row must never be deleted.
 *
 * What was missing is the *distinction*. Catalog arrays carry both rows with no
 * flag, so "the param at (FLANGER, 5)" resolved to whichever row a caller
 * happened to enumerate first, and an alias row carries a different label/unit
 * (and, for six crossed pairs, a different historical concept) than its
 * canonical twin. This module makes the distinction explicit and unrecoverable-
 * silent:
 *
 *   - `GEN3_PARAM_ADDRESS_ALIASES` declares every duplicate address by hand.
 *     It is deliberately NOT derived by a name pattern: six pairs cross
 *     concepts (`FLANGER_MANUAL` 5 ↔ `OLD_FLANGER_DELAYTIME`, `_LPF_ORDER` 24 ↔
 *     `_DRY_LPFREQ`, …), so a rule would name the wrong parameter.
 *   - `resolveParamAddress()` is the canonical (paramId → param) lookup. It
 *     returns `{ canonical, aliases }`; an **undeclared** duplicate address
 *     throws instead of picking one. It never guesses.
 *   - `resolveParamByName()` is the reverse (name → param) lookup. A legacy
 *     name still resolves to the right row/address (the write path keeps
 *     working) and reports `role: 'legacy'` plus the canonical row; a name that
 *     exists more than once throws.
 *
 * There is no collision in the shipped catalogs: all 22 FM3 + 30 III groups are
 * legitimate firmware-legacy aliases (verified by
 * `test/gen3/param-address.test.ts`). FM9 and VP4 have no duplicate address.
 * If a future catalog adds a genuine collision (two different parameters at one
 * address) the resolver throws until the address is declared, so an integrity
 * finding cannot be silently absorbed.
 *
 * Pure, browser-safe: no Node imports, no catalog import (callers pass their
 * own device's params array), so the table can be used by the editor layouts,
 * the converter and the JSON catalog without a cycle.
 */

/** Gen-3 devices whose catalogs can carry a duplicate wire address. */
export type ParamAddressDevice = 'fm3' | 'fm9' | 'axe-fx-iii' | 'vp4';

/** Minimal catalog-row shape this module reasons about. */
export interface ParamAddressRow {
  readonly family: string;
  readonly paramId: number;
  readonly name: string;
}

/**
 * Why a duplicate `(family, paramId)` group is an alias rather than a
 * collision. `firmware-legacy-symbol` = the same wire parameter under its
 * pre-rename symbol (the current symbol writes the same address).
 */
export type ParamAddressAliasBasis = 'firmware-legacy-symbol';

/** One declared duplicate address: exactly one canonical row + its legacy names. */
export interface ParamAddressAlias {
  readonly device: 'fm3' | 'axe-fx-iii';
  readonly family: string;
  readonly paramId: number;
  /** The current symbol; the only name an address-first consumer should show. */
  readonly canonical: string;
  /** Older symbol(s) at the same address — kept for legacy presets + editor joins. */
  readonly legacy: readonly string[];
  readonly basis: ParamAddressAliasBasis;
  /** Where the alias status is evidenced (catalog header / editor layout join). */
  readonly evidence: string;
}

const FM3_EVIDENCE =
  'src/gen3/fm3/params.ts — FLANGER keeps OLD_FLANGER_* (older symbol) next to FLANGER_* at ' +
  'the same paramId; FM3-Edit layouts still join the OLD_* names (src/gen3/fm3/layouts.generated.ts FLANGER).';

const AXE3_EVIDENCE =
  'src/gen3/axe-fx-iii/params.ts header ("Firmware-legacy overlays") — FLANGER_OLD_* rows are ' +
  'older preset symbols at the canonical paramId; Axe-Edit III layouts join the FLANGER_OLD_* ' +
  'names (src/gen3/axe-fx-iii/layouts.generated.ts FLANGER).';

/**
 * Every duplicate `(family, paramId)` address in the shipped gen-3 catalogs.
 * Hand-maintained and size-pinned by the integrity test: FM3 22 + III 30 = 52.
 *
 * Do NOT derive this from a name pattern — six of the 30 III pairs (and the
 * FM3's pids 5/6/19/21) cross concepts, so `FLANGER_OLD_<X>` is not always the
 * legacy spelling of `FLANGER_<X>`.
 */
export const GEN3_PARAM_ADDRESS_ALIASES: readonly ParamAddressAlias[] = Object.freeze([
  // ── FM3: 22 groups (FLANGER 1-14, 16-23) ──────────────────────────────────
  { device: 'fm3', family: 'FLANGER', paramId: 1, canonical: 'FLANGER_RATE', legacy: ['OLD_FLANGER_RATE'], basis: 'firmware-legacy-symbol', evidence: FM3_EVIDENCE },
  { device: 'fm3', family: 'FLANGER', paramId: 2, canonical: 'FLANGER_TEMPO', legacy: ['OLD_FLANGER_TEMPO'], basis: 'firmware-legacy-symbol', evidence: FM3_EVIDENCE },
  { device: 'fm3', family: 'FLANGER', paramId: 3, canonical: 'FLANGER_DEPTH', legacy: ['OLD_FLANGER_DEPTH'], basis: 'firmware-legacy-symbol', evidence: FM3_EVIDENCE },
  { device: 'fm3', family: 'FLANGER', paramId: 4, canonical: 'FLANGER_FEEDBACK', legacy: ['OLD_FLANGER_FEEDBACK'], basis: 'firmware-legacy-symbol', evidence: FM3_EVIDENCE },
  { device: 'fm3', family: 'FLANGER', paramId: 5, canonical: 'FLANGER_MANUAL', legacy: ['OLD_FLANGER_DELAYTIME'], basis: 'firmware-legacy-symbol', evidence: FM3_EVIDENCE },
  { device: 'fm3', family: 'FLANGER', paramId: 6, canonical: 'FLANGER_DRYDELAY', legacy: ['OLD_FLANGER_MANUAL'], basis: 'firmware-legacy-symbol', evidence: FM3_EVIDENCE },
  { device: 'fm3', family: 'FLANGER', paramId: 7, canonical: 'FLANGER_LFOPHASE', legacy: ['OLD_FLANGER_LFOPHASE'], basis: 'firmware-legacy-symbol', evidence: FM3_EVIDENCE },
  { device: 'fm3', family: 'FLANGER', paramId: 8, canonical: 'FLANGER_LFOTYPE', legacy: ['OLD_FLANGER_LFOTYPE'], basis: 'firmware-legacy-symbol', evidence: FM3_EVIDENCE },
  { device: 'fm3', family: 'FLANGER', paramId: 9, canonical: 'FLANGER_LFOFILTER', legacy: ['OLD_FLANGER_LFOFILTER'], basis: 'firmware-legacy-symbol', evidence: FM3_EVIDENCE },
  { device: 'fm3', family: 'FLANGER', paramId: 10, canonical: 'FLANGER_AUTO', legacy: ['OLD_FLANGER_AUTO'], basis: 'firmware-legacy-symbol', evidence: FM3_EVIDENCE },
  { device: 'fm3', family: 'FLANGER', paramId: 11, canonical: 'FLANGER_MIX', legacy: ['OLD_FLANGER_MIX'], basis: 'firmware-legacy-symbol', evidence: FM3_EVIDENCE },
  { device: 'fm3', family: 'FLANGER', paramId: 12, canonical: 'FLANGER_LEVEL', legacy: ['OLD_FLANGER_LEVEL'], basis: 'firmware-legacy-symbol', evidence: FM3_EVIDENCE },
  { device: 'fm3', family: 'FLANGER', paramId: 13, canonical: 'FLANGER_PAN', legacy: ['OLD_FLANGER_PAN'], basis: 'firmware-legacy-symbol', evidence: FM3_EVIDENCE },
  { device: 'fm3', family: 'FLANGER', paramId: 14, canonical: 'FLANGER_BYPASSMODE', legacy: ['OLD_FLANGER_BYPASSMODE'], basis: 'firmware-legacy-symbol', evidence: FM3_EVIDENCE },
  { device: 'fm3', family: 'FLANGER', paramId: 16, canonical: 'FLANGER_BYPASS', legacy: ['OLD_FLANGER_BYPASS'], basis: 'firmware-legacy-symbol', evidence: FM3_EVIDENCE },
  { device: 'fm3', family: 'FLANGER', paramId: 17, canonical: 'FLANGER_PHASEREV', legacy: ['OLD_FLANGER_PHASEREV'], basis: 'firmware-legacy-symbol', evidence: FM3_EVIDENCE },
  { device: 'fm3', family: 'FLANGER', paramId: 18, canonical: 'FLANGER_THRUZERO', legacy: ['OLD_FLANGER_THRUZERO'], basis: 'firmware-legacy-symbol', evidence: FM3_EVIDENCE },
  { device: 'fm3', family: 'FLANGER', paramId: 19, canonical: 'FLANGER_LPFREQ', legacy: ['OLD_FLANGER_HICUT'], basis: 'firmware-legacy-symbol', evidence: FM3_EVIDENCE },
  { device: 'fm3', family: 'FLANGER', paramId: 20, canonical: 'FLANGER_DRIVE', legacy: ['OLD_FLANGER_DRIVE'], basis: 'firmware-legacy-symbol', evidence: FM3_EVIDENCE },
  { device: 'fm3', family: 'FLANGER', paramId: 21, canonical: 'FLANGER_HPFREQ', legacy: ['OLD_FLANGER_LOWCUT'], basis: 'firmware-legacy-symbol', evidence: FM3_EVIDENCE },
  { device: 'fm3', family: 'FLANGER', paramId: 22, canonical: 'FLANGER_SPREAD', legacy: ['OLD_FLANGER_SPREAD'], basis: 'firmware-legacy-symbol', evidence: FM3_EVIDENCE },
  { device: 'fm3', family: 'FLANGER', paramId: 23, canonical: 'FLANGER_LFORESET', legacy: ['OLD_FLANGER_LFORESET'], basis: 'firmware-legacy-symbol', evidence: FM3_EVIDENCE },
  // ── Axe-Fx III: 30 groups (FLANGER 0-29) ──────────────────────────────────
  { device: 'axe-fx-iii', family: 'FLANGER', paramId: 0, canonical: 'FLANGER_TYPE', legacy: ['FLANGER_OLD_TYPE'], basis: 'firmware-legacy-symbol', evidence: AXE3_EVIDENCE },
  { device: 'axe-fx-iii', family: 'FLANGER', paramId: 1, canonical: 'FLANGER_RATE', legacy: ['FLANGER_OLD_RATE'], basis: 'firmware-legacy-symbol', evidence: AXE3_EVIDENCE },
  { device: 'axe-fx-iii', family: 'FLANGER', paramId: 2, canonical: 'FLANGER_TEMPO', legacy: ['FLANGER_OLD_TEMPO'], basis: 'firmware-legacy-symbol', evidence: AXE3_EVIDENCE },
  { device: 'axe-fx-iii', family: 'FLANGER', paramId: 3, canonical: 'FLANGER_DEPTH', legacy: ['FLANGER_OLD_DEPTH'], basis: 'firmware-legacy-symbol', evidence: AXE3_EVIDENCE },
  { device: 'axe-fx-iii', family: 'FLANGER', paramId: 4, canonical: 'FLANGER_FEEDBACK', legacy: ['FLANGER_OLD_FEEDBACK'], basis: 'firmware-legacy-symbol', evidence: AXE3_EVIDENCE },
  { device: 'axe-fx-iii', family: 'FLANGER', paramId: 5, canonical: 'FLANGER_MANUAL', legacy: ['FLANGER_OLD_DELAYTIME'], basis: 'firmware-legacy-symbol', evidence: AXE3_EVIDENCE },
  { device: 'axe-fx-iii', family: 'FLANGER', paramId: 6, canonical: 'FLANGER_DRYDELAY', legacy: ['FLANGER_OLD_MANUAL'], basis: 'firmware-legacy-symbol', evidence: AXE3_EVIDENCE },
  { device: 'axe-fx-iii', family: 'FLANGER', paramId: 7, canonical: 'FLANGER_LFOPHASE', legacy: ['FLANGER_OLD_LFOPHASE'], basis: 'firmware-legacy-symbol', evidence: AXE3_EVIDENCE },
  { device: 'axe-fx-iii', family: 'FLANGER', paramId: 8, canonical: 'FLANGER_LFOTYPE', legacy: ['FLANGER_OLD_LFOTYPE'], basis: 'firmware-legacy-symbol', evidence: AXE3_EVIDENCE },
  { device: 'axe-fx-iii', family: 'FLANGER', paramId: 9, canonical: 'FLANGER_LFOFILTER', legacy: ['FLANGER_OLD_LFOFILTER'], basis: 'firmware-legacy-symbol', evidence: AXE3_EVIDENCE },
  { device: 'axe-fx-iii', family: 'FLANGER', paramId: 10, canonical: 'FLANGER_AUTO', legacy: ['FLANGER_OLD_AUTO'], basis: 'firmware-legacy-symbol', evidence: AXE3_EVIDENCE },
  { device: 'axe-fx-iii', family: 'FLANGER', paramId: 11, canonical: 'FLANGER_MIX', legacy: ['FLANGER_OLD_MIX'], basis: 'firmware-legacy-symbol', evidence: AXE3_EVIDENCE },
  { device: 'axe-fx-iii', family: 'FLANGER', paramId: 12, canonical: 'FLANGER_LEVEL', legacy: ['FLANGER_OLD_LEVEL'], basis: 'firmware-legacy-symbol', evidence: AXE3_EVIDENCE },
  { device: 'axe-fx-iii', family: 'FLANGER', paramId: 13, canonical: 'FLANGER_PAN', legacy: ['FLANGER_OLD_PAN'], basis: 'firmware-legacy-symbol', evidence: AXE3_EVIDENCE },
  { device: 'axe-fx-iii', family: 'FLANGER', paramId: 14, canonical: 'FLANGER_BYPASSMODE', legacy: ['FLANGER_OLD_BYPASSMODE'], basis: 'firmware-legacy-symbol', evidence: AXE3_EVIDENCE },
  { device: 'axe-fx-iii', family: 'FLANGER', paramId: 15, canonical: 'FLANGER_GLOBALMIX', legacy: ['FLANGER_OLD_GLOBALMIX'], basis: 'firmware-legacy-symbol', evidence: AXE3_EVIDENCE },
  { device: 'axe-fx-iii', family: 'FLANGER', paramId: 16, canonical: 'FLANGER_BYPASS', legacy: ['FLANGER_OLD_BYPASS'], basis: 'firmware-legacy-symbol', evidence: AXE3_EVIDENCE },
  { device: 'axe-fx-iii', family: 'FLANGER', paramId: 17, canonical: 'FLANGER_PHASEREV', legacy: ['FLANGER_OLD_PHASEREV'], basis: 'firmware-legacy-symbol', evidence: AXE3_EVIDENCE },
  { device: 'axe-fx-iii', family: 'FLANGER', paramId: 18, canonical: 'FLANGER_THRUZERO', legacy: ['FLANGER_OLD_THRUZERO'], basis: 'firmware-legacy-symbol', evidence: AXE3_EVIDENCE },
  { device: 'axe-fx-iii', family: 'FLANGER', paramId: 19, canonical: 'FLANGER_LPFREQ', legacy: ['FLANGER_OLD_LPFREQ'], basis: 'firmware-legacy-symbol', evidence: AXE3_EVIDENCE },
  { device: 'axe-fx-iii', family: 'FLANGER', paramId: 20, canonical: 'FLANGER_DRIVE', legacy: ['FLANGER_OLD_DRIVE'], basis: 'firmware-legacy-symbol', evidence: AXE3_EVIDENCE },
  { device: 'axe-fx-iii', family: 'FLANGER', paramId: 21, canonical: 'FLANGER_HPFREQ', legacy: ['FLANGER_OLD_HPFREQ'], basis: 'firmware-legacy-symbol', evidence: AXE3_EVIDENCE },
  { device: 'axe-fx-iii', family: 'FLANGER', paramId: 22, canonical: 'FLANGER_SPREAD', legacy: ['FLANGER_OLD_SPREAD'], basis: 'firmware-legacy-symbol', evidence: AXE3_EVIDENCE },
  { device: 'axe-fx-iii', family: 'FLANGER', paramId: 23, canonical: 'FLANGER_LFORESET', legacy: ['FLANGER_OLD_LFORESET'], basis: 'firmware-legacy-symbol', evidence: AXE3_EVIDENCE },
  { device: 'axe-fx-iii', family: 'FLANGER', paramId: 24, canonical: 'FLANGER_LPF_ORDER', legacy: ['FLANGER_OLD_DRY_LPFREQ'], basis: 'firmware-legacy-symbol', evidence: AXE3_EVIDENCE },
  { device: 'axe-fx-iii', family: 'FLANGER', paramId: 25, canonical: 'FLANGER_HPF_ORDER', legacy: ['FLANGER_OLD_DRY_HPFREQ'], basis: 'firmware-legacy-symbol', evidence: AXE3_EVIDENCE },
  { device: 'axe-fx-iii', family: 'FLANGER', paramId: 26, canonical: 'FLANGER_FOCUS', legacy: ['FLANGER_OLD_LPF_ORDER'], basis: 'firmware-legacy-symbol', evidence: AXE3_EVIDENCE },
  { device: 'axe-fx-iii', family: 'FLANGER', paramId: 27, canonical: 'FLANGER_VCO_CURVE', legacy: ['FLANGER_OLD_HPF_ORDER'], basis: 'firmware-legacy-symbol', evidence: AXE3_EVIDENCE },
  { device: 'axe-fx-iii', family: 'FLANGER', paramId: 28, canonical: 'FLANGER_TMIN', legacy: ['FLANGER_OLD_DRY_LPF_ORDER'], basis: 'firmware-legacy-symbol', evidence: AXE3_EVIDENCE },
  { device: 'axe-fx-iii', family: 'FLANGER', paramId: 29, canonical: 'FLANGER_TMAX', legacy: ['FLANGER_OLD_DRY_HPF_ORDER'], basis: 'firmware-legacy-symbol', evidence: AXE3_EVIDENCE },
]);

/** The FM3 slice of the declared alias table (22 rows). */
export const FM3_PARAM_ADDRESS_ALIASES: readonly ParamAddressAlias[] = Object.freeze(
  GEN3_PARAM_ADDRESS_ALIASES.filter((a) => a.device === 'fm3'),
);

/** The Axe-Fx III slice of the declared alias table (30 rows). */
export const AXE3_PARAM_ADDRESS_ALIASES: readonly ParamAddressAlias[] = Object.freeze(
  GEN3_PARAM_ADDRESS_ALIASES.filter((a) => a.device === 'axe-fx-iii'),
);

const ALIAS_BY_DEVICE: Readonly<Record<ParamAddressDevice, readonly ParamAddressAlias[]>> = Object.freeze({
  fm3: FM3_PARAM_ADDRESS_ALIASES,
  fm9: Object.freeze([]),
  'axe-fx-iii': AXE3_PARAM_ADDRESS_ALIASES,
  vp4: Object.freeze([]),
});

/** Declared alias rows for a device (empty on FM9/VP4 — they have no duplicate address). */
export function paramAddressAliasRows(device: ParamAddressDevice): readonly ParamAddressAlias[] {
  return ALIAS_BY_DEVICE[device];
}

// ── integrity errors ─────────────────────────────────────────────────────

/** Base error for an address-identity invariant violation. */
export class ParamAddressIntegrityError extends Error {
  readonly device: ParamAddressDevice;
  readonly family: string;
  readonly paramId: number;

  constructor(
    message: string,
    device: ParamAddressDevice,
    family: string,
    paramId: number,
  ) {
    super(message);
    this.name = this.constructor.name;
    this.device = device;
    this.family = family;
    this.paramId = paramId;
  }
}

/**
 * Two or more catalog rows share `(family, paramId)` and **no alias row
 * declares the address** — a collision, not a known legacy spelling. The
 * resolver refuses to pick one: callers get this error with the address and
 * the competing symbols printed.
 */
export class UndeclaredParamAddressDuplicateError extends ParamAddressIntegrityError {
  readonly names: readonly string[];
  constructor(device: ParamAddressDevice, family: string, paramId: number, names: readonly string[]) {
    super(
      `${device} ${family} paramId ${paramId}: undeclared duplicate address — ` +
        `rows ${names.join(' / ')} share it and GEN3_PARAM_ADDRESS_ALIASES does not declare ` +
        'a canonical row for it. Refusing to pick one silently; classify it (alias vs ' +
        'collision) before resolving.',
      device,
      family,
      paramId,
    );
    this.names = Object.freeze([...names]);
  }
}

/**
 * The declared alias row does not match the catalog: the canonical or a legacy
 * name is missing, or the address carries a row the declaration does not
 * mention. A stale declaration is a real integrity defect — fail loudly.
 */
export class ParamAddressAliasDeclarationError extends ParamAddressIntegrityError {
  constructor(message: string, device: ParamAddressDevice, family: string, paramId: number) {
    super(`${device} ${family} paramId ${paramId}: ${message}`, device, family, paramId);
  }
}

// ── resolution ──────────────────────────────────────────────────────────

/** Canonical row + every declared legacy row at one wire address. */
export interface ParamAddressResolution<T extends ParamAddressRow> {
  /** The address's current symbol — the only row an address-first consumer should show. */
  readonly canonical: T;
  /** Declared legacy rows at the same address (input order). Empty for a unique address. */
  readonly aliases: readonly T[];
}

/** Which spelling a name is: the address's canonical symbol or a declared legacy alias. */
export type ParamNameRole = 'canonical' | 'legacy';

/** Reverse resolution: the row asked for, its role, and the address's canonical row. */
export interface ParamNameResolution<T extends ParamAddressRow> {
  readonly param: T;
  readonly role: ParamNameRole;
  readonly canonical: T;
}

const DECLARATION_INDEX = (() => {
  const map = new Map<string, ParamAddressAlias[]>();
  for (const a of GEN3_PARAM_ADDRESS_ALIASES) {
    const key = `${a.device}|${a.family}|${a.paramId}`;
    const list = map.get(key);
    if (list === undefined) map.set(key, [a]);
    else list.push(a);
  }
  return map;
})();

function declarationFor(
  device: ParamAddressDevice,
  family: string,
  paramId: number,
): ParamAddressAlias | undefined {
  const hits = DECLARATION_INDEX.get(`${device}|${family}|${paramId}`);
  if (hits === undefined) return undefined;
  if (hits.length > 1) {
    throw new ParamAddressAliasDeclarationError(
      `${hits.length} alias rows declare this address — exactly one is allowed`,
      device,
      family,
      paramId,
    );
  }
  return hits[0];
}

function rowsAt<T extends ParamAddressRow>(
  params: readonly T[],
  family: string,
  paramId: number,
): T[] {
  const out: T[] = [];
  for (const p of params) if (p.family === family && p.paramId === paramId) out.push(p);
  return out;
}

/**
 * Canonical (paramId → param) lookup for one device's catalog.
 *
 * - A unique address returns `{ canonical, aliases: [] }`.
 * - A declared legacy address returns the canonical row plus its alias rows, in
 *   declaration order — deterministic, independent of catalog row order.
 * - An **undeclared** duplicate throws `UndeclaredParamAddressDuplicateError`
 *   (never a silent first-match), and a declaration that no longer matches the
 *   catalog throws `ParamAddressAliasDeclarationError`.
 * - `undefined` only when no row exists at the address.
 */
export function resolveParamAddress<T extends ParamAddressRow>(
  device: ParamAddressDevice,
  params: readonly T[],
  family: string,
  paramId: number,
): ParamAddressResolution<T> | undefined {
  const rows = rowsAt(params, family, paramId);
  if (rows.length === 0) return undefined;
  const decl = declarationFor(device, family, paramId);

  if (rows.length === 1) {
    if (decl !== undefined) {
      const only = rows[0]!;
      if (decl.canonical !== only.name) {
        throw new ParamAddressAliasDeclarationError(
          `declared canonical "${decl.canonical}" is missing; only "${only.name}" exists ` +
            `(declared legacy: ${decl.legacy.join(', ') || 'none'})`,
          device,
          family,
          paramId,
        );
      }
      if (decl.legacy.length > 0) {
        throw new ParamAddressAliasDeclarationError(
          `declared legacy row(s) ${decl.legacy.join(', ')} missing — only "${only.name}" ` +
            'exists at this address',
          device,
          family,
          paramId,
        );
      }
    }
    return { canonical: rows[0]!, aliases: [] };
  }

  const names = rows.map((r) => r.name);
  if (decl === undefined) {
    throw new UndeclaredParamAddressDuplicateError(device, family, paramId, names);
  }

  const canonical = rows.find((r) => r.name === decl.canonical);
  if (canonical === undefined) {
    throw new ParamAddressAliasDeclarationError(
      `declared canonical "${decl.canonical}" is not a row at this address (found: ${names.join(' / ')})`,
      device,
      family,
      paramId,
    );
  }

  const aliases: T[] = [];
  for (const legacyName of decl.legacy) {
    const hit = rows.find((r) => r.name === legacyName);
    if (hit === undefined) {
      throw new ParamAddressAliasDeclarationError(
        `declared legacy "${legacyName}" is not a row at this address (found: ${names.join(' / ')})`,
        device,
        family,
        paramId,
      );
    }
    aliases.push(hit);
  }

  if (rows.length !== 1 + decl.legacy.length) {
    const declared = new Set<string>([decl.canonical, ...decl.legacy]);
    const extra = names.filter((n) => !declared.has(n));
    throw new ParamAddressAliasDeclarationError(
      `address carries undeclared row(s) ${extra.join(' / ')} — every duplicate must be classified`,
      device,
      family,
      paramId,
    );
  }

  return { canonical, aliases };
}

/**
 * Reverse (name → param) lookup for one device's catalog. The legacy spelling
 * resolves to the **right** row/paramId; `role` says which spelling it is and
 * `canonical` exposes the address's current symbol. Throws
 * `ParamAddressAliasDeclarationError` if a symbol exists more than once (that
 * would break the composite-key contract `(family, name)`).
 *
 * `nameOf` lets a caller resolve a *derived* key (the dispatcher asks for the
 * family-stripped lower-case key, e.g. `drive` for `FLANGER_DRIVE`); it defaults
 * to the catalog symbol. The role is then reported for that key, so an alias
 * row is still distinguishable from the canonical row.
 */
export function resolveParamByName<T extends ParamAddressRow>(
  device: ParamAddressDevice,
  params: readonly T[],
  family: string,
  name: string,
  nameOf: (param: T) => string = (param) => param.name,
): ParamNameResolution<T> | undefined {
  const hits: T[] = [];
  for (const p of params) if (p.family === family && nameOf(p) === name) hits.push(p);
  if (hits.length === 0) return undefined;
  if (hits.length > 1) {
    throw new ParamAddressAliasDeclarationError(
      `symbol "${name}" appears ${hits.length} times in this family — (family, name) must be unique`,
      device,
      family,
      hits[0]!.paramId,
    );
  }
  const param = hits[0]!;
  const address = resolveParamAddress(device, params, family, param.paramId);
  // address is defined: `param` is one of the rows.
  const canonical = address!.canonical;
  return {
    param,
    role: nameOf(canonical) === name ? 'canonical' : 'legacy',
    canonical,
  };
}

/**
 * The declared role of a symbol, without resolving a catalog row. `undefined`
 * for an unknown name. Useful to a consumer that only has the alias table.
 */
export function paramAddressRole(
  device: ParamAddressDevice,
  family: string,
  name: string,
): ParamNameRole | undefined {
  for (const a of ALIAS_BY_DEVICE[device]) {
    if (a.family !== family) continue;
    if (a.canonical === name) return 'canonical';
    if (a.legacy.includes(name)) return 'legacy';
  }
  return undefined;
}

/**
 * Integrity check of the declaration table against one device's catalog:
 * returns the duplicate addresses that have no declaration and the declarations
 * that do not match. Empty arrays mean the table is complete and exact.
 * (`test/gen3/param-address.test.ts` asserts emptiness.)
 */
export function auditParamAddresses<T extends ParamAddressRow>(
  device: ParamAddressDevice,
  params: readonly T[],
): {
  readonly undeclared: readonly { family: string; paramId: number; names: readonly string[] }[];
  readonly mismatched: readonly { family: string; paramId: number; reason: string }[];
} {
  const byAddress = new Map<string, { family: string; paramId: number; names: string[] }>();
  for (const p of params) {
    const key = `${p.family}|${p.paramId}`;
    const hit = byAddress.get(key);
    if (hit === undefined) byAddress.set(key, { family: p.family, paramId: p.paramId, names: [p.name] });
    else hit.names.push(p.name);
  }

  const undeclared: { family: string; paramId: number; names: readonly string[] }[] = [];
  for (const { family, paramId, names } of byAddress.values()) {
    if (names.length > 1 && declarationFor(device, family, paramId) === undefined) {
      undeclared.push({ family, paramId, names });
    }
  }

  const mismatched: { family: string; paramId: number; reason: string }[] = [];
  for (const decl of ALIAS_BY_DEVICE[device]) {
    try {
      const rows = rowsAt(params, decl.family, decl.paramId);
      if (rows.length === 0) {
        mismatched.push({ family: decl.family, paramId: decl.paramId, reason: 'no row at the address' });
      } else if (rows.length === 1) {
        mismatched.push({
          family: decl.family,
          paramId: decl.paramId,
          reason: `only "${rows[0]!.name}" exists — declared legacy ${decl.legacy.join(', ')} missing`,
        });
      } else {
        resolveParamAddress(device, params, decl.family, decl.paramId);
        const names = new Set(rows.map((r) => r.name));
        if (!names.has(decl.canonical)) {
          mismatched.push({ family: decl.family, paramId: decl.paramId, reason: `canonical "${decl.canonical}" missing` });
        }
      }
    } catch (err) {
      mismatched.push({
        family: decl.family,
        paramId: decl.paramId,
        reason: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return { undeclared, mismatched };
}
