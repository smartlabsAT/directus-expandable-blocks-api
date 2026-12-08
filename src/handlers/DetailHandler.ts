import type { Item, PrimaryKey } from '@directus/types';
import type {
    DirectusRequest,
    DirectusResponse,
    ItemsService,
    Logger
} from '../types/directus-api';
import type { ItemUsageLocation, ItemWithUsage, RestrictedUsageLocation, UsageLocation, UsageSummary } from '../types/common';
import type { ServiceFactory } from '../factories/ServiceFactory';
import type { UsageSchema } from '../services/usage-references';
import { findUsages, type FoundUsage } from '../services/usage-locations';
import { findVisibleUsages } from '../services/usage-visibility';
import { describeUsages, type VisibleUsage } from '../services/parent-details';
import { errorStatus, ForbiddenRequestError, GENERIC_ERROR_MESSAGE, INTERNAL_ERROR_STATUS } from '../utils/errors';
import { chunked, hasKey, isSystemCollection, MAX_IDS_PER_REQUEST, uniqueKeys } from '../utils/schema-helpers';

const BAD_REQUEST_STATUS = 400;
/** Field selection that reads every field the user may read */
const ALL_FIELDS = '*';
/** Separates the names of a field selection given as a string */
const FIELD_SEPARATOR = ',';
/** Separates the levels of a nested field (not supported: only fields of the items themselves are read) */
const NESTED_FIELD_SEPARATOR = '.';

/** A list of primary keys: non-empty strings and finite numbers (0 included) */
function isKeyList(value: unknown): value is PrimaryKey[] {
    return Array.isArray(value) && value.every(hasKey);
}

/**
 * What the user sees of a usage they cannot read: that it exists. The title is fixed and generic - interfaces up
 * to 1.3.6 show it instead of `collection #id`, which they print when a location has no title.
 */
const RESTRICTED_LOCATION: Readonly<RestrictedUsageLocation> = Object.freeze({ restricted: true, title: 'Restricted usage' });

function isRestricted(location: ItemUsageLocation): location is RestrictedUsageLocation {
    return 'restricted' in location && location.restricted === true;
}

/**
 * Handler for retrieving item details with usage tracking across the relations of the schema.
 * This is the core functionality that the native Directus API cannot provide.
 *
 * Only signed-in users are served, and never for a system collection. The items are read with the user's
 * permissions. Their usage is counted completely (usage-locations.ts); a usage is only described when the user
 * can read every part of it (usage-visibility.ts), otherwise it is shown as `{ restricted: true }`.
 */
export class DetailHandler {
    constructor(private serviceFactory: ServiceFactory, private logger?: Logger) {}

    async handle(req: DirectusRequest, res: DirectusResponse): Promise<void> {
        // Express 5 types a route parameter as string | string[]; this route has a single :collection segment
        const collection = typeof req.params.collection === 'string' ? req.params.collection : undefined;
        const { ids, fields } = req.body ?? {};

        if (!isKeyList(ids)) {
            res.status(BAD_REQUEST_STATUS).json({ error: 'Invalid ids parameter' });
            return;
        }

        // Answered the same for every collection, before anything about it is looked at
        if (ids.length === 0) {
            res.status(BAD_REQUEST_STATUS).json({ error: 'ids must not be empty' });
            return;
        }

        if (ids.length > MAX_IDS_PER_REQUEST) {
            res.status(BAD_REQUEST_STATUS).json({ error: `At most ${MAX_IDS_PER_REQUEST} ids per request` });
            return;
        }

        if (!collection) {
            res.status(BAD_REQUEST_STATUS).json({ error: 'Collection parameter is required' });
            return;
        }

        try {
            this.logger?.debug({ collection, ids }, 'DetailHandler: loading items');
            const items = await this.loadItems(collection, ids, fields, req);
            this.logger?.debug({ collection, count: items.length }, 'DetailHandler: items loaded');
            res.json({
                data: items,
                meta: {
                    collection,
                    total_count: items.length,
                    timestamp: new Date().toISOString()
                }
            });
        } catch (error) {
            const status = errorStatus(error) ?? INTERNAL_ERROR_STATUS;
            const context = { err: error, collection };
            if (status >= INTERNAL_ERROR_STATUS) {
                // The message of a server error stays in the log: a database error carries SQL and bindings
                this.logger?.error(context, 'DetailHandler: failed to load items');
                res.status(status).json({ error: GENERIC_ERROR_MESSAGE });
                return;
            }
            this.logger?.warn(context, 'DetailHandler: request refused');
            res.status(status).json({
                error: 'Failed to load items',
                details: error instanceof Error ? error.message : 'Unknown error'
            });
        }
    }

    /**
     * Load the items with the user's permissions and add where each of them is used.
     * A collection that is not in the schema is answered like one the user may not read.
     */
    private async loadItems(
        collection: string,
        ids: PrimaryKey[],
        fields: string | string[] | undefined,
        req: DirectusRequest
    ): Promise<ItemWithUsage[]> {
        // Directus gives every request an accountability (public role: user null); only users are served
        const accountability = req.accountability;
        if (!accountability?.user) throw new ForbiddenRequestError();
        // System collections hold secrets (sessions, shares, ...): never through the companion
        if (isSystemCollection(collection)) throw new ForbiddenRequestError();

        const schema: UsageSchema | null = req.schema ?? await this.serviceFactory.loadSchema();
        if (!schema) throw new Error('Directus schema is not available');
        const primaryKeyField = schema.collections[collection]?.primary;
        if (!primaryKeyField) throw new ForbiddenRequestError();

        const serviceOf = (name: string): ItemsService =>
            this.serviceFactory.getItemsService(name, { accountability, schema });
        const itemFields = this.itemFields(fields, primaryKeyField);
        const rows: Item[] = [];
        for (const chunk of chunked(uniqueKeys(ids))) rows.push(...await serviceOf(collection).readMany(chunk, { fields: itemFields }));
        const items = rows.filter((row) => {
            if (hasKey(row[primaryKeyField])) return true;
            this.logger?.warn({ collection, primaryKeyField }, 'DetailHandler: skipping an item without primary key');
            return false;
        });

        const keys = items.map((item) => item[primaryKeyField] as PrimaryKey);
        const { usages, hidden, failed } = await findUsages(this.serviceFactory.getDatabase(), schema, collection, keys, this.logger);
        const visible = accountability.admin === true
            ? new Set(usages)
            : await findVisibleUsages(usages, { schema, collection, readerOf: serviceOf, logger: this.logger });
        const locations = this.locationsOf(usages, visible, hidden);
        await describeUsages(locations.visible, schema, serviceOf, this.logger);

        return items.map((item) => {
            const usageLocations = locations.byItem.get(String(item[primaryKeyField])) ?? [];
            return {
                ...item,
                usage_locations: usageLocations,
                usage_summary: this.buildUsageSummary(usageLocations, failed)
            };
        });
    }

    /**
     * The location of every usage, per item key: described when visible, else anonymized. Usages through system
     * collections (`hidden`) are always anonymized. The restricted entries come after all visible ones, so their
     * position does not tell which relation they belong to.
     */
    private locationsOf(usages: readonly FoundUsage[], visible: ReadonlySet<FoundUsage>, hidden: ReadonlyMap<string, number>): {
        byItem: Map<string, ItemUsageLocation[]>;
        visible: VisibleUsage[];
    } {
        const shownByItem = new Map<string, UsageLocation[]>();
        const restrictedByItem = new Map<string, number>(hidden);
        const described: VisibleUsage[] = [];
        for (const usage of usages) {
            if (!visible.has(usage)) {
                restrictedByItem.set(usage.itemKey, (restrictedByItem.get(usage.itemKey) ?? 0) + 1);
                continue;
            }
            const { parent } = usage.reference;
            const location: UsageLocation = { collection: parent.collection, id: usage.parentKey, field: parent.field };
            if (parent.keyField) location.junction_id = usage.rowKey;
            described.push({ usage, location });
            const list = shownByItem.get(usage.itemKey);
            if (list) list.push(location);
            else shownByItem.set(usage.itemKey, [location]);
        }

        const byItem = new Map<string, ItemUsageLocation[]>();
        for (const itemKey of new Set([...shownByItem.keys(), ...restrictedByItem.keys()])) {
            const restricted = Array.from({ length: restrictedByItem.get(itemKey) ?? 0 }, () => RESTRICTED_LOCATION);
            byItem.set(itemKey, [...(shownByItem.get(itemKey) ?? []), ...restricted]);
        }
        return { byItem, visible: described };
    }

    /** Fields to read: the requested fields of the items themselves, always with the primary key */
    private itemFields(fields: string | string[] | undefined, primaryKeyField: string): string[] {
        const selected = this.parseFields(fields);
        return selected.includes(ALL_FIELDS) || selected.includes(primaryKeyField) ? selected : [...selected, primaryKeyField];
    }

    /**
     * Parse field selection string/array into proper field list
     */
    private parseFields(fields?: string | string[]): string[] {
        if (typeof fields === 'string') {
            if (fields === ALL_FIELDS || fields.includes(`${ALL_FIELDS}${NESTED_FIELD_SEPARATOR}${ALL_FIELDS}`)) {
                return [ALL_FIELDS];
            }
            const selected = fields.split(FIELD_SEPARATOR)
                .map(f => f.trim())
                .filter(f => f !== '' && !f.includes(NESTED_FIELD_SEPARATOR));
            return selected.length > 0 ? selected : [ALL_FIELDS];
        }

        if (Array.isArray(fields)) {
            const selected = fields.filter(f => typeof f === 'string' && f !== '' && !f.includes(NESTED_FIELD_SEPARATOR));
            return selected.length > 0 ? selected : [ALL_FIELDS];
        }

        return [ALL_FIELDS];
    }

    /**
     * Build usage summary statistics. Restricted locations are counted, but not by collection, status or field.
     * An incomplete usage (a failed query) may not be taken for "not used": it is marked with error and
     * can_delete false.
     */
    private buildUsageSummary(usageLocations: ItemUsageLocation[], failed = false): UsageSummary {
        const byCollection: Record<string, number> = {};
        const byStatus: Record<string, number> = {};
        const byField: Record<string, number> = {};
        let restrictedCount = 0;

        for (const location of usageLocations) {
            if (isRestricted(location)) {
                restrictedCount++;
                continue;
            }

            // Count by collection
            byCollection[location.collection] = (byCollection[location.collection] || 0) + 1;

            // Count by status
            if (location.status) {
                byStatus[location.status] = (byStatus[location.status] || 0) + 1;
            }

            // Count by field
            if (location.field) {
                byField[location.field] = (byField[location.field] || 0) + 1;
            }
        }

        return {
            total_count: usageLocations.length,
            restricted_count: restrictedCount,
            by_collection: byCollection,
            by_status: byStatus,
            by_field: byField,
            ...(failed ? { can_delete: false, error: true } : {})
        };
    }
}
