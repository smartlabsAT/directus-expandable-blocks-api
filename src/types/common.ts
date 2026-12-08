import type { PrimaryKey } from '@directus/types';

export interface ApiResponse<T> {
    data: T;
    meta?: Record<string, any>;
}

/** A place where an item is used that the user can read: the parent item and its field that holds the item */
export interface UsageLocation {
    /** Primary key of the parent item */
    id: PrimaryKey;
    /** Collection of the parent item */
    collection: string;
    /** Parent's title; missing when it has none or the user cannot read it */
    title?: string;
    /** Parent's `status` value; missing when it has none or the user cannot read it */
    status?: string;
    /** The parent's field that shows the item: its M2A / M2M alias field, or the M2O field itself */
    field: string;
    /** Sort value of the junction row */
    sort?: number;
    /** `/` + the parent's `slug` value */
    path?: string;
    /** Admin app path of the parent item */
    edit_url?: string;
    /** Primary key of the junction row (M2A and M2M usages) */
    junction_id?: PrimaryKey;
    /** No longer filled (it was specific to the `expandable_expandable` junction); kept for compatibility */
    area?: string;
}

/**
 * A place where an item is used that the user cannot read (the parent, the junction row or the referencing
 * field): counted, but nothing about it is shown - no collection, key, field or value
 */
export interface RestrictedUsageLocation {
    restricted: true;
    /** Fixed, generic title (nothing derived from data), shown by interfaces up to 1.3.6 */
    title: string;
}

/** An entry of `usage_locations` */
export type ItemUsageLocation = UsageLocation | RestrictedUsageLocation;

export interface UsageSummary {
    /** Number of usage locations, restricted ones included */
    total_count: number;
    /** Number of usage locations the user cannot read (`{ restricted: true }`) */
    restricted_count: number;
    by_collection: Record<string, number>;
    by_status: Record<string, number>;
    by_field?: Record<string, number>;
    /** false when the usage could not be checked completely (with `error`); missing means it may be deleted */
    can_delete?: boolean;
    /** true when a usage query failed: the locations are incomplete */
    error?: boolean;
}

export interface ItemWithUsage {
    [key: string]: any;
    usage_locations: ItemUsageLocation[];
    usage_summary: UsageSummary;
}
