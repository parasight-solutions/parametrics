# Multiple Google identities and business accounts

One ParaMetrics user can link multiple Google OAuth identities. Each identity is an `integrations.id` associated with a verified Google subject. A Business Profile account is an `accounts/<id>` resource under that identity. Locations remain `locations/<id>` provider resources with stable ParaMetrics location IDs.

`google_user_preferences` keeps the existing versioned foreground pointer and embeds a `workspaces` array. Each entry is bound to an integration, Google subject and GBP account. It saves the selected provider location names, last selected ParaMetrics location, last explicit selection and verification time. Google tokens remain only in the encrypted integration record. Saving one account preserves the other saved configurations.

Foreground requests require the current identity, account and saved location. Scheduler, publishing, generation, review synchronization and recovery authorize the job's persisted user, location, provider binding and connection epoch against its own saved configuration. The active UI pointer has no effect on this authorization. This branch has a manual Posts sync route. The automatic Posts sync code lives on a separate branch and was outside this implementation.

Explicit disconnect suspends all bound locations for the requested identity, clears that identity's credentials and advances its epoch. Other identities stay connected. Reconnect verifies each saved account and its selected locations with Google before releasing eligible work. A location still inaccessible stays suspended and can be revalidated through Integrations. An uncertain publication stays held for reconciliation. An already imported provider location cannot be transferred or copied to another identity or account.

## API contract

Requests are authenticated and responses use `{statusCode,data,message,success}` on success or `{statusCode,message,success,errors}` on failure. Example resource IDs are fixtures.

| Request | Example input | Example response data |
| --- | --- | --- |
| `GET /api/v1/integrations/google/connections` | — | `{"activeIntegrationId":"identity-a","version":5,"connections":[{"id":"identity-a","email":"a@example.test","status":"connected","savedAccountCount":2},{"id":"identity-b","email":"b@example.test","status":"connected","savedAccountCount":1}]}` |
| `PUT /api/v1/integrations/google/active` | `{"integrationId":"identity-b","expectedVersion":5}` | `{"connected":true,"integrationId":"identity-b","providerAccountName":"accounts/20","selectionStatus":"valid","version":6,"selectedLocationNames":["locations/200"],"lastLocationId":"loc-b"}` |
| `GET /api/v1/integrations/google/selection` | — | Current connection and saved account, selection status, version and saved location metadata when present. |
| `GET /api/v1/integrations/google/accounts?integrationId=identity-b` | The requested identity must be active. | `{"accounts":[{"name":"accounts/20","accountName":"Business B","integration_id":"identity-b"}]}` |
| `GET /api/v1/integrations/google/locations/preview?integrationId=identity-b&accountName=accounts/20` | The account must be accessible to the active identity. | `{"locations":[{"name":"locations/200","imported":true,"selected":true},{"name":"locations/100","imported":false,"selected":false,"bindingConflict":true}]}` |
| `POST /api/v1/integrations/google/configure` | `{"integrationId":"identity-b","providerAccountName":"accounts/20","expectedVersion":6,"locationNames":["locations/200"]}` | `{"selection":{"integrationId":"identity-b","providerAccountName":"accounts/20","version":7},"imports":{"inserted":0,"updated":1,"unchanged":0},"savedAccountCount":1}` |
| `GET /api/v1/locations?scope=selected` | — | `{"scope":"selected","activeIntegrationId":"identity-b","selectionVersion":7,"lastLocationId":"loc-b","locations":[{"id":"loc-b"}]}` |
| `PATCH /api/v1/locations/active` | `{"locationId":"loc-b","expectedVersion":7}` | `{"locationId":"loc-b"}`. This preference write does not advance the workspace version. |
| `POST /api/v1/integrations/google/disconnect` | `{"integrationId":"identity-a","expectedVersion":7}` | `{"connected":false,"selectionStatus":"disconnected","version":8,"locationsSuspended":2,"postsPaused":1,"publishUncertain":0}`. This describes A. B remains the active identity. |

A missing expected version for an existing selection returns `428 selection_version_required`. An obsolete version returns `409 selection_version_conflict`. An inaccessible GBP account returns `403 google_account_not_accessible`. A conflicting provider location returns `409 google_location_binding_conflict` without exposing the other binding or partially saving the configuration. Identity routes also reject unowned or unusable integrations. Identical configure retries can return the original success while the corresponding version is still current.

OAuth starts at `/api/v1/integrations/google/start`. The optional `integrationId` parameter ties reauthentication to one owned Google subject. The callback carries the workspace version from signed state and checks it again inside the credential transaction. Adding B preserves A's credentials and active workspace. Transaction retries run database writes only.

## Compatibility and migration

Deploy a transaction-capable MongoDB replica set or sharded cluster. The migration preserves existing location IDs and history and adds no token fields. Existing validated single-account records retain their authorization until converted. Imported historical bindings are staged as unverified and gain authorization only after Google confirms the saved locations. A sole unambiguous saved account can be restored when choosing that identity. If there are several historical accounts and no known last selection, the user explicitly chooses the account. Duplicate location resources, invalid bindings and ambiguous legacy selection records block migration and require operator review. The conversion writes only the preference document.

Run these from `apps/api` with `PARAMETRICS_GOOGLE_WORKSPACE_MIGRATION_URI` injected through the approved secret mechanism. Use a read-only Mongo account for the audit. The command uses the explicitly named URI and database, and the audit output omits user and provider identifiers. Use a reviewed backup before apply.

```text
node src/scripts/migrate.google-workspaces.js --db parametrics_staging --user <parametrics-user-id>
node src/scripts/migrate.google-workspaces.js --db parametrics_staging --user <parametrics-user-id> --apply --confirm parametrics_staging --digest <reviewed-dry-run-digest>
```

For a future production migration, substitute the exact reviewed production database, user and digest and use the approved production maintenance window. Apply recomputes the audit inside a transaction and rejects a stale digest. Repeating apply after a successful conversion returns `already_migrated`. It never copies posts, reviews, AI profiles or recurrence rules.

Check `db.integrations.getIndexes()`, `db.google_user_preferences.getIndexes()` and `db.locations.getIndexes()` during staging preflight. Keep the subject and preference uniqueness indexes. Startup adds a nonunique provider-resource lookup index. A legacy unique integration index on only `{user_id,provider}` prevents multiple identities and requires a separately reviewed index change. Runtime does not drop it automatically.

## Staging and rollback

1. Run `npm test` in `apps/api`. With a disposable MongoDB replica set, set `GOOGLE_WORKSPACE_DB_TEST=1`, an explicit loopback `MONGODB_URI`, a fresh `MONGO_DB` beginning with `multi_google_fixture_`, and fixture-only OAuth, crypto and Redis environment values. Run `node --test src/services/googleWorkspace.mongo.test.js`.
2. In `apps/client`, run `npm test -- --maxWorkers=1 --pool=threads`, `npm run lint` and `npm run build`. Review the known baseline failures separately from focused coverage.
3. Connect fixture identity A and configure two GBP accounts. Select a non-default location. Link B without disconnecting A. Switch A → B → A and check the saved business account, selected locations, location timezone and previous location. Verify direct URL/list access for inactive account data returns a scope error.
4. While B is active, allow an A one-off post, recurring slot and queued review synchronization to run. Check the original provider account and no duplicates. Try importing one A provider location through B. Confirm the conflict and unchanged A history.
5. Run a switch and configure from separate tabs using the same version. Check one successful write and one conflict. Start OAuth, change the active workspace in the other tab, and verify the stale callback cannot overwrite credentials or foreground selection.
6. While B is active, disconnect inactive A. Verify both A GBP accounts suspend work and B remains connected. Reconnect A, test a verified and an inaccessible saved account, and confirm publication attempts with uncertain Google outcomes are not retried.

Deploy the API, client, scheduler and workers as a coordinated release. Older schedulers and workers authorize using the foreground pointer, so running them during a mixed-version rollout can strand inactive-account work. Pause job producers and consumers before a rollback, preserve configuration documents and publication reservations, and choose a verified foreground configuration before restarting legacy workers. Keep new background authorization running if expectations require processing multiple identities. Do not restore old credential snapshots or replay uncertain Google publications.

## Verification on the feature branch

| Command | Result |
| --- | --- |
| API `npm test` | 339 passed. The fixture environment used explicit loopback MongoDB and Redis addresses. |
| API `node --test src/services/googleWorkspace.mongo.test.js` | 1 MongoDB 6 replica-set integration test passed. It exercised OAuth credential isolation and refresh, a concurrent OAuth link and switch, competing workspace writes, A-side publish, review sync and recurrence with B active, scoped disconnect and recovery, and a real migration transaction. Google responses were mocked. |
| `node src/scripts/migrate.google-workspaces.js --db <fixture-db> --user legacy-owner` | Disposable database dry-run returned `already_migrated`. The local replica-set container was removed afterwards. |
| Client focused command below | 39 passed across seven files. |
| Client `npm test -- --maxWorkers=1 --pool=threads` | 102 passed, 9 test failures, 2 suite-load failures, and 2 unhandled errors. The same failures and errors were reproduced on the verified main baseline. Main additionally failed an AI Profile test with a missing required language fixture. The fixture was corrected. |
| Client `npm run lint`, `npm run build` | Passed. Vite reported the existing oversized-chunk warning. |
| `git diff --check` and `node --check` on changed backend JavaScript | Passed. |

```text
npm test -- src/tests/Integrations.test.jsx src/tests/LocationTimezone.test.jsx src/tests/LocationAwarePages.test.jsx src/tests/LocationPostForm.test.jsx src/tests/RecurranceLab.test.jsx src/tests/ReportsExport.test.jsx src/tests/postReviewLists.test.jsx --maxWorkers=1 --pool=threads
```

The remaining client failures are the five stale Reports listing cases in `Reports.test.jsx`, two legacy Posts service payload tests in `posts.service.test.js`, the report generation payload test in `reports.service.test.js`, and the review eligibility assertion in `reviewReplyDraft.test.js`. The suite-load failures come from removed imports in `locationFirst.service.test.js` and `ReviewCard.test.jsx`. The two unhandled errors come from the existing Posts service tests invoking browser auth handling in Node. The client fixture API URL was an unused loopback port.

The staging checklist still requires live Google test-account consent and real provider permission changes. The canonical Google Drive PRD update should record the distinction between identities, GBP accounts and locations, the foreground/background authorization contract, the collision and reconnect policy, and the migration and rollout evidence below. The Google Drive connector was unavailable during implementation.

## Changed files

| Directory | Files |
| --- | --- |
| `apps/api/src/integrations` | `google.indexes.js`, `google.store.js` |
| `apps/api/src/jobs` | `scheduler.js` |
| `apps/api/src/routes` | `integrations.google.js`, `integrations.google.selection.test.js`, `locations.js`, `posts.js` |
| `apps/api/src/scripts` | `migrate.google-workspaces.js` |
| `apps/api/src/services` | `googleConfiguration.js`, `googleConnection.js`, `googleConnection.test.js`, `googleSelection.js`, `googleWorkRecovery.js`, `googleWorkspace.mongo.test.js`, `googleWorkspaceMigration.js`, `locationAiProfile.js`, `locationFirstDomainAuthorization.js`, `ownership.js`, `postGenerate.js`, `postPublishAuthorization.js`, `reviewSync.js`, `scheduledRecurrence.js` |
| `apps/api/src/startup` | `ensureIndexes.js` |
| `apps/api/src/workers` | `postGenerate.worker.js` |
| `apps/client/src` | `App.jsx`, `context/location/LocationContext.jsx`, `layout/PrivateLayout.jsx`, `pages/private/Integrations.jsx`, `services/integrations.service.js`, `tests/Integrations.test.jsx`, `tests/LocationTimezone.test.jsx` |
| `docs/architecture` | `google-workspaces.md` |
