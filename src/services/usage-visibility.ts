/**
 * Which usages the user may see. The usage is counted from the database (usage-locations.ts); before anything
 * about a usage leaves the server, the user must be able to read - through ItemsService with the request
 * accountability - every part of it:
 * - the row that holds the item's key, including the fields that hold it: the junction row with its item (and
 *   collection) field and its parent field, or the referencing item with its M2O field
 * - for a junction, the parent item with the alias field that shows the item (its M2A / M2M field)
 * The values read must still name the item and the parent (a field the user may not read in this row comes
 * back empty). Anything that cannot be read, or whose check fails, is not visible: the caller anonymizes it.
 * An admin reads everything.
 */
import type { Item, PrimaryKey } from '@directus/types';
import type { Logger } from '../types/directus-api';
import { groupBy, sameKey } from '../utils/schema-helpers';
import { readRowsByKey, type ItemsReaderFactory } from './item-reads';
import type { FoundUsage } from './usage-locations';
import type { UsageReference, UsageSchema } from './usage-references';

/** What the visibility check needs */
export interface VisibilityContext {
    schema: UsageSchema;
    /** The collection whose items' usage is checked */
    collection: string;
    readerOf: ItemsReaderFactory;
    logger?: Logger;
}

/** Fields of the row that holds the item's key: its key, the item's key (and collection) and the parent's key */
function referencingFields(reference: UsageReference): string[] {
    return [...new Set([
        reference.primaryKeyField,
        reference.itemField,
        ...(reference.collectionField ? [reference.collectionField] : []),
        ...(reference.parent.keyField ? [reference.parent.keyField] : [])
    ])];
}

/** Whether a row read with the user's permissions still says that it uses the item in the parent */
function rowShowsUsage(row: Item | undefined, usage: FoundUsage, collection: string): boolean {
    const { reference } = usage;
    if (!row || !sameKey(row[reference.itemField], usage.itemKey)) return false;
    if (reference.collectionField && row[reference.collectionField] !== collection) return false;
    return !reference.parent.keyField || sameKey(row[reference.parent.keyField], usage.parentKey);
}

/** The usages whose rows the user can read with the fields that hold the item */
async function readableRows(usages: readonly FoundUsage[], context: VisibilityContext): Promise<Set<FoundUsage>> {
    const readable = new Set<FoundUsage>();
    await Promise.all([...groupBy(usages, (usage) => usage.reference)].map(async ([reference, group]) => {
        const rows = await readRowsByKey(
            context.readerOf(reference.collection),
            reference.collection,
            reference.primaryKeyField,
            group.map((usage) => usage.rowKey),
            referencingFields(reference),
            context.logger
        );
        for (const usage of group) {
            if (rowShowsUsage(rows.get(String(usage.rowKey)), usage, context.collection)) readable.add(usage);
        }
    }));
    return readable;
}

/**
 * The keys of the parents (of junction usages) the user can read with the alias field that shows the item, per
 * reference. A field the user may not read in a row comes back empty.
 */
async function readableParents(usages: readonly FoundUsage[], context: VisibilityContext): Promise<Map<UsageReference, Set<string>>> {
    const readable = new Map<UsageReference, Set<string>>();
    const junctionUsages = usages.filter((usage) => usage.reference.parent.keyField);
    await Promise.all([...groupBy(junctionUsages, (usage) => usage.reference)].map(async ([reference, group]) => {
        const { collection: parentCollection, field } = reference.parent;
        const primaryKeyField = context.schema.collections[parentCollection]?.primary;
        if (!primaryKeyField) return;
        const keys: PrimaryKey[] = group.map((usage) => usage.parentKey);
        const rows = await readRowsByKey(
            context.readerOf(parentCollection), parentCollection, primaryKeyField, keys, [primaryKeyField, field], context.logger
        );
        const shown = [...rows].filter(([, row]) => row[field] !== null && row[field] !== undefined).map(([key]) => key);
        readable.set(reference, new Set(shown));
    }));
    return readable;
}

/** The usages the user may see (see the file comment) */
export async function findVisibleUsages(usages: readonly FoundUsage[], context: VisibilityContext): Promise<Set<FoundUsage>> {
    const [rows, parents] = await Promise.all([readableRows(usages, context), readableParents(usages, context)]);
    const visible = new Set<FoundUsage>();
    for (const usage of rows) {
        if (!usage.reference.parent.keyField || parents.get(usage.reference)?.has(String(usage.parentKey))) visible.add(usage);
    }
    return visible;
}
