/**
 * Finds where items are used: reads the rows of every usage reference of their collection (see
 * usage-references.ts) straight from the database, in chunks of keys, so the count is complete whatever the
 * user may read. What the user may see of each usage is decided afterwards (usage-visibility.ts); a usage
 * through a system collection is only counted (`hidden`), from the item's key alone - no key of a system row
 * (its own key or its parent's) is ever loaded.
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
    /** Number of usages through system collections per item key (as string): shown as restricted only */
    hidden: Map<string, number>;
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

/**
 * Columns a reference needs from its rows - only keys: every value shown is read with the user's permissions.
 * A count-only reference (system collection) reads the item's key (and collection) only: neither the row's own
 * key nor its parent's key (e.g. a user id) is loaded.
 */
function usageColumns(reference: UsageReference): string[] {
    if (reference.countOnly) {
        return [reference.itemField, ...(reference.collectionField ? [reference.collectionField] : [])];
    }
    return [...new Set([
        reference.primaryKeyField,
        reference.itemField,
        ...(reference.collectionField ? [reference.collectionField] : []),
        ...(reference.parent.keyField ? [reference.parent.keyField] : [])
    ])];
}

/**
 * The rows of a reference that hold one of the keys. An a2o stores the item's collection next to its key, and
 * the key as a string; any other relation stores the key with the type of the primary key. For a count-only
 * reference, orphaned junction rows (no parent) are left out by the query, as its parent key is not loaded.
 */
async function readRows(database: Knex, reference: UsageReference, collection: string, keys: readonly PrimaryKey[]): Promise<Row[]> {
    const query = database.select(usageColumns(reference)).from(reference.collection).whereIn(reference.itemField, [...keys]);
    if (reference.collectionField) query.where(reference.collectionField, collection);
    if (reference.countOnly && reference.parent.keyField) query.whereNotNull(reference.parent.keyField);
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

/** The item a row of a count-only reference uses; null for a row without item (orphans are left out by readRows) */
function hiddenItemOf(reference: UsageReference, row: Row): string | null {
    const itemKey = row[reference.itemField];
    return hasKey(itemKey) ? String(itemKey) : null;
}

/** Every row that uses one of the items of a collection with the given keys */
export async function findUsages(
    database: Knex,
    schema: UsageSchema,
    collection: string,
    keys: readonly PrimaryKey[],
    logger?: Logger
): Promise<UsageSearchResult> {
    if (keys.length === 0) return { usages: [], hidden: new Map(), failed: false };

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
    const hidden = new Map<string, number>();
    references.forEach((reference, index) => {
        for (const row of rowsPerReference[index] ?? []) {
            if (reference.countOnly) {
                const itemKey = hiddenItemOf(reference, row);
                if (itemKey !== null) hidden.set(itemKey, (hidden.get(itemKey) ?? 0) + 1);
                continue;
            }
            const usage = usageOf(reference, row);
            if (usage) usages.push(usage);
        }
    });
    return { usages, hidden, failed };
}
