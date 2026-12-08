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

- **Usage Tracking**: Finds every place an item is used, read from the Directus schema - no configured table names
- **Fail Closed**: A usage that cannot be checked completely is never reported as "not used"
- **Permission Aware**: Items, titles and other values are read with the user's permissions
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

Returns the API status and version information.

**Response:**
```json
{
  "status": "ok",
  "version": "0.4.0",
  "description": "Expandable Blocks API - Relation/Usage Tracking"
}
```

### Detail with Usage Tracking
```http
POST /expandable-blocks-api/:collection/detail
```

Load items with comprehensive usage information across the relations of the schema. This is the core functionality that native Directus API cannot provide.

**Request Body:**
```json
{
  "ids": [1, 2, 3],
  "fields": "id,name,status"  // Optional field selection
}
```

- `ids`: primary keys of the collection (numbers or strings; the primary key field is read from the schema)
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
          "id": 12,
          "collection": "pages",
          "field": "blocks",
          "edit_url": "/admin/content/pages/12",
          "junction_id": 107,
          "restricted": true  // The user cannot read this page: no title, status, path or sort
        }
      ],
      "usage_summary": {
        "total_count": 2,
        "by_collection": { "pages": 2 },
        "by_status": { "published": 1 },
        "by_field": { "blocks": 2 }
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

Fields of the collection itself (its own M2A, M2M, translations or tags fields) are not counted.

Each usage location includes:
- `collection` / `id`: the parent item that uses the item (its primary key, whatever its name and type)
- `field`: the parent's field that shows the item - the M2A/M2M alias field, or the M2O field
- `junction_id`: the key of the junction row (M2A and M2M; critical for updates/deletes)
- `sort`: the junction's sort value, when the relation has a sort field
- `title`, `status`, `path`: the parent's title (`title`, `name`, `headline`, `label` or `heading`), its `status` value and `/` + its `slug` - only when the user can read them
- `edit_url`: the admin app path of the parent item
- `restricted: true`: the user cannot read the parent item; it is counted, but none of its values are shown

`usage_summary.total_count` is the number of locations.

### Fail closed

The usage is counted with the database connection, so it is complete whatever the user may read. When a usage query fails, the item is never reported as "not used": its `usage_summary` carries `"can_delete": false` and `"error": true` together with the locations found so far, and the error is logged.

### Permissions

The requested items are read through Directus' ItemsService with the request's accountability: only items the user can read are returned. Titles, status and paths of the parents are read the same way.

### Known limitations

- Expandable Blocks up to 1.3.6 decide from the listed locations and do not read `can_delete` or `error`: when a usage query fails and nothing was found, they still show the item as unused. Expandable Blocks 1.4.0 checks usage natively and fails closed itself.
- Parent titles come from the first of `title`, `name`, `headline`, `label` or `heading`; the collection's display template is not used.

## Performance

- **Batch Loading**: One query per relation for all requested items
- **One Read per Parent Collection**: Titles of all parents of a collection are read at once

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
│   └── parent-details.ts    # Parent titles with the user's permissions
├── utils/
│   └── errors.ts            # Forbidden error and status helpers
├── factories/
│   └── ServiceFactory.ts    # Service instantiation
├── middleware/
│   ├── error-handler.ts     # Error handling
│   ├── rate-limit.ts        # Rate limiting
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