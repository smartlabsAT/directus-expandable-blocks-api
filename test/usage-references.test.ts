import { describe, it, expect, vi } from 'vitest';
import { findUsageReferences } from '../src/services/usage-references';
import { ServiceFactory } from '../src/factories/ServiceFactory';
import { collection, relation, type FakeSchema } from './helpers/fake-directus';

describe('findUsageReferences', () => {
    it('finds nested usage through an a2o, but not the own M2A field of the collection', () => {
        const schema: FakeSchema = {
            collections: {
                block_columns: collection('id', ['title'], ['items']),
                block_columns_items: collection('id', ['block_columns_id', 'item', 'collection', 'sort'])
            },
            relations: [
                relation('block_columns_items', 'block_columns_id', 'block_columns', {
                    one_field: 'items',
                    junction_field: 'item',
                    sort_field: 'sort'
                }),
                relation('block_columns_items', 'item', null, { one_collection_field: 'collection', junction_field: 'block_columns_id' })
            ]
        };

        expect(findUsageReferences(schema, 'block_columns')).toEqual({
            references: [{
                collection: 'block_columns_items',
                primaryKeyField: 'id',
                itemField: 'item',
                collectionField: 'collection',
                sortField: 'sort',
                parent: { collection: 'block_columns', keyField: 'block_columns_id', field: 'items' },
                countOnly: false
            }],
            unresolved: []
        });
    });

    it('takes the junction row itself as the parent when the junction has no other relation', () => {
        const schema: FakeSchema = {
            collections: {
                block_text: collection('id', ['content']),
                legacy_junction: collection('id', ['block_text_id', 'owner_id'])
            },
            relations: [relation('legacy_junction', 'block_text_id', 'block_text', { junction_field: 'owner_id' })]
        };

        expect(findUsageReferences(schema, 'block_text').references).toEqual([
            expect.objectContaining({
                collection: 'legacy_junction',
                itemField: 'block_text_id',
                parent: { collection: 'legacy_junction', keyField: null, field: 'block_text_id' }
            })
        ]);
    });

    it('ignores a sort field that is no column of the junction', () => {
        const schema: FakeSchema = {
            collections: {
                block_text: collection('id', ['content']),
                pages: collection('id', ['title'], ['blocks']),
                pages_m2a: collection('id', ['pages_id', 'item', 'collection'])
            },
            relations: [
                relation('pages_m2a', 'item', null, { one_collection_field: 'collection', junction_field: 'pages_id' }),
                relation('pages_m2a', 'pages_id', 'pages', { one_field: 'blocks', junction_field: 'item', sort_field: 'sort' })
            ]
        };

        expect(findUsageReferences(schema, 'block_text').references[0]!.sortField).toBeNull();
    });

    it('reports a relation from a collection missing in the schema as unresolved', () => {
        const schema: FakeSchema = {
            collections: { block_text: collection('id', ['content']) },
            relations: [relation('ghost_table', 'text_id', 'block_text')]
        };

        expect(findUsageReferences(schema, 'block_text')).toEqual({
            references: [],
            unresolved: [expect.objectContaining({ collection: 'ghost_table', field: 'text_id' })]
        });
    });
});

describe('ServiceFactory.loadSchema', () => {
    it('loads the schema through the endpoint context', async () => {
        const schema = { collections: {}, relations: [] };
        const getSchema = vi.fn(async () => schema);
        await expect(new ServiceFactory({ getSchema }).loadSchema()).resolves.toBe(schema);
        expect(getSchema).toHaveBeenCalledOnce();
    });

    it('falls back to a schema given with the context, else null', async () => {
        const schema = { collections: {}, relations: [] };
        await expect(new ServiceFactory({ schema }).loadSchema()).resolves.toBe(schema);
        await expect(new ServiceFactory({}).loadSchema()).resolves.toBeNull();
    });
});
