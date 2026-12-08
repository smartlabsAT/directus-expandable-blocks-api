/**
 * Title, status and path of the items that use an item, read with the user's permissions (ItemsService with the
 * request accountability). A parent the user cannot read gets none of them (nor the junction's sort value) and is
 * marked `restricted`: no value of an item the user cannot read leaves the server, only keys.
 */
import type { Item, PrimaryKey } from '@directus/types';
import type { UsageLocation } from '../types/common';
import type { Logger } from '../types/directus-api';
import { errorStatus, FORBIDDEN_STATUS } from '../utils/errors';
import type { UsageCollection, UsageSchema } from './usage-references';

/** Fields that can hold the title of an item, in order of preference (as in expandable-blocks) */
export const TITLE_FIELDS = ['title', 'name', 'headline', 'label', 'heading'] as const;
/** Field holding the status of an item */
const STATUS_FIELD = 'status';
/** Field the path of an item is built from */
const SLUG_FIELD = 'slug';
/** Admin app path of the items of a collection */
const CONTENT_PATH = '/admin/content';
/** Prefix of the Directus system collections */
const SYSTEM_COLLECTION_PREFIX = 'directus_';
/** Admin app paths of the system collections whose items have an own page */
const SYSTEM_ITEM_PATHS: Readonly<Record<string, string>> = {
    directus_users: '/admin/users',
    directus_files: '/admin/files'
};

/** The part of an ItemsService the parents are read with */
export interface ItemsReader {
    readMany(keys: PrimaryKey[], query: { fields: string[] }): Promise<Item[]>;
}

/** An ItemsService of a collection with the request accountability */
export type ItemsReaderFactory = (collection: string) => ItemsReader;

/** Admin app path of an item; undefined for a system collection without an item page */
export function editUrlOf(collection: string, key: PrimaryKey): string | undefined {
    const encodedKey = encodeURIComponent(String(key));
    const systemPath = SYSTEM_ITEM_PATHS[collection];
    if (systemPath) return `${systemPath}/${encodedKey}`;
    if (collection.startsWith(SYSTEM_COLLECTION_PREFIX)) return undefined;
    return `${CONTENT_PATH}/${encodeURIComponent(collection)}/${encodedKey}`;
}

function hasColumn(definition: UsageCollection, field: string): boolean {
    const known = definition.fields[field];
    return !!known && known.alias !== true;
}

const nonEmptyString = (value: unknown): string | undefined =>
    typeof value === 'string' && value.trim() !== '' ? value : undefined;

/** Unique keys, compared as strings */
function uniqueKeys(keys: readonly PrimaryKey[]): PrimaryKey[] {
    return [...new Map(keys.map((key) => [String(key), key])).values()];
}

/**
 * The parents of a collection the user can read, by key (as string). Fields the user cannot read make Directus
 * refuse the whole request; the parents are then read with their key only (readable, without details). A
 * collection the user cannot read at all gives no parent.
 */
async function readParents(
    reader: ItemsReader,
    collection: string,
    primaryKeyField: string,
    detailFields: string[],
    keys: PrimaryKey[],
    logger?: Logger
): Promise<Map<string, Item>> {
    const attempts = detailFields.length > 0 ? [[primaryKeyField, ...detailFields], [primaryKeyField]] : [[primaryKeyField]];
    for (const fields of attempts) {
        try {
            const rows = await reader.readMany(keys, { fields });
            return new Map(rows.map((row) => [String(row[primaryKeyField]), row]));
        } catch (error) {
            const context = { err: error, collection, fields };
            if (errorStatus(error) === FORBIDDEN_STATUS) logger?.debug(context, 'Usage search: parent fields not readable');
            else logger?.warn(context, 'Usage search: reading the parents failed');
        }
    }
    return new Map();
}

/** Fills the details of the locations of one parent collection */
async function describeCollection(
    collection: string,
    locations: UsageLocation[],
    schema: UsageSchema,
    readerOf: ItemsReaderFactory,
    logger?: Logger
): Promise<void> {
    const definition = schema.collections[collection];
    const titleField = definition ? TITLE_FIELDS.find((field) => hasColumn(definition, field)) : undefined;
    const detailFields = definition
        ? [titleField, STATUS_FIELD, SLUG_FIELD].filter((field): field is string => !!field && hasColumn(definition, field))
        : [];
    const parents = definition
        ? await readParents(readerOf(collection), collection, definition.primary, [...new Set(detailFields)], uniqueKeys(locations.map((location) => location.id)), logger)
        : new Map<string, Item>();

    for (const location of locations) {
        const parent = parents.get(String(location.id));
        if (!parent) {
            // Only keys stay: the junction's sort value tells about the content of the parent as well
            delete location.sort;
            location.restricted = true;
            continue;
        }
        const title = titleField ? nonEmptyString(parent[titleField]) : undefined;
        if (title !== undefined) location.title = title;
        const status = nonEmptyString(parent[STATUS_FIELD]);
        if (status !== undefined) location.status = status;
        const slug = nonEmptyString(parent[SLUG_FIELD]);
        if (slug !== undefined) location.path = `/${slug}`;
    }
}

/**
 * Adds edit_url to every location and title, status and path of the parents the user can read (one read per
 * parent collection); marks the others as restricted. Changes the given locations.
 */
export async function describeParents(
    locations: readonly UsageLocation[],
    schema: UsageSchema,
    readerOf: ItemsReaderFactory,
    logger?: Logger
): Promise<void> {
    const byCollection = new Map<string, UsageLocation[]>();
    for (const location of locations) {
        const editUrl = editUrlOf(location.collection, location.id);
        if (editUrl) location.edit_url = editUrl;
        const group = byCollection.get(location.collection);
        if (group) group.push(location);
        else byCollection.set(location.collection, [location]);
    }
    await Promise.all([...byCollection].map(([collection, group]) => describeCollection(collection, group, schema, readerOf, logger)));
}
