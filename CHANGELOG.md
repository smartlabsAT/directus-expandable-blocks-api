# Changelog

All notable changes to the Directus Expandable Blocks API extension are documented here.

## [Unreleased]

## [0.4.0] - 2026-12-08

Maintenance release for Directus 12 and for interfaces up to Expandable Blocks 1.3.6, which rely on
`POST /:collection/detail` for "where is this block used". Expandable Blocks 1.4.0 and later check usage natively
and do not need the companion for it - it is optional there (only `GET /health` and, as a shortcut for item
details, `POST /:collection/detail` are called).

### Security
- **Signed-in users only**: every route except `GET /health` answers 403 to a request without a user. Directus
  gives a request without token the public role (`user: null`); it is refused as well. Before, anyone could read
  any item of any collection through `/detail` with full database access
- **System collections**: they cannot be requested - `/detail` refuses `directus_*` collections (403) - and the
  usage search never describes rows of system collections: a usage through a relation whose referencing, junction
  or parent collection is a system collection (e.g. a custom M2O on `directus_users`) is only counted, from the
  item's key alone - no key of a system row or its parent is loaded - and listed as restricted (their rows, e.g.
  sessions, can carry secrets as keys). Reading the
  requested items follows Directus permissions like `/items`: their relational fields may return keys of system
  items the role can read
- **Anonymized usages**: a usage is only described when the user can read - through ItemsService with the request
  accountability - the row that holds the item's key including the fields that hold it (junction row with item
  and parent fields, or the referencing item with its M2O field) and, for a junction, the parent item with the
  alias field that shows the item. Otherwise, or when the check fails, it is listed as
  `{ "restricted": true, "title": "Restricted usage" }` - a fixed, generic title, without collection, key, field
  or value - after all visible entries of the item (its position tells nothing), and counted in
  `usage_summary.total_count` and `usage_summary.restricted_count`. Admins see every usage except those through
  system collections
- **No internals in server errors**: a 5xx answer carries only `An unexpected error occurred` (route errors and
  `/detail`); the error, whose message can hold SQL and bindings, is logged with its context. Client errors (4xx)
  keep their message
- `GET /health` tells only status and version (the `description` member was removed)

### Changed
- **Directus 12**: `directus:extension.host` is now `^11.0.0 || ^12.0.0`
- **Dependencies**: @directus/extensions-sdk 17.1.1 -> 18.1.2 and @directus/types 15.0.1 -> 16.2.0 (same as
  Expandable Blocks 1.4.0); in-range updates of @typescript-eslint/* (8.74.0), eslint (10.16.0), knex (3.3.0),
  typescript (6.0.3), vitest / @vitest/* (4.1.12) and @types/node (22.20.7). The development toolchain needs
  Node.js 20.19 or later
- **Schema-driven usage search**: the usage is read from the Directus schema of the request instead of the
  hard-coded junction tables `pages_m2a` and `expandable_expandable`: every M2A junction (also rows of collections
  the field no longer allows), every M2M junction and every M2O field (including M2O fields shown as O2M on the
  collection) that can hold the item's key. Fields of the collection itself (own M2A, M2M, translations) are not
  counted. `field` is the parent's alias field (or the M2O field), `usage_summary.total_count` the number of
  locations
- **Primary keys from the schema**: the requested collection, the junctions and the parents are read by their
  primary key field, of any type (including `0` and strings) - the detail endpoint works for collections keyed
  by e.g. `slug`. The primary key is always part of the returned items
- **Permissions**: the items are read through ItemsService with the request accountability (before: the
  database connection with full access). The junction's sort value and the parent's title, status and path are
  read the same way, each in a selection of its own (a field the user may not read only costs that detail)
- **Chunked reads**: usage queries and ItemsService reads take at most 500 keys each; a failed usage chunk fails
  closed like a failed query
- A relation whose collection is missing in the schema (stale metadata) is logged once per schema as a warning
  and marks only the collections it can reference as incomplete
- Errors carrying a Directus status (e.g. 403) are answered with it; a collection missing in the schema is
  answered like a forbidden one (403)
- `ids` must hold 1 to 1000 keys (400 otherwise, answered the same for every collection); duplicate ids are read
  once
- Logging through the Directus logger with structured context; per-request messages are debug level

### Added
- `usage_summary.can_delete` / `usage_summary.error` (only on failure), `usage_summary.restricted_count` and
  restricted locations `{ "restricted": true, "title": "Restricted usage" }`; the response shape is otherwise
  unchanged

### Fixed
- **Fail closed**: a failing usage query no longer turns into "not used". The item gets
  `usage_summary.can_delete: false` and `usage_summary.error: true` with the locations found so far, and the
  error is logged
- Items with the key `0` were dropped from the response
- A field selection without the primary key returned no items
- Empty strings are no valid keys in `ids` (400)

### Known issues
- Expandable Blocks up to 1.3.6 compare only the parent's key with the current item (a usage in another
  collection with the same key counts as "on this page"), ignore `can_delete` / `error` (when a usage query
  fails and nothing was found they still show the item as unused). Upgrade to Expandable Blocks 1.4.0, which
  checks usage natively
- Links that exist only in a saved content version (not yet promoted) are not found
- On a database with case-insensitive collation, a usage whose stored key differs from the item's key only in
  case can be missed
- `area` is no longer filled (it was specific to `expandable_expandable`); parent titles come from the first of
  `title`, `name`, `headline`, `label`, `heading` (the display template is not used)

## [0.3.0] - 2026-04-04

### Changed
- **Dependencies**: Updated all 13 outdated packages to latest versions
  - @directus/extensions-sdk 11 -> 17, @directus/types 13 -> 15
  - TypeScript 5 -> 6, ESLint 8 -> 10, Vitest 1 -> 4
  - @typescript-eslint/* 8.41 -> 8.58, @eslint/js 9 -> 10
  - @vitest/coverage-v8 1 -> 4, @vitest/ui 1 -> 4
  - @types/node 20 -> 22, @types/express 5.0.3 -> 5.0.6, knex 3.1 -> 3.2
- **Removed**: `@types/knex` (deprecated, knex ships own types)
- **tsconfig.json**: `moduleResolution` changed from `"node"` to `"bundler"` (TS6 deprecation)
- **ESLint**: Removed legacy `.eslintrc.json`, using flat config only (`config/eslint.config.js`)
- **CI**: Updated to Node 20/22 and pnpm 10
- **Node.js**: Minimum version raised from 16 to 20

### Fixed
- Fixed `vitest.config.ts` `__dirname` usage for ESM compatibility
- Removed `coverage.all` option (removed in Vitest 4)
- Added explicit type annotation for `mockDirectusContext` (Vitest 4 spy types)
- Added non-null assertion in health test (TS6 stricter null checks)
- Added error `cause` in ServiceFactory (ESLint 10 `preserve-caught-error` rule)

### Security
- Reduced vulnerabilities from 58 (24 high) to 12 (5 high)
- Resolved axios SSRF, rollup XSS/path traversal, minimatch ReDoS vulnerabilities

## [0.2.1] - 2026-03-28

### Fixed
- Resolved TypeScript type issues for CI/CD compatibility

## [0.2.0] - 2026-03-28

### Added
- Comprehensive quality tools and GitHub workflows
- ESLint, TypeScript strict mode, Vitest test suite

## [0.1.0] - 2026-03-27

### Added
- Initial API endpoint extension for expandable blocks
- Health check and detail endpoints
- Service-based architecture with ServiceFactory
- Rate limiting, security headers, error handling middleware
