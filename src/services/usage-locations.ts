/**
 * Finds where items are used: reads the rows of every usage reference of their collection (see
 * usage-references.ts) straight from the database, so the count is complete whatever the user may read. Only
 * keys leave this module; titles and other values of the parents are read with the user's permissions
 * (parent-details.ts).
 *
 * Fail closed: a query that fails (or a reference that cannot be read) marks the result as failed - the usage
 * is then incomplete and must never be taken for "not used".
 */
import type { Knex } from 'knex';
import type { PrimaryKey } from '@directus/types';
import type { UsageLocation } from '../types/common';
import type { Logger } from '../types/directus-api';
import { findUsageReferences, type UsageReference, type UsageSchema } from './usage-references';

type Row = Record<string, unknown>;

/** The usage of items, by item key (as string) */
export interface UsageSearchResult {
    locations: Map<string, UsageLocation[]>;
    /** true when a usage query failed or a reference could not be read: the locations are incomplete */
    failed: boolean;
}

const hasValue = (value: unknown): boolean => value !== null && value !== undefined && value !== '';

/** Unique values, compared as strings (keys of different types that are the same key) */
function uniqueByString<T>(values: readonly T[]): T[] {
    const seen = new Set<string>();
    return values.filter((value) => {
        const key = String(value);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
    });
}

/** Columns a reference needs from its rows */
function columnsOf(reference: UsageReference): string[] {
    return [...new Set([
        reference.primaryKeyField,
        reference.itemField,
        ...(reference.collectionField ? [reference.collectionField] : []),
        ...(reference.parent.keyField ? [reference.parent.keyField] : []),
        ...(reference.sortField ? [reference.sortField] : [])
    ])];
}

/**
 * The rows of a reference that hold one of the keys. An a2o stores the item's collection next to its key, and
 * the key as a string; any other relation stores the key with the type of the primary key.
 */
async function readRows(database: Knex, reference: UsageReference, collection: string, keys: readonly PrimaryKey[]): Promise<Row[]> {
    const values = reference.collectionField ? uniqueByString(keys.map(String)) : uniqueByString(keys);
    const query = database.select(columnsOf(reference)).from(reference.collection).whereIn(reference.itemField, values);
    if (reference.collectionField) query.where(reference.collectionField, collection);
    return await query;
}

/** Where a row uses an item; null for a row without item or parent (an orphaned junction row) */
function locationOf(reference: UsageReference, row: Row): { itemKey: string; location: UsageLocation } | null {
    const itemKey = row[reference.itemField];
    const ownKey = row[reference.primaryKeyField];
    const parentKey = reference.parent.keyField ? row[reference.parent.keyField] : ownKey;
    if (!hasValue(itemKey) || !hasValue(parentKey)) return null;

    const location: UsageLocation = {
        collection: reference.parent.collection,
        id: parentKey as PrimaryKey,
        field: reference.parent.field
    };
    if (reference.parent.keyField && hasValue(ownKey)) location.junction_id = ownKey as PrimaryKey;
    const sort = reference.sortField ? row[reference.sortField] : undefined;
    if (typeof sort === 'number') location.sort = sort;
    return { itemKey: String(itemKey), location };
}

/** Every place where the items of a collection with the given keys are used */
export async function findUsageLocations(
    database: Knex,
    schema: UsageSchema,
    collection: string,
    keys: readonly PrimaryKey[],
    logger?: Logger
): Promise<UsageSearchResult> {
    const locations = new Map<string, UsageLocation[]>();
    if (keys.length === 0) return { locations, failed: false };

    const { references, unresolved } = findUsageReferences(schema, collection);
    let failed = false;
    for (const relation of unresolved) {
        failed = true;
        logger?.error(
            { collection: relation.collection, field: relation.field, target: collection },
            'Usage search: a relation points at the collection from a collection missing in the schema; usage is incomplete'
        );
    }

    const rowsPerReference = await Promise.all(references.map(async (reference) => {
        try {
            return await readRows(database, reference, collection, keys);
        } catch (error) {
            failed = true;
            logger?.error(
                { err: error, collection: reference.collection, field: reference.itemField, target: collection },
                'Usage search: a usage query failed; usage is incomplete'
            );
            return [];
        }
    }));

    references.forEach((reference, index) => {
        for (const row of rowsPerReference[index] ?? []) {
            const usage = locationOf(reference, row);
            if (!usage) continue;
            const existing = locations.get(usage.itemKey);
            if (existing) existing.push(usage.location);
            else locations.set(usage.itemKey, [usage.location]);
        }
    });
    return { locations, failed };
}
