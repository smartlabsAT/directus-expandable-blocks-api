/**
 * Finds where items are used: reads the rows of every usage reference of their collection (see
 * usage-references.ts) straight from the database, in chunks of keys, so the count is complete whatever the
 * user may read. What the user may see of each usage is decided afterwards (usage-visibility.ts).
 *
 * Fail closed: a query that fails, or a relation that can reference the collection but cannot be read (its
 * collection is missing in the schema), marks the result as failed - the usage is then incomplete and must never
 * be taken for "not used".
 */
import type { Knex } from 'knex';
import type { PrimaryKey } from '@directus/types';
import type { Logger } from '../types/directus-api';
import { chunked, hasKey, uniqueKeys } from '../utils/schema-helpers';
import { findUsageReferences, relationName, type UsageReference, type UsageRelation, type UsageSchema } from './usage-references';

type Row = Record<string, unknown>;

/** A row that uses an item */
export interface FoundUsage {
    reference: UsageReference;
    /** Key of the used item, as string */
    itemKey: string;
    /** Key of the row that holds the item's key: the junction row, or the referencing item itself */
    rowKey: PrimaryKey;
    /** Key of the item that uses the item (the parent) */
    parentKey: PrimaryKey;
}

/** The usage of items */
export interface UsageSearchResult {
    usages: FoundUsage[];
    /** true when a usage query failed or a relation could not be read: the usage is incomplete */
    failed: boolean;
}

/** Unresolved relations already reported, per schema (Directus keeps one schema object until it changes) */
const reportedUnresolved = new WeakMap<object, Set<string>>();

/** Logs an unresolved relation once per schema: it is stale metadata, not a failure of the request */
function reportUnresolved(schema: UsageSchema, relation: UsageRelation, logger?: Logger): void {
    const reported = reportedUnresolved.get(schema) ?? new Set<string>();
    reportedUnresolved.set(schema, reported);
    if (reported.has(relationName(relation))) return;
    reported.add(relationName(relation));
    logger?.warn(
        { collection: relation.collection, field: relation.field, related_collection: relation.related_collection },
        'Usage search: a relation comes from a collection missing in the schema; usage of the collections it can reference is reported as incomplete'
    );
}

/** Columns a reference needs from its rows (only keys: every value shown is read with the user's permissions) */
function usageColumns(reference: UsageReference): string[] {
    return [...new Set([
        reference.primaryKeyField,
        reference.itemField,
        ...(reference.collectionField ? [reference.collectionField] : []),
        ...(reference.parent.keyField ? [reference.parent.keyField] : [])
    ])];
}

/**
 * The rows of a reference that hold one of the keys. An a2o stores the item's collection next to its key, and
 * the key as a string; any other relation stores the key with the type of the primary key.
 */
async function readRows(database: Knex, reference: UsageReference, collection: string, keys: readonly PrimaryKey[]): Promise<Row[]> {
    const query = database.select(usageColumns(reference)).from(reference.collection).whereIn(reference.itemField, [...keys]);
    if (reference.collectionField) query.where(reference.collectionField, collection);
    return await query;
}

/** Where a row uses an item; null for a row without item or parent (an orphaned junction row) */
function usageOf(reference: UsageReference, row: Row): FoundUsage | null {
    const itemKey = row[reference.itemField];
    const rowKey = row[reference.primaryKeyField];
    const parentKey = reference.parent.keyField ? row[reference.parent.keyField] : rowKey;
    if (!hasKey(itemKey) || !hasKey(rowKey) || !hasKey(parentKey)) return null;
    return { reference, itemKey: String(itemKey), rowKey, parentKey };
}

/** Every row that uses one of the items of a collection with the given keys */
export async function findUsages(
    database: Knex,
    schema: UsageSchema,
    collection: string,
    keys: readonly PrimaryKey[],
    logger?: Logger
): Promise<UsageSearchResult> {
    if (keys.length === 0) return { usages: [], failed: false };

    const { references, unresolved } = findUsageReferences(schema, collection);
    let failed = unresolved.length > 0;
    for (const relation of unresolved) reportUnresolved(schema, relation, logger);

    const rowsPerReference = await Promise.all(references.map(async (reference) => {
        const values = reference.collectionField ? uniqueKeys(keys.map(String)) : uniqueKeys(keys);
        const rows: Row[] = [];
        for (const chunk of chunked(values)) {
            try {
                rows.push(...await readRows(database, reference, collection, chunk));
            } catch (error) {
                failed = true;
                logger?.error(
                    { err: error, collection: reference.collection, field: reference.itemField, target: collection },
                    'Usage search: a usage query failed; usage is incomplete'
                );
            }
        }
        return rows;
    }));

    const usages: FoundUsage[] = [];
    references.forEach((reference, index) => {
        for (const row of rowsPerReference[index] ?? []) {
            const usage = usageOf(reference, row);
            if (usage) usages.push(usage);
        }
    });
    return { usages, failed };
}
