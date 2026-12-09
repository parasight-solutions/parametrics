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
- With no configured timezone, the post form keeps the scheduling field visible and disabled. Immediate publishing remains available, and an existing scheduled post cannot accidentally become an immediate post.
- New one-off wall times in DST gaps or repeated hours are rejected with guidance to select a different time. Dated recurring schedules skip nonexistent minutes and use the earlier occurrence of a repeated wall time.
- When a timezone edit affects future recurrence, the API requires confirmation. It updates the profile and increments the rule revision in one transaction, then the scheduler plans remaining eligible future slots. When a recurring post has already published during the old or new timezone's changeover day, automatic and manual materialization wait through that overlap. In-progress and uncertain recurring publications block the edit pending resolution. The edit preserves published, failed, user-edited and provider-dispatched posts.
- Recurrence rules retain the zone as an execution snapshot. If an existing rule disagrees with the profile, save the rule again to reconcile it. If a timezone change revises an undated legacy rule, add dates in Recurrence Lab before resuming. No database-wide backfill is required.

## Timezone picker

AI Profile uses the same required custom select as the other profile fields. Options come from `Intl.supportedValuesOf("timeZone")` or the bundled fallback generated from Node's IANA tzdata release 2026e. Valid saved aliases remain selectable if supported by the browser. Search matches IANA IDs and expanded city names across the full list, and the menu initially renders only 60 results. Arrows move focus, Enter selects, Escape returns focus to the field, and touch can select directly.

## Location information in the client

Location context retrieves the current location's AI Profile once and shares its profile and timezone with the relevant pages. It discards responses from an obsolete scope and refreshes after a profile save. Dashboard and Reports derive their default date range from the resolved timezone and keep date-only values separate from UTC publication instants. Explicit dates are revalidated against the location-local cutoff.

The private layout keeps the header, sidebar and page visible while it reports one location or timezone state. Failed requests use an alert. Loading, no selected location, and a missing timezone use a status message. Account settings and Integrations omit these notices. AI Profile omits the shared timezone notice so the form can be used to configure it. Critical controls and requests are disabled until their required inputs are available. Recurrence Lab displays the timezone as read-only and keeps the rule and planned posts visible when the timezone is missing.

## Deployment and rollback

Deploy matching API, client, generation/publishing worker, and scheduler versions together. Preflight a MongoDB replica set or sharded cluster with transaction support, plus the existing scoped AI Profile index. Review missing/invalid profile values and mismatched recurrence snapshots before enabling scheduled workloads. Use a fixture location to check the API, provider request ranges, recurrence cutover, and browser interactions in staging.

To roll back, pause recurrence scheduling and generation/publishing consumers before changing versions. Keep persisted UTC instants and completed provider outcomes. Before resuming older workers, reconcile queued work and rule revisions against the current profile and post records. Older code does not honor the timezone cutover field and should never replay superseded or provider-dispatched work. Keep the new timezones if rolling back the client only, and verify which old controls still submit independent timezones.

To roll back this UI correction locally, inspect `git diff HEAD -- apps/client docs/architecture/location-timezone.md` and restore only the correction hunks with `git restore -p -- <reviewed-paths>`. Restore the two component deletions from HEAD and remove the two new untracked files only after checking them for edits that should be kept. The timezone backend and stored data do not require a rollback for this UI correction.

## Manual verification checklist

1. Open Dashboard with no selected location. Confirm one status appears above the page and the header and sidebar remain present. Navigate into Integrations and AI Profile. Repeat with a slowed or failed locations/profile request to check status and alert behavior.
2. With two fixture locations in `Asia/Kolkata` and `America/New_York`, switch between them while a performance request is pending. Confirm new location dates arrive and old rows never appear under the new location. Around 01:00 UTC, verify Dashboard and Reports show the cutoff in each location's calendar.
3. In AI Profile, search for `Kolkata`, `New_York`, and `New York`. Use arrows, Enter and Escape with a keyboard, then select by touch. Reselect the current value and confirm it stays selected. Save the timezone and re-open the profile, then switch locations to confirm the correct saved values return.
4. Use a test clock before the schedule date or choose an equivalent future date. Schedule 18:00 in Kolkata and verify the offset-qualified API payload. Switch the zone, edit only the summary, and verify the existing instant survives. Check that an unconfigured location can still post immediately and that a DST gap or repeated time is rejected.
5. In Recurrence Lab, confirm the timezone is read-only. On a fixture profile with future recurrence, cancel a timezone change, then repeat and confirm it. Verify the expected rule revision and future preview update, and check that save and generation are unavailable without a timezone.
6. In Reports, apply one range and export CSV, then apply two non-overlapping ranges and export Excel. Switch between graph and table, open daily points, then verify SVG, PNG and PDF still export.

## Verification

- `npm test` in `apps/api` passed all 337 tests with isolated fixture configuration.
- The focused client command below passed all 47 tests across nine files.
- The full client command `npm test -- --maxWorkers=1 --pool=threads` returned 100 passing tests, nine failing tests, two suite-load failures, and two unhandled errors. All failures and errors were reproduced in a separate copy of `origin/main` at `eb18349111305192345cd9fda6732eef4091dbd0`. That baseline also failed the old `/profile` route assertion, which the feature branch already corrected.
- `npm run lint` in `apps/client` passed with zero warnings. `npm run build` passed with Vite's oversized-chunk warning. `git diff --check` passed.
- Tests used mock provider responses and local fixture configuration. Keyboard and touch were simulated in the DOM. Real mobile browsers, assistive technology, production Google calls, and live MongoDB transaction rollout were outside this verification.

| Pre-existing failure | Cases |
| --- | --- |
| `Reports.test.jsx` | Server pages and filters; valid/inverted range and filter reset; location switching and cancellation; generated report refresh and downloads; per-card download loading and error notification |
| `posts.service.test.js` | UTC ISO value in edit JSON; selected location in sync payload |
| `reports.service.test.js` | Selected location scope and displayed metrics in the generation payload |
| `reviewReplyDraft.test.js` | Eligibility of legacy, active, and unavailable reviews |
| Suite-load failures | `locationFirst.service.test.js` and `ReviewCard.test.jsx` import removed files |
| Unhandled errors | Both originate in `posts.service.test.js` when the Node environment lacks `globalThis.dispatchEvent` |

The current focused client command, run from `apps/client` with `VITE_APP_BASE_URL` set to an unused loopback port:

```text
npm test -- src/tests/LocationTimezone.test.jsx src/tests/LocationPostForm.test.jsx src/tests/RecurranceLab.test.jsx src/tests/ReportsExport.test.jsx src/tests/LocationAwarePages.test.jsx src/tests/postReviewLists.test.jsx src/tests/postSchedule.test.js src/tests/recurrence.service.test.js src/tests/Integrations.test.jsx --maxWorkers=1 --pool=threads
```

## UI correction file inventory

Paths in each group are relative to the directory shown.

| Directory | Files |
| --- | --- |
| `apps/client/src/components/recurrence_lab` | `RecurringPosts.jsx`, `UpcomingSchedule.jsx` |
| `apps/client/src/components/ui` | `CustomSelect.jsx`, `SelectDropdown.jsx` |
| `apps/client/src/context/location` | `LocationContext.jsx` |
| `apps/client/src/layout` | `PrivateLayout.jsx` |
| `apps/client/src/pages/private` | `AIProfile.jsx`, `Dashboard.jsx`, `PostFormPage.jsx`, `RecurranceLab.jsx`, `Reports.jsx` |
| `apps/client/src/services` | `posts.service.js` |
| `apps/client/src/tests` | `LocationAwarePages.test.jsx` (new), `LocationPostForm.test.jsx`, `LocationTimezone.test.jsx`, `RecurranceLab.test.jsx` |
| `apps/client/src/utils` | `dateAndTime.js`, `locationTimezones.js` (new) |
| `docs/architecture` | `location-timezone.md` |

The dedicated timezone selector and page-gate components were deleted. This correction has no backend or legacy web changes.
