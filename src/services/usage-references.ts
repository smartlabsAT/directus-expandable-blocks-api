/**
 * Where an item of a collection can be used, read from the Directus schema (SchemaOverview).
 *
 * Every relation that can hold the key of an item of a collection C is a usage reference:
 * a. an M2A field: the a2o relation of its junction (`related_collection` null with an a2o collection field) -
 *    whatever collections it allows today: rows stay when the allowed collections change. The junction's other
 *    relation leads to the parent item and names the parent's alias field (`meta.one_field`).
 * b. an M2M (or translations) field: a junction relation pointing at C; the junction's other relation leads to
 *    the parent like above.
 * c. a plain M2O: a relation pointing at C from a collection that is no junction; the referencing item itself
 *    uses C, in its M2O field. This includes M2O fields whose O2M alias is shown on C (C's own children such as
 *    gallery items, or another collection's field with a reverse alias): deleting the item clears or cascades
 *    them, and clients up to expandable-blocks 1.3.6 base their delete check on this list.
 *
 * Fields of C itself are no usages of C: a junction whose other relation shows no field on its parent (an a2o,
 * or a relation without `one_field`) belongs to C's own M2A, M2M, translations or tags field.
 *
 * System collections are never described: a usage through a relation whose collection (the referencing or
 * junction collection) or parent collection is a `directus_*` collection is only counted (`countOnly`) - its
 * rows (sessions, shares, ...) can carry secrets as keys. The usage of a system collection itself is never
 * searched (it cannot be requested).
 *
 * Mirrors the relation model of expandable-blocks 1.4.0 (src/services/usage-relations.ts).
 */
import type { Relation, RelationMeta } from '@directus/types';
import { hasColumn, isSystemCollection } from '../utils/schema-helpers';

/** The parts of a Directus relation the usage search reads */
export type UsageRelation = Pick<Relation, 'collection' | 'field' | 'related_collection'> & {
    meta: Pick<RelationMeta, 'one_field' | 'one_collection_field' | 'junction_field' | 'sort_field'> | null;
};

/** The parts of a collection of the Directus schema the usage search reads */
export interface UsageCollection {
    primary: string;
    fields: Record<string, { alias?: boolean }>;
}

/** The parts of the Directus schema (SchemaOverview) the usage search reads */
export interface UsageSchema {
    collections: Record<string, UsageCollection>;
    relations: UsageRelation[];
}

/** Where the rows of a usage reference are shown */
export interface UsageParent {
    /** Collection of the item that uses the referenced item */
    collection: string;
    /** Field of a junction row holding the parent's key; null when the referencing row is the parent itself */
    keyField: string | null;
    /** The parent's field that shows the item: its M2A / M2M alias field, or the M2O field itself */
    field: string;
}

/** Rows of one collection that can hold the key of an item of the requested collection */
export interface UsageReference {
    /** Collection whose rows hold the key: a junction collection or the referencing collection itself */
    collection: string;
    /** Its primary key field */
    primaryKeyField: string;
    /** Field holding the item's key */
    itemField: string;
    /** Field holding the item's collection (the a2o of an M2A junction); null for a relation to one collection */
    collectionField: string | null;
    /** Sort field of the junction; null without one */
    sortField: string | null;
    /** Where its rows are shown */
    parent: UsageParent;
    /**
     * A usage through a system collection: its rows are only counted, from the item's key alone (never a row's own
     * key, its parent's key or any value), and always shown as restricted
     */
    countOnly: boolean;
}

/** The usage references of a collection, and the relations that point at it but cannot be read */
export interface UsageReferences {
    references: UsageReference[];
    /** Relations whose collection is missing from the schema: their rows cannot be checked (fail closed) */
    unresolved: UsageRelation[];
}

/** Whether a relation can hold keys of the collection (rule a: any a2o, rules b/c: a relation pointing at it) */
function holdsCollection(relation: UsageRelation, collection: string): boolean {
    if (relation.related_collection) return relation.related_collection === collection;
    return !!relation.meta?.one_collection_field;
}

/** A stable name of a relation, e.g. for logging it once */
export function relationName(relation: UsageRelation): string {
    return `${relation.collection}.${relation.field}`;
}

/**
 * Where the rows of a relation are shown. undefined: the junction belongs to a field of the referenced
 * collection itself (no usage).
 */
function shownAt(
    schema: UsageSchema,
    relation: UsageRelation
): { parent: UsageParent; sortField: string | null } | undefined {
    const junctionField = relation.meta?.junction_field;
    const other = junctionField
        ? schema.relations.find((candidate) => candidate.collection === relation.collection && candidate.field === junctionField)
        : undefined;
    if (!other) {
        // No junction (or a junction whose other relation is gone): the referencing row is the parent itself
        return { parent: { collection: relation.collection, keyField: null, field: relation.field }, sortField: null };
    }
    const field = other.meta?.one_field;
    if (!other.related_collection || !field) return undefined;
    const sortField = other.meta?.sort_field;
    return {
        parent: { collection: other.related_collection, keyField: other.field, field },
        sortField: hasColumn(schema.collections[relation.collection], sortField) ? sortField : null
    };
}

/** Every relation of the schema that can hold the key of an item of the collection (see the file comment) */
export function findUsageReferences(schema: UsageSchema, collection: string): UsageReferences {
    const references: UsageReference[] = [];
    const unresolved: UsageRelation[] = [];
    if (isSystemCollection(collection)) return { references, unresolved };
    for (const relation of schema.relations) {
        if (!holdsCollection(relation, collection)) continue;
        const shown = shownAt(schema, relation);
        if (!shown) continue;
        const primaryKeyField = schema.collections[relation.collection]?.primary;
        if (!primaryKeyField) {
            unresolved.push(relation);
            continue;
        }
        references.push({
            collection: relation.collection,
            primaryKeyField,
            itemField: relation.field,
            collectionField: relation.related_collection ? null : relation.meta?.one_collection_field ?? null,
            sortField: shown.sortField,
            parent: shown.parent,
            countOnly: isSystemCollection(relation.collection) || isSystemCollection(shown.parent.collection)
        });
    }
    return { references, unresolved };
}
