# Location-First Architecture Migration Audit

Date: 1 December 2026

Branch audited: `refactor/location-first-architecture`

HEAD audited: `45875ad1c20f067735d70dc0cf4e3bd37b617ebc`

## Executive decision

ParaMetrics can move from `User -> Organization -> Client -> Location` to `User -> Google identity -> selected GBP account -> Location`, but this is not a safe delete-and-rename migration. The existing location documents already contain the essential ownership tuple (`user_id`, `id`) and provider binding (`integration_id`, `provider_account_name`, `provider_location_name`). However, authorization adds mandatory organization membership, reports use organization/client as part of their contract and storage partition, and AI generation reads its business profile from an organization through `ai_org_id`.

Use an **expand -> audit/backfill -> dual-read/dual-write -> cut over -> contract** migration. Never infer an owner for a record missing `user_id` or `location_id`. Preserve organizations, clients, memberships, legacy report files, and legacy scope fields until verification and a separately approved contract phase.

## Audit baseline

- The working tree was clean: no staged or unstaged changes.
- Local and remote `main` and `refactor/location-first-architecture` pointed to `45875ad`.
- Local and remote `feat/automatic-google-post-sync` both pointed to `c3c5de1`; no fetch, ref update, merge, or write was performed.
- The repository is not operated as a root npm workspace. `apps/api`, `apps/web`, and `apps/client` each have their own package manifest, lockfile, environment contract, and runtime commands.
- This audit made no application or database mutation and ran no full test suite.

## Current and target ownership

Current effective authorization is:

1. authenticate the user;
2. load a location by `{ user_id, id }`;
3. require active membership in the location's `organization_id` and optionally enforce client/location assignments;
4. query the resource using `{ user_id, organization_id, client_id, location_id }`.

Target authorization is:

1. authenticate the user;
2. load a location by `{ user_id, id, provider: "google" }`;
3. validate that its selected identity/account binding is internally consistent;
4. query every child resource by `{ user_id, location_id }`, adding provider resource identity where the operation talks to Google.

`user_id + location_id` is the security boundary. A provider name, account name, integration ID, organization/client value, or frontend-supplied tenant scope must never grant access.

## Collection and index migration matrix

| Collection | Current ownership / joins | Target and migration action | Index action |
|---|---|---|---|
| `users` | Login identity; no selected GBP account | Keep user ownership. Reference one canonical Google identity and one selected account through a dedicated preference document | Keep identity indexes; no destructive change |
| `auth_sessions` | `user_id`; cookie session | Unchanged | Keep token hash and TTL indexes |
| `integrations` | Multiple Google connections per user; `provider_subject`; legacy org/client fields | Preserve encrypted tokens and all existing rows. Select one canonical Google connection per user; extra connections become compatibility records until resolved | Keep subject uniqueness. Add/verify one selected canonical connection per user without dropping legacy indexes first |
| `locations` | Owned by `user_id`; provider resources; integration/account binding; org/client joins | Becomes the primary tenant resource. Retain immutable `user_id`, provider location identity, selected account and integration binding. Quarantine conflicts instead of rebinding silently | Existing unique `{user_id, provider, provider_location_name}` is the target duplicate barrier. Add `{user_id,id}` unique/partial only after duplicate audit |
| `orgs` | Business profile, timezone, brand/onboarding and membership root | Preserve read-only during compatibility. Copy unambiguous business configuration into location AI profiles; do not delete in migration phases | Freeze indexes; drop only in a separately approved contract migration |
| `clients` | Organization child and default location grouping | Preserve read-only for legacy records; no target application entity | Freeze indexes; defer removal |
| `organization_members` | Role and assigned client/location authorization | Preserve records. Stop using them for target authorization. Member management routes/UI require temporary compatibility and eventual removal when the future Members model is designed | Keep indexes while compatibility endpoints exist |
| `location_org_map` | Legacy explicit location-to-org mapping | Read-only migration evidence; not target state | Keep unique user/location until cutover is verified |
| `posts` | User/org/client/location scope; Google account/location; recurrence and lifecycle state | Authorize/query by user/location. Preserve provider identity, atomic publish/delete claims, tombstones, retry state, schedules, `recurrence_key`, and future posts. Retain legacy fields as historical metadata initially | Add location-first list/scheduler indexes before retiring org-prefixed indexes |
| `post_deletion_tombstones` | Provider resource key plus account/location and legacy org/client | Keep exact provider resource uniqueness and user/location audit scope; tombstones must remain authoritative to all import/sync paths | Keep `provider_resource_key` unique; add user/location lookup if audit shows need |
| `reviews` | User/org/client/location; canonical Google review identity | Query by user/location. Preserve `provider_review_id`, provider name history, reply, availability and reconciliation behavior | Existing unique `{user_id,location_id,provider,provider_review_id}` is target protection; retire org/client list index only after query cutover |
| `review_sync_state` | Unique user/location plus redundant org/client | Already target-shaped for identity. Stop writing/reading org/client after cutover but retain old values | Keep unique user/location; retire org/client index later |
| `review_duplicate_archive` | User/location archive | Unchanged; remains rollback evidence | Keep source-review uniqueness and user/location index |
| `recurrence_rules` | User/org/client/location; one rule per user/location | Authorize and plan by user/location; preserve timestamps, last/next run, cadence, and enabled state | Existing unique user/location is target index; retire org/client index later |
| `location_ai_profiles` (new) | N/A | One profile per user/location containing migrated business name, website, industry, description, timezone, language, tone, keywords, brand and migration provenance/version | Unique `{user_id,location_id}`; never create from ambiguous ownership |
| `reports` | Mandatory organization; optional client/location; definition uniqueness contains org/client | Make location mandatory and persist user/location. Preserve old definitions and storage references for legacy downloads | Add target unique `{user_id,location_id,report_key}` partial to new-format documents before cutover; do not drop legacy uniques yet |
| `report_runs` | Organization/client/location; requested user; report definition | New runs require user/location; retain legacy scope and `storage_key` for existing runs | Add user/location/created and user/location/status indexes; preserve legacy indexes during compatibility |
| `audit_logs` | Actor, org and location fields | Keep historical org value; new events require actor user and location where applicable | Add actor/location/time if required by observed queries; do not rewrite history |

Fields named `org_id`, `organization_id`, `client_id`, and `ai_org_id` currently provide either authorization scope, joins, report partitioning, or AI configuration—not independent ownership. `provider_account_name`, `integration_id`, and provider location names identify the remote resource but do not replace `user_id + location_id` authorization.

## Authorization replacement

Replace the current guard family in stages:

| Current helper | Replacement |
|---|---|
| `requireOwnedLocation` | Retain as the primitive; strengthen it to return the canonical Google binding and reject disabled/conflicted locations |
| `requireOwnedOrganizationLocationAccess` | `requireUserLocationAccess(userId, locationId, { provider, operation })` |
| `requireOrganizationLocationAccess` | Remove from target routes; callers must start with authenticated user ownership |
| `requireOrganizationMembership` / `requireOrganizationRole` | Compatibility-only for legacy org/member endpoints; not a target location authorization source |
| `buildLocationScopeFilter` | Return `{user_id, location_id}`; optionally add provider identity for remote mutations |
| `assertDocMatchesLocationScope` | Compare `user_id` and `location_id`, then validate immutable provider resource identity when relevant |

Temporary member policy: preserve all member documents and keep existing organization/member endpoints behind their current authorization while marked deprecated. Do not translate a membership into location ownership and do not grant a member access under the new model. Hide/remove member navigation only when target routes are ready; the future Members design must decide how shared access returns.

## Google identity and selected-account contract

Current code correctly supports reconnecting the same Google subject by upserting `{user_id, provider, provider_subject}`, encrypts tokens, and refreshes tokens without exposing them. It also supports multiple connections and chooses accounts from request parameters. The missing target primitive is a persisted, server-validated selected account.

Recommended persistent document: `google_user_preferences` with one row per user:

```json
{
  "user_id": "usr_...",
  "integration_id": "int_...",
  "provider_subject": "google-subject",
  "provider_account_name": "accounts/123",
  "selected_at": "2026-12-01T00:00:00.000Z",
  "validated_at": "2026-12-01T00:00:00.000Z"
}
```

Use a unique `user_id` index and conditional update/versioning. This keeps connection secrets in `integrations` and selection state out of user/auth documents.

Proposed APIs:

- `GET /api/v1/integrations/google/selection` returns connection health, selected account, and validation state; never tokens.
- `PUT /api/v1/integrations/google/selection` accepts `{integrationId, providerAccountName}`. The server loads that user's active integration and confirms the exact account is returned by Google before persisting.
- `GET /api/v1/integrations/google/accounts` lists accounts only for the canonical identity.
- `GET /api/v1/integrations/google/locations` uses the persisted account; it does not trust a frontend account name.
- `POST /api/v1/integrations/google/locations/import` accepts selected provider location names (or an explicit `all` option), resolves the account/integration server-side, and upserts only under the authenticated user.

Same-subject reconnection updates the canonical integration and keeps encrypted refresh-token behavior. Users with multiple subjects require explicit selection; migration must not guess from `is_active`. Locations bound to another identity/account are reported as conflicts and remain untouched unless the chosen identity proves access to that exact account and location. The existing unique location provider identity prevents repeat imports. Phase 0/1 must not revoke or delete extra integrations.

## Domain impact

### Posts

All list, detail, create, schedule/edit, publish, sync, recovery and delete paths eventually resolve an owned location, but queries then add organization/client scope. Convert them to user/location scope. Keep the atomic publishing claim, stale-attempt conditions, Google-first deletion, deletion recovery, provider URL backfill, sync tombstone rechecks, and deterministic recovery IDs unchanged. The scheduler's instant comparison is independent of organization scope.

### Reviews

List, full sync, absence reconciliation, reply, and AI suggestion begin from a user-owned location but add organization membership and compound scope. Cut them over to user/location. Preserve canonical `{user_id,location_id,provider,provider_review_id}`, account-path reconciliation, duplicate archives, reply publishing, queue leases, complete-snapshot protections, and provider error mapping.

### AI recurrence

The active planner uses `services/recurrencePlanner.js`; `jobs/recurrence.js` appears to be an older duplicate and is removable only after runtime/import proof. Today the planner requires an organization binding, generated posts store `ai_org_id`, and the generation worker reads organization timezone, name, site, industry, description, onboarding, language/tone/keywords, and brand.

Create a versioned location AI profile by copying an organization profile only when user, location, and organization mapping are unambiguous. One organization serving multiple locations intentionally produces one profile snapshot per location. During transition, dual-read the location profile first and the legacy organization only for explicitly marked unmigrated records. Ambiguous/missing cases disable new planning and enter a conflict report; they must not delete recurrence rules or already scheduled posts. Preserve recurrence timestamps, `planned_for`, `auto_publish_at`, `recurrence_key`, and future scheduled posts.

### Reports

Reports are the strongest dependency. Create/list/history/download require `organization_id`; definitions and runs persist org/client; unique indexes are org/client variants; storage paths are organization-partitioned; renderers display organization/client metadata.

The target contract makes `locationId` mandatory. New definitions/runs persist `user_id`, `location_id`, `requested_by_user_id`, and a schema version. New storage keys should be user/location/run partitioned. Existing report rows and files retain their current `storage_key`; download uses the stored key and a legacy authorization adapter until each run is verified. Do not move, delete, or rename existing files during the initial migration.

## Exact file impact matrix

### Backend

| Classification | Files / areas | Required change |
|---|---|---|
| Required | `src/services/ownership.js`, `organizationAccess.js`, `locationBinding.js` | Add location-first guards and scope assertions; keep compatibility guards isolated |
| Required | `src/routes/integrations.google.js`, `locations.js`, `auth.google.js`; `src/integrations/google.store.js` | Canonical identity selection, persisted account, server-derived import scope, conflict reporting |
| Required | `src/routes/posts.js`; `src/services/postDetails.js`, `postSync.js`, `postRecoveryCli.js`, `postDeletion.js`, `googlePosts.js` | Remove org/client authorization/query dependency while preserving lifecycle safety |
| Required | `src/routes/reviews.js`, `integrations.google.extras.js`; `src/services/reviewSync.js`, `reviewSyncDocument.js`, `reviewDuplicateCleanup.js` | Location-first scope with canonical review identity unchanged |
| Required | `src/routes/recurrence.js`; `src/services/recurrencePlanner.js`, `postGenerator.js`; `src/workers/postGenerate.worker.js` | Location AI profile and removal of `ai_org_id` dependency |
| Required | `src/routes/reports.js`; `src/services/reportService.js`, `reportStore.js`, `reportStorage.js`, `reportPdf.js`, `reportXlsx.js` | Mandatory location contracts, new storage partition, legacy download adapter |
| Required | `src/startup/ensureIndexes.js` and corresponding focused tests | Add target indexes before read/write cutover; preserve legacy indexes |
| Compatibility | `src/routes/orgs.js`, `locationOrg.js`; `src/services/organizationMembers*.js`, `clients.js`; tenancy/member scripts | Freeze/deprecate, preserve data and current security until later contract phase |
| Optional/removable after proof | `src/jobs/recurrence.js`, legacy org/client response fields, old tenancy seed/migration tooling | Remove only after imports, process entrypoints, and rollback window are verified |

Every focused route/service test carrying org/client fixtures is impacted even when runtime behavior is preserved; update fixtures only in the implementation phase.

### New frontend (`apps/client`)

| Classification | Exact files | Impact |
|---|---|---|
| Required | `src/pages/private/Integrations.jsx`, `src/services/integrations.service.js` | One identity, persisted GBP account selection, location import and conflict states; fix organization-labelled notifications |
| Required | `src/context/location/LocationContext.jsx`, `src/hooks/useLocations.js`, `src/components/Header.jsx` | Location list becomes the sole business scope; clear invalid persisted selection |
| Required | `src/pages/private/Dashboard.jsx`, `Posts.jsx`, `PostFormPage.jsx`, `Reviews.jsx`, `RecurranceLab.jsx`, `Reports.jsx`; related service files | Send only location scope and consume location-first contracts; preserve existing operation locks |
| Removable | `src/pages/private/OrganizationMembers.jsx`, its route in `App.jsx`, Members entry in `SideBar.jsx` | Hide/remove because Members is deferred; do not delete backend member data |
| Optional | `src/session.js` active-location persistence | Keep; namespace/version the key only if incompatible location IDs are introduced |

### Legacy frontend (`apps/web`)

| Classification | Exact files | Impact |
|---|---|---|
| Required | `src/pages/Integrations.jsx`, `integrations/GoogleAccounts.jsx`, `GoogleLocationsImport.jsx`, `Locations.jsx` | Replace request-selected account/integration with persisted selection |
| Required | `src/components/ActiveLocationPicker.jsx`; `src/pages/Dashboard.jsx`, `Posts.jsx`, `NewPost.jsx`, `Reviews.jsx`, `Recurrence.jsx`, `ReportHistory.jsx` | Location-only scope and mandatory location reports |
| Required | `src/components/RecurrenceLab.jsx` | Replace `/location-org` and inline org profile editing with location AI profile contract |
| Required | `src/lib/reportHistory.js`, `src/reportDownloads.js` | Remove frontend organization/client requirements; retain display of legacy metadata |
| Removable/deferred | `src/pages/OrganizationMembers.jsx`, `src/lib/memberManagement.js`, route in `App.jsx`, nav in `AppShell.jsx` | Remove from navigation/application when target cutover starts; preserve records and compatibility API |

## Read-only database audit queries

Run only against a declared database and save the output before any migration. These pipelines contain no `$merge` or `$out`.

```javascript
// Missing canonical ownership by collection
for (const name of ["locations","posts","reviews","review_sync_state","recurrence_rules","reports","report_runs"]) {
  print(name, db.getCollection(name).countDocuments({$or:[{user_id:{$exists:false}},{user_id:null},{user_id:""}]}),
    db.getCollection(name).countDocuments({$or:[{location_id:{$exists:false}},{location_id:null},{location_id:""}]}));
}

// Duplicate imported Google locations
db.locations.aggregate([
  {$match:{provider:"google"}},
  {$group:{_id:{user_id:"$user_id",provider:"$provider",provider_location_name:"$provider_location_name"},ids:{$push:"$id"},n:{$sum:1}}},
  {$match:{n:{$gt:1}}}
]);

// Multiple Google identities/connections per user
db.integrations.aggregate([
  {$match:{provider:"google",active:{$ne:false}}},
  {$group:{_id:"$user_id",subjects:{$addToSet:"$provider_subject"},integration_ids:{$push:"$id"},n:{$sum:1}}},
  {$match:{$expr:{$or:[{$gt:[{$size:"$subjects"},1]},{$gt:["$n",1]}]}}}
]);

// Child documents whose owner or legacy scope disagrees with their location
db.posts.aggregate([
  {$lookup:{from:"locations",localField:"location_id",foreignField:"id",as:"location"}},
  {$set:{location:{$first:"$location"}}},
  {$match:{$expr:{$or:[{$eq:["$location",null]},{$ne:["$user_id","$location.user_id"]},
    {$ne:["$organization_id","$location.organization_id"]},{$ne:["$client_id","$location.client_id"]}]}}},
  {$project:{id:1,user_id:1,location_id:1,organization_id:1,client_id:1,location:1}}
]);

// Repeat the preceding lookup/mismatch pattern for reviews, review_sync_state,
// recurrence_rules, reports, report_runs and tombstones using their relevant fields.

// Locations whose integration/account binding is incomplete or contradictory
db.locations.aggregate([
  {$match:{provider:"google"}},
  {$lookup:{from:"integrations",localField:"integration_id",foreignField:"id",as:"integration"}},
  {$set:{integration:{$first:"$integration"}}},
  {$match:{$expr:{$or:[{$eq:["$integration",null]},{$ne:["$user_id","$integration.user_id"]},
    {$in:["$provider_account_name",[null,""]]},{$in:["$provider_location_name",[null,""]]}]}}}
]);

// Organization profile ambiguity for location AI migration
db.locations.aggregate([
  {$lookup:{from:"orgs",let:{uid:"$user_id",oid:"$organization_id"},pipeline:[
    {$match:{$expr:{$and:[{$eq:["$user_id","$$uid"]},{$eq:["$id","$$oid"]}]}}}
  ],as:"orgs"}},
  {$project:{id:1,user_id:1,organization_id:1,org_count:{$size:"$orgs"}}},
  {$match:{org_count:{$ne:1}}}
]);

// Report inventory by schema and storage contract
db.report_runs.aggregate([{$group:{_id:{has_user:{$ne:[{$type:"$user_id"},"missing"]},has_location:{$ne:[{$type:"$location_id"},"missing"]},has_storage:{$ne:[{$type:"$storage_key"},"missing"]}},n:{$sum:1}}}]);
```

Equivalent mismatch pipelines must be run for every child collection before a write migration. Missing or conflicting records go to a reviewed conflict manifest; they are never assigned by majority, account name similarity, organization membership, or creation time.

## Migration order, idempotency and rollback

1. **Phase 1 — ownership and selection foundation (recommended next):** add the location-first guard and scope helper alongside existing helpers; add `google_user_preferences`; add read/set selection APIs; add dry-run inventory tooling and target indexes. Do not alter domain writes yet.
2. **Phase 2 — location bindings:** validate/backfill only unambiguous integration/account bindings, emit conflict manifests, and make imports use the persisted selection. Dual-write new canonical scope fields.
3. **Phase 3 — Posts and Reviews:** cut reads/writes/queues to user/location behind compatibility flags. Preserve all provider lifecycle protections and legacy fields.
4. **Phase 4 — AI profiles and recurrence:** create idempotent per-location profile snapshots, dual-read, then cut generation/planning away from organizations.
5. **Phase 5 — Reports:** create location definitions/runs and new storage keys; keep legacy download resolution until every stored artifact is verified.
6. **Phase 6 — frontends:** update account selection, location scope, reports, recurrence, and navigation in both frontends. Remove organization/member UI exposure while preserving data.
7. **Phase 7 — contract (separate approval):** stop dual writes, observe a rollback window, then consider removing org/client routes, fields, indexes and collections. Members remain preserved until their future design.

Every migration write must use a deterministic key, `$setOnInsert` or a compare-and-set version, record a migration version/provenance, be safe to rerun, and produce counts for scanned/eligible/changed/unchanged/conflicted/skipped/failed. Apply mode must require an explicit flag, backup confirmation where destructive risk exists, and a reviewed dry-run artifact.

Rollback is phase-local: disable target feature flags, return reads to legacy scope, retain dual-written canonical fields, and leave new indexes in place unless they cause a demonstrated issue. Restore modified documents from scoped backups using recorded IDs/versions. Legacy reports continue through their stored keys. Never roll back by deleting locations, integrations, memberships, reports, files, tombstones, reviews, posts, recurrence rules, or generated schedules.

## Verification and test strategy

- Guard tests: owned/foreign/missing/disabled/conflicted location; forged integration/account; cross-user document IDs.
- Google tests: same-subject reconnect, unauthorized account selection, stale selection, multiple identities, account/location mismatch, concurrent duplicate import.
- Posts: list/create/edit/schedule/publish/sync/delete/recovery races and tombstone non-resurrection under location-only scope.
- Reviews: full reconciliation, canonical account-path change, absence safety, duplicate cleanup, reply and AI suggestion under location-only scope.
- Recurrence: exact preservation of next/last timestamps and future posts; unambiguous profile migration; conflict disables new planning without data loss.
- Reports: mandatory location, foreign access denial, new key generation, legacy download, renderer metadata, history pagination.
- Frontends: selected account persistence, organization/account switching replacement, invalid active-location clearing, every location-dependent page, and removal of member navigation.
- Migration tests: dry-run has zero writes; rerun idempotency; concurrent execution; partial failure resume; conflict manifest stability; pre/post count and index comparison; rollback rehearsal.

Phase gates require focused tests, index/query-plan evidence for high-volume lists and workers, `git diff --check`, a database backup, reviewed dry-run output, canary users, and monitoring. Full-suite and deployment verification belong to implementation phases, not this audit.

## Risks and blockers

1. Existing rows missing user/location or disagreeing with their location are hard blockers; ownership must not be guessed.
2. Multiple Google subjects per user require product/user selection, not automatic consolidation.
3. A selected account can become inaccessible after token/account permission changes; all remote jobs must revalidate and fail closed.
4. Organization business settings may be shared by locations; migration must snapshot deliberately and version profiles.
5. Report storage cannot be repartitioned safely without an inventory and dual resolver.
6. Old workers and new API processes running mixed scope logic can create races; deployments require compatible dual-read/dual-write ordering.
7. Removing membership authorization intentionally removes shared access. This matches the approved target but must be explicit in rollout communications.
8. Legacy org/client indexes may remain necessary until all queries and rollback windows are complete; premature drops can cause outages.

## Recommended Phase 1 scope

Implement only the foundation: a tested `requireUserLocationAccess`/location-scope API, a one-row-per-user Google selection store, authenticated read/update selection endpoints with live Google validation, selected-account-only location discovery/import, target additive indexes, and a read-only/dry-run audit command producing the conflict manifests above. Keep all domain routes on their current behavior during this phase, preserve all legacy data and encrypted tokens, and protect the rollout with a disabled-by-default compatibility flag.

## Phase 1 implementation — 1 December 2026

Phase 1 adds the foundation without changing Posts, Reviews, Reports, Recurrence, or legacy organization authorization. `requireUserLocationAccess`, `buildUserLocationScopeFilter`, and `assertResourceMatchesUserLocation` enforce the future `{user_id, location_id}` boundary while the legacy helpers remain operational. Remote-operation validation can additionally require a complete provider binding and an owned, active integration.

Google selection is stored in `google_user_preferences`, protected by a unique `user_id` index. `GET /api/v1/integrations/google/selection` returns connection, selection status, selected integration/account, validation time, and version without credentials. `PUT /api/v1/integrations/google/selection` accepts an exact `accounts/<id>` resource and performs a fresh provider account check before persistence. The first insert creates version 1; subsequent writes require `expectedVersion`, enforce it in the MongoDB update predicate, and increment atomically. Missing versions return 428; stale writes and duplicate first-selection races return `selection_version_conflict` with 409. A provably identical completed retry may return the current state.

`LOCATION_FIRST_GOOGLE_SELECTION_ENABLED=false` is the default. When false, the existing account-parameter location discovery/import contract is unchanged. When true, the backend resolves and freshly validates the persisted identity/account, rejects compatibility parameters that do not match it, requires either explicit `locationNames` or `importAll: true`, and preserves contradictory existing bindings as reported conflicts rather than rebinding them.

Additive indexes are: unique `google_user_preferences.user_id`, plus non-unique `{user_id,id}` for locations, `{user_id,location_id,created_at:-1}` for posts, and `{user_id,location_id,created_at:-1}` for report runs. No legacy index is removed and no new location uniqueness constraint is introduced.

The read-only command is `npm run audit:location-first -- --db <database-name>`. It reads only projected ownership/provider identifiers and reports collection counts, orphans, duplicates, cross-user resource conflicts, integration/selection conflicts, legacy bindings/reports, and ambiguous AI-profile sources. It has no apply mode and omits credentials, tokens, storage paths, and provider payloads. It was verified against injected test data only; it was not run against an actual database during implementation.

Verification evidence: 28 initial focused/regression tests passed, followed by focused selection/import tests. The complete backend command ran 426 tests: 425 passed and one pre-existing Reviews assertion failed because the expected fixture contains `sync.last_synced_at: {}` while the standardized response serializes the Date as an ISO string. Running that Reviews file alone reproduced the same 20/21 result. All changed backend JavaScript files passed `node --check`, package JSON parsed successfully, and `git diff --check` passed. No real Google API call, database audit, commit, push, merge, deployment, or feature-flag enablement was performed.

Phase 2 should validate real audit output, resolve identity/binding conflicts explicitly, and migrate location bindings behind a separate rollout gate before any Posts or Reviews scope cutover. Rollback for Phase 1 is to leave the feature flag false and remove the new endpoints/helpers/index initialization and audit command; no domain data requires rollback. Preference documents, if any are created later, should be retained or backed up rather than silently deleted.

## Phase 1.1 hardening — 1 December 2026

The migration audit now resolves child ownership by the composite `{user_id, location_id}` rather than `location_id` alone. It separately reports duplicate location IDs, cross-user ID collisions, same-owner ambiguous locations, foreign-user references, genuinely missing locations, and orphaned resources. Historical report runs use `user_id` when present or `requested_by_user_id` for legacy records; contradictory values are conflicts, while organization-only historical reports remain compatibility records rather than false ownership orphans. Projected MongoDB cursors are processed in 500-record batches; only compact location, integration, preference, and organization lookup state plus sanitized findings remain in memory. The audit remains read-only.

Enabled location imports no longer perform `findOne()` followed by an unconditional update. One conditional upsert matches the authenticated user/provider/provider-location identity and permits only the selected integration/account binding or an empty legacy binding. The existing unique provider-location index resolves concurrent inserts: the winner inserts while duplicate-key losers are returned as conflicts. Existing matching records update without changing `id`; contradictory bindings cannot match and are reported as conflicts. Responses distinguish `inserted`, `updated`, and `conflicted`. Disabled feature-flag behavior retains the legacy write and response contract.

The Reviews regression fixture now expects the documented ISO serialization for `sync.last_synced_at`; production serialization was not changed.

### Audit execution safety

The normal local command remains:

```bash
cd apps/api
npm run audit:location-first -- --db parametrics
```

The command accepts an environment URI only when it resolves to `localhost`, `127.0.0.1`, or `[::1]`. A remote URI inherited from `.env` is rejected before `MongoClient` is created. A remote read requires an explicit URI, `--allow-remote-readonly`, and `--confirm-db` exactly matching `--db`. Before any real execution, independently verify the URI host, database name, backup/restore readiness, and that the credentials have read-only access. Do not paste an unredacted remote URI into tickets, logs, or audit output.

Example redacted output:

```json
{
  "database": "parametrics",
  "connection": "local",
  "mode": "read-only",
  "summary": {
    "scanned": 1250,
    "eligible": 18,
    "conflicted": 3,
    "orphaned": 1,
    "skipped": 24
  },
  "collections": {
    "locations": { "scanned": 20 },
    "posts": { "scanned": 600 },
    "reviews": { "scanned": 500 }
  },
  "details": {
    "duplicateLocationIds": [],
    "crossUserLocationIdCollisions": [],
    "missingLocations": [{ "collection": "posts", "id": "post-redacted", "userId": "user-redacted", "locationId": "location-redacted" }],
    "foreignLocationReferences": [],
    "legacyReports": [{ "collection": "report_runs", "id": "run-redacted" }]
  }
}
```

Review the results in this order: cross-user location collisions and contradictory report ownership; duplicate IDs and ambiguous references; missing locations/orphans; invalid integration and selected-account bindings; ambiguous AI profile sources; then legacy reports and organization/client compatibility counts. Any ownership conflict blocks Phase 2 for the affected records. Do not infer an owner from organization membership, provider names, timestamps, or majority values.

Verification: the final focused hardening group passed 101/101. The complete backend suite passed 436/436, including organization authorization, Posts lifecycle, Reviews synchronization/replies, Reports, recurrence-related services, ownership, selection concurrency, import races, and audit safety. The documented local audit command was invoked only far enough to validate configuration; the configured remote environment URI was rejected before connection, so no production or local database audit occurred. The feature flag remains disabled and no database record was changed.

## Phase 2 canonical Google identity migration tooling — 2 December 2026

Phase 2 adds a dry-run-first, manifest-guarded migration tool without changing domain authorization or enabling location-first discovery. The migration validates the exact ParaMetrics user and location, the approved integration, GBP account, and Google location resource. It inventories the existing selection and preservation counts for Posts, Reviews, recurrence rules, reports, report runs, and post-deletion tombstones. The manifest contains only sanitized identifiers, a provider-subject fingerprint, relevant binding state, and Google verification results; it excludes credentials, tokens, email addresses, encrypted secrets, and volatile timestamps. Recursively canonicalized JSON is hashed with SHA-256, so database or target drift invalidates a reviewed manifest.

An explicitly persisted selection with valid `validated_at` evidence now resolves its exact usable Google integration even when other historical provider subjects remain. An absent or unvalidated selection does not suppress the existing `migration_required` result for multiple identities. The approved historical integrations remain active and unchanged.

Dry-run uses a direct `MongoClient` and never runs application startup/index initialization. Google validation decrypts an existing unexpired access token only in memory and calls the account and location listing APIs directly. It never invokes token refresh. An absent, expired, rejected, or undecryptable access token produces a blocker and directs the operator to refresh or reconnect through ParaMetrics before rerunning the dry-run.

Apply mode rereads and revalidates ownership, the complete provider binding, Google access, the existing preference, and preservation counts immediately before comparing the manifest checksum. The only permitted mutation is the existing `saveGoogleSelection` optimistic-concurrency write to `google_user_preferences`. An exact validated existing selection returns `already_migrated` without changing its version. An exact legacy selection without validation evidence is upgraded once using its existing version as the compare-and-set condition; later runs are no-ops. Concurrent exact applies converge on one preference; conflicting selections and stale manifests fail closed. Locations, integrations, Posts, Reviews, recurrence rules, reports, tombstones, Organization/Client fields, and Member records are never written by this tool.

The CLI deliberately ignores general `MONGODB_URI`/`MONGO_URI` values. Remote credentials are accepted only through `LOCATION_FIRST_PHASE2_MONGODB_URI`, never through arguments or output, and require `--allow-remote-migration`. Apply additionally requires exact database confirmation, backup acknowledgement, explicit Phase 2 approval, the reviewed manifest file, and its SHA-256 checksum.

### Dry-run command

Set the dedicated connection variable in the operator shell without placing the URI in shell history or process arguments, then run:

```powershell
cd apps/api
$env:LOCATION_FIRST_PHASE2_MONGODB_URI = "<mongodb-uri-from-approved-secret-source>"
npm run migrate:location-first:phase2 -- --db parametrics --user-id <PARAMETRICS_USER_ID> --location-id 7ce4f68b-63f1-41a5-aa3c-ec6978fa8314 --integration-id bd267e57-fb69-4f93-b6b6-afd0c35b3114 --provider-account accounts/103094208499803762981 --provider-location locations/4394236421618650033 --allow-remote-migration --manifest-out phase2-location-first-manifest.json
```

No live manifest was generated during implementation: `LOCATION_FIRST_PHASE2_MONGODB_URI` was absent from both the process and API environment file. Falling back to the existing general remote URI would violate the approved credential-isolation contract. The expected sanitized result has this shape; counts, subject fingerprint, historical integration IDs, classification, blockers, and checksum must come from the real dry-run and must not be copied from this example:

```json
{
  "manifest": {
    "schemaVersion": 1,
    "mode": "phase2_canonical_google_selection",
    "target": {
      "userId": "<PARAMETRICS_USER_ID>",
      "locationId": "7ce4f68b-63f1-41a5-aa3c-ec6978fa8314",
      "integrationId": "bd267e57-fb69-4f93-b6b6-afd0c35b3114",
      "providerAccountName": "accounts/103094208499803762981",
      "providerLocationName": "locations/4394236421618650033"
    },
    "classification": "eligible",
    "blockers": [],
    "canonicalIntegration": {
      "id": "bd267e57-fb69-4f93-b6b6-afd0c35b3114",
      "usable": true,
      "providerSubjectFingerprint": "<sanitized-fingerprint>"
    },
    "historicalIntegrationIds": ["<preserved-id-1>", "<preserved-id-2>"],
    "existingSelection": null,
    "googleVerification": {
      "status": "verified",
      "code": null,
      "accountAccessible": true,
      "locationAccessible": true
    },
    "preservation": {
      "posts": "<observed-count>",
      "reviews": "<observed-count>",
      "recurrenceRules": "<observed-count>",
      "reports": "<observed-count>",
      "reportRuns": "<observed-count>",
      "deletionTombstones": "<observed-count>"
    }
  },
  "checksum": "<computed-sha256>"
}
```

If `googleVerification.code` is `read_only_access_token_unavailable`, refresh or reconnect only the approved integration through the existing ParaMetrics Google flow, confirm the approved account and Beetle Digital location remain visible, then promptly rerun the dry-run. Do not use the migration tool to refresh tokens.

### Proposed apply command — do not execute without separate approval

After independently reviewing the real manifest, verifying a restorable backup, and preserving the same dedicated connection variable:

```powershell
cd apps/api
npm run migrate:location-first:phase2 -- --db parametrics --user-id <PARAMETRICS_USER_ID> --location-id 7ce4f68b-63f1-41a5-aa3c-ec6978fa8314 --integration-id bd267e57-fb69-4f93-b6b6-afd0c35b3114 --provider-account accounts/103094208499803762981 --provider-location locations/4394236421618650033 --allow-remote-migration --apply --confirm-db parametrics --backup-confirmed --approve-phase2-migration --manifest phase2-location-first-manifest.json --manifest-sha256 <REVIEWED_SHA256>
```

Apply was not executed. `LOCATION_FIRST_GOOGLE_SELECTION_ENABLED` remains `false`.

### Verification and rollback

Focused Phase 2 verification passed 32/32 tests covering multi-identity resolution, validation evidence, deterministic manifests, dry-run zero writes, foreign/mismatched scope, Google verification blockers, stale manifests, conflicting selections, one-time legacy selection validation, exact-selection idempotency, version conflicts, concurrent apply, interruption recovery, and legacy-data preservation. The complete existing backend suite passed 439/439. Phase 2 JavaScript syntax checks, package JSON parsing, and `git diff --check` passed before documentation updates; final checks are rerun after documentation.

Before apply, rollback is simply to discard the manifest; there is no database state to undo. After the single successful preference insert, rollback is to back up and remove only the exact `google_user_preferences` document created for the target user, then leave the feature flag disabled. If an existing preference predated migration, the tool returns `already_migrated` or blocks rather than rewriting it, so rollback must never delete that pre-existing record. No location, integration, provider token, domain record, legacy ownership field, or index is part of the rollback.

## Phase 2 applied verification — 2 December 2026

The reviewed Phase 2 manifest with SHA-256 `b43c59a2ebf443f30c8204b6e35e419fc8e6ca33653aca630709ec1c1d24626c` was applied once to `parametrics`. The result was `applied` with selection version 1. A subsequent projection-only verification—not a migration rerun—confirmed exactly one `google_user_preferences` document for the intended user, canonical integration `bd267e57-fb69-4f93-b6b6-afd0c35b3114`, account `accounts/103094208499803762981`, and location `7ce4f68b-63f1-41a5-aa3c-ec6978fa8314` bound to `locations/4394236421618650033`. The canonical integration is active and does not require reauthorization. Both historical integrations remain stored and active; each currently requires reauthorization and neither was rewritten or removed.

The same read-only verification observed 26 Posts, 22 Reviews, one recurrence rule, zero location-scoped report definitions, 13 compatible report runs, and zero post-deletion tombstones for the target user/location. These are verification observations, not migration inputs or permission to infer ownership for other records. The focused post-apply Phase 2 suite passed 32/32, including explicit canonical resolution across multiple identities, foreign-location rejection, manifest drift, compare-and-set conflicts, concurrent apply recovery, and version-preserving `already_migrated` behavior. The original apply command and reviewed manifest were not rerun.

## Phase 3 preparation — Posts and Reviews location-first authorization

Status: Phase 3 implemented and verified locally on 2 December 2026; both Phase 3 flags remain disabled and no database or provider mutation was performed.

### Current authorization impact

Posts HTTP reads and mutations in `routes/posts.js` use organization membership through `requireOwnedOrganizationLocationAccess`, while document list/update/delete filters and publishing/deletion state transitions also include `organization_id` and `client_id`. `GET /posts`, provider listing, manual synchronization, details, creation, edit, retry, and deletion all require a compatibility policy. The post-publish worker carries `postId + userId`, but `publishPostNow`, `postDeletion`, and `postSync` reintroduce legacy tenancy fields in lifecycle filters. The scheduler already queues `postId + userId` and does not authorize via Organization/Client. Recovery/backfill CLIs are operator workflows rather than authenticated application routes and must retain their existing safety contracts unless separately migrated.

Reviews HTTP listing, manual synchronization, AI suggestion, and provider reply use organization membership and legacy location scope helpers. Queue payloads contain Organization/Client compatibility fields, but the review worker independently reloads the exact `{user_id, location_id}` location. Reconciliation upserts already use canonical user/location review identity; reply, absence, list, sync-state, and provider-reply update filters still include Organization/Client fields. Organization data used to prompt AI reply suggestions is business configuration, not authorization; it remains a temporary compatibility dependency until the location AI profile phase.

Publishing/deletion claims, retry safeguards, tombstones, provider identity validation, scheduled timestamps, recurrence-generated posts, Google reconciliation, review identity, missing-review escalation, and response serialization are behavior contracts rather than legacy authorization. Phase 3 must not alter them.

### Proposed flags and compatibility policy

- `LOCATION_FIRST_POSTS_AUTH_ENABLED=false`
- `LOCATION_FIRST_REVIEWS_AUTH_ENABLED=false`

Each flag is independent and defaults to false. Disabled behavior remains byte-for-byte compatible with current organization membership, roles, assignments, and four-field scope checks. Enabled behavior requires an authenticated user to own an active Google location through exact `{user_id, id}` matching. Direct Post/Review lookup remains pre-scoped by `user_id`; the loaded resource must additionally match `{user_id, location_id}`. Remote operations continue validating the stored integration/account/location binding and never trust provider or tenant scope supplied by a client.

Legacy `organization_id` and `client_id` remain stored on locations, Posts, Reviews, sync state, audit events, tombstones, and new compatibility writes. They are no longer authorization predicates when the corresponding flag is enabled. This preserves old frontend responses, rollback compatibility, report/AI inputs, and mixed-version worker safety without allowing stale legacy scope to block an otherwise valid owned-location operation.

### File-by-file Phase 3 impact

| File | Impact | Planned change |
| --- | --- | --- |
| `apps/api/.env.example` | Required | Document both disabled-by-default flags. |
| `apps/api/src/services/locationFirstDomainAuthorization.js` | New, required | Centralize flag parsing, legacy/new access selection, user/location versus four-field scope builders, resource assertions, and audit authorization metadata. |
| `apps/api/src/services/locationFirstDomainAuthorization.test.js` | New, required | Prove default-off compatibility, independent flags, exact ownership, cross-user denial, and scope policy selection. |
| `apps/api/src/routes/posts.js` | Required | Apply the Posts policy to all list/detail/provider/sync/create/edit/retry/delete paths and worker publishing entry point; keep response and stored compatibility fields unchanged. |
| `apps/api/src/routes/posts.list.test.js` | Required | Add location-first single/all-location list tests and cross-user filtering while retaining legacy tests. |
| `apps/api/src/services/postDetails.js` and `.test.js` | Required | Accept the selected access/assertion policy and keep cross-user direct IDs indistinguishable from missing records. |
| `apps/api/src/services/postDeletion.js` and `.test.js` | Required | Inject the selected lifecycle scope so deletion claims, progress, retries, and cleanup stop depending on Organization/Client only when enabled. |
| `apps/api/src/services/postSync.js` and `.test.js` | Required | Apply user/location scope to manual synchronization reconciliation under the Posts flag; retain strict legacy recovery-CLI behavior by explicit policy injection. |
| `apps/api/src/services/postPublishLifecycle.js` and `.test.js` | Regression focus | Existing attempt fencing remains unchanged; tests prove Phase 3 scope cannot weaken deleting/publishing coordination. |
| `apps/api/src/services/manualPostSync.js` and `.test.js` | Regression focus | Existing injected access boundary is reused; tests prove enabled access and provider ownership. |
| `apps/api/src/workers/postPublish.worker.js` | Verification, likely no code | It already carries `postId + userId`; verify the called publish service applies the selected policy and stale jobs cannot cross users. |
| `apps/api/src/jobs/scheduler.js` | Verification only | Preserve scheduling and queue payload contract; no authorization rewrite is required. |
| `apps/api/src/routes/reviews.js` and `.test.js` | Required | Apply the Reviews policy to list/sync/suggest/reply, sync-state lookup, review filters, provider-reply update, and audit metadata without changing API envelopes. |
| `apps/api/src/services/reviewSync.js` and `.test.js` | Required | Use the Reviews scope policy for reply/absence reconciliation while continuing to reload the exact owned location and store compatibility fields. |
| `apps/api/src/services/reviewSyncDocument.js` and `.test.js` | Regression focus | Preserve stored ownership/provider metadata; no authorization decision belongs here. |
| `apps/api/src/workers/reviewSync.worker.js` | Verification, likely no code | Worker already delegates to a service that rechecks `{user_id, location_id}`; test queued jobs with forged users/locations. |
| `apps/api/src/services/ownership.js` and `.test.js` | Existing foundation | Reuse `requireUserLocationAccess`, `buildUserLocationScopeFilter`, and `assertResourceMatchesUserLocation`; expand only focused regression coverage if a missing invariant is found. |
| `apps/client` and `apps/web` | No planned code | Both frontends already send `locationId`; response fields, errors, pagination, and actions remain compatible. |

### Ordered implementation plan

1. Add the two flag parsers and one shared domain authorization/scope-policy adapter. Test disabled defaults, independent enablement, active owned-location enforcement, provider binding checks, and cross-user denial before touching routes.
2. Migrate Posts reads first: single/all-location listing, provider listing, and details. Keep legacy branches intact and add direct-ID/list-filter cross-user tests.
3. Migrate Posts mutations and lifecycle filters: create, edit, retry, publish worker entry, deletion, tombstone recovery cleanup, and manual synchronization. Preserve atomic claim/fencing fields and inject scope policy rather than duplicating conditionals throughout services.
4. Migrate Reviews reads and mutations: list, sync queue, AI suggestion, provider reply, sync-state lookup, and update filters. Keep organization prompt configuration as data-only compatibility.
5. Migrate Reviews worker reconciliation filters while retaining canonical review identity, complete snapshot handling, reply preservation, and absence escalation. Prove forged/stale queue payloads cannot access another user's location.
6. Run focused legacy-off and location-first-on suites, worker/lifecycle regressions, the complete backend suite, syntax checks, and `git diff --check`. Update this audit and the canonical PRD with actual implementation evidence. Leave both flags false pending a separate reviewed rollout.

### Risks and rollout blockers

1. Enabling either flag intentionally removes Organization Member access. Managers/viewers who do not own the location by `locations.user_id` will receive not-found/forbidden outcomes even if legacy membership assignments currently allow access. Members are deferred by the approved target architecture, but this product-visible change requires explicit rollout approval.
2. The flags are process-wide. Before enabling them for a multi-user environment, run a fresh read-only audit proving every affected location and domain record has unambiguous `user_id + location_id` ownership and a valid provider binding.
3. Mixed-version API/worker deployments must remain compatible. Retaining legacy fields on all writes lets old workers continue operating, while new workers must ignore those fields only for authorization—not provider identity or lifecycle fencing.
4. Manual Post sync and Review sync currently use some Organization/Client reconciliation predicates. Changing them can expose legacy field drift that was previously classified as a conflict; tests must prove only exact user/location records are touched and legacy fields are not silently rewritten.
5. Review AI suggestions still read Organization business configuration, and AI recurrence generation still derives a profile from Organization. These are data dependencies, not authorization, and remain until the location-specific AI profile phase.
6. The separate automatic Google Post Sync branch remains out of scope and must not be rebased or modified as part of Phase 3 authorization.

### Phase 3 implementation and verification — 2 December 2026

The implementation adds independent, disabled-by-default `LOCATION_FIRST_POSTS_AUTH_ENABLED` and `LOCATION_FIRST_REVIEWS_AUTH_ENABLED` switches. A shared adapter selects either the unchanged Organization membership policy or strict authenticated-user/location ownership. Enabled access requires an active Google location, a valid integration owned by the authenticated user, and an exact validated `google_user_preferences` binding for the integration, provider subject, and selected GBP account. A failed location-first check never falls back to Organization membership. Legacy audit metadata retains its existing membership-role shape; enabled events identify `user_location` authorization.

Posts listing, provider reads, details, create/edit/retry, immediate and worker publishing, deletion, deletion cleanup, manual synchronization, and the recovery CLI now use the selected policy. Enabled document/lifecycle predicates use exact `user_id + location_id`; provider identity, integration, attempt fencing, deletion leases, tombstones, and lifecycle states remain mandatory. Publishing revalidates location ownership and canonical provider binding before its atomic publishing claim. Manual sync cannot reconcile outside the exact user/location. Recovery remains Organization-protected when disabled and validates the canonical preference when enabled.

Reviews listing, manual sync queueing, AI suggestions, provider replies, sync-state reads, and worker reconciliation use the Reviews policy. The worker ignores tenant fields in queued payloads for authorization, reloads the exact owned location, validates its canonical provider binding, and scopes reply, first-seen, and absence updates to `user_id + location_id` when enabled. Organization business configuration remains a temporary AI prompt input only. Compatibility `organization_id` and `client_id` values continue to be written and returned for old workers and both frontends.

Files changed: `apps/api/.env.example`, `apps/api/package.json`, `apps/api/src/services/locationFirstDomainAuthorization.js` and tests, `ownership.js` and tests, `routes/posts.js`, `routes/posts.list.test.js`, `postDeletion.js` and tests, `postSync.js` and tests, `postRecoveryCli.js` and tests, `scripts/recover.google-posts.js`, `routes/reviews.js` and tests, and `reviewSync.js` and tests. No frontend, scheduler, recurrence, report, Phase 2 preference, database schema, index, or automatic Post Sync branch file changed.

Verification evidence: the focused Phase 3 command passed 105/105 tests (98 core authorization, worker, synchronization, recovery, and lifecycle tests plus 7 Posts listing tests). The complete backend suite passed 448/448 with zero failures, skips, or cancellations. JavaScript syntax checks passed for every changed production module. `git diff --check` passed, with only Git's existing LF-to-CRLF worktree warnings. No live Google call, database migration, backfill, flag activation, deployment, commit, or push occurred. Recovery additionally fails closed when duplicate legacy location IDs make ownership ambiguous.

Rollout prerequisite: deploy the compatible API and workers with both flags false; run a fresh read-only ownership/provider-binding audit; verify the canonical preference and representative Posts/Reviews operations; enable one domain flag at a time; then monitor 403/404/409 rates, worker failures, sync conflicts, and lifecycle metrics. Enabling a flag deliberately removes access that exists solely through Organization membership. Roll back immediately by setting that domain flag to `false` and restarting the affected API/worker processes; compatibility fields make this policy rollback data-migration-free. A mixed-version deployment remains data-compatible, but policy activation must wait until every API and worker process contains the Phase 3 adapter so all processes enforce the same authorization mode.

## Phase 3 final production-readiness gate — 2 December 2026

Verdict: **PASS WITH BLOCKERS**. The implementation is suitable for a disabled-by-default deployment after the corrective changes below. Neither authorization flag may be enabled until the fresh production read-only data and queue audits pass and every relevant API and worker process runs the reviewed version.

### Security findings and corrective changes

1. `publishPostNow()` accepted a missing `userId`, loaded a Post by ID alone, and then derived the publishing owner from that Post. Although every historical in-repository producer has queued both `postId` and `userId`, a forged Redis job could omit the user. Publishing now requires a nonblank queued user, loads the Post using exact `{id, user_id}`, and the worker treats a missing user as unrecoverable before any publish claim or provider operation.
2. The initial Phase 3 worker path accidentally used Organization membership when the Posts flag was disabled. Historical workers used exact owned-location authorization without a membership lookup. A dedicated publishing authorization service now preserves that legacy worker policy while using canonical user/location authorization when the Posts flag is enabled.
3. `requireUserLocationAccess()` used `findOne()` for exact user/location identity. Duplicate records for the same user and location ID could select a provider binding nondeterministically. It now reads at most two matching records and fails closed with `location_ambiguous` when more than one exists.
4. Provider Review replies trusted the stored `provider_review_name` after local user/location checks but did not prove that the Google review resource belonged to the bound Google location. Replies now validate the exact provider review/location identity before token retrieval or a provider mutation and return `review_provider_scope_mismatch` on mismatch.
5. Production-audit credentials previously had to be supplied through `--uri`, exposing them in process arguments. The audit CLI now accepts `LOCATION_FIRST_AUDIT_MONGODB_URI` from an approved read-only secret source while retaining exact database and remote-read acknowledgement requirements. A general remote `MONGODB_URI` remains rejected.

One test-isolation defect was found during the gate: two legacy recovery fixtures inherited a process-level Posts flag and attempted read-only access through the configured MongoDB fallback. No write path was invoked. The fixtures now pin disabled mode, and the final four-mode matrix uses injected collections only.

### Lifecycle and concurrency result

Authorization occurs before publishing claims, and a missing or forged job identity cannot claim a Post. The atomic `{id, user_id, status}` publish claim, attempt ID fencing, conditional published/failed/retrying writes, atomic deletion claim, publishing/deleting exclusion, deletion leases, provider progress, tombstone-before-local-delete ordering, recovery-import tombstone recheck, manual-sync lease, and Review snapshot/reply predicates remain unchanged. Scheduled and recurrence-generated Posts carry the stored `user_id`; every historical scheduler and route producer in Git history writes `{postId, userId}`. Review jobs carry `{userId, locationId}` and workers re-read exact ownership. Malformed historical jobs now fail closed.

### API and worker compatibility matrix

| Deployment | Both flags disabled | Either flag enabled |
| --- | --- | --- |
| Old API + old workers | Supported baseline. | Unsupported: neither process knows the new policy. |
| New API + old workers | Supported. New writes retain legacy fields and existing payload shapes. | Unsupported: old workers do not revalidate canonical selection at execution time. |
| Old API + new workers | Supported after restoring the historical owned-location publish-worker policy. Existing queued payloads contain the required IDs. | Unsupported: old HTTP routes do not enforce the enabled location-first policy consistently. |
| New API + new workers | Supported with flags disabled. | Conditionally supported only after the production audit and staged rollout prerequisites pass. |

Legacy fields alone do not make enabled mixed-version deployments safe. All API and worker processes must be upgraded before either flag is enabled. Existing valid queued jobs remain compatible because their payload contracts have always included `postId + userId` for publishing and `userId + locationId` for Review sync.

### Strictly read-only production verification procedure

Use a database account restricted to read operations. Load its URI from the approved secret source into the dedicated process environment variable; never place it in command arguments or captured output:

```powershell
cd apps/api
$env:LOCATION_FIRST_AUDIT_MONGODB_URI = "<read-only URI from approved secret source>"
npm run audit:location-first -- --db parametrics --allow-remote-readonly --confirm-db parametrics
Remove-Item Env:LOCATION_FIRST_AUDIT_MONGODB_URI
```

Review blockers in this order: duplicate exact user/location records and cross-user location-ID collisions; orphaned or conflicting Posts, Reviews, recurrence rules, Reports, and report runs; invalid/inactive/reauth-required integrations; missing, invalid, or account-mismatched canonical preferences; incomplete provider account/location names; and legacy Organization/Client dependencies. Do not infer ownership for any conflict.

Using an approved read-only MongoDB console, additionally inventory Posts with `status` in `scheduled`, `queued`, `retrying`, or `publishing`. Every row must have a nonblank `id`, `user_id`, and `location_id`, exactly one matching owned location, retained Organization/Client compatibility fields for mixed disabled-mode deployment, and a provider binding consistent with that location. Inventory active Organization memberships and assignments whose user differs from the location owner. The current legacy Posts/Reviews guards already require location ownership before membership, so such members do not currently receive cross-owner domain access; the inventory is still required to identify product expectations before Organization checks are removed.

Using an approved read-only Redis/BullMQ inspection account, inspect `post-publish` jobs in waiting, delayed, prioritized, active, and failed states. Each must contain nonblank `postId` and `userId`, and that pair must match exactly one MongoDB Post. Inspect `review-sync` jobs in the same states; each must contain nonblank `userId` and `locationId` matching exactly one active Google location. Record malformed jobs as rollout blockers; do not edit, retry, promote, or delete jobs during the audit.

### Staged activation and rollback

1. Deploy the new API and workers everywhere with both flags false.
2. Complete and approve the MongoDB and BullMQ read-only audits.
3. Verify representative legacy Posts publishing/deletion and Reviews sync/reply flows.
4. Enable the Posts flag only, restart all API and worker processes consistently, and monitor authorization conflicts, publish failures, deletion state, and sync conflicts.
5. After Posts is stable, enable the Reviews flag and monitor queue failures, provider reply scope errors, snapshot completeness, and missing-review reconciliation.
6. Roll back a domain by setting its flag to false and restarting all API and worker processes. No data rollback is required because compatibility fields and response contracts remain intact.

Final verification evidence: the four-configuration Phase 3 command passed 115/115 tests with zero failures (4 explicit flag-matrix tests, 104 core authorization/worker/synchronization/lifecycle tests, and 7 Posts listing tests). The complete backend suite passed 451/451 with zero failures, skips, or cancellations. Focused JavaScript syntax checks and `git diff --check` passed. The API package does not define separate lint or production-build scripts; no frontend source changed, so no unrelated frontend build was run. No migration, flag activation, provider mutation, deployment, merge, commit, or push was performed by this gate.
## Phase 4 — Location AI Profiles and Recurrence

Phase 4 adds schema-versioned `location_ai_profiles` snapshots keyed by a unique `{user_id, location_id}` index. Profiles carry the existing business identity, website, industry, description, timezone, language, brand, voice, keywords, onboarding settings, source Organization ID and timestamps. The existing prompt interfaces consume the snapshot. Review authorization and Google reply operations keep their separate policy.

With `LOCATION_FIRST_AI_RECURRENCE_ENABLED=true`, Recurrence uses exact user/location ownership and validates the canonical Google binding for planning. Missing, ambiguous or unsupported profiles block new planning for the affected location. The planner retains the recurrence key and uses insert-only occurrence upserts. Generation claims draft Posts and fences writes by attempt ID and lifecycle status. Transient generation failures can retry within the BullMQ limit. Existing scheduled Posts are excluded. Both Phase 3 flags and the Phase 4 flag default to false. Disabled Phase 4 continues to use Organization context.

Run from `apps/api`, substituting the intended user ID and fresh dry-run checksum. Both commands also accept an exact `--location-id` for a narrower run.

```powershell
npm run migrate:location-ai-profiles -- --db parametrics --user-id "<user-id>"
npm run migrate:location-ai-profiles -- --db parametrics --user-id "<user-id>" --apply --confirm-db parametrics --backup-confirmed --approve-location-ai-profile-migration --manifest-sha256 "<checksum>"
```

Remote access requires `LOCATION_AI_PROFILE_MIGRATION_MONGODB_URI` from an approved secret source and `--allow-remote-migration`. Use read-only credentials for dry-run. The dry run emits statuses and fingerprints without profile content. Apply requires the unique index, rechecks the reviewed state and only inserts missing profiles. Existing profiles and manual edits are preserved. Resolve ownership and mapping conflicts before apply and regenerate the checksum when source state changes.

Activation requires the unique index, reviewed migration results, valid canonical bindings, and coordinated API and generation worker upgrades. Review pending generation jobs and verify recurrence and Review suggestions in staging. To roll back, set Phase 4 to false across all processes and restart them. Retain the profiles and legacy Organization configuration.

Verification used local-only database settings and test fixtures. The focused Phase 4 suite passed 49/49 and the full backend suite passed 453/453. An earlier worker unit-test run attempted a connection to the configured remote MongoDB because it initialized an unused collection. The run was interrupted, collection initialization was made conditional, and the mocked test writes stayed in memory. No live migration ran. The canonical PRD update is pending Google Drive connector access.
## Phase 5 — Reports location-first verification gate

The Dashboard snapshot route generates PDF and XLSX synchronously, persists a pending run, marks it running, generates and stores outputs, then records success or failure. No Reports queue, independent worker, or automatic retry was found. The existing endpoints continue to return run metadata, files and history pagination in their previous envelopes. The legacy web Dashboard and Report History consume those endpoints. No new-client runtime Reports consumer was found.

With `LOCATION_FIRST_REPORTS_ENABLED=true`, generation requires an owned location and a validated canonical Google binding. New definitions are insert-only upserts under the unique partial `{user_id, location_id, report_key}` index. New runs retain location-derived legacy fields where available. New artifacts use the existing storage layout with a user partition. Downloads resolve the stored output by authorized run ID and format and retain the existing size and checksum checks.

An owned location history includes canonical runs and historical location runs with the same stored requester. Conflicting or missing identities and ambiguous location bindings deny access. An Organization-only legacy run requires both the original requester and the existing broad Organization role. The legacy History organization selector lists permitted runs using server-verified owned locations. Historical storage keys and artifacts are preserved. The previously observed thirteen location-compatible and three legacy runs remain historical observations.

Run the read-only audit from `apps/api`:

```powershell
npm run audit:reports-location-first -- --db parametrics
npm run audit:reports-location-first -- --db parametrics --allow-remote-readonly --confirm-db parametrics
```

For the remote command, supply `LOCATION_FIRST_REPORTS_AUDIT_MONGODB_URI` through the approved secret source using a read-only database account. The CLI ignores the general application URI, rejects URI arguments and apply, and reports counts without identities or storage paths. No backfill is needed for compatible historical rows. The audit was verified with fixtures and was not run against production.

Deploy the API with the flag disabled. Verify index creation and audit results, then smoke-test owned generation and historical downloads in staging before enabling consistently across API instances. Roll back by disabling the flag and restarting all API instances. Keep the index, persisted runs and files. Canonical runs without legacy Organization scope require the enabled policy for download, so include these runs in rollback testing. Phase 4 remains code-verified at 49 focused and 453 backend tests, with live migration and activation pending.

Phase 5 verification passed 114/114 focused and 460/460 full backend tests with loopback database and Redis settings and in-memory Reports fixtures. The canonical PRD was unavailable for reading or editing because the Google Drive connector is not installed in this session. The local audit records the Phase 4 and Phase 5 evidence for the pending PRD update.
## Phase 6 — Frontend location-first verification gate

Both frontends share a Google account selector and use their existing cookie-session API clients. The selector shows the canonical identity, reads accounts for that identity, submits the stored selection version, and reloads the current selection on a conflict. A multi-identity migration blocker requires explicit resolution. Selected-account discovery validates the stored binding, and import is available only when the backend selected-discovery capability is enabled.

`VITE_LOCATION_FIRST_UI` defaults to false in both builds. When enabled, the pickers load `GET /locations?scope=selected` and require the explicit selected-scope response. They preserve a still-valid stored location, clear an invalid selection, and remount the location-scoped page on changes. The existing Dashboard and Reviews requests use the verified location ID. Posts listing excludes the all-location toggle in this mode and the new client's edit form verifies the loaded Post belongs to the active location. Logout unmounts the new client's location provider. Member navigation is hidden in Phase 6 mode.

The existing Recurrence Lab is reused across both apps. The new `GET/PUT /recurrence/profile?locationId=…` is gated by `LOCATION_FIRST_AI_RECURRENCE_ENABLED`, requires owned location access, returns editable business fields, and applies a field allowlist while preserving other profile metadata and generation settings. The frontend gates Recurrence on the advertised backend capability. Rule editing continues to use the existing schedule and template APIs.

The legacy Dashboard sends the selected location for report generation and exposes location-based Report History when the Reports capability is enabled. A separate historical Organization view and stored-file downloads remain available under their existing authorization. The new client's Reports placeholder remains a placeholder.

Verification: client tests 53/53, legacy web tests 130/130, and production builds passed for both apps. The legacy account conflict test was rerun after the final account endpoint adjustment. The client build warns about chunk size. Focused backend selection, location scope and profile tests passed 13/13 using local-only database and Redis settings. No live Google sign-in, production import, or cross-browser smoke test was executed.

Staging order: deploy the updated API first with the backend flags disabled. Verify the OAuth redirect target and session cookie behavior for the frontend origins. Complete earlier phase data, binding and worker checks before enabling their backend capabilities. Test the location-first build in staging with a canonical account, an alternate accessible account, an existing location, and a new import. Exercise version conflicts, location switching during reads, edit isolation, session restoration, logout, recurrence planning, and historical report downloads before rollout. For frontend rollback, rebuild both apps with `VITE_LOCATION_FIRST_UI=false`. Use the separate Phase 3–5 procedures for backend flag rollback and retain the canonical preference, profiles and report outputs.

The canonical Google Drive PRD update is pending connector access. Carry forward Phase 4's 49/49 focused and 453/453 backend results and Phase 5's 114/114 focused and 460/460 backend results with the Phase 6 evidence above.
## Phase 6.1 — Frontend isolation

`apps/client` and `apps/web` own their React components, hooks, services, styles and state. Both apps use the existing backend APIs. The shared selector, profile form, capability hook and selection utilities moved to app-local code or were replaced, and `apps/shared` was retired. Both Vite configs lost the cross-app filesystem allowance, and both stylesheets dropped their external Tailwind sources.

The client Recurrence page now uses its own PageHeader, FormField, inputs, selects, checkboxes and buttons. It loads and edits the selected location's AI profile and recurrence rule, validates cadence and time windows, preserves existing template options, and displays planned posts. A keyed location form and aborted reads isolate changes between locations. The client Integrations page uses the same local form conventions. The legacy app keeps its own equivalent components and existing Reports and Organization compatibility flows.

After installing both frontends' dependencies, run `node scripts/check-frontend-boundaries.mjs` from the repository root locally or in CI. The check examines source imports and CSS directives and reuses the installed ESLint parser. A temporary cross-app dynamic import failed the check, while the comment in the same probe did not count as a dependency. The clean tree passed the check again after removal.

Verification: client tests 55/55 and legacy tests 130/130 passed. Both production builds passed. The client reports the existing chunk-size warning. Backend production code and flag defaults were unchanged. Live OAuth, browser-level location switching and profile saving, and the earlier integrated rollout checks remain staging gates. The canonical Google Drive PRD update remains pending connector access.
## Phase 7A — Safe legacy cleanup

Removed modules with no tracked import, route, test, package script, or deployment entrypoint. The duplicate publisher `apps/api/src/services/googlePosts.js` and standalone generator service `apps/api/src/services/postGenerator.js` were superseded by the live Posts route and generation worker service. The new client already uses LocationContext in place of `apps/client/src/hooks/useLocations.js`. Legacy Google setup remains in its active Integrations page and OAuth callback after removal of `apps/web/src/components/GoogleConnectButton.jsx` and `apps/web/src/pages/integrations/{GoogleAccounts,GoogleConnect,GoogleLocationsImport}.jsx`.

| Classification | Dependency |
| --- | --- |
| Historical compatibility | Report requester and membership checks, original storage keys and output adapters, legacy fields and indexes, members and historical integrations. |
| Rollout and rollback | Google request-selected discovery and import, Posts/Reviews Organization authorization and scope predicates, Recurrence Organization configuration and `ai_org_id`, legacy report generation and history, frontend Organization selectors and flag-off routes, and migration or audit tools. |
| Needs operator verification | The standalone `apps/api/src/jobs/recurrence.js` cron is outside the tracked scheduler entrypoint. Confirm no deployed or operator command launches it directly before removal. |

All six flags remain. Retire `LOCATION_FIRST_GOOGLE_SELECTION_ENABLED` after account/import clients and recovery paths use canonical selection. Retire `LOCATION_FIRST_POSTS_AUTH_ENABLED` and `LOCATION_FIRST_REVIEWS_AUTH_ENABLED` after the API and all workers share the policy and the queued-job and ownership audits pass. Retire `LOCATION_FIRST_AI_RECURRENCE_ENABLED` after profile coverage and older generation jobs are accounted for. Retire `LOCATION_FIRST_REPORTS_ENABLED` only after checking historical downloads and agreeing on rollback for canonical-only runs. Retire `VITE_LOCATION_FIRST_UI` per frontend after the relevant backend cutover and an approved replacement for its flag-off rollback. Phase 7B requires inventory of deployed process versions, operator commands, queue payloads, remaining legacy consumers and the agreed rollback window.

Verification passed 27/27 focused API tests, 461/461 full API tests, 55/55 client tests and 130/130 legacy web tests. Both frontend production builds passed, with the existing client chunk-size warning. The API and legacy test runs initially inherited locally enabled rollout flags and failed flag-off fixtures. Reruns passed with process-only flag-off overrides. Local environment files, tracked flag defaults, all compatibility paths and persisted data were preserved. Frontend boundaries and `git diff --check` passed. The canonical Google Drive PRD update is pending connector access.
### Phase 7A follow-up verification

Commit `63a531b` already contains the seven deletions listed above. The follow-up found no further safe removals. The API still registers `/orgs` and `/location-org`, both Integrations pages still use legacy connection operations in flag-off mode, and the legacy Recurrence Lab still uses the Organization binding. Individual local flag-on smoke tests have been reported. Staging and production activation remain unverified, so the flag-off routes, historical download adapters and queued-job compatibility remain required.

The frontend import boundary check passed on the follow-up. This pass changed only this audit, so the test and build results above remain the evidence for the deletion commit. The canonical PRD update remains pending Google Drive access.
## Phase 7B — Permanent location-first runtime

The deployment targets are `apps/client` and `apps/api`, including the existing BullMQ workers and scheduled publish poller. The deprecated `apps/web` frontend is retained for reference. The boundary check scans the client and rejects references to the legacy web and retired shared roots. The six feature flags from Phases 1–6 no longer control runtime behavior. Operator migration and audit commands, additive indexes, and stored compatibility metadata remain available.

Google account discovery and imports use the canonical identity and verified selection. The locations list reads only the stored account and integration. Posts, Reviews, Dashboard performance, Recurrence, and report requests resolve owned location scope. The Organization and location-mapping HTTP routes, membership authorization services, obsolete provider proxy routes, and client Members screen were removed. Recurrence planning and draft generation use the location AI profile. New client report generation is on Dashboard. Reports displays run status for the selected location and downloads PDFs/XLSX by authorized run ID and format through the cookie-session API.

Location-scoped historical report runs retain their recorded output keys and are downloadable only with matching stored owner/requester and verified location ownership. The three previously observed Organization-only runs cannot establish location scope and return not found from the product download API, including for their original requester. Their records and artifacts remain in place. Restoring product access requires approved, independently verified ownership and location mapping or a separate audited access decision.

The publish worker still requires stored owner validation against `postId + userId`, and the review worker revalidates `userId + locationId` before provider work. Generation jobs with the historical `postId` payload reload the stored draft and require its canonical owned location and profile. Invalid bindings fail closed. The scheduler claims due posts with the same AI-ready condition used to find them, including old records without an AI status. The standalone recurrence cron remains outside the active entrypoints pending confirmation of operator invocation and equivalent replacement behavior. Reconcile the staging queue read-only before start and review rejected or stranded jobs individually.

Verification passed 372/372 complete API tests, 24/24 focused Reviews, 6/6 focused Posts, 14/14 Google selection and CORS checks, and 56/56 client tests. The client production build, frontend boundary check and `git diff --check` passed. The client build reported its existing chunk-size warning. No Atlas or live Google operation was run. Before staging, confirm the registered Google callback and client redirect, cookie and CORS settings, Redis job inventory, and report storage persistence. Then smoke-test login and restore, account switching, publishing and deletion, recurrence, and downloading an existing artifact. Any database cleanup or report mapping requires a separate approved dry run, backup, and rollback plan.

The canonical Google Drive PRD update remains pending connector access.

## Selective Google Business Profile location import

Integrations now lets a connected user preview an accessible GBP account, select locations, and save the account and requested locations together. Previously imported locations for that account start checked. Clearing a checkbox does not remove the location or its history. The location picker refreshes after Save and retains the active location if it belongs to the saved account.

- `GET /api/v1/integrations/google/locations/preview?accountName=accounts/123` resolves the canonical integration from the session and verifies the account with Google. It reads all provider location pages and returns `data.locations` with an `imported` boolean derived from the exact local user, provider, integration, account, and location binding. Preview leaves account preferences and location records unchanged. The existing Google token service can refresh credentials.
- `POST /api/v1/integrations/google/configure` accepts `integrationId`, `providerAccountName`, `locationNames`, and `expectedVersion` when there is an existing selection. It verifies the canonical integration, account access, and every requested location with Google before opening a transaction. The transaction rechecks canonical identity and bindings, conditionally updates the preference, and imports only the requested locations. The response returns `data.selection` and `data.imports` with inserted, updated, and unchanged counts.
- The existing unique user preference index protects the first Save. Missing versions on existing selections return 428 and stale versions return 409. The latest committed preference stores a digest of the exact configuration so identical retries can reuse a committed result without a second version increment or import. An incompatible binding aborts the entire Save. Existing location IDs, synchronization metadata, and associated records are preserved.
- Save requires a transaction-capable MongoDB replica set or sharded cluster. Standalone MongoDB returns an error without a non-atomic fallback. The existing compatibility endpoints retain their contracts. Configure uses a deterministic MongoDB insert key to protect concurrent configuration imports, alongside the existing per-user location uniqueness constraint. The key does not retroactively enforce uniqueness on historical or compatibility imports. A conflicting historical binding must be resolved before importing that resource. Changes to Google access after provider validation take effect on subsequent provider checks.

Verification used mocked Google responses, frontend DOM fixtures, and in-memory persistence for configuration and failure tests. Focused tests passed 30/30 for the API and 8/8 for the client. Full suites passed 380/380 for the API and 64/64 for the client. Focused ESLint, frontend boundaries, the client production build, and `git diff --check` passed. The build reported its existing chunk-size warning. Live OAuth and a live replica-set transaction were outside this verification. The canonical Google Drive PRD update is pending connector access.
## Date-bounded Recurrence Lab scheduling

The rule stores `start_date` and `end_date` as inclusive calendar strings in its timezone, plus `schedule_revision` and the scheduler's `next_slot_at` UTC discovery cursor. Saving validates the complete configuration and persists the first future slot without creating Posts. A rule without dates remains visible for configuration and is skipped by automatic discovery. To transition it, review the intended mode and explicitly save a date range from Recurrence Lab. Historical records are retained. The deprecated Plan Now endpoint continues to serve undated legacy rules and directs dated schedules to Generate Today's Posts.

The calculator uses local calendar days, Monday-start weeks, calendar months, and calendar years. It spreads the full requested count for each complete or partial period across its eligible 30-minute candidates. Candidate instants are at least 30 minutes apart, using the start-time minute offset. The first occurrence of a repeated DST wall time is used and nonexistent times are skipped. An infeasible period fails validation. Campaigns are limited to 366 inclusive days. The preview returns today's slots and counts and at most five upcoming dates.

`GET /api/v1/recurrence/preview?locationId=...` is read-only. `POST /api/v1/recurrence/generate-today?locationId=...` enqueues eligible future slots for the current local day and reports confirmed dispatch, recovery-pending work, and existing results. The scheduler discovers slots on boot and each minute, defaulting to 30 minutes before publication (`RECURRENCE_GENERATION_LEAD_MINUTES`, bounded to 5–180 minutes). It does not make up missed slots after downtime. The existing worker scans pending drafts after Redis reconnects. Manual slots stay drafts. Automatic slots retain their UTC timestamp, with up to 10 minutes late grace on the same active rule date range.

Rule updates are revision-conditional. Stale unpublished automatic work is demoted without deleting Posts, while published and explicitly edited Posts are preserved. Generation checks revision before and after model execution. Publication checks it again before the Google write. A provider request already in flight can still complete, and an ambiguous provider acknowledgement retains the existing Google publishing limitation. The API startup applies the unique recurrence-key and user/location-rule indexes and a due-slot lookup index. Development runs API, scheduler, and workers through `npm run dev`. A production-style process manager must run all three matching entry points. The canonical Google Drive PRD update is pending connector access.

## Google Business Profile disconnect and recovery

`POST /api/v1/integrations/google/disconnect` takes `integrationId` and the saved `expectedVersion`. It requires an explicitly validated account selection and accepts the selected integration when reauthorization is required. Repeating the same request returns the prior suspension counts while that disconnect is current. A stale version or changed scope returns 409. The transaction increments the integration epoch and selection version, clears local GBP credentials, marks the selected locations suspended, and preserves history, sync preferences and recurrence rules. Google Sign-In uses a separate association.

An OAuth callback verifies the Google subject and must match the selection version captured at OAuth start. `POST /configure` verifies provider account and location access. It releases only the selected locations whose saved binding matches the returning Google subject, integration and account. It sets a durable recovery marker and returns `locationsRestored` and `recoveryPending` when applicable. `GET /selection` exposes recovery counts once available. The scheduler advances future work in batches. Recovery keeps expired schedules as drafts for manual rescheduling and retains the original scheduled timestamp. Recurrence scans future slots without changing the saved schedule revision. Manual sync can be initiated again after verification.

Workers check connection scope and epoch before calling the provider. A post create reserves a durable attempt before dispatch. An exact acknowledgement arriving after disconnect can be reconciled against the original provider binding. If the acknowledgement is lost, ParaMetrics holds the post for review and never retries that create automatically. Local credentials are cleared without revoking Google's remote grant. Existing records without an epoch are treated as epoch zero. The feature uses existing collections and indexes without requiring a backfill. Historical report downloads check owned records and read stored outputs. New dashboard snapshot reports render inline from supplied data and require the existing selected location binding.

On this branch, review synchronization is queued from the manual action and post synchronization runs through the manual API. Neither has an automatic sync scheduler. The report API has no report queue.

Verification on 2026-12-08 passed 424 backend tests and 11 focused client tests. A disposable MongoDB 6 replica set passed the transaction test for concurrent disconnect and configuration writes, duplicate disconnect, stale worker writes, and repeated recovery of the verified subset. Client lint and production build passed with the existing React Hook Form and bundle-size warnings. Google provider calls used fixtures. MilesWeb supervision, live OAuth and cross-process BullMQ restart recovery still require staging verification.

The isolated startup smoke confirmed that `npm run dev` launches the API process, scheduler, and workers. The focused runs passed 38 API tests and 7 client tests. The backend regression run passed 403 tests. The client production build passed. The full client regression run encountered existing failures in Integrations, Reports, Posts, review-draft, and service test fixtures. No live generation or publication was exercised. The existing AI Images field remains persisted, and the recurrence generation worker continues to generate text through the existing post AI service.

Recurrence Lab sends `expectedRevision` with each rule save. Use the observed `schedule_revision` for an existing versioned rule and `null` for a missing or unversioned rule. A mismatch returns HTTP 409 with `recurrence_revision_conflict`. Equivalent configurations return the persisted rule with `unchanged: true` and perform no writes or reconciliation. A changed configuration returns `unchanged: false` and uses revision-conditional persistence before reconciliation. Older callers may omit `expectedRevision` and retain concurrency protection from the start of the server request. Stale browser edits can only be detected when the caller sends the revision it originally read.
