/**
 * Shared Firestore data boundary codec.
 *
 * Cloud Firestore rejects:
 *  - Nested arrays (arrays directly inside arrays, e.g. WorksheetExercise.matchingPairs: [string, string][])
 *  - `undefined` values inside objects or arrays
 *  - Non-finite numbers (`NaN`, `Infinity`, `-Infinity`)
 *  - Functions, Symbols, unsupported class instances, circular references
 *
 * This codec recursively transforms ONLY incompatible values into reversible,
 * Firestore-native map representations (never flattening arrays and never
 * stringifying entire documents into JSON). On read, `decodeFromFirestore`
 * restores the exact original nested arrays, ordering, types, and values while
 * remaining 100% compatible with legacy documents.
 */

export const FS_NESTED_ARRAY_MARKER = '__fsArray';
export const FS_NESTED_ARRAY_ITEMS = 'items';

export interface FirestoreEncodeReport {
  encodedNestedArrayPaths: string[];
  omittedKeys: string[];
  replacedNonFinitePaths: string[];
  replacedUnsupportedPaths: string[];
}

export interface FirestoreEncodeResult<T> {
  data: T;
  report: FirestoreEncodeReport;
}

/**
 * Checks whether a value is a Firestore FieldValue sentinel (serverTimestamp,
 * increment, deleteField, arrayUnion, etc.) or Timestamp instance.
 * Uses structural checks so it keeps working after production minification.
 */
export function isFirestoreSentinelOrTimestamp(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  if (typeof v._methodName === 'string') return true;
  if (
    typeof v.toDate === 'function' &&
    typeof v.seconds === 'number' &&
    typeof v.nanoseconds === 'number'
  ) {
    return true;
  }
  const ctorName = (value as { constructor?: { name?: string } }).constructor?.name || '';
  if (
    ctorName === 'Timestamp' ||
    ctorName === 'GeoPoint' ||
    ctorName === 'Bytes' ||
    ctorName === 'DocumentReference' ||
    ctorName.endsWith('FieldValueImpl') ||
    ctorName === 'FieldValue'
  ) {
    return true;
  }
  return false;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object') return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isEncodedNestedArray(value: unknown): value is { __fsArray: true; items: unknown[] } {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj);
  return (
    obj[FS_NESTED_ARRAY_MARKER] === true &&
    Array.isArray(obj[FS_NESTED_ARRAY_ITEMS]) &&
    keys.every((k) => k === FS_NESTED_ARRAY_MARKER || k === FS_NESTED_ARRAY_ITEMS)
  );
}

/**
 * Encodes arbitrary application data into a Firestore-safe structure with
 * detailed path diagnostics.
 *
 * Rules:
 *  - Arrays directly inside arrays are wrapped as `{ __fsArray: true, items: [...] }`
 *    so arbitrary nesting (2D, 3D, tuple pairs, table rows, grids) is preserved intact.
 *  - Object properties with `undefined`, `NaN`, `Infinity`, `-Infinity`, `function`,
 *    or `symbol` are omitted (prevents Firestore rules `is number` violations on optional fields).
 *  - Array elements with `undefined`, `NaN`, `Infinity`, `-Infinity`, `function`,
 *    or `symbol` become `null` to preserve index alignment and array length.
 *  - `Date` instances remain valid Firestore values if valid; invalid Dates are omitted / `null`.
 *  - `Map` converts to a plain object; `Set` converts to an array; `BigInt` converts to string.
 *  - Firestore `FieldValue` / `Timestamp` sentinels pass through untouched.
 *  - Circular references are safely dropped (`null` in arrays, omitted in objects) instead of throwing stack overflow.
 */
export function encodeForFirestoreWithReport<T>(value: T): FirestoreEncodeResult<T> {
  const report: FirestoreEncodeReport = {
    encodedNestedArrayPaths: [],
    omittedKeys: [],
    replacedNonFinitePaths: [],
    replacedUnsupportedPaths: [],
  };
  const activeAncestors = new WeakSet<object>();

  const encodeValue = (node: unknown, inArray: boolean, path: string): unknown => {
    if (node === null || node === undefined) {
      return inArray ? null : undefined;
    }

    const t = typeof node;
    if (t === 'string' || t === 'boolean') {
      return node;
    }
    if (t === 'number') {
      if (Number.isFinite(node as number)) {
        // Normalize -0 to 0
        return Object.is(node, -0) ? 0 : node;
      }
      report.replacedNonFinitePaths.push(path);
      return inArray ? null : undefined;
    }
    if (t === 'bigint') {
      const n = Number(node);
      if (Number.isSafeInteger(n)) return n;
      return String(node);
    }
    if (t === 'function' || t === 'symbol') {
      report.replacedUnsupportedPaths.push(path);
      return inArray ? null : undefined;
    }

    if (t === 'object') {
      if (isFirestoreSentinelOrTimestamp(node)) {
        return node;
      }
      if (node instanceof Date) {
        if (Number.isNaN(node.getTime())) {
          report.replacedUnsupportedPaths.push(path);
          return inArray ? null : undefined;
        }
        return node;
      }

      const objRef = node as object;
      if (activeAncestors.has(objRef)) {
        report.replacedUnsupportedPaths.push(`${path}[circular]`);
        return inArray ? null : undefined;
      }

      activeAncestors.add(objRef);
      try {
        if (Array.isArray(node)) {
          const encodedItems = node.map((item, idx) =>
            encodeValue(item, true, `${path}[${idx}]`)
          );
          if (inArray) {
            report.encodedNestedArrayPaths.push(path);
            return {
              [FS_NESTED_ARRAY_MARKER]: true,
              [FS_NESTED_ARRAY_ITEMS]: encodedItems,
            };
          }
          return encodedItems;
        }

        if (node instanceof Set) {
          const asArr = Array.from(node);
          const encodedItems = asArr.map((item, idx) =>
            encodeValue(item, true, `${path}[${idx}]`)
          );
          if (inArray) {
            report.encodedNestedArrayPaths.push(path);
            return {
              [FS_NESTED_ARRAY_MARKER]: true,
              [FS_NESTED_ARRAY_ITEMS]: encodedItems,
            };
          }
          return encodedItems;
        }

        if (node instanceof Map) {
          const out: Record<string, unknown> = {};
          for (const [k, v] of node.entries()) {
            const keyStr = String(k);
            if (!keyStr) continue;
            const childPath = path ? `${path}.${keyStr}` : keyStr;
            const encoded = encodeValue(v, false, childPath);
            if (encoded !== undefined) {
              out[keyStr] = encoded;
            } else {
              report.omittedKeys.push(childPath);
            }
          }
          return out;
        }

        if (isPlainObject(node)) {
          const out: Record<string, unknown> = {};
          for (const [k, v] of Object.entries(node)) {
            if (!k) continue;
            const childPath = path ? `${path}.${k}` : k;
            const encoded = encodeValue(v, false, childPath);
            if (encoded !== undefined) {
              out[k] = encoded;
            } else if (v !== undefined) {
              report.omittedKeys.push(childPath);
            }
          }
          return out;
        }

        // Non-plain object (e.g. Error, RegExp, custom class): convert only own enumerable plain data if any
        if (node instanceof RegExp) {
          return node.source;
        }
        const ownKeys = Object.keys(node as Record<string, unknown>);
        if (ownKeys.length > 0) {
          const out: Record<string, unknown> = {};
          for (const k of ownKeys) {
            const childPath = path ? `${path}.${k}` : k;
            const encoded = encodeValue((node as Record<string, unknown>)[k], false, childPath);
            if (encoded !== undefined) {
              out[k] = encoded;
            }
          }
          report.replacedUnsupportedPaths.push(path);
          return out;
        }

        report.replacedUnsupportedPaths.push(path);
        return inArray ? null : undefined;
      } finally {
        activeAncestors.delete(objRef);
      }
    }

    report.replacedUnsupportedPaths.push(path);
    return inArray ? null : undefined;
  };

  const encoded = encodeValue(value, false, '$') as T;
  return { data: encoded, report };
}

export function encodeForFirestore<T>(value: T): T {
  return encodeForFirestoreWithReport(value).data;
}

/**
 * Recursively decodes documents read from Cloud Firestore back into native JS
 * structures (restoring nested arrays wrapped with `{ __fsArray: true, items: [...] }`).
 * Leaves legacy documents untouched so old worksheets/games/submissions continue to work.
 */
export function decodeFromFirestore<T>(value: T): T {
  const seen = new WeakSet<object>();

  const decodeValue = (node: unknown): unknown => {
    if (node === null || node === undefined || typeof node !== 'object') {
      return node;
    }
    if (isFirestoreSentinelOrTimestamp(node) || node instanceof Date) {
      return node;
    }
    if (seen.has(node as object)) {
      return node;
    }
    seen.add(node as object);

    if (Array.isArray(node)) {
      return node.map((item) => decodeValue(item));
    }

    if (isEncodedNestedArray(node)) {
      return node.items.map((item) => decodeValue(item));
    }

    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
      out[k] = decodeValue(v);
    }
    return out;
  };

  return decodeValue(value) as T;
}

/**
 * Recursively scans a payload intended for Firestore `setDoc`/`updateDoc` and
 * returns a list of invalid field paths. Empty array means Firestore-safe.
 */
export function findFirestoreInvalidPaths(value: unknown, rootPath = '$'): string[] {
  const invalid: string[] = [];
  const active = new WeakSet<object>();

  const walk = (node: unknown, inArray: boolean, path: string) => {
    if (node === null) return;
    if (node === undefined) {
      invalid.push(`${path} (undefined)`);
      return;
    }

    const t = typeof node;
    if (t === 'string' || t === 'boolean') return;
    if (t === 'number') {
      if (!Number.isFinite(node as number)) {
        invalid.push(`${path} (non-finite number: ${String(node)})`);
      }
      return;
    }
    if (t !== 'object') {
      invalid.push(`${path} (unsupported type: ${t})`);
      return;
    }

    if (isFirestoreSentinelOrTimestamp(node)) return;
    if (node instanceof Date) {
      if (Number.isNaN(node.getTime())) {
        invalid.push(`${path} (invalid Date)`);
      }
      return;
    }

    const objRef = node as object;
    if (active.has(objRef)) {
      invalid.push(`${path} (circular reference)`);
      return;
    }

    active.add(objRef);
    try {
      if (Array.isArray(node)) {
        if (inArray) {
          invalid.push(`${path} (nested array)`);
          return;
        }
        node.forEach((item, idx) => walk(item, true, `${path}[${idx}]`));
        return;
      }

      if (!isPlainObject(node)) {
        invalid.push(`${path} (non-plain object: ${node.constructor?.name || 'unknown'})`);
        return;
      }

      for (const [k, v] of Object.entries(node)) {
        walk(v, false, `${path}.${k}`);
      }
    } finally {
      active.delete(objRef);
    }
  };

  walk(value, false, rootPath);
  return invalid;
}

/**
 * Throws a descriptive error listing exact invalid field paths before calling
 * Firestore `setDoc` / `updateDoc`.
 */
export function assertFirestoreSafePayload(payload: unknown, label = 'document'): void {
  const issues = findFirestoreInvalidPaths(payload, label);
  if (issues.length > 0) {
    const sample = issues.slice(0, 6).join(', ');
    const more = issues.length > 6 ? ` (+${issues.length - 6} vị trí khác)` : '';
    throw new Error(
      `Dữ liệu gửi Cloud Firestore không hợp lệ (${sample}${more}).`
    );
  }
}

/**
 * Convenience helper for the Firestore write boundary: encodes the payload,
 * asserts zero invalid structures remain, and returns the ready-to-write payload.
 */
export function prepareFirestorePayload<T>(payload: T, label = 'document'): T {
  const { data, report } = encodeForFirestoreWithReport(payload);
  assertFirestoreSafePayload(data, label);
  if (
    report.encodedNestedArrayPaths.length > 0 ||
    report.replacedNonFinitePaths.length > 0
  ) {
    // Useful diagnostic for tracing exact field paths converted (no sensitive student data)
    console.info(
      `[FirestoreCodec] Prepared ${label}: encodedNestedArrays=${report.encodedNestedArrayPaths.length}, replacedNonFinite=${report.replacedNonFinitePaths.length}`
    );
  }
  return data;
}
