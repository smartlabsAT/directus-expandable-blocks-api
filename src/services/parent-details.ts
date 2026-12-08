/**
 * Details of the usages the user may see (usage-visibility.ts): the junction's sort value and the parent's title,
 * status and path. Each is read in a selection of its own through ItemsService with the request accountability,
 * so a field the user may not read only costs that detail.
 */
import type { PrimaryKey } from '@directus/types';
import type { UsageLocation } from '../types/common';
import type { Logger } from '../types/directus-api';
import { groupBy, hasColumn, isSystemCollection } from '../utils/schema-helpers';
import { readRowsByKey, type ItemsReaderFactory } from './item-reads';
import type { FoundUsage } from './usage-locations';
import type { UsageSchema } from './usage-references';

/** Fields that can hold the title of an item, in order of preference (as in expandable-blocks) */
export const TITLE_FIELDS = ['title', 'name', 'headline', 'label', 'heading'] as const;
/** Field holding the status of an item */
const STATUS_FIELD = 'status';
/** Field the path of an item is built from */
const SLUG_FIELD = 'slug';
/** Admin app path of the items of a collection */
const CONTENT_PATH = '/admin/content';

/** A usage the user may see and the location it is shown as */
export interface VisibleUsage {
    usage: FoundUsage;
    location: UsageLocation;
}

/** Admin app path of an item of a (non-system) collection */
export function editUrlOf(collection: string, key: PrimaryKey): string | undefined {
    if (isSystemCollection(collection)) return undefined;
    return `${CONTENT_PATH}/${encodeURIComponent(collection)}/${encodeURIComponent(String(key))}`;
}

const nonEmptyString = (value: unknown): string | undefined =>
    typeof value === 'string' && value.trim() !== '' ? value : undefined;

/** The sort values of the junction rows, read with the user's permissions */
async function addSortValues(entries: readonly VisibleUsage[], readerOf: ItemsReaderFactory, logger?: Logger): Promise<void> {
    const sorted = entries.filter((entry) => entry.usage.reference.sortField);
    await Promise.all([...groupBy(sorted, (entry) => entry.usage.reference)].map(async ([reference, group]) => {
        const sortField = reference.sortField!;
        const rows = await readRowsByKey(
            readerOf(reference.collection),
            reference.collection,
            reference.primaryKeyField,
            group.map((entry) => entry.usage.rowKey),
            [reference.primaryKeyField, sortField],
            logger
        );
        for (const entry of group) {
            const sort = rows.get(String(entry.usage.rowKey))?.[sortField];
            if (typeof sort === 'number') entry.location.sort = sort;
        }
    }));
}

/** One detail of the parents: the field it is read from and where it goes */
interface ParentDetail {
    field: string;
    apply(location: UsageLocation, value: string): void;
}

/** Title, status and path of the parents of one collection, each from a selection of its own */
async function addParentDetails(
    collection: string,
    locations: readonly UsageLocation[],
    schema: UsageSchema,
    readerOf: ItemsReaderFactory,
    logger?: Logger
): Promise<void> {
    const definition = schema.collections[collection];
    if (!definition) return;
    const titleField = TITLE_FIELDS.find((field) => hasColumn(definition, field));
    const details: ParentDetail[] = [
        ...(titleField ? [{ field: titleField, apply: (location: UsageLocation, value: string) => { location.title = value; } }] : []),
        { field: STATUS_FIELD, apply: (location, value) => { location.status = value; } },
        { field: SLUG_FIELD, apply: (location, value) => { location.path = `/${value}`; } }
    ];
    const keys = locations.map((location) => location.id);
    const reader = readerOf(collection);
    for (const detail of details.filter((candidate) => hasColumn(definition, candidate.field))) {
        const rows = await readRowsByKey(reader, collection, definition.primary, keys, [definition.primary, detail.field], logger);
        for (const location of locations) {
            const value = nonEmptyString(rows.get(String(location.id))?.[detail.field]);
            if (value !== undefined) detail.apply(location, value);
        }
    }
}

/** Adds edit_url, the junction's sort value and the parent's title, status and path to visible usages */
export async function describeUsages(
    entries: readonly VisibleUsage[],
    schema: UsageSchema,
    readerOf: ItemsReaderFactory,
    logger?: Logger
): Promise<void> {
    for (const { location } of entries) {
        const editUrl = editUrlOf(location.collection, location.id);
        if (editUrl) location.edit_url = editUrl;
    }
    const byCollection = groupBy(entries.map((entry) => entry.location), (location) => location.collection);
    await Promise.all([
        addSortValues(entries, readerOf, logger),
        ...[...byCollection].map(([collection, locations]) => addParentDetails(collection, locations, schema, readerOf, logger))
    ]);
}
