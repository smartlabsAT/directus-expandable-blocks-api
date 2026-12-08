/**
 * In-memory stand-ins for the parts of Directus the DetailHandler uses: a knex query builder over plain
 * tables (strict value comparison, like typed columns) and ItemsService instances with simple permissions.
 */
import { vi, type Mock } from 'vitest';

export type Row = Record<string, unknown>;

interface FieldDefinition {
    alias: boolean;
}

export interface FakeCollection {
    primary: string;
    fields: Record<string, FieldDefinition>;
}

export interface FakeRelation {
    collection: string;
    field: string;
    related_collection: string | null;
    meta: {
        one_field: string | null;
        one_collection_field: string | null;
        one_allowed_collections: string[] | null;
        junction_field: string | null;
        sort_field: string | null;
    } | null;
}

export interface FakeSchema {
    collections: Record<string, FakeCollection>;
    relations: FakeRelation[];
}

/** A collection of the schema: its primary key, its columns and its alias fields */
export function collection(primary: string, columns: string[], aliases: string[] = []): FakeCollection {
    const fields: Record<string, FieldDefinition> = {};
    for (const column of [primary, ...columns]) fields[column] = { alias: false };
    for (const alias of aliases) fields[alias] = { alias: true };
    return { primary, fields };
}

/** A relation of the schema; `meta: null` is a foreign key without Directus metadata */
export function relation(
    many: string,
    field: string,
    related: string | null,
    meta: Partial<NonNullable<FakeRelation['meta']>> | null = {}
): FakeRelation {
    return {
        collection: many,
        field,
        related_collection: related,
        meta: meta === null ? null : {
            one_field: null,
            one_collection_field: null,
            one_allowed_collections: null,
            junction_field: null,
            sort_field: null,
            ...meta
        }
    };
}

/** A query the fake knex ran */
export interface RecordedQuery {
    table: string;
    columns: string[];
    where: Array<[string, unknown]>;
    whereIn: Array<[string, unknown[]]>;
    whereNotNull: string[];
}

/**
 * A knex stand-in for `select(columns).from(table).where(...).whereIn(...)`. Values are compared strictly, so
 * a string key does not match an integer column. Queries on `failingTables`, and queries `failsWhen` accepts,
 * reject.
 */
export function createFakeKnex(
    tables: Record<string, Row[]>,
    failingTables: string[] = [],
    failsWhen: (query: RecordedQuery) => boolean = () => false
) {
    const queries: RecordedQuery[] = [];
    const select = vi.fn((columns: string[]) => {
        const query: RecordedQuery = { table: '', columns: [...columns], where: [], whereIn: [], whereNotNull: [] };
        queries.push(query);
        const builder = {
            from(table: string) {
                query.table = table;
                return builder;
            },
            where(column: string, value: unknown) {
                query.where.push([column, value]);
                return builder;
            },
            whereIn(column: string, values: unknown[]) {
                query.whereIn.push([column, [...values]]);
                return builder;
            },
            whereNotNull(column: string) {
                query.whereNotNull.push(column);
                return builder;
            },
            then<T>(resolve: (rows: Row[]) => T, reject: (error: unknown) => T) {
                if (failingTables.includes(query.table) || failsWhen(query)) {
                    return Promise.reject(new Error(`relation "${query.table}" is broken`)).then(resolve, reject);
                }
                const rows = (tables[query.table] ?? [])
                    .filter((row) => query.where.every(([column, value]) => row[column] === value))
                    .filter((row) => query.whereIn.every(([column, values]) => values.includes(row[column])))
                    .filter((row) => query.whereNotNull.every((column) => row[column] !== null && row[column] !== undefined))
                    .map((row) => Object.fromEntries(query.columns.map((column) => [column, row[column]])));
                return Promise.resolve(rows).then(resolve, reject);
            }
        };
        return builder;
    });
    return { database: { select }, queries };
}

/** A Directus-like error with an HTTP status */
export class FakeForbiddenError extends Error {
    status = 403;
    constructor() {
        super("You don't have permission to access this.");
    }
}

/** What the current user may read (an admin reads everything) */
export interface FakePermissions {
    /** Collections the user cannot read at all (readMany throws 403) */
    forbiddenCollections?: string[];
    /** Rows the user cannot read, per collection, by primary key (filtered out like a permission filter) */
    hiddenKeys?: Record<string, Array<string | number>>;
    /** Fields the user cannot read, per collection (requesting one explicitly throws 403, `*` leaves it out) */
    hiddenFields?: Record<string, string[]>;
    /** Collections whose reads fail with an error other than 403 */
    failingCollections?: string[];
}

/**
 * ItemsService instances over the same tables. readMany matches keys like the database does for `_in`
 * (string or number of the same key) and returns the requested fields (`*`: every readable column).
 */
export function createFakeItemsServices(schema: FakeSchema, tables: Record<string, Row[]>, permissions: FakePermissions = {}) {
    const calls: Array<{ collection: string; accountability: unknown; keys: unknown[]; query: { fields?: string[] } }> = [];
    const getItemsService = vi.fn((name: string, context?: { accountability?: { admin?: boolean } | null }) => ({
        readMany: vi.fn(async (keys: Array<string | number>, query: { fields?: string[] } = {}) => {
            calls.push({ collection: name, accountability: context?.accountability, keys: [...keys], query });
            if (permissions.failingCollections?.includes(name)) throw new Error(`reading ${name} failed`);
            const admin = context?.accountability?.admin === true;
            if (!admin && permissions.forbiddenCollections?.includes(name)) throw new FakeForbiddenError();
            const definition = schema.collections[name];
            if (!definition) throw new FakeForbiddenError();
            const hiddenFields = admin ? [] : permissions.hiddenFields?.[name] ?? [];
            const requested = query.fields ?? ['*'];
            if (requested.some((field) => hiddenFields.includes(field))) throw new FakeForbiddenError();
            const hiddenKeys = (admin ? [] : permissions.hiddenKeys?.[name] ?? []).map(String);
            const wanted = keys.map(String);
            const fields = requested.includes('*')
                ? Object.keys(definition.fields).filter((field) => !definition.fields[field]!.alias && !hiddenFields.includes(field))
                : requested;
            return (tables[name] ?? [])
                .filter((row) => wanted.includes(String(row[definition.primary])))
                .filter((row) => !hiddenKeys.includes(String(row[definition.primary])))
                // An alias (O2M / M2A) field comes back as the list of its related keys
                .map((row) => Object.fromEntries(fields.map((field) => [field, row[field] ?? (definition.fields[field]?.alias ? [] : null)])));
        })
    }));
    return { getItemsService, calls };
}

/** A pino-like logger */
export interface FakeLogger {
    info: Mock;
    debug: Mock;
    warn: Mock;
    error: Mock;
}

export function createLogger(): FakeLogger {
    return { info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() };
}

/** An Express response stand-in */
export interface FakeResponse {
    status: Mock<(code: number) => FakeResponse>;
    json: Mock;
}

export function createResponse(): FakeResponse {
    const response: FakeResponse = {
        status: vi.fn(() => response),
        json: vi.fn()
    };
    return response;
}
