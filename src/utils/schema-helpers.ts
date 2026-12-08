/**
 * Small helpers around keys and the Directus schema, shared by the handler and the usage search.
 */
import type { PrimaryKey } from '@directus/types';

/** Prefix of the Directus system collections (users, sessions, files, ...) */
export const SYSTEM_COLLECTION_PREFIX = 'directus_';

/** Most keys one query or one ItemsService read is given (keeps the bind parameters of a query bounded) */
export const MAX_KEYS_PER_QUERY = 500;

/** Most ids one detail request may carry */
export const MAX_IDS_PER_REQUEST = 1000;

/**
 * A Directus system collection: never requested through the companion; a usage through it is only counted, from
 * the item's key alone, and never described
 */
export function isSystemCollection(collection: string): boolean {
    return collection.startsWith(SYSTEM_COLLECTION_PREFIX);
}

/** A primary key value: a non-empty string or a finite number (0 included) */
export function hasKey(value: unknown): value is PrimaryKey {
    return (typeof value === 'string' && value !== '') || (typeof value === 'number' && Number.isFinite(value));
}

/** Whether two values are the same key (a key may come as number or as string, e.g. from an a2o column) */
export function sameKey(a: unknown, b: unknown): boolean {
    return hasKey(a) && hasKey(b) && String(a) === String(b);
}

/** Unique values, compared as strings (keys of different types that are the same key) */
export function uniqueKeys<T>(values: readonly T[]): T[] {
    return [...new Map(values.map((value) => [String(value), value])).values()];
}

/** The values in consecutive chunks of at most `size` */
export function chunked<T>(values: readonly T[], size: number = MAX_KEYS_PER_QUERY): T[][] {
    const chunks: T[][] = [];
    for (let start = 0; start < values.length; start += size) chunks.push(values.slice(start, start + size));
    return chunks;
}

/** Groups values by a key, in order of their first appearance */
export function groupBy<T, K>(values: readonly T[], keyOf: (value: T) => K): Map<K, T[]> {
    const groups = new Map<K, T[]>();
    for (const value of values) {
        const group = groups.get(keyOf(value));
        if (group) group.push(value);
        else groups.set(keyOf(value), [value]);
    }
    return groups;
}

/** The fields of a collection as the schema describes them */
export interface ColumnSource {
    fields: Record<string, { alias?: boolean }>;
}

/** A field the schema knows as a database column of the collection (no alias) */
export function hasColumn(definition: ColumnSource | undefined, field: string | null | undefined): field is string {
    const known = field ? definition?.fields[field] : undefined;
    return !!known && known.alias !== true;
}
