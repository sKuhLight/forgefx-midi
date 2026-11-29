/**
 * Gen-3 parameter ADDRESS integrity — duplicate-address guard.
 *
 * FM3 22 + Axe-Fx III 30 `(family, paramId)` groups carry two catalog rows
 * (the current `FLANGER_*` symbol and a firmware-legacy `OLD_FLANGER_*` /
 * `FLANGER_OLD_*` symbol at the same address). Both rows must stay — older
 * presets and both editors' layouts use the legacy names — but the canonical
 * lookup (paramId → param) and reverse lookup (name → paramId) must never
 * resolve the wrong one silently.
 *
 * This suite pins:
 *   1. the declared alias table (52 rows, 22/30 split, one canonical per group);
 *   2. that it is COMPLETE against the catalogs — no undeclared duplicate and no
 *      stale declaration on any gen-3 device (FM9/VP4 have zero duplicates);
 *   3. deterministic canonical resolution (independent of catalog row order);
 *   4. reverse resolution of a legacy name to the RIGHT paramId, with role;
 *   5. that the guard refuses an undeclared duplicate / stale declaration
 *      (a synthetic conflict must throw, never pick one);
 *   6. that the dispatcher name→param path runs through the guard;
 *   7. broader catalogue integrity: canonical identity, III/family triplication,
 *      firmware gates, device-true enum ordinals, established defaults,
 *      availability/visibility — read-only assertions, no catalog rewrite.
 */
import {
  AXE3_PARAM_ADDRESS_ALIASES,
  FM3_PARAM_ADDRESS_ALIASES,
  GEN3_PARAM_ADDRESS_ALIASES,
  ParamAddressAliasDeclarationError,
  UndeclaredParamAddressDuplicateError,
  auditParamAddresses,
  paramAddressAliasRows,
  paramAddressRole,
  resolveParamAddress,
  resolveParamByName,
} from '../../src/gen3/common/paramAddress.js';
import {
  AXE_FX_III_BLOCKS,
  AXE3_EDITOR_SUPPLEMENTARY,
  AXE3_ENUM_OVERRIDES,
  AXE3_LAYOUTS,
  AXE3_RANGES,
  PARAM_BY_KEY,
  PARAMS as AXE3_PARAMS,
  PARAMS_BY_FAMILY,
} from '../../src/gen3/axe-fx-iii/index.js';
import {
  FM3_PARAMS,
  FM3_PARAMS_BY_FAMILY,
  FM3_ENUM_OVERRIDES,
  FM3_LAYOUTS,
} from '../../src/gen3/fm3/index.js';
import {
  FM9_EDITOR_TIER_B_JOINS,
  FM9_PARAMS,
} from '../../src/gen3/fm9/index.js';
import { VP4_EDITOR_SUPPLEMENTARY, VP4_PARAMS } from '../../src/gen3/vp4/index.js';
import { AM4_EDITOR_SUPPLEMENTARY } from '../../src/am4/index.js';
import { createModernCatalog } from '../../src/devices/gen3/catalog.js';
import { DispatchError } from '../../src/core/protocol-generic/types.js';

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(`[gen3/param-address] ${msg}`);
}

function eq<T>(actual: T, expected: T, msg: string): void {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) throw new Error(`[gen3/param-address] ${msg}: got ${a}, want ${b}`);
}

function throws(fn: () => void, ctor: new (...args: never[]) => Error, msg: string): Error {
  try {
    fn();
  } catch (err) {
    assert(err instanceof ctor, `${msg}: expected ${ctor.name}, got ${(err as Error).name}: ${(err as Error).message}`);
    return err as Error;
  }
  throw new Error(`[gen3/param-address] ${msg}: did not throw`);
}

/** Duplicate `(family, paramId)` groups of a catalog, as a sorted key list. */
function duplicateGroups(params: readonly { family: string; paramId: number }[]): string[] {
  const byAddress = new Map<string, number>();
  for (const p of params) {
    const key = `${p.family}|${p.paramId}`;
    byAddress.set(key, (byAddress.get(key) ?? 0) + 1);
  }
  return [...byAddress.entries()].filter(([, n]) => n > 1).map(([k]) => k).sort();
}

const DEVICE_CATALOGS = [
  ['fm3', FM3_PARAMS, FM3_PARAM_ADDRESS_ALIASES, 22],
  ['axe-fx-iii', AXE3_PARAMS, AXE3_PARAM_ADDRESS_ALIASES, 30],
] as const;

const cases: Array<() => void> = [];

// ── 1. The declaration table itself ──────────────────────────────────────────

cases.push(() => {
  eq(GEN3_PARAM_ADDRESS_ALIASES.length, 52, 'declared alias rows (FM3 22 + III 30)');
  eq(FM3_PARAM_ADDRESS_ALIASES.length, 22, 'FM3 alias rows');
  eq(AXE3_PARAM_ADDRESS_ALIASES.length, 30, 'III alias rows');
  eq(paramAddressAliasRows('fm9').length, 0, 'FM9 alias rows');
  eq(paramAddressAliasRows('vp4').length, 0, 'VP4 alias rows');

  const keys = new Set<string>();
  for (const a of GEN3_PARAM_ADDRESS_ALIASES) {
    assert(a.family === 'FLANGER', `${a.device} ${a.family}: only FLANGER groups are declared`);
    eq(a.basis, 'firmware-legacy-symbol', `${a.device} ${a.canonical} basis`);
    assert(a.canonical.length > 0 && a.canonical !== a.legacy.join(','), `${a.device} ${a.paramId}: canonical/legacy`);
    assert(a.legacy.length === 1, `${a.device} ${a.family} ${a.paramId}: one legacy row per group`);
    assert(a.evidence.length > 40, `${a.device} ${a.family} ${a.paramId}: evidence missing`);
    assert(!a.legacy.includes(a.canonical), `${a.device} ${a.family} ${a.paramId}: canonical listed as legacy`);
    assert(a.canonical.includes('OLD_') === false, `${a.device} ${a.family} ${a.paramId}: canonical looks legacy`);
    assert(a.legacy[0]!.includes('OLD_'), `${a.device} ${a.family} ${a.paramId}: legacy is not an OLD_ symbol`);
    const key = `${a.device}|${a.family}|${a.paramId}`;
    assert(!keys.has(key), `${a.device} ${a.family} ${a.paramId}: declared twice`);
    keys.add(key);
  }
  eq(keys.size, 52, 'declared address keys');
});

// ── 2. Completeness against the catalogs (no undeclared duplicate) ───────────

cases.push(() => {
  for (const [device, params, declared, expectedGroups] of DEVICE_CATALOGS) {
    eq(duplicateGroups(params).length, expectedGroups, `${device}: duplicate address groups`);
    const audit = auditParamAddresses(device, params);
    eq(audit.undeclared, [], `${device}: undeclared duplicate addresses`);
    eq(audit.mismatched, [], `${device}: stale alias declarations`);
    const declaredKeys = declared.map((a) => `${a.family}|${a.paramId}`).sort();
    eq(declaredKeys, duplicateGroups(params), `${device}: declarations cover exactly the duplicate groups`);
  }
  // FM9 and VP4 have no duplicate address at all — the guard is a no-op there.
  eq(duplicateGroups(FM9_PARAMS), [], 'FM9 duplicate address groups');
  eq(duplicateGroups(VP4_PARAMS), [], 'VP4 duplicate address groups');
  eq(auditParamAddresses('fm9', FM9_PARAMS), { undeclared: [], mismatched: [] }, 'FM9 audit');
  eq(auditParamAddresses('vp4', VP4_PARAMS), { undeclared: [], mismatched: [] }, 'VP4 audit');
});

// ── 3. Canonical resolution is deterministic and order-independent ───────────

cases.push(() => {
  for (const [device, params, declared] of DEVICE_CATALOGS) {
    const reversed = [...params].reverse();
    for (const a of declared) {
      const res = resolveParamAddress(device, params, a.family, a.paramId);
      assert(res !== undefined, `${device} ${a.canonical}: no resolution`);
      eq(res!.canonical.name, a.canonical, `${device} ${a.paramId}: canonical`);
      eq(res!.aliases.map((p) => p.name), a.legacy, `${device} ${a.paramId}: aliases in declaration order`);

      const rev = resolveParamAddress(device, reversed, a.family, a.paramId);
      eq(rev!.canonical.name, a.canonical, `${device} ${a.paramId}: canonical independent of row order`);
      eq(rev!.aliases.map((p) => p.name), a.legacy, `${device} ${a.paramId}: aliases independent of row order`);

      // Decode enumeration (`readBlockParams`) emits the first catalog row at an
      // address as its implicit canonical. Pin that this IS the declared
      // canonical: a generator re-order would otherwise flip the address's
      // label/unit silently.
      const first = params.find((p) => p.family === a.family && p.paramId === a.paramId);
      eq(first?.name, a.canonical, `${device} ${a.paramId}: first catalog row is the declared canonical`);

      // Every row in the group shares the family + paramId.
      for (const p of [res!.canonical, ...res!.aliases]) {
        eq([p.family, p.paramId], [a.family, a.paramId], `${device} ${p.name} address`);
      }
    }
  }
});

// ── 4. Reverse lookup: a legacy name maps to the RIGHT id ────────────────────

cases.push(() => {
  for (const [device, params, declared] of DEVICE_CATALOGS) {
    for (const a of declared) {
      const canon = resolveParamByName(device, params, a.family, a.canonical);
      assert(canon !== undefined, `${device} ${a.canonical}: missing`);
      eq([canon!.param.name, canon!.param.paramId, canon!.role], [a.canonical, a.paramId, 'canonical'], `${device} ${a.canonical}`);

      for (const legacy of a.legacy) {
        const res = resolveParamByName(device, params, a.family, legacy);
        assert(res !== undefined, `${device} ${legacy}: missing`);
        eq(res!.param.name, legacy, `${device} ${legacy}: row`);
        eq(res!.param.paramId, a.paramId, `${device} ${legacy}: must keep the canonical wire id`);
        eq(res!.param.paramId, a.paramId, `${device} ${legacy}: never another address`);
        eq(res!.role, 'legacy', `${device} ${legacy}: role`);
        eq(res!.canonical.name, a.canonical, `${device} ${legacy}: canonical twin`);
        eq(paramAddressRole(device, a.family, legacy), 'legacy', `${device} ${legacy}: table role`);
      }
      eq(paramAddressRole(device, a.family, a.canonical), 'canonical', `${device} ${a.canonical}: table role`);

      // The dispatcher requests the family-stripped, lower-case key. The write
      // path must resolve the same row (same paramId) for both spellings.
      const keyOf = (family: string, name: string): string =>
        name.startsWith(`${family}_`) ? name.slice(family.length + 1).toLowerCase() : name.toLowerCase();
      const legacyKey = keyOf(a.family, a.legacy[0]!);
      const viaKey = resolveParamByName(device, params, a.family, legacyKey, (p) => keyOf(a.family, p.name));
      eq(viaKey!.param.paramId, a.paramId, `${device} ${legacyKey}: stripped-key lookup id`);
      eq(viaKey!.role, 'legacy', `${device} ${legacyKey}: stripped-key role`);
    }
    // A non-alias name is canonical and resolves to itself.
    const unique = params.find((p) => p.family === 'REVERB' && p.name.endsWith('_TYPE'))!;
    const u = resolveParamByName(device, params, unique.family, unique.name)!;
    eq([u.param.paramId, u.role], [unique.paramId, 'canonical'], `${device} unique param lookup`);
    eq(paramAddressRole(device, unique.family, unique.name), undefined, `${device} unique role is undeclared`);
  }
});

// ── 5. The guard refuses an undeclared duplicate / stale declaration ─────────

cases.push(() => {
  const synthetic = [
    { family: 'FLANGER', paramId: 40, name: 'FLANGER_ALPHA' },
    { family: 'FLANGER', paramId: 40, name: 'FLANGER_BETA' }, // no declaration → collision
    { family: 'FLANGER', paramId: 41, name: 'FLANGER_GAMMA' },
  ];
  const err = throws(
    () => resolveParamAddress('fm3', synthetic, 'FLANGER', 40),
    UndeclaredParamAddressDuplicateError,
    'undeclared duplicate address',
  ) as UndeclaredParamAddressDuplicateError;
  eq(err.names, ['FLANGER_ALPHA', 'FLANGER_BETA'], 'collision names are reported');
  assert(err.message.includes('FLANGER paramId 40'), 'collision error prints the address');
  assert(err.message.includes('FLANGER_ALPHA / FLANGER_BETA'), 'collision error prints both symbols');

  // A unique address with no declaration is fine.
  eq(resolveParamAddress('fm3', synthetic, 'FLANGER', 41)!.canonical.name, 'FLANGER_GAMMA', 'unique address');

  // A declaration whose canonical/legacy rows are missing from the catalog is a
  // stale declaration, not a silent fallback.
  throws(
    () => resolveParamAddress('fm3', [{ family: 'FLANGER', paramId: 5, name: 'FLANGER_MANUAL' }], 'FLANGER', 5),
    ParamAddressAliasDeclarationError,
    'declared legacy row missing',
  );
  throws(
    () =>
      resolveParamAddress(
        'fm3',
        [
          { family: 'FLANGER', paramId: 5, name: 'SOMETHING_ELSE' },
          { family: 'FLANGER', paramId: 5, name: 'OLD_FLANGER_DELAYTIME' },
        ],
        'FLANGER',
        5,
      ),
    ParamAddressAliasDeclarationError,
    'declared canonical missing',
  );
  // An extra, undeclared row at a declared address is refused as well.
  throws(
    () =>
      resolveParamAddress(
        'fm3',
        [
          { family: 'FLANGER', paramId: 5, name: 'FLANGER_MANUAL' },
          { family: 'FLANGER', paramId: 5, name: 'OLD_FLANGER_DELAYTIME' },
          { family: 'FLANGER', paramId: 5, name: 'FLANGER_SNEAKY' },
        ],
        'FLANGER',
        5,
      ),
    ParamAddressAliasDeclarationError,
    'undeclared extra row at a declared address',
  );

  // Duplicate symbol inside one family breaks (family, name) uniqueness.
  throws(
    () =>
      resolveParamByName(
        'fm3',
        [
          { family: 'FLANGER', paramId: 60, name: 'FLANGER_DUP' },
          { family: 'FLANGER', paramId: 61, name: 'FLANGER_DUP' },
        ],
        'FLANGER',
        'FLANGER_DUP',
      ),
    ParamAddressAliasDeclarationError,
    'duplicate symbol',
  );
});

// ── 6. The dispatcher name→param path runs through the guard ─────────────────

cases.push(() => {
  const resolveEffectId = (): number => 23;
  const guard = (device: 'fm3' | 'axe-fx-iii') =>
    createModernCatalog({
      blocks: AXE_FX_III_BLOCKS,
      paramsByFamily: device === 'fm3' ? FM3_PARAMS_BY_FAMILY : PARAMS_BY_FAMILY,
      resolveEffectId,
      deviceId: device,
    });

  for (const device of ['fm3', 'axe-fx-iii'] as const) {
    const catalog = guard(device);
    const legacy = device === 'fm3' ? 'OLD_FLANGER_DELAYTIME' : 'FLANGER_OLD_DELAYTIME';
    const canonical = catalog.resolveParamOrThrow('flanger', 'manual', device);
    eq([canonical.family, canonical.param.name, canonical.param.paramId], ['FLANGER', 'FLANGER_MANUAL', 5], `${device} canonical name → id`);

    const alias = catalog.resolveParamOrThrow(
      'flanger',
      device === 'fm3' ? 'old_flanger_delaytime' : 'old_delaytime',
      device,
    );
    eq([alias.param.name, alias.param.paramId], [legacy, 5], `${device} legacy key → right id`);

    // encodeParamOrThrow takes the same path (apply_preset's coercion).
    const encoded = catalog.encodeParamOrThrow('flanger', 'manual', 5, device);
    assert(Number.isFinite(encoded), `${device} encode by canonical key`);

    let unknown: unknown;
    try {
      catalog.resolveParamOrThrow('flanger', 'no_such_param', device);
    } catch (err) {
      unknown = err;
    }
    assert(unknown instanceof DispatchError, `${device} unknown name throws DispatchError`);
    eq((unknown as DispatchError).code, 'unknown_param', `${device} unknown name code`);
  }
});

// ── 7. Canonical identity: unique names, unique addresses, triplication ──────

cases.push(() => {
  const identities: ReadonlyArray<readonly [string, readonly { family: string; paramId: number; name: string }[]]> = [
    ['fm3', FM3_PARAMS],
    ['axe-fx-iii', AXE3_PARAMS],
    ['fm9', FM9_PARAMS],
    ['vp4', VP4_PARAMS],
  ];
  for (const [device, params] of identities) {
    const names = new Set(params.map((p) => `${p.family}.${p.name}`));
    eq(names.size, params.length, `${device}: (family, name) is unique`);
  }
  eq(FM3_PARAMS.length, 2021, 'FM3 catalog rows');
  eq(new Set(FM3_PARAMS.map((p) => `${p.family}|${p.paramId}`)).size, 1999, 'FM3 unique addresses');
  eq(AXE3_PARAMS.length, 2216, 'III catalog rows');
  eq(new Set(AXE3_PARAMS.map((p) => `${p.family}|${p.paramId}`)).size, 2186, 'III unique addresses');

  // The III ships its param list three times (PARAMS, PARAMS_BY_FAMILY,
  // PARAM_BY_KEY) — value-copy them all and assert the copies still agree.
  let byFamilyRows = 0;
  for (const [family, rows] of Object.entries(PARAMS_BY_FAMILY)) {
    byFamilyRows += rows.length;
    eq(
      JSON.parse(JSON.stringify(rows)),
      JSON.parse(JSON.stringify(AXE3_PARAMS.filter((p) => p.family === family))),
      `III PARAMS_BY_FAMILY[${family}] mirrors PARAMS`,
    );
  }
  eq(byFamilyRows, AXE3_PARAMS.length, 'III PARAMS_BY_FAMILY row total');
  eq(Object.keys(PARAM_BY_KEY).length, AXE3_PARAMS.length, 'III PARAM_BY_KEY count');
  for (const p of AXE3_PARAMS) {
    const hit = PARAM_BY_KEY[`${p.family}.${p.name}`];
    assert(hit !== undefined, `III PARAM_BY_KEY missing ${p.family}.${p.name}`);
    eq([hit!.paramId, hit!.name], [p.paramId, p.name], `III PARAM_BY_KEY ${p.family}.${p.name}`);
  }

  let fm3FamilyRows = 0;
  for (const [family, rows] of Object.entries(FM3_PARAMS_BY_FAMILY)) {
    fm3FamilyRows += rows.length;
    eq(
      JSON.parse(JSON.stringify(rows)),
      JSON.parse(JSON.stringify(FM3_PARAMS.filter((p) => p.family === family))),
      `FM3 PARAMS_BY_FAMILY[${family}] mirrors FM3_PARAMS`,
    );
  }
  eq(fm3FamilyRows, FM3_PARAMS.length, 'FM3 PARAMS_BY_FAMILY row total');
});

// ── 8. Firmware applicability gates parse on every editor-derived table ──────

cases.push(() => {
  // The editor emits firmware gates in TWO forms: `M,m` (e.g. "19,05") and a
  // major-only "M" (e.g. "17"). Both are verbatim editor facts; the layout
  // generator copies them unchanged, so a "M,m"-only validator would be wrong.
  const FwGate = /^\d+(,\d+)?$/;
  const parse = (s: string): number[] => s.split(',').map(Number);
  let majorOnly = 0;

  const gateSources: Array<readonly [string, string]> = [];
  const collect = (device: string, list: typeof AXE3_EDITOR_SUPPLEMENTARY): void => {
    for (const e of list) {
      const gate = e.firmwareGate;
      assert(
        gate === undefined || gate.gtet !== undefined || gate.lt !== undefined,
        `${device}.${e.editorId}: empty firmware gate`,
      );
      if (gate?.gtet !== undefined) gateSources.push([`${device}.${e.editorId}.gtet`, gate.gtet]);
      if (gate?.lt !== undefined) gateSources.push([`${device}.${e.editorId}.lt`, gate.lt]);
    }
  };
  collect('axe-fx-iii', AXE3_EDITOR_SUPPLEMENTARY);
  collect('vp4', VP4_EDITOR_SUPPLEMENTARY);
  collect('am4', AM4_EDITOR_SUPPLEMENTARY);
  for (const j of FM9_EDITOR_TIER_B_JOINS) {
    gateSources.push([`fm9.${j.name}.gtet`, j.firmwareGate.gtet]);
  }

  // Layout pages carry the same `version_gtet` / `version_lt` axis.
  const layoutGates: Array<readonly [string, string]> = [];
  const walkLayouts = (device: string, layouts: Record<string, unknown>): void => {
    const visit = (node: unknown, path: string): void => {
      if (Array.isArray(node)) {
        node.forEach((n, i) => visit(n, `${path}[${i}]`));
        return;
      }
      if (node === null || typeof node !== 'object') return;
      const fw = (node as { fw?: { gtet?: string; lt?: string } }).fw;
      if (fw !== undefined) {
        if (fw.gtet !== undefined) layoutGates.push([`${device}.${path}.gtet`, fw.gtet]);
        if (fw.lt !== undefined) layoutGates.push([`${device}.${path}.lt`, fw.lt]);
      }
      for (const [k, v] of Object.entries(node)) visit(v, `${path}.${k}`);
    };
    visit(layouts, 'layouts');
  };
  walkLayouts('axe-fx-iii', AXE3_LAYOUTS as unknown as Record<string, unknown>);
  walkLayouts('fm3', FM3_LAYOUTS as unknown as Record<string, unknown>);
  assert(layoutGates.length > 0, 'layout firmware gates found');

  const all: Array<readonly [string, string]> = [...layoutGates, ...gateSources];
  assert(all.length > 50, `firmware gate inventory (${all.length})`);
  for (const [where, gate] of all) {
    assert(FwGate.test(gate), `${where}: firmware gate "${gate}" is not "M" or "M,m"`);
    const parts = parse(gate);
    const [maj, min = 0] = parts;
    assert(Number.isInteger(maj) && Number.isInteger(min) && maj >= 0 && min >= 0, `${where}: gate numeric`);
    if (parts.length === 1) majorOnly += 1;
  }
  assert(majorOnly > 0, 'major-only editor gates exist (verbatim editor form)');

  // The III's post-32.6 supplementary gates are exactly the editor's 33.x set.
  const iiiGates = new Set(AXE3_EDITOR_SUPPLEMENTARY.map((e) => e.firmwareGate?.gtet).filter(Boolean));
  eq([...iiiGates].sort(), ['33,0', '33,01', '33,02'], 'III supplementary firmware gates');
  for (const j of FM9_EDITOR_TIER_B_JOINS) eq(j.firmwareGate.gtet, '12,00', `FM9 ${j.name} gate`);
});

// ── 9. Device-true enum ordinals are untouched ───────────────────────────────

cases.push(() => {
  const listCount = (o: Readonly<Record<string, Readonly<Record<string, readonly string[]>>>>): { families: number; lists: number } => {
    let families = 0;
    let lists = 0;
    for (const v of Object.values(o)) {
      families += 1;
      lists += Object.keys(v).length;
    }
    return { families, lists };
  };
  eq(listCount(AXE3_ENUM_OVERRIDES), { families: 44, lists: 640 }, 'III enum override lists');
  eq(listCount(FM3_ENUM_OVERRIDES), { families: 32, lists: 471 }, 'FM3 enum override lists');

  // The ordinal IS the wire set value; the address guard must not re-order it.
  const iiiFlanger24 = (AXE3_ENUM_OVERRIDES as unknown as Record<string, Record<string, readonly string[]>>).FLANGER?.['24'];
  eq(iiiFlanger24, ['6 dB/OCT', '12 dB/OCT', '18 dB/OCT', '24 dB/OCT', '30 dB/OCT', '36 dB/OCT'], 'III FLANGER pid 24 ordinals');
  eq((AXE3_RANGES as unknown as Record<string, Record<number, { enumCount?: number }>>).FLANGER?.[24]?.enumCount, 6, 'III FLANGER pid 24 enumCount');
  eq((AXE3_ENUM_OVERRIDES as unknown as Record<string, Record<string, readonly string[]>>).FLANGER?.['0']?.length, 31, 'III FLANGER pid 0 ordinals');

  // A canonical and its legacy twin share one address, hence one ordinal table.
  for (const a of AXE3_PARAM_ADDRESS_ALIASES) {
    const canon = AXE3_PARAMS.find((p) => p.name === a.canonical)!;
    const legacy = AXE3_PARAMS.find((p) => p.name === a.legacy[0]!)!;
    eq(canon.paramId, legacy.paramId, `III ${a.canonical} / ${a.legacy[0]} share the address`);
    const vocab = (AXE3_ENUM_OVERRIDES as unknown as Record<string, Record<string, readonly string[]>>)[a.family]?.[String(a.paramId)];
    const range = (AXE3_RANGES as unknown as Record<string, Record<number, { kind?: string; enumCount?: number }>>)[a.family]?.[a.paramId];
    if (vocab !== undefined && range?.kind === 'enum' && range.enumCount !== undefined) {
      eq(vocab.length, range.enumCount, `III ${a.family} ${a.paramId}: enum vocabulary vs cache enumCount`);
    }
  }
  // FLANGER 15 (GLOBAL MIX) is an overlay-declared enum over a float cache row —
  // the ordinal vocabulary is real even though the cache has no enumCount.
  eq(
    (AXE3_ENUM_OVERRIDES as unknown as Record<string, Record<string, readonly string[]>>).FLANGER?.['15'],
    ['OFF', 'ON'],
    'III FLANGER pid 15 overlay ordinal vocabulary',
  );
});

// ── 10. Established defaults stay within the wire/display contract ───────────

cases.push(() => {
  const countDefaults = (table: Readonly<Record<string, Readonly<Record<number, { defaultRaw?: number }>>>>): number => {
    let n = 0;
    for (const family of Object.values(table)) {
      for (const row of Object.values(family)) if (row.defaultRaw !== undefined) n += 1;
    }
    return n;
  };
  eq(countDefaults(AXE3_RANGES), 1469, 'III rows carrying a device default');
  eq((AXE3_RANGES as unknown as Record<string, Record<number, { defaultRaw?: number }>>).FLANGER?.[24]?.defaultRaw, 0, 'III FLANGER pid 24 default');

  // Every established default is a storable u16. An enum default must normally
  // be a real ordinal of its own vocabulary — EXCEPT four pre-existing GLOBAL
  // CC-assignment list rows (pids 89/90/94/95), which have no named catalogue
  // param and whose stored default is 128 while their 128-label list ends at
  // ordinal 127. That is the device's "no assignment" sentinel on an unnamed
  // list, recorded as an integrity finding (PACKAGE26-REPORT §Broader checks);
  // it is NOT a licence to guess a bound, so the set is pinned exactly.
  const KNOWN_ENUM_DEFAULT_OUTSIDE_VOCAB = ['GLOBAL.89', 'GLOBAL.90', 'GLOBAL.94', 'GLOBAL.95'];
  const observedOutOfVocab: string[] = [];
  for (const [device, table] of [
    ['axe-fx-iii', AXE3_RANGES],
  ] as const) {
    for (const [family, rows] of Object.entries(table as unknown as Record<string, Record<number, { defaultRaw?: number; kind?: string; enumCount?: number }>>)) {
      for (const [pid, row] of Object.entries(rows)) {
        if (row.defaultRaw === undefined) continue;
        assert(Number.isInteger(row.defaultRaw) && row.defaultRaw >= 0 && row.defaultRaw <= 65534, `${device} ${family}.${pid}: defaultRaw out of range`);
        if (row.kind === 'enum' && row.enumCount !== undefined && row.defaultRaw >= row.enumCount) {
          observedOutOfVocab.push(`${family}.${pid}`);
          eq([row.defaultRaw, row.enumCount], [128, 128], `${device} ${family}.${pid}: unexpected out-of-vocabulary enum default`);
        }
      }
    }
  }
  eq(observedOutOfVocab.sort(), KNOWN_ENUM_DEFAULT_OUTSIDE_VOCAB, 'enum defaults outside their named vocabulary (pinned finding)');
  // Those four rows have no named catalogue param — they are dangling CC lists.
  for (const key of KNOWN_ENUM_DEFAULT_OUTSIDE_VOCAB) {
    const [, pid] = key.split('.');
    eq(AXE3_PARAMS.filter((p) => p.family === 'GLOBAL' && p.paramId === Number(pid)), [], `III ${key} has no named param`);
  }
});

// ── 11. Availability / visibility vocabulary is closed ───────────────────────

cases.push(() => {
  const AVAILABILITY = new Set(['iii-only', 'iii+fm9', 'iii+fm9+fm3', 'utility-only']);
  for (const block of AXE_FX_III_BLOCKS) {
    if (block.availability === undefined) continue;
    assert(AVAILABILITY.has(block.availability), `${block.name}: unknown availability "${block.availability}"`);
  }
  // Confirmed non-addressable blocks stay flagged; the guard does not promote them.
  const nonAddressable = AXE_FX_III_BLOCKS.filter((b) => b.addressable === false).map((b) => b.name);
  eq(nonAddressable, ['Controllers', 'Scene MIDI', 'Foot Controller', 'Preset FC'], 'III non-addressable blocks');

  // Post-firmware blocks keep firstId null (no invented effect id).
  const nam = AXE_FX_III_BLOCKS.find((b) => b.name === 'NAM')!;
  eq([nam.firstId, nam.availability], [null, 'iii-only'], 'III NAM block: no invented effect id');
});

/** 11 cases over the FM3 + III duplicate-address tables and four gen-3 catalogs. */
export const PARAM_ADDRESS_CASE_COUNT = cases.length;

export function runParamAddressTests(): void {
  for (const c of cases) c();
}
