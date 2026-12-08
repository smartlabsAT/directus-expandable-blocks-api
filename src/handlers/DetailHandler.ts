import type { Item, PrimaryKey } from '@directus/types';
import type {
    DirectusRequest,
    DirectusResponse,
    ItemsService,
    Logger
} from '../types/directus-api';
import type { ItemWithUsage, UsageLocation, UsageSummary } from '../types/common';
import type { ServiceFactory } from '../factories/ServiceFactory';
import type { UsageSchema } from '../services/usage-references';
import { findUsageLocations } from '../services/usage-locations';
import { describeParents } from '../services/parent-details';
import { errorStatus, ForbiddenRequestError } from '../utils/errors';

const BAD_REQUEST_STATUS = 400;
const INTERNAL_ERROR_STATUS = 500;
/** Field selection that reads every field the user may read */
const ALL_FIELDS = '*';
/** Separates the names of a field selection given as a string */
const FIELD_SEPARATOR = ',';
/** Separates the levels of a nested field (not supported: only fields of the items themselves are read) */
const NESTED_FIELD_SEPARATOR = '.';

/** A list of primary keys: strings and finite numbers (0 included) */
function isKeyList(value: unknown): value is PrimaryKey[] {
    return Array.isArray(value) && value.every((key) =>
        typeof key === 'string' || (typeof key === 'number' && Number.isFinite(key)));
}

const hasKey = (value: unknown): value is PrimaryKey =>
    (typeof value === 'string' && value !== '') || (typeof value === 'number' && Number.isFinite(value));

/**
 * Handler for retrieving item details with usage tracking across the relations of the schema.
 * This is the core functionality that the native Directus API cannot provide.
 *
 * The items are read with the user's permissions. Their usage is counted completely (see usage-locations.ts);
 * titles and other values of the places that use them are only shown when the user can read them.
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
            if (status < INTERNAL_ERROR_STATUS) this.logger?.warn(context, 'DetailHandler: request refused');
            else this.logger?.error(context, 'DetailHandler: failed to load items');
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
        // Without accountability ItemsService reads with full access - never do that for a request
        const accountability = req.accountability;
        if (!accountability) throw new ForbiddenRequestError();

        const schema: UsageSchema | null = req.schema ?? await this.serviceFactory.loadSchema();
        if (!schema) throw new Error('Directus schema is not available');
        const primaryKeyField = schema.collections[collection]?.primary;
        if (!primaryKeyField) throw new ForbiddenRequestError();
        if (ids.length === 0) return [];

        const serviceOf = (name: string): ItemsService =>
            this.serviceFactory.getItemsService(name, { accountability, schema });
        const rows: Item[] = await serviceOf(collection).readMany(ids, { fields: this.itemFields(fields, primaryKeyField) });
        const items = rows.filter((row) => {
            if (hasKey(row[primaryKeyField])) return true;
            this.logger?.warn({ collection, primaryKeyField }, 'DetailHandler: skipping an item without primary key');
            return false;
        });

        const keys = items.map((item) => item[primaryKeyField] as PrimaryKey);
        const usage = await findUsageLocations(this.serviceFactory.getDatabase(), schema, collection, keys, this.logger);
        await describeParents([...usage.locations.values()].flat(), schema, serviceOf, this.logger);

        return items.map((item) => {
            const usageLocations = usage.locations.get(String(item[primaryKeyField])) ?? [];
            return {
                ...item,
                usage_locations: usageLocations,
                usage_summary: this.buildUsageSummary(usageLocations, usage.failed)
            };
        });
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
     * Build usage summary statistics. An incomplete usage (a failed query) may not be taken for "not used":
     * it is marked with error and can_delete false.
     */
    private buildUsageSummary(usageLocations: UsageLocation[], failed = false): UsageSummary {
        const byCollection: Record<string, number> = {};
        const byStatus: Record<string, number> = {};
        const byField: Record<string, number> = {};

        for (const location of usageLocations) {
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
            by_collection: byCollection,
            by_status: byStatus,
            by_field: byField,
            ...(failed ? { can_delete: false, error: true } : {})
        };
    }
}
