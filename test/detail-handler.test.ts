import { describe, it, expect } from 'vitest';
import { DetailHandler } from '../src/handlers/DetailHandler';
import {
    collection,
    relation,
    createFakeKnex,
    createFakeItemsServices,
    createLogger,
    createResponse,
    type FakePermissions,
    type FakeSchema,
    type RecordedQuery,
    type Row
} from './helpers/fake-directus';
import { MAX_IDS_PER_REQUEST, MAX_KEYS_PER_QUERY } from '../src/utils/schema-helpers';

const ACCOUNTABILITY = { user: 'user-1', role: 'role-1', admin: false, app: true };
const ADMIN_ACCOUNTABILITY = { user: 'admin-1', role: 'admin-role', admin: true, app: true };
/** What Directus' authenticate middleware sets for a request without token */
const PUBLIC_ACCOUNTABILITY = { user: null, role: null, roles: [], admin: false, app: false };

/**
 * A data model with every kind of usage of `block_text`:
 * - pages.blocks: an M2A (a2o junction pages_m2a, sorted) that no longer allows block_text
 * - articles.content: a second M2A (a2o junction articles_blocks, no sort)
 * - sidebars.texts: an M2M (junction sidebars_block_text)
 * - teasers.text: a plain M2O without Directus metadata
 * - block_text.translations: block_text's own translations (no usage)
 */
function createSchema(): FakeSchema {
    return {
        collections: {
            block_text: collection('id', ['content'], ['translations']),
            block_hero: collection('id', ['headline']),
            pages: collection('id', ['title', 'status', 'slug'], ['blocks']),
            pages_m2a: collection('id', ['pages_id', 'item', 'collection', 'sort']),
            articles: collection('id', ['name', 'status'], ['content']),
            articles_blocks: collection('id', ['articles_id', 'item', 'collection']),
            sidebars: collection('id', ['label'], ['texts']),
            sidebars_block_text: collection('id', ['sidebars_id', 'block_text_id']),
            teasers: collection('id', ['heading', 'text']),
            block_text_translations: collection('id', ['block_text_id', 'languages_code']),
            languages: collection('code', ['name'])
        },
        relations: [
            relation('pages_m2a', 'item', null, {
                one_collection_field: 'collection',
                one_allowed_collections: ['block_hero'],
                junction_field: 'pages_id'
            }),
            relation('pages_m2a', 'pages_id', 'pages', { one_field: 'blocks', junction_field: 'item', sort_field: 'sort' }),
            relation('articles_blocks', 'item', null, {
                one_collection_field: 'collection',
                one_allowed_collections: ['block_text'],
                junction_field: 'articles_id'
            }),
            relation('articles_blocks', 'articles_id', 'articles', { one_field: 'content', junction_field: 'item' }),
            relation('sidebars_block_text', 'block_text_id', 'block_text', { junction_field: 'sidebars_id' }),
            relation('sidebars_block_text', 'sidebars_id', 'sidebars', { one_field: 'texts', junction_field: 'block_text_id' }),
            relation('teasers', 'text', 'block_text', null),
            relation('block_text_translations', 'block_text_id', 'block_text', {
                one_field: 'translations',
                junction_field: 'languages_code'
            }),
            relation('block_text_translations', 'languages_code', 'languages', { junction_field: 'block_text_id' })
        ]
    };
}

function createTables(): Record<string, Row[]> {
    return {
        block_text: [
            { id: 0, content: 'Zero' },
            { id: 1, content: 'One' },
            { id: 2, content: 'Two' },
            { id: 3, content: 'Unused' }
        ],
        block_hero: [{ id: 1, headline: 'Hero' }],
        pages: [
            { id: 10, title: 'Home', status: 'published', slug: 'home' },
            { id: 11, title: 'Secret', status: 'draft', slug: 'secret' }
        ],
        pages_m2a: [
            { id: 100, pages_id: 10, item: '1', collection: 'block_text', sort: 2 },
            { id: 101, pages_id: 10, item: '1', collection: 'block_hero', sort: 1 },
            { id: 102, pages_id: 11, item: '2', collection: 'block_text', sort: 1 },
            { id: 103, pages_id: null, item: '1', collection: 'block_text', sort: 3 },
            { id: 104, pages_id: 10, item: '0', collection: 'block_text', sort: 4 }
        ],
        articles: [{ id: 20, name: 'News', status: 'draft' }],
        articles_blocks: [{ id: 200, articles_id: 20, item: '1', collection: 'block_text' }],
        sidebars: [{ id: 30, label: 'Left' }],
        sidebars_block_text: [{ id: 300, sidebars_id: 30, block_text_id: 1 }],
        teasers: [{ id: 40, heading: 'Teaser', text: 1 }],
        block_text_translations: [{ id: 500, block_text_id: 1, languages_code: 'en' }],
        languages: [{ code: 'en', name: 'English' }]
    };
}

interface Setup {
    schema?: FakeSchema;
    tables?: Record<string, Row[]>;
    failingTables?: string[];
    failsWhen?: (query: RecordedQuery) => boolean;
    permissions?: FakePermissions;
}

function setup({ schema = createSchema(), tables = createTables(), failingTables = [], failsWhen, permissions = {} }: Setup = {}) {
    const knex = createFakeKnex(tables, failingTables, failsWhen);
    const items = createFakeItemsServices(schema, tables, permissions);
    const logger = createLogger();
    const serviceFactory = {
        getDatabase: () => knex.database,
        getItemsService: items.getItemsService,
        loadSchema: async () => schema
    };
    const handler = new DetailHandler(serviceFactory as any, logger);
    const response = createResponse();
    const run = async (collectionName: string, body: Record<string, unknown>, request: Record<string, unknown> = {}) => {
        await handler.handle({
            params: { collection: collectionName },
            body,
            accountability: ACCOUNTABILITY,
            schema,
            ...request
        } as any, response as any);
        return response.json.mock.calls.at(-1)?.[0];
    };
    return { run, response, logger, knex, items, schema, tables };
}

/** What a usage the user cannot read is listed as */
const RESTRICTED_LOCATION = { restricted: true, title: 'Restricted usage' };

/** The item of a response with the given key */
function itemOf(result: any, key: string | number, primaryKey = 'id') {
    return result.data.find((item: any) => item[primaryKey] === key);
}

describe('DetailHandler', () => {
    describe('request validation', () => {
        it('rejects a request without an ids array', async () => {
            const { run, response } = setup();
            const result = await run('block_text', { ids: null });
            expect(response.status).toHaveBeenCalledWith(400);
            expect(result).toEqual({ error: 'Invalid ids parameter' });
        });

        it('rejects ids that are no keys', async () => {
            for (const ids of [[1, { id: 2 }], [1, ''], [Number.NaN]]) {
                const { run, response } = setup();
                const result = await run('block_text', { ids });
                expect(response.status).toHaveBeenCalledWith(400);
                expect(result).toEqual({ error: 'Invalid ids parameter' });
            }
        });

        it('refuses an empty id list before looking at the collection', async () => {
            for (const collectionName of ['block_text', 'no_such_collection']) {
                const { run, response, items } = setup();
                const result = await run(collectionName, { ids: [] });
                expect(response.status).toHaveBeenCalledWith(400);
                expect(result).toEqual({ error: 'ids must not be empty' });
                expect(items.getItemsService).not.toHaveBeenCalled();
            }
        });

        it('refuses more ids than one request may carry', async () => {
            const { run, response, items } = setup();
            const result = await run('block_text', { ids: Array.from({ length: MAX_IDS_PER_REQUEST + 1 }, (_, index) => index + 1) });
            expect(response.status).toHaveBeenCalledWith(400);
            expect(result).toEqual({ error: `At most ${MAX_IDS_PER_REQUEST} ids per request` });
            expect(items.getItemsService).not.toHaveBeenCalled();
        });

        it('reads duplicate ids once', async () => {
            const { run, items } = setup();
            const result = await run('block_text', { ids: [1, 1, '1', 2] });
            expect(items.calls[0]!.keys).toHaveLength(2);
            expect(result.data.map((item: any) => item.id)).toEqual([1, 2]);
        });

        it('requires the collection parameter', async () => {
            const { run, response } = setup();
            const result = await run(null as any, { ids: [1] });
            expect(response.status).toHaveBeenCalledWith(400);
            expect(result).toEqual({ error: 'Collection parameter is required' });
        });

        it('answers a collection that is not in the schema like a forbidden one', async () => {
            const { run, response } = setup();
            const result = await run('no_such_collection', { ids: [1] });
            expect(response.status).toHaveBeenCalledWith(403);
            expect(result).toEqual({ error: 'Failed to load items', details: "You don't have permission to access this." });
        });

        it('refuses a request without a user (public role) or without accountability', async () => {
            for (const accountability of [PUBLIC_ACCOUNTABILITY, undefined]) {
                const { run, response, items, knex } = setup();
                const result = await run('block_text', { ids: [1] }, { accountability });
                expect(response.status).toHaveBeenCalledWith(403);
                expect(result).toEqual({ error: 'Failed to load items', details: "You don't have permission to access this." });
                expect(items.getItemsService).not.toHaveBeenCalled();
                expect(knex.queries).toHaveLength(0);
            }
        });

        it('refuses a system collection', async () => {
            const schema = createSchema();
            schema.collections.directus_users = collection('id', ['email']);
            schema.collections.directus_sessions = collection('token', ['user']);
            schema.relations.push(relation('directus_sessions', 'user', 'directus_users'));
            const tables = { ...createTables(), directus_users: [{ id: 'u-1', email: 'a@b.c' }], directus_sessions: [{ token: 'refresh-token', user: 'u-1' }] };
            const { run, response, items, knex } = setup({ schema, tables });

            const result = await run('directus_users', { ids: ['u-1'] }, { accountability: ADMIN_ACCOUNTABILITY });
            expect(response.status).toHaveBeenCalledWith(403);
            expect(JSON.stringify(result)).not.toContain('refresh-token');
            expect(items.getItemsService).not.toHaveBeenCalled();
            expect(knex.queries).toHaveLength(0);
        });
    });

    describe('items', () => {
        it('loads the items through ItemsService with the request accountability', async () => {
            const { run, items, knex } = setup();
            const result = await run('block_text', { ids: [1, 2] });

            expect(items.calls[0]).toMatchObject({ collection: 'block_text', accountability: ACCOUNTABILITY, keys: [1, 2] });
            expect(knex.queries.some((query) => query.table === 'block_text')).toBe(false);
            expect(result.data.map((item: any) => item.content)).toEqual(['One', 'Two']);
            expect(result.meta).toEqual({ collection: 'block_text', total_count: 2, timestamp: expect.any(String) });
        });

        it('loads the schema itself when the request carries none', async () => {
            const { run } = setup();
            const result = await run('block_text', { ids: [1] }, { schema: undefined });
            expect(itemOf(result, 1).usage_summary.total_count).toBe(4);
        });

        it('requests the selected fields plus the primary key, without nested fields', async () => {
            const { run, items } = setup();
            await run('block_text', { ids: [1], fields: 'content,translations.*' });
            expect(items.calls[0]!.query.fields).toEqual(['content', 'id']);
        });

        it('requests every field for *.* (the default of interfaces up to 1.3.6)', async () => {
            const { run, items } = setup();
            await run('block_text', { ids: [1], fields: ['*.*'] });
            expect(items.calls[0]!.query.fields).toEqual(['*']);
        });

        it('only returns the items the user can read', async () => {
            const { run } = setup({ permissions: { hiddenKeys: { block_text: [2] } } });
            const result = await run('block_text', { ids: [1, 2] });
            expect(result.data.map((item: any) => item.id)).toEqual([1]);
        });

        it('passes a Directus error status on', async () => {
            const { run, response, logger } = setup({ permissions: { forbiddenCollections: ['block_text'] } });
            const result = await run('block_text', { ids: [1] });
            expect(response.status).toHaveBeenCalledWith(403);
            expect(result).toEqual({ error: 'Failed to load items', details: "You don't have permission to access this." });
            expect(logger.warn).toHaveBeenCalled();
            expect(logger.error).not.toHaveBeenCalled();
        });

        it('answers 500 with a generic message, never the database error', async () => {
            const { run, response, items, logger } = setup();
            const databaseError = new Error("select \"id\" from \"block_text\" where \"owner\" = 'secret-filter-value' - timeout");
            items.getItemsService.mockImplementationOnce(() => ({
                readMany: async () => {
                    throw databaseError;
                }
            }) as any);
            const result = await run('block_text', { ids: [1] });
            expect(response.status).toHaveBeenCalledWith(500);
            expect(result).toEqual({ error: 'An unexpected error occurred' });
            expect(JSON.stringify(result)).not.toContain('secret-filter-value');
            expect(logger.error).toHaveBeenCalledWith(expect.objectContaining({ err: databaseError, collection: 'block_text' }), expect.any(String));
        });
    });

    describe('usage search', () => {
        it('finds the usages of every relation of the schema with the parent field names', async () => {
            const { run } = setup();
            const result = await run('block_text', { ids: [1] });
            const item = itemOf(result, 1);

            expect(item.usage_locations).toEqual(expect.arrayContaining([
                expect.objectContaining({ collection: 'pages', id: 10, field: 'blocks', junction_id: 100, sort: 2 }),
                expect.objectContaining({ collection: 'articles', id: 20, field: 'content', junction_id: 200 }),
                expect.objectContaining({ collection: 'sidebars', id: 30, field: 'texts', junction_id: 300 }),
                expect.objectContaining({ collection: 'teasers', id: 40, field: 'text' })
            ]));
            expect(item.usage_locations).toHaveLength(4);
            expect(item.usage_summary).toEqual({
                total_count: 4,
                restricted_count: 0,
                by_collection: { pages: 1, articles: 1, sidebars: 1, teasers: 1 },
                by_status: { published: 1, draft: 1 },
                by_field: { blocks: 1, content: 1, texts: 1, text: 1 }
            });
        });

        it('reads the a2o junctions by collection and string key, other relations by typed key', async () => {
            const { run, knex } = setup();
            await run('block_text', { ids: ['1'] });

            const pagesQuery = knex.queries.find((query) => query.table === 'pages_m2a')!;
            expect(pagesQuery.where).toEqual([['collection', 'block_text']]);
            expect(pagesQuery.whereIn).toEqual([['item', ['1']]]);
            const teasersQuery = knex.queries.find((query) => query.table === 'teasers')!;
            expect(teasersQuery.whereIn).toEqual([['text', [1]]]);
        });

        it('leaves out the own translations, other collections with the same key and orphaned junction rows', async () => {
            const { run, knex } = setup();
            const result = await run('block_text', { ids: [1] });
            const locations = itemOf(result, 1).usage_locations;

            expect(knex.queries.some((query) => query.table === 'block_text_translations')).toBe(false);
            expect(locations.some((location: any) => location.collection === 'languages')).toBe(false);
            expect(locations.map((location: any) => location.junction_id)).not.toContain(101);
            expect(locations.map((location: any) => location.junction_id)).not.toContain(103);
        });

        it('finds a2o rows of a collection that is no longer among the allowed collections', async () => {
            const { run } = setup();
            const result = await run('block_text', { ids: [2] });
            expect(itemOf(result, 2).usage_locations).toEqual([
                expect.objectContaining({ collection: 'pages', id: 11, field: 'blocks', junction_id: 102 })
            ]);
        });

        it('fills title, status, path and edit url of a parent the user can read', async () => {
            const { run, items } = setup();
            const result = await run('block_text', { ids: [1] });
            const locations = itemOf(result, 1).usage_locations;

            expect(locations.find((location: any) => location.collection === 'pages')).toEqual({
                collection: 'pages',
                id: 10,
                field: 'blocks',
                junction_id: 100,
                sort: 2,
                title: 'Home',
                status: 'published',
                path: '/home',
                edit_url: '/admin/content/pages/10'
            });
            expect(locations.find((location: any) => location.collection === 'sidebars').title).toBe('Left');
            expect(locations.find((location: any) => location.collection === 'teasers').title).toBe('Teaser');
            const pagesReads = items.calls.filter((call) => call.collection === 'pages');
            expect(pagesReads.every((call) => call.accountability === ACCOUNTABILITY)).toBe(true);
            // Readability of the parent, then every detail in a selection of its own
            expect(pagesReads.map((call) => call.query.fields)).toEqual([['id', 'blocks'], ['id', 'title'], ['id', 'status'], ['id', 'slug']]);
        });

        it('keeps the title when the status field is not readable', async () => {
            const { run } = setup({ permissions: { hiddenFields: { pages: ['status'] } } });
            const result = await run('block_text', { ids: [1] });
            const page = itemOf(result, 1).usage_locations.find((location: any) => location.collection === 'pages');
            expect(page).toMatchObject({ title: 'Home', path: '/home' });
            expect(page).not.toHaveProperty('status');
        });

        it('counts usages through system collections as restricted, from keys only', async () => {
            const schema = createSchema();
            schema.collections.directus_users = collection('id', ['email', 'favorite_text'], ['texts']);
            schema.collections.block_text_owners = collection('id', ['block_text_id', 'directus_users_id']);
            schema.relations.push(
                relation('directus_users', 'favorite_text', 'block_text'),
                relation('block_text_owners', 'block_text_id', 'block_text', { junction_field: 'directus_users_id' }),
                relation('block_text_owners', 'directus_users_id', 'directus_users', { one_field: 'texts', junction_field: 'block_text_id' })
            );
            const tables = {
                ...createTables(),
                directus_users: [{ id: 'u-secret', email: 'a@b.c', favorite_text: 1 }],
                block_text_owners: [{ id: 910, block_text_id: 1, directus_users_id: 'u-secret' }, { id: 911, block_text_id: 1, directus_users_id: null }]
            };
            const { run, knex, items } = setup({ schema, tables });
            const result = await run('block_text', { ids: [1] }, { accountability: ADMIN_ACCOUNTABILITY });
            const item = itemOf(result, 1);

            expect(knex.queries.find((query) => query.table === 'directus_users')!.columns).toEqual(['favorite_text']);
            // No key of a system row is ever loaded: the orphan check (parent key set) is part of the query
            const ownersQuery = knex.queries.find((query) => query.table === 'block_text_owners')!;
            expect(ownersQuery.columns).toEqual(['block_text_id']);
            expect(ownersQuery.whereNotNull).toEqual(['directus_users_id']);
            expect(items.calls.map((call) => call.collection)).not.toContain('directus_users');
            expect(items.calls.map((call) => call.collection)).not.toContain('block_text_owners');
            expect(item.usage_summary).toMatchObject({ total_count: 6, restricted_count: 2 });
            expect(item.usage_locations.slice(-2)).toEqual([RESTRICTED_LOCATION, RESTRICTED_LOCATION]);
            expect(JSON.stringify(result)).not.toContain('u-secret');
            expect(JSON.stringify(result)).not.toContain('directus_');
        });

        it('lists restricted usages after all visible ones', async () => {
            const { run } = setup({ permissions: { forbiddenCollections: ['articles'] } });
            const result = await run('block_text', { ids: [1] });
            expect(itemOf(result, 1).usage_locations).toEqual([
                expect.objectContaining({ collection: 'pages' }),
                expect.objectContaining({ collection: 'sidebars' }),
                expect.objectContaining({ collection: 'teasers' }),
                RESTRICTED_LOCATION
            ]);
        });

        it('reports items without usage as not used', async () => {
            const { run } = setup();
            const result = await run('block_text', { ids: [3] });
            expect(itemOf(result, 3)).toMatchObject({
                usage_locations: [],
                usage_summary: { total_count: 0, restricted_count: 0, by_collection: {}, by_status: {}, by_field: {} }
            });
            expect(itemOf(result, 3).usage_summary).not.toHaveProperty('error');
        });

        it('keeps an item with the key 0 and finds its usage', async () => {
            const { run } = setup();
            const result = await run('block_text', { ids: [0] });
            expect(result.data).toHaveLength(1);
            expect(itemOf(result, 0).usage_locations).toEqual([
                expect.objectContaining({ collection: 'pages', id: 10, junction_id: 104 })
            ]);
        });

        it('lists an M2O whose O2M alias is shown on the collection (its children are cleared or deleted with it)', async () => {
            const schema = createSchema();
            schema.collections.block_text!.fields.notes = { alias: true };
            schema.collections.block_text_notes = collection('id', ['block_text_id', 'note']);
            schema.relations.push(relation('block_text_notes', 'block_text_id', 'block_text', { one_field: 'notes' }));
            const tables = { ...createTables(), block_text_notes: [{ id: 600, block_text_id: 3, note: 'Child' }] };
            const { run } = setup({ schema, tables });

            const result = await run('block_text', { ids: [3] });
            expect(itemOf(result, 3).usage_locations).toEqual([
                expect.objectContaining({ collection: 'block_text_notes', id: 600, field: 'block_text_id' })
            ]);
        });
    });

    describe('primary keys from the schema', () => {
        function slugSetup() {
            const schema: FakeSchema = {
                collections: {
                    snippets: collection('slug', ['text']),
                    pages: collection('id', ['title'], ['blocks']),
                    pages_m2a: collection('key', ['pages_id', 'item', 'collection']),
                    teasers: collection('uuid', ['heading', 'snippet'])
                },
                relations: [
                    relation('pages_m2a', 'item', null, { one_collection_field: 'collection', junction_field: 'pages_id' }),
                    relation('pages_m2a', 'pages_id', 'pages', { one_field: 'blocks', junction_field: 'item' }),
                    relation('teasers', 'snippet', 'snippets')
                ]
            };
            const tables: Record<string, Row[]> = {
                snippets: [{ slug: 'intro', text: 'Hello' }, { slug: 'outro', text: 'Bye' }],
                pages: [{ id: 10, title: 'Home' }],
                pages_m2a: [{ key: 'j-1', pages_id: 10, item: 'intro', collection: 'snippets' }],
                teasers: [{ uuid: 'a-b-c', heading: 'Teaser', snippet: 'intro' }]
            };
            return setup({ schema, tables });
        }

        it('works for a collection keyed by slug', async () => {
            const { run, items, knex } = slugSetup();
            const result = await run('snippets', { ids: ['intro'], fields: 'text' });

            expect(items.calls[0]).toMatchObject({ collection: 'snippets', keys: ['intro'], query: { fields: ['text', 'slug'] } });
            expect(knex.queries.every((query) => !query.columns.includes('id'))).toBe(true);
            const item = itemOf(result, 'intro', 'slug');
            expect(item.text).toBe('Hello');
            expect(item.usage_locations).toEqual([
                expect.objectContaining({ collection: 'pages', id: 10, field: 'blocks', junction_id: 'j-1', title: 'Home' }),
                expect.objectContaining({ collection: 'teasers', id: 'a-b-c', field: 'snippet', title: 'Teaser' })
            ]);
            expect(item.usage_summary.total_count).toBe(2);
        });
    });

    describe('fail closed', () => {
        it('marks every item as not deletable with an error when a usage query fails, keeping the locations found', async () => {
            const { run, logger } = setup({ failingTables: ['articles_blocks'] });
            const result = await run('block_text', { ids: [1, 3] });

            const used = itemOf(result, 1);
            expect(used.usage_summary).toMatchObject({ total_count: 3, can_delete: false, error: true });
            expect(used.usage_locations.map((location: any) => location.collection).sort()).toEqual(['pages', 'sidebars', 'teasers']);
            expect(itemOf(result, 3).usage_summary).toMatchObject({ total_count: 0, can_delete: false, error: true });
            expect(logger.error).toHaveBeenCalledWith(
                expect.objectContaining({ collection: 'articles_blocks', field: 'item' }),
                expect.any(String)
            );
        });

        it('fails closed for a relation from a collection missing in the schema, warning once per schema', async () => {
            const schema = createSchema();
            schema.relations.push(relation('ghost_table', 'text_id', 'block_text'));
            const { run, logger } = setup({ schema });

            const first = await run('block_text', { ids: [1] });
            const second = await run('block_text', { ids: [1] });
            expect(itemOf(first, 1).usage_summary).toMatchObject({ total_count: 4, can_delete: false, error: true });
            expect(itemOf(second, 1).usage_summary).toMatchObject({ can_delete: false, error: true });
            expect(logger.warn).toHaveBeenCalledTimes(1);
            expect(logger.warn).toHaveBeenCalledWith(expect.objectContaining({ collection: 'ghost_table', field: 'text_id' }), expect.any(String));
            expect(logger.error).not.toHaveBeenCalled();
        });

        it('does not fail other collections for a relation that cannot reference them', async () => {
            const schema = createSchema();
            schema.relations.push(relation('ghost_table', 'text_id', 'block_text'));
            const { run } = setup({ schema });
            const result = await run('block_hero', { ids: [1] });
            expect(itemOf(result, 1).usage_summary).not.toHaveProperty('error');
        });

        it('fails closed when one chunk of a usage query fails', async () => {
            const tables = createTables();
            tables.block_text = Array.from({ length: MAX_KEYS_PER_QUERY + 1 }, (_, index) => ({ id: index + 1, content: `T${index + 1}` }));
            const { run, knex } = setup({
                tables,
                failsWhen: (query) => query.table === 'teasers' && query.whereIn[0]![1].length === 1
            });
            const result = await run('block_text', { ids: tables.block_text.map((row) => row.id) });

            expect(knex.queries.filter((query) => query.table === 'teasers').map((query) => query.whereIn[0]![1].length))
                .toEqual([MAX_KEYS_PER_QUERY, 1]);
            expect(itemOf(result, 1).usage_summary).toMatchObject({ total_count: 4, can_delete: false, error: true });
        });
    });

    describe('chunked reads', () => {
        it('reads items, usage rows and referencing rows in chunks', async () => {
            const tables = createTables();
            tables.block_text = Array.from({ length: MAX_KEYS_PER_QUERY + 1 }, (_, index) => ({ id: index + 1, content: `T${index + 1}` }));
            tables.teasers = Array.from({ length: MAX_KEYS_PER_QUERY + 1 }, (_, index) => ({ id: 1000 + index, heading: `Teaser ${index}`, text: 1 }));
            const { run, knex, items } = setup({ tables });
            const result = await run('block_text', { ids: tables.block_text.map((row) => row.id) });

            const sizes = (collectionName: string, fields: string[]) => items.calls
                .filter((call) => call.collection === collectionName && JSON.stringify(call.query.fields) === JSON.stringify(fields))
                .map((call) => call.keys.length);
            expect(sizes('block_text', ['*'])).toEqual([MAX_KEYS_PER_QUERY, 1]);
            expect(knex.queries.filter((query) => query.table === 'pages_m2a').map((query) => query.whereIn[0]![1].length))
                .toEqual([MAX_KEYS_PER_QUERY, 1]);
            expect(sizes('teasers', ['id', 'text'])).toEqual([MAX_KEYS_PER_QUERY, 1]);
            expect(sizes('teasers', ['id', 'heading'])).toEqual([MAX_KEYS_PER_QUERY, 1]);
            expect(result.data).toHaveLength(MAX_KEYS_PER_QUERY + 1);
            expect(itemOf(result, 1).usage_summary.total_count).toBe(MAX_KEYS_PER_QUERY + 4);
        });
    });

    describe('permissions on usages', () => {
        // Fixed and generic: nothing derived from data; interfaces up to 1.3.6 show the title instead of `collection #id`
        const RESTRICTED = RESTRICTED_LOCATION;

        function locationsOf(result: any, key: number) {
            return itemOf(result, key).usage_locations;
        }

        it('anonymizes a usage in a parent the user cannot read', async () => {
            const { run } = setup({ permissions: { hiddenKeys: { pages: [11] } } });
            const result = await run('block_text', { ids: [1, 2] });

            expect(locationsOf(result, 2)).toEqual([RESTRICTED]);
            expect(itemOf(result, 2).usage_summary).toEqual({
                total_count: 1,
                restricted_count: 1,
                by_collection: {},
                by_status: {},
                by_field: {}
            });
            const readable = locationsOf(result, 1).find((location: any) => location.collection === 'pages');
            expect(readable).toMatchObject({ id: 10, title: 'Home' });
            expect(readable).not.toHaveProperty('restricted');
        });

        it('anonymizes every usage in a collection the user cannot read', async () => {
            const { run } = setup({ permissions: { forbiddenCollections: ['articles'] } });
            const result = await run('block_text', { ids: [1] });
            const locations = locationsOf(result, 1);

            expect(locations).toContainEqual(RESTRICTED);
            expect(locations.some((location: any) => location.collection === 'articles')).toBe(false);
            expect(itemOf(result, 1).usage_summary).toMatchObject({ total_count: 4, restricted_count: 1 });
            expect(itemOf(result, 1).usage_summary).not.toHaveProperty('error');
        });

        it('anonymizes a usage whose referencing field the user cannot read, though the parent is readable', async () => {
            const { run } = setup({ permissions: { hiddenFields: { pages_m2a: ['item'], teasers: ['text'] } } });
            const result = await run('block_text', { ids: [1] });
            const locations = locationsOf(result, 1);

            expect(locations.filter((location: any) => location.restricted)).toEqual([RESTRICTED, RESTRICTED]);
            expect(locations.map((location: any) => location.collection).filter(Boolean).sort()).toEqual(['articles', 'sidebars']);
        });

        it("anonymizes a usage whose parent field (the parent's M2A / M2M alias) the user cannot read", async () => {
            const { run } = setup({ permissions: { hiddenFields: { pages: ['blocks'] } } });
            const result = await run('block_text', { ids: [1] });
            const locations = locationsOf(result, 1);

            expect(locations.some((location: any) => location.collection === 'pages')).toBe(false);
            expect(locations.at(-1)).toEqual(RESTRICTED);
            expect(itemOf(result, 1).usage_summary.restricted_count).toBe(1);
        });

        it('anonymizes a usage through a junction collection the user cannot read', async () => {
            const { run } = setup({ permissions: { forbiddenCollections: ['sidebars_block_text'] } });
            const result = await run('block_text', { ids: [1] });
            const locations = locationsOf(result, 1);

            expect(locations).toContainEqual(RESTRICTED);
            expect(locations.some((location: any) => location.collection === 'sidebars')).toBe(false);
            expect(itemOf(result, 1).usage_summary.restricted_count).toBe(1);
        });

        it('anonymizes a usage when its readability cannot be checked', async () => {
            const { run, logger } = setup({ permissions: { failingCollections: ['pages_m2a'] } });
            const result = await run('block_text', { ids: [1] });
            const locations = locationsOf(result, 1);

            expect(locations).toContainEqual(RESTRICTED);
            expect(locations.some((location: any) => location.collection === 'pages')).toBe(false);
            expect(logger.warn).toHaveBeenCalledWith(expect.objectContaining({ collection: 'pages_m2a' }), expect.any(String));
        });

        it('shows everything to an admin', async () => {
            const permissions: FakePermissions = {
                forbiddenCollections: ['articles', 'sidebars_block_text'],
                hiddenKeys: { pages: [10] },
                hiddenFields: { teasers: ['text'] }
            };
            const { run } = setup({ permissions });
            const result = await run('block_text', { ids: [1] }, { accountability: ADMIN_ACCOUNTABILITY });

            expect(locationsOf(result, 1).map((location: any) => location.title).sort()).toEqual(['Home', 'Left', 'News', 'Teaser']);
            expect(itemOf(result, 1).usage_summary.restricted_count).toBe(0);
        });

        it('shows a readable parent whose title field the user cannot read without title, not restricted', async () => {
            const { run } = setup({ permissions: { hiddenFields: { pages: ['title'] } } });
            const result = await run('block_text', { ids: [1] });
            const page = locationsOf(result, 1).find((location: any) => location.collection === 'pages');
            expect(page).toMatchObject({ id: 10, status: 'published' });
            expect(page).not.toHaveProperty('title');
            expect(page).not.toHaveProperty('restricted');
        });
    });
});
