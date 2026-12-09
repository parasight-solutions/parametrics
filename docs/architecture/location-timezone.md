# Location timezone

ParaMetrics previously used browser-local time for one-off posts and Dashboard, UTC for Reports, and a separate recurrence timezone. The selected location's AI Profile now supplies the timezone for all four. Set an IANA timezone in AI Profile for each location. Missing, invalid, or unsupported values require configuration. There is no geographic inference or default timezone.

## API examples

The example location `loc-1` has `Asia/Kolkata` saved. Responses retain the standard API envelope.

| Workflow | Example |
| --- | --- |
| Read the location timezone | `GET /api/v1/recurrence/profile?locationId=loc-1` returns `data.timezone: "Asia/Kolkata"` alongside the AI Profile. |
| Dashboard | `GET /api/v1/integrations/google/performance-series?locationId=loc-1&days=30` ends on the location's current calendar date. |
| Reports comparison | `GET /api/v1/reports/comparison?locationId=loc-1&firstStartDate=2026-11-24&firstEndDate=2026-11-30&secondStartDate=2026-11-17&secondEndDate=2026-11-23` compares those dates without shifting provider observations. |
| Schedule a post | A form selection of November 30, 2026 at 18:00 sends `"scheduleAt": "2026-11-30T12:30:00.000Z", "scheduleTimezone": "Asia/Kolkata", "publishNow": false`, alongside the existing post fields. The API still accepts an offset-qualified timestamp from older clients. Sending `scheduleTimezone` checks that the zone is still current when saving. |
| Save a recurrence rule | `PUT /api/v1/recurrence?locationId=loc-1` takes the existing schedule fields and `expectedRevision`. Omit timezone. A conflicting timezone supplied by an older client receives `409 recurrence_timezone_mismatch`. |
| Confirm a timezone change | `PUT /api/v1/recurrence/profile?locationId=loc-1` with `{"timezone":"America/New_York","expectedTimezone":"Asia/Kolkata","confirmTimezoneChange":true}` confirms replanning. An obsolete expected value receives `409 location_timezone_changed`. |

Dashboard and Reports use inclusive calendar ranges. A 30-day range contains 30 date labels across DST transitions. Existing Dashboard clamping and Reports future-date rejection still use their respective contracts, with the same location-local cutoff. Sparse Google daily points keep their original dates.

## Scheduling and existing data

- MongoDB continues to store instant fields as UTC Dates. An AI Profile change leaves every saved one-off instant fixed. The edit form redisplays the same instant in the new zone.
- With no configured timezone, the post form can still publish immediately. Scheduled post editing asks for the location timezone before allowing changes.
- New one-off wall times in DST gaps or repeated hours are rejected with guidance to select a different time. Dated recurring schedules skip nonexistent minutes and use the earlier occurrence of a repeated wall time.
- When a timezone edit affects future recurrence, the API requires confirmation. It updates the profile and increments the rule revision in one transaction, then the scheduler plans remaining eligible future slots. When a recurring post has already published during the old or new timezone's changeover day, automatic and manual materialization wait through that overlap. In-progress and uncertain recurring publications block the edit pending resolution. The edit preserves published, failed, user-edited and provider-dispatched posts.
- Recurrence rules retain the zone as an execution snapshot. If an existing rule disagrees with the profile, save the rule again to reconcile it. If a timezone change revises an undated legacy rule, add dates in Recurrence Lab before resuming. No database-wide backfill is required.

## Timezone picker

The searchable Ant Design combobox uses the browser's `Intl.supportedValuesOf("timeZone")` where available. The bundled fallback was generated from Node's IANA tzdata release 2026e. Options are checked against the browser's `Intl.DateTimeFormat`; valid saved aliases are displayed even if the browser omits them from its canonical option list. Search matches the IANA ID and expanded city names. Labels omit fixed offsets because those can change with the date.

## Deployment and rollback

Deploy matching API, client, generation/publishing worker, and scheduler versions together. Preflight a MongoDB replica set or sharded cluster with transaction support, plus the existing scoped AI Profile index. Review missing/invalid profile values and mismatched recurrence snapshots before enabling scheduled workloads. Use a fixture location to check the API, provider request ranges, recurrence cutover, and browser interactions in staging.

To roll back, pause recurrence scheduling and generation/publishing consumers before changing versions. Keep persisted UTC instants and completed provider outcomes. Before resuming older workers, reconcile queued work and rule revisions against the current profile and post records. Older code does not honor the timezone cutover field and should never replay superseded or provider-dispatched work. Keep the new timezones if rolling back the client only, and verify which old controls still submit independent timezones.

## Verification

- `npm test` in `apps/api` passed 337 tests using fixture configuration. Tests covered timezone confirmation and revision changes, stale work rejection, DST behavior, sparse daily observations, and location-local date boundaries.
- `node --test --test-force-exit src/routes/posts.list.test.js src/services/locationAiProfileMigration.test.js src/services/locationAiProfileMigrationCli.test.js` in `apps/api` passed 13 tests.
- The focused client run below passed all 42 tests across nine files, including keyboard and simulated touch selection, stale location responses, local/UTC schedule round-trips, edit preservation, and immediate publishing.
- The complete client suite reproduced nine failing tests, two suite-load failures and two unhandled errors also present on the fetched baseline. The failing areas were older Reports tests, removed service or component imports, reply eligibility, and unmocked API calls. The baseline also had a stale AI Profile route assertion, now updated to `/ai-profile`.
- `npm run lint` in `apps/client` completed with one React Hook Form `watch()` compiler warning. `npm run build` completed with the Vite chunk-size warning. `git diff --check` and syntax checks of changed backend JavaScript passed.
- Tests used mock provider responses and local fixture configuration. Real mobile browsers, assistive technology, production Google calls, and a live MongoDB transaction rollout were outside this verification.

The focused client command, run from `apps/client` with `VITE_APP_BASE_URL` set to an unused loopback port:

```text
npm test -- src/tests/LocationTimezone.test.jsx src/tests/LocationPostForm.test.jsx src/tests/AccountSettings.test.jsx src/tests/postSchedule.test.js src/tests/ReportsExport.test.jsx src/tests/RecurranceLab.test.jsx src/tests/recurrence.service.test.js src/tests/postReviewLists.test.jsx src/tests/Integrations.test.jsx --maxWorkers=1 --pool=threads
```

## Changed files

Paths in each group are relative to the directory shown.

| Directory | Files |
| --- | --- |
| `apps/api/src/routes` | `integrations.google.extras.js`, `posts.js`, `recurrence.js`, `recurrence.profile.test.js`, `reports.js`, `reports.test.js` |
| `apps/api/src/services` | `googleConnection.js`, `googlePerformanceSeries.js`, `locationAiProfile.js`, `locationTimezone.js`, `postGenerate.js`, `recurrencePlanner.js`, `recurrencePlanning.test.js`, `recurrenceSchedule.js`, `scheduledRecurrence.js` |
| `apps/client/src` | `constant.js` |
| `apps/client/src/components` | `LocationTimezoneGate.jsx`, `recurrence_lab/RecurringPosts.jsx`, `ui/TimezonePicker.jsx` |
| `apps/client/src/context/location` | `LocationContext.jsx` |
| `apps/client/src/pages/private` | `AIProfile.jsx`, `Dashboard.jsx`, `PostFormPage.jsx`, `Posts.jsx`, `RecurranceLab.jsx`, `Reports.jsx`, `Reviews.jsx` |
| `apps/client/src/services` | `integrations.service.js`, `recurrence.service.js` |
| `apps/client/src/tests` | `AccountSettings.test.jsx`, `LocationPostForm.test.jsx`, `LocationTimezone.test.jsx`, `RecurranceLab.test.jsx`, `ReportsExport.test.jsx`, `postReviewLists.test.jsx`, `postSchedule.test.js`, `recurrence.service.test.js` |
| `apps/client/src/utils` | `ianaTimezones.json`, `postSchedule.js` |
| `docs/architecture` | `location-timezone.md` |
