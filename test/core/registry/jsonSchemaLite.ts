/**
 * Minimal JSON-Schema (2020-12 subset) validator for the registry test.
 *
 * The package has no runtime dependencies, so the registry suite validates the
 * checked-in document with this small, explicit subset instead of pulling in
 * Ajv. It supports exactly the keywords the capability-registry schema uses:
 *
 *   $ref (local #/$defs), oneOf, anyOf, allOf, type, enum, const, required,
 *   properties, additionalProperties, propertyNames, items, minProperties,
 *   minimum, maximum, pattern
 *
 * Anything unrecognised is ignored — the negative-control test in
 * schema.test.ts proves the validator is not a no-op.
 */
export interface SchemaViolation {
  readonly path: string;
  readonly message: string;
}

type Schema = boolean | Record<string, unknown>;

function isObject(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function typeOf(v: unknown): string {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  if (typeof v === 'number') return Number.isInteger(v) ? 'integer' : 'number';
  return typeof v;
}

function matchesType(expected: string, v: unknown): boolean {
  const actual = typeOf(v);
  if (expected === 'number') return actual === 'number' || actual === 'integer';
  if (expected === 'integer') return actual === 'integer';
  return actual === expected;
}

export function validateRegistrySchema(schema: unknown, data: unknown): SchemaViolation[] {
  const root = schema;
  const violations: SchemaViolation[] = [];

  const resolve = (ref: string): Schema => {
    if (!ref.startsWith('#/')) throw new Error(`unsupported $ref: ${ref}`);
    let node: unknown = root;
    for (const part of ref.slice(2).split('/')) {
      const key = part.replace(/~1/g, '/').replace(/~0/g, '~');
      if (!isObject(node) || !(key in node)) throw new Error(`unresolved $ref: ${ref}`);
      node = (node as Record<string, unknown>)[key];
    }
    return node as Schema;
  };

  const walk = (node: Schema, value: unknown, path: string): void => {
    if (node === true) return;
    if (node === false) {
      violations.push({ path, message: 'schema is false (no value allowed)' });
      return;
    }
    if (!isObject(node)) {
      violations.push({ path, message: 'schema node is not an object' });
      return;
    }

    if (typeof node.$ref === 'string') {
      walk(resolve(node.$ref), value, path);
      return;
    }

    if (Array.isArray(node.oneOf)) {
      const branchErrors = node.oneOf.map((branch) => {
        const local: SchemaViolation[] = [];
        const saved = violations.length;
        walk(branch as Schema, value, path);
        local.push(...violations.splice(saved));
        return local;
      });
      const valid = branchErrors.filter((e) => e.length === 0).length;
      if (valid !== 1) {
        violations.push({
          path,
          message: `oneOf: expected exactly one matching branch, got ${valid}`,
        });
        // Report the closest branch to make a failure actionable.
        const closest = branchErrors.sort((a, b) => a.length - b.length)[0];
        if (closest) violations.push(...closest.slice(0, 2));
      }
      return;
    }

    if (Array.isArray(node.anyOf)) {
      const saved = violations.length;
      let matched = false;
      for (const branch of node.anyOf) {
        walk(branch as Schema, value, path);
        if (violations.length === saved) { matched = true; break; }
        violations.splice(saved);
      }
      if (!matched) violations.push({ path, message: 'anyOf: no branch matched' });
      return;
    }

    if (Array.isArray(node.allOf)) {
      for (const branch of node.allOf) walk(branch as Schema, value, path);
    }

    if (node.type !== undefined) {
      const types = Array.isArray(node.type) ? (node.type as unknown[]) : [node.type];
      if (!types.some((t) => typeof t === 'string' && matchesType(t, value))) {
        violations.push({ path, message: `type: expected ${types.join('|')}, got ${typeOf(value)}` });
      }
    }

    if (Array.isArray(node.enum) && !node.enum.some((e) => JSON.stringify(e) === JSON.stringify(value))) {
      violations.push({ path, message: `enum: ${JSON.stringify(value)} is not one of ${node.enum.join(', ')}` });
    }

    if ('const' in node && JSON.stringify(node.const) !== JSON.stringify(value)) {
      violations.push({ path, message: `const: expected ${JSON.stringify(node.const)}` });
    }

    if (isObject(value)) {
      const required = Array.isArray(node.required) ? (node.required as string[]) : [];
      for (const key of required) {
        if (!(key in value)) violations.push({ path, message: `required: missing "${key}"` });
      }
      if (node.minProperties !== undefined && Object.keys(value).length < (node.minProperties as number)) {
        violations.push({ path, message: `minProperties: ${Object.keys(value).length} < ${node.minProperties}` });
      }
      const props = isObject(node.properties) ? (node.properties as Record<string, Schema>) : {};
      for (const [key, sub] of Object.entries(props)) {
        if (key in value) walk(sub, value[key], `${path}.${key}`);
      }
      const additional = node.additionalProperties;
      if (additional === false) {
        for (const key of Object.keys(value)) {
          if (!(key in props)) violations.push({ path: `${path}.${key}`, message: 'additionalProperties: not allowed' });
        }
      } else if (isObject(additional) || typeof additional === 'boolean') {
        for (const key of Object.keys(value)) {
          if (!(key in props)) walk(additional as Schema, value[key], `${path}.${key}`);
        }
      }
      if (isObject(node.propertyNames)) {
        for (const key of Object.keys(value)) walk(node.propertyNames as Schema, key, `${path}.<key:${key}>`);
      }
    }

    if (Array.isArray(value) && node.items !== undefined) {
      const items = node.items as Schema;
      value.forEach((v, i) => walk(items, v, `${path}[${i}]`));
    }

    if (typeof value === 'number') {
      if (node.minimum !== undefined && value < (node.minimum as number)) {
        violations.push({ path, message: `minimum: ${value} < ${node.minimum}` });
      }
      if (node.maximum !== undefined && value > (node.maximum as number)) {
        violations.push({ path, message: `maximum: ${value} > ${node.maximum}` });
      }
    }

    if (typeof value === 'string' && typeof node.pattern === 'string') {
      if (!new RegExp(node.pattern).test(value)) {
        violations.push({ path, message: `pattern: "${value}" does not match ${node.pattern}` });
      }
    }
  };

  walk(schema as Schema, data, '$');
  return violations;
}
