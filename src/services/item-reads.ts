/**
 * Reads of items with the user's permissions (an ItemsService with the request accountability), in chunks.
 */
import type { Item, PrimaryKey } from '@directus/types';
import type { Logger } from '../types/directus-api';
import { errorStatus, FORBIDDEN_STATUS } from '../utils/errors';
import { chunked, uniqueKeys } from '../utils/schema-helpers';

/** The part of an ItemsService the companion reads with */
export interface ItemsReader {
    readMany(keys: PrimaryKey[], query: { fields: string[] }): Promise<Item[]>;
}

/** An ItemsService of a collection with the request accountability */
export type ItemsReaderFactory = (collection: string) => ItemsReader;

/**
 * The rows the user can read, by key (as string). A chunk Directus refuses (a field or the collection the user
 * may not read) or that fails gives no rows: the caller treats them as not readable. Refusals are expected
 * (debug), other failures are logged as warnings.
 */
export async function readRowsByKey(
    reader: ItemsReader,
    collection: string,
    primaryKeyField: string,
    keys: readonly PrimaryKey[],
    fields: string[],
    logger?: Logger
): Promise<Map<string, Item>> {
    const rows = new Map<string, Item>();
    for (const chunk of chunked(uniqueKeys(keys))) {
        try {
            for (const row of await reader.readMany(chunk, { fields })) rows.set(String(row[primaryKeyField]), row);
        } catch (error) {
            const context = { err: error, collection, fields };
            if (errorStatus(error) === FORBIDDEN_STATUS) logger?.debug(context, 'Usage search: rows not readable');
            else logger?.warn(context, 'Usage search: reading rows failed');
        }
    }
    return rows;
}
