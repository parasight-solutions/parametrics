# Geography and timezone lookup APIs

## Scope

Backend-only implementation. No `apps/client` files were modified.
These routes require a valid ParaMetrics session and follow the existing `{ statusCode, data, message, success }` envelope:

| Route | Required | Optional | Response key |
| --- | --- | --- | --- |
| `GET /api/v1/countries` | — | `search`, `page`, `perPage` | `data.countries` |
| `GET /api/v1/states` | `countryId` (source numeric ID) | `search`, `page`, `perPage` | `data.states` |
| `GET /api/v1/cities` | `stateId` (source numeric ID) | `search`, `page`, `perPage` | `data.cities` |
| `GET /api/v1/timezones` | — | `search`, `page`, `perPage` | `data.timezones` |

- `search`: optional literal case-insensitive substring, max 100 characters.
- `page`: defaults to 1; one-based.
- `perPage`: defaults to 50; maximum 100.
- The response always includes `data.pagination = { page, perPage, total, totalPages }`.
- Countries include `id,name,iso2,iso3`; states include `id,name,country_id,iso2`; cities include `id,name,state_id,country_id`. Timezones include `value,label`.
- Invalid parent IDs, search, or pagination parameters produce standardized HTTP 400 responses. No geographic updates or writes are exposed through these APIs.
- Timezones are read from a checked-in backend IANA identifier list under `apps/api/src/constants/ianaTimezones.json` (originally the existing UI fallback), filtered to zones supported by the backend's `Intl` runtime. The list is loaded only on startup and **not stored in MongoDB**. Timezone offsets must be computed dynamically for their dates; they are not stored as fixed values.
- Route authentication is required because the intended caller is the authenticated profile form.

## Geography database

Global, shared, read-only lookup collections (not tenant-owned):

- `geo_countries`, keyed by numeric source `id`.
- `geo_states`, keyed by numeric source `id`, foreign-key-like `country_id`.
- `geo_cities`, keyed by numeric source `id`, foreign-key-like `state_id` and `country_id`.

Indexes are created by `ensureIndexes()`: unique `id` for all three; `(name,id)` for countries; `(country_id,name,id)` for states; `(state_id,name,id)` for cities. Global data is distinct from the existing ParaMetrics `locations` collection.

The existing user profile address fields are **strings**: `address.country`, `address.state`, `address.city`. This backend task does **not** change that contract, nor does it resolve old strings to dataset IDs. The future frontend work must maintain the selected ID for dependent lookup calls while saving the names if the profile contract remains unchanged.

## Pinned data source and attribution

Source: [dr5hn/countries-states-cities-database](https://github.com/dr5hn/countries-states-cities-database), release `v6.4.0-export.1` (December 7, 2026).

The data is published under the [Open Database License](https://github.com/dr5hn/countries-states-cities-database/blob/master/LICENSE) (ODbL). Attribution is required, and additional source notices may apply. Check the dataset's `NOTICE-SOURCES.txt` and release notices before offering downloads, redistribution, or commercially public geography data endpoints. Preserve applicable notices and license obligations when deploying. The source dataset may contain place-name variations or incomplete locality coverage.

The one-time importer **does not download unpinned datasets**. Download the matching country and state files from the exact tag, plus the release's cities archive, in a directory outside the application source tree:

```powershell
mkdir .geo-import
curl.exe -fL "https://raw.githubusercontent.com/dr5hn/countries-states-cities-database/v6.4.0-export.1/json/countries.json" -o ".geo-import/countries.json"
curl.exe -fL "https://raw.githubusercontent.com/dr5hn/countries-states-cities-database/v6.4.0-export.1/json/states.json" -o ".geo-import/states.json"
curl.exe -fL "https://github.com/dr5hn/countries-states-cities-database/releases/download/v6.4.0-export.1/json-cities.json.gz" -o ".geo-import/cities.json.gz"
```

Verify that files came from the pinned release and inspect the printed SHA-256 digests. The importer validates all source IDs and references **before** its first write. Its `--apply` mode updates existing records by source `id` and inserts missing ones; it does not delete other records. Interrupted imports can be rerun. It does not copy country timezone metadata into MongoDB.

Run from `apps/api` using the intended MongoDB URI and a matching explicit database name. Set environment variables using your normal secret mechanism, never commit them:

```powershell
$env:MONGODB_URI = "<approved-mongodb-connection-uri>"
$env:MONGO_DB = "parametrics_staging"
npm run seed:geography -- --db parametrics_staging --countries "../../.geo-import/countries.json" --states "../../.geo-import/states.json" --cities "../../.geo-import/cities.json.gz"
# Review counts, input SHA-256 digests, target database and backup before apply.
npm run seed:geography -- --db parametrics_staging --countries "../../.geo-import/countries.json" --states "../../.geo-import/states.json" --cities "../../.geo-import/cities.json.gz" --apply --confirm parametrics_staging
```

**Important:** The importer is not run by `npm start` or `ensureIndexes`. API country/state/city results will be empty until the dataset is imported into that particular database. Do not run `--apply` against production until the staging import and backup/restore strategy are approved. The CLI requires a database name explicitly matching `MONGO_DB` and confirmation on `--apply`.

## Sample requests

```http
GET /api/v1/countries?search=india&page=1&perPage=50
GET /api/v1/states?countryId=101&search=maha&page=1&perPage=50
GET /api/v1/cities?stateId=4008&search=kal&page=1&perPage=50
GET /api/v1/timezones?search=kolkata&page=1&perPage=50
```

IDs here are only examples; the source dataset defines authoritative IDs.

```json
{
  "statusCode": 200,
  "success": true,
  "message": "Cities fetched successfully",
  "data": {
    "cities": [{ "id": 5678, "name": "Kalyan", "state_id": 4008, "country_id": 101 }],
    "pagination": { "page": 1, "perPage": 50, "total": 1, "totalPages": 1 }
  }
}
```

Example IDs and counts are illustrative.

## Verification and next frontend phase

```bash
cd apps/api
node --test src/services/geographyLookup.test.js src/services/geographySeed.test.js
npm test
node --check src/scripts/seed.geography.js
node --check src/routes/geography.js
```

After a staging seed, call all four routes with an authenticated user session and check: country search, country-scoped states, state-scoped cities, empty search, no matches, pagination, invalid IDs and `Asia/Kolkata` timezone lookup. Check that a repeated seed does not duplicate records and that the imported counts are plausible.

Frontend work is **deferred**. The next task should introduce opt-in remote `onSearch` behavior to `CustomSelect` while preserving its current local filtering when `onSearch` is absent, remove the old client-side `optionPageSize` timezone paging, fetch options through lookup hooks, debounce remote queries, cancel stale requests and preserve selected labels across page boundaries.
