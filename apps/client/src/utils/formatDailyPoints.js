export function formatDailyPoints(metrics = [], missingPoint = "") {
  const metricNames = metrics.map(({ metric }) => metric);
  const byDate = new Map();

  for (const { metric, points = [] } of metrics) {
    for (const { date, value } of points) {
      if (!byDate.has(date)) byDate.set(date, new Map());
      byDate.get(date).set(metric, value ?? missingPoint);
    }
  }

  return [
    ["Date", ...metricNames],
    ...[...byDate.keys()].sort().map((date) => {
      const values = byDate.get(date);
      return [
        date,
        ...metricNames.map((metric) => values.get(metric) ?? missingPoint),
      ];
    }),
  ];
}
