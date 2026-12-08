# Directus Expandable Blocks API

A focused Directus API extension for tracking item usage across the relations of your data model. This extension provides functionality that the native Directus API cannot offer in one request - finding where items are used throughout your content structure.

It is the optional companion of the [Expandable Blocks](https://github.com/smartlabsAT/directus-expandable-blocks) interface.

## Purpose

**"The API should only do what the native Directus API cannot."**

This extension focuses exclusively on relation/usage tracking - finding where content items are referenced across different collections through M2A, M2M and M2O relations.

## Compatibility

| Component | Support |
|---|---|
| Directus | 11.x and 12.x (`^11.0.0 \|\| ^12.0.0`) |
| Expandable Blocks up to 1.3.6 | Uses `POST /:collection/detail` to show where a block is used and for its delete check |
| Expandable Blocks 1.4.0 and later | Checks usage natively - the companion is optional. It only calls `GET /health` and, as a shortcut for item details, `POST /:collection/detail` (collections keyed by `id`) |

## Key Features

- **Usage Tracking**: Finds where an item is used in the stored relations, read from the Directus schema - no configured table names (links that exist only in a saved content version are not found)
- **Fail Closed**: A usage that cannot be checked completely is never reported as "not used"
- **Permission Aware**: Signed-in users only; items and every detail of a usage are read with the user's permissions
- **Any Primary Key**: Integer, UUID or string keys (e.g. `slug`), including `0`
- **Junction ID Support**: Returns junction row keys for proper relationship management
- **Minimal Surface Area**: Only essential endpoints, reducing maintenance burden

## Installation

```bash
# Install dependencies
pnpm install

# Build the extension
pnpm build

# Copy to your Directus extensions folder
cp -r dist /path/to/directus/extensions/expandable-blocks-api
```

## API Endpoints

### Health Check
```http
GET /expandable-blocks-api/health
```

Returns the API status and version - nothing else. This is the only route that answers without a signed-in user.

**Response:**
```json
{
  "status": "ok",
  "version": "0.4.0"
}
```

### Detail with Usage Tracking
```http
POST /expandable-blocks-api/:collection/detail
```

Load items with comprehensive usage information across the relations of the schema. This is the core functionality that native Directus API cannot provide.

Requires a signed-in user (403 otherwise). System collections (`directus_*`) are refused with 403.

**Request Body:**
```json
{
  "ids": [1, 2, 3],
  "fields": "id,name,status"  // Optional field selection
}
```

- `ids`: 1 to 1000 primary keys of the collection (numbers or non-empty strings; the primary key field is read from the schema); an empty or longer list is answered with 400, duplicates are read once
- `fields`: a comma-separated string or an array; only fields of the items themselves are read (nested fields such as `translations.*` are ignored, `*.*` reads every field) and the primary key is always included

**Response:**
```json
{
  "data": [
    {
      "id": 1,
      "name": "Item Name",
      "status": "published",
      "usage_locations": [
        {
          "id": 10,
          "collection": "pages",
          "title": "Homepage",
          "status": "published",
          "field": "blocks",
          "sort": 1,
          "path": "/home",
          "edit_url": "/admin/content/pages/10",
          "junction_id": 101  // Critical for relationship management
        },
        {
          "restricted": true,  // A usage the user cannot read: counted, nothing about it shown
          "title": "Restricted usage"  // Fixed text, the same for every restricted usage
        }
      ],
      "usage_summary": {
        "total_count": 2,
        "restricted_count": 1,
        "by_collection": { "pages": 1 },
        "by_status": { "published": 1 },
        "by_field": { "blocks": 1 }
      }
    }
  ],
  "meta": {
    "collection": "content_blocks",
    "total_count": 1,
    "timestamp": "2025-01-27T10:00:00.000Z"
  }
}
```

## Usage Tracking

The places where an item of a collection is used are read from the Directus schema of the request - every relation that can hold the item's key:

- **M2A fields**: rows of the junction whose collection field names the collection and whose item field holds the key - also rows of collections the field no longer allows (rows stay when the allowed collections change)
- **M2M fields**: rows of a junction pointing at the collection; the parent is found through the junction's other relation
- **M2O fields**: items of another collection referencing the item, including M2O fields shown as O2M on the collection (their items are cleared or deleted with it)

Fields of the collection itself (its own M2A, M2M, translations or tags fields) are not counted. A usage through a system collection (`directus_*` as referencing, junction or parent collection, e.g. a custom M2O on `directus_users`) is counted from the item's key alone - no key of a system row is loaded - and always listed as restricted.

Each usage location the user can read includes:
- `collection` / `id`: the parent item that uses the item (its primary key, whatever its name and type)
- `field`: the parent's field that shows the item - the M2A/M2M alias field, or the M2O field
- `junction_id`: the key of the junction row (M2A and M2M; critical for updates/deletes)
- `sort`: the junction's sort value, when the relation has a sort field and the user can read it
- `title`, `status`, `path`: the parent's title (`title`, `name`, `headline`, `label` or `heading`), its `status` value and `/` + its `slug` - each only when the user can read it
- `edit_url`: the admin app path of the parent item

A usage the user cannot read is listed as `{ "restricted": true, "title": "Restricted usage" }` - a fixed, generic title, without collection, key, field or any value. Restricted entries come after all visible entries of the item.

`usage_summary.total_count` is the number of locations, restricted ones included; `usage_summary.restricted_count` the number of restricted ones.

### Fail closed

The usage is counted with the database connection, so all stored relations are counted whatever the user may read. When a usage query fails, the item is never reported as "not used": its `usage_summary` carries `"can_delete": false` and `"error": true` together with the locations found so far, and the error is logged. A relation whose collection is missing in the schema (stale metadata) marks the collections it can reference the same way and is logged once per schema as a warning.

## Security

- **Signed-in users only**: every route except `GET /health` answers 403 to a request without a user. Directus gives a request without token the public role (`user: null`) - that is refused as well.
- **System collections**: they cannot be requested (`/detail` answers 403 for `directus_*`), and the usage search never describes rows of system collections - their rows (e.g. sessions) can carry secrets as keys. A usage through a system collection is only counted, from the item's key alone (neither the system row's key nor its parent's key is loaded), and listed as restricted. Reading the requested items follows Directus permissions like `/items`: their relational fields may return keys of system items the role can read.
- **Every detail checked with the user's permissions**: the items are read through Directus' ItemsService with the request's accountability. A usage is only described when the user can read, the same way, the row that holds the item's key including the fields that hold it (the junction row with its item and parent fields, or the referencing item with its M2O field) and - for a junction - the parent item with the alias field that shows the item. Otherwise it is anonymized to `{ "restricted": true, "title": "Restricted usage" }` and listed after all visible entries; a failing check anonymizes as well. Sort, title, status and path are each read in a selection of their own. Admins see every usage except those through system collections.
- **No internals in server errors**: a 5xx answer carries only `An unexpected error occurred`; the error itself (its message can hold SQL and bindings) is logged with its context. Client errors (4xx) keep their message.

### Known limitations

- Expandable Blocks up to 1.3.6 compare only the parent's key with the current item: a usage in another collection with the same key counts as "on this page". They also ignore `can_delete` and `error`, so when a usage query fails and nothing was found they still show the item as unused. Upgrade to Expandable Blocks 1.4.0, which checks usage natively.
- Links that exist only in a saved content version (not yet promoted) are not found.
- On a database with case-insensitive collation, a usage whose stored key differs from the item's key only in case can be missed.
- Parent titles come from the first of `title`, `name`, `headline`, `label` or `heading`; the collection's display template is not used.

## Performance

- **Batch Loading**: One usage query per relation for all requested items (per chunk of 500 keys)
- **Chunked Reads**: Items, referencing rows and parents are read through ItemsService in chunks of 500 keys

## Requirements

- Directus 11.x or 12.x
- Expandable Blocks interface extension (optional for 1.4.0 and later, see Compatibility)
- Node.js 20.19 or higher for development

## Development

```bash
# Install dependencies
pnpm install

# Development mode with auto-reload
pnpm dev

# Run tests
pnpm test -- --run

# Build for production
pnpm build
```

## Architecture

```
src/
├── index.ts                 # Main endpoint definition (2 endpoints only)
├── handlers/
│   └── DetailHandler.ts     # Detail endpoint: items with their usage
├── services/
│   ├── usage-references.ts  # Relations that can hold an item's key (from the schema)
│   ├── usage-locations.ts   # Usage queries, fail closed
│   ├── usage-visibility.ts  # Which usages the user may see
│   ├── parent-details.ts    # Sort, title, status, path with the user's permissions
│   └── item-reads.ts        # Chunked ItemsService reads
├── utils/
│   ├── errors.ts            # Forbidden error and status helpers
│   └── schema-helpers.ts    # Key, chunk and schema helpers
├── factories/
│   └── ServiceFactory.ts    # Service instantiation
├── middleware/
│   ├── error-handler.ts     # Error handling
│   ├── rate-limit.ts        # Rate limiting
│   ├── require-user.ts      # Signed-in users only (all routes but /health)
│   └── security-headers.ts  # Security headers
└── types/                   # TypeScript definitions
```

## Philosophy

This extension follows the principle of doing only what Directus cannot do natively. By focusing exclusively on relation/usage tracking, we maintain:

- **Less code** = Less maintenance = Fewer bugs
- **Clear purpose** = Easier to understand
- **Focused functionality** = Better performance
- **Minimal API surface** = Reduced security risk

## License

MIT License - see LICENSE file for details

## Support

For issues, feature requests, or questions:
- Create an issue on [GitHub](https://github.com/smartlabsAT/directus-expandable-blocks-api/issues)
- Check the [Expandable Blocks documentation](https://github.com/smartlabsAT/directus-expandable-blocks)

## Credits

Developed by [SmartLabs AT](https://smartlabs.at) for the Directus community.