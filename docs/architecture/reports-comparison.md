# Reports API cutover

The authenticated endpoint `GET /api/v1/reports/comparison` uses the same Google Business Profile metric expansion and aggregation as Dashboard. It fetches once per requested range, in order, and pins the selected-account version and location connection epoch across the comparison. Any failure returns one error envelope for the request.

| Query parameter | Contract |
| --- | --- |
| `locationId` | Required. `location_id` is also accepted. If both are supplied, they must match. |
| `firstStartDate`, `firstEndDate` | Supply both or omit both. Default is the last 30 calendar days, ending today in UTC. |
| `secondStartDate`, `secondEndDate` | Supply both or omit both. Omission returns `secondRange: null`. |
| `metrics` | Optional comma-separated Dashboard metric keys or allowed Google daily metric names. Both ranges use the same order. |

Both ranges use exact, calendar-valid `YYYY-MM-DD` values and an inclusive length of 1–366 days. The API rejects future dates using today in UTC. Overlapping and identical ranges are allowed. Google determines which historical observations are available. The API returns only observed dates, and `total` is the sum of the returned points. An empty `points` array with `total: 0` means Google supplied no observations for that metric, so the frontend should distinguish it from a series with observed zeros.

Errors include `400 bad_request`, `401 unauthorized`, `404 not_found` for an unowned or missing location, and `409` for a suspended, disconnected or unverified connection. A Google quota response returns `429 google_rate_limited`, a provider timeout returns `504 google_timeout`, and other upstream failures return `502 google_performance_failed`. The default per-user comparison limit is 30 requests per configured API rate-limit window, adjustable through `RATE_LIMIT_REPORT_COMPARISON_MAX`. Each Google metrics request and any required OAuth token refresh have a 15-second timeout.

## Test-generated responses

The one-range fixture uses `?locationId=fixture-location` and a clock fixed at March 1, 2024 UTC.

```json
{
  "statusCode": 200,
  "data": {
    "location": { "id": "fixture-location", "title": "Fixture Business", "provider": "google" },
    "firstRange": {
      "start": "2024-02-01",
      "end": "2024-03-01",
      "days": 30,
      "metrics": [
        { "metric": "WEBSITE_CLICKS", "total": 7, "points": [{ "date": "2024-02-01", "value": 3 }, { "date": "2024-02-29", "value": 4 }] },
        { "metric": "CALL_CLICKS", "total": 1, "points": [{ "date": "2024-02-01", "value": 1 }] },
        { "metric": "DIRECTIONS_REQUESTS", "total": 3, "points": [{ "date": "2024-02-01", "value": 3 }] },
        { "metric": "BUSINESS_IMPRESSIONS_SEARCH", "total": 20, "points": [{ "date": "2024-02-29", "value": 20 }] },
        { "metric": "BUSINESS_IMPRESSIONS_MAPS", "total": 5, "points": [{ "date": "2024-02-01", "value": 5 }] }
      ]
    },
    "secondRange": null,
    "expanded_metrics_used": [
      "WEBSITE_CLICKS", "CALL_CLICKS", "BUSINESS_DIRECTION_REQUESTS",
      "BUSINESS_IMPRESSIONS_DESKTOP_SEARCH", "BUSINESS_IMPRESSIONS_MOBILE_SEARCH",
      "BUSINESS_IMPRESSIONS_DESKTOP_MAPS", "BUSINESS_IMPRESSIONS_MOBILE_MAPS"
    ]
  },
  "message": "Performance comparison loaded",
  "success": true
}
```

The two-range fixture adds explicit date pairs and requests `metrics=WEBSITE_CLICKS,BUSINESS_IMPRESSIONS_SEARCH`.

```json
{
  "statusCode": 200,
  "data": {
    "location": { "id": "fixture-location", "title": "Fixture Business", "provider": "google" },
    "firstRange": {
      "start": "2024-02-01",
      "end": "2024-03-01",
      "days": 30,
      "metrics": [
        { "metric": "WEBSITE_CLICKS", "total": 7, "points": [{ "date": "2024-02-01", "value": 3 }, { "date": "2024-02-29", "value": 4 }] },
        { "metric": "BUSINESS_IMPRESSIONS_SEARCH", "total": 20, "points": [{ "date": "2024-02-29", "value": 20 }] }
      ]
    },
    "secondRange": {
      "start": "2024-01-10",
      "end": "2024-01-11",
      "days": 2,
      "metrics": [
        { "metric": "WEBSITE_CLICKS", "total": 13, "points": [{ "date": "2024-01-10", "value": 13 }] },
        { "metric": "BUSINESS_IMPRESSIONS_SEARCH", "total": 0, "points": [] }
      ]
    },
    "expanded_metrics_used": ["WEBSITE_CLICKS", "BUSINESS_IMPRESSIONS_DESKTOP_SEARCH", "BUSINESS_IMPRESSIONS_MOBILE_SEARCH"]
  },
  "message": "Performance comparison loaded",
  "success": true
}
```

The second-range timeout fixture returned:

```json
{
  "statusCode": 504,
  "message": "Google did not respond in time",
  "success": false,
  "errors": [{ "code": "google_timeout", "message": "Google did not respond in time" }]
}
```

## Frontend deployment

Replace the existing Reports calls before deploying this API change. The current Reports UI depends on the following retiring paths and will receive 404 responses until the frontend switches:

- `POST /api/v1/reports/dashboard-snapshot`
- `GET /api/v1/reports/runs`
- `GET /api/v1/reports/runs/:runId/outputs/:format`

Use the comparison endpoint for the initial range and subsequent comparisons. Keep the graph/table view and Excel, PDF, and image exports in the frontend. Dashboard continues to use `/api/v1/integrations/google/performance-series`.

API startup no longer provisions legacy report indexes or validates `REPORT_STORAGE_LOCAL_DIR`. Existing indexes, collections, and output files are left in place. The historical ownership audit remains available as an operator CLI. Staging should verify live Google quota and data availability, timeout behavior over the deployed network, and a disconnect during a two-range request across separate API processes.
