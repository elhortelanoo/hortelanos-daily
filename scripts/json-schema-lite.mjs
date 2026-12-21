// Validador de JSON Schema mínimo, sin dependencias, para docs/pack-v2.schema.json.
// Entiende solo el subconjunto que usa ese esquema: type, enum, const, pattern, minLength, minimum,
// maximum, required, properties, additionalProperties (false o esquema), items, minItems,
// maxItems, uniqueItems, allOf, anyOf, oneOf, if/then/else y $ref local («#/$defs/...»).
// Una palabra clave que no conoce hace fallar la validación: así el esquema no puede decir más
// de lo que se comprueba. `description`, `title`, `$schema` y `$id` se ignoran.

const IGNORED = new Set(['$schema', '$id', 'title', 'description', '$defs']);
const KNOWN = new Set([
  'type', 'enum', 'const', 'pattern', 'minLength', 'minimum', 'maximum', 'required', 'properties',
  'additionalProperties', 'items', 'minItems', 'maxItems', 'uniqueItems', 'allOf', 'anyOf', 'oneOf',
  'if', 'then', 'else', '$ref',
]);

const deepEqual = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function typeOf(v) {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  if (Number.isInteger(v)) return 'integer';
  return typeof v;
}

function matchesType(v, t) {
  const actual = typeOf(v);
  return actual === t || (t === 'number' && actual === 'integer');
}

function resolve(root, ref) {
  if (!ref.startsWith('#/')) throw new Error(`$ref no soportado: ${ref}`);
  let node = root;
  for (const part of ref.slice(2).split('/')) {
    node = node?.[part];
    if (node === undefined) throw new Error(`$ref sin destino: ${ref}`);
  }
  return node;
}

/** Errores de `value` frente a `schema` (lista de textos con la ruta); vacía si es válido. */
export function validate(schema, value, root = schema, path = '$') {
  if (schema === true) return [];
  if (typeof schema !== 'object' || schema === null) throw new Error(`Esquema no válido en ${path}`);
  for (const key of Object.keys(schema)) {
    if (!KNOWN.has(key) && !IGNORED.has(key)) throw new Error(`Palabra clave no soportada: «${key}» (${path})`);
  }
  if (schema.$ref) return validate(resolve(root, schema.$ref), value, root, path);

  const errors = [];
  const err = (msg) => errors.push(`${path}: ${msg}`);

  if (schema.type !== undefined) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!types.some((t) => matchesType(value, t))) {
      err(`debe ser ${types.join(' o ')} y es ${typeOf(value)}`);
      return errors;
    }
  }
  if (schema.const !== undefined && !deepEqual(value, schema.const)) err(`debe ser ${JSON.stringify(schema.const)}`);
  if (schema.enum !== undefined && !schema.enum.some((e) => deepEqual(e, value))) {
    err(`debe ser uno de ${JSON.stringify(schema.enum)}; es ${JSON.stringify(value)}`);
  }
  if (typeof value === 'string') {
    if (schema.minLength !== undefined && value.length < schema.minLength) err(`mínimo ${schema.minLength} caracteres`);
    if (schema.pattern !== undefined && !new RegExp(schema.pattern, 'u').test(value)) {
      err(`«${value}» no cumple ${schema.pattern}`);
    }
  }
  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum) err(`mínimo ${schema.minimum}`);
    if (schema.maximum !== undefined && value > schema.maximum) err(`máximo ${schema.maximum}`);
  }
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) err(`mínimo ${schema.minItems} elementos`);
    if (schema.maxItems !== undefined && value.length > schema.maxItems) err(`máximo ${schema.maxItems} elementos`);
    if (schema.uniqueItems && new Set(value.map((v) => JSON.stringify(v))).size !== value.length) err('elementos repetidos');
    if (schema.items !== undefined) {
      value.forEach((item, i) => errors.push(...validate(schema.items, item, root, `${path}[${i}]`)));
    }
  }
  if (typeOf(value) === 'object') {
    for (const key of schema.required ?? []) {
      if (!Object.hasOwn(value, key)) err(`falta «${key}»`);
    }
    const props = schema.properties ?? {};
    for (const [key, sub] of Object.entries(props)) {
      if (Object.hasOwn(value, key)) errors.push(...validate(sub, value[key], root, `${path}.${key}`));
    }
    if (schema.additionalProperties !== undefined) {
      for (const key of Object.keys(value)) {
        if (Object.hasOwn(props, key)) continue;
        if (schema.additionalProperties === false) err(`campo desconocido «${key}»`);
        else if (schema.additionalProperties !== true) {
          errors.push(...validate(schema.additionalProperties, value[key], root, `${path}.${key}`));
        }
      }
    }
  }
  for (const sub of schema.allOf ?? []) errors.push(...validate(sub, value, root, path));
  if (schema.anyOf && !schema.anyOf.some((s) => validate(s, value, root, path).length === 0)) err('no cumple ninguna de las opciones (anyOf)');
  if (schema.oneOf) {
    const ok = schema.oneOf.filter((s) => validate(s, value, root, path).length === 0).length;
    if (ok !== 1) err(`debe cumplir exactamente una opción (oneOf) y cumple ${ok}`);
  }
  if (schema.if) {
    const branch = validate(schema.if, value, root, path).length === 0 ? schema.then : schema.else;
    if (branch) errors.push(...validate(branch, value, root, path));
  }
  return errors;
}
