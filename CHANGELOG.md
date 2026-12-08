# Changelog

All notable changes to the Directus Expandable Blocks API extension are documented here.

## [Unreleased]

## [0.4.0] - 2026-12-08

Maintenance release for Directus 12 and for interfaces up to Expandable Blocks 1.3.6, which rely on
`POST /:collection/detail` for "where is this block used". Expandable Blocks 1.4.0 and later check usage natively
and do not need the companion for it - it is optional there (only `GET /health` and, as a shortcut for item
details, `POST /:collection/detail` are called).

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
  database connection with full access); parent titles, status and paths as well - a parent the user cannot
  read has none of them (nor the junction's sort value) and is marked `restricted: true`. A request without
  accountability is refused
- Errors carrying a Directus status (e.g. 403) are answered with it; a collection missing in the schema is
  answered like a forbidden one (403)
- Logging through the Directus logger with structured context; per-request messages are debug level

### Added
- `usage_summary.can_delete` / `usage_summary.error` and `usage_locations[].restricted` (optional members; the
  response shape is otherwise unchanged)

### Fixed
- **Fail closed**: a failing usage query no longer turns into "not used". The item gets
  `usage_summary.can_delete: false` and `usage_summary.error: true` with the locations found so far, and the
  error is logged
- Items with the key `0` were dropped from the response
- A field selection without the primary key returned no items

### Known issues
- Expandable Blocks up to 1.3.6 decide from the listed locations and do not read `can_delete` / `error`: when a
  usage query fails and nothing was found, they still show the item as unused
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
