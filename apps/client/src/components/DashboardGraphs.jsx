import dayjs from "dayjs";
import {
  ResponsiveContainer,
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
} from "recharts";

const CHART_COLORS = ["#4C9AFF", "#FF6B9A", "#9B9BFF", "#6EDC72", "#FFA940"];

const DashboardGraphs = ({ metrics, idx }) => {
  const { metric, total, points } = metrics || {};

  return (
    <div className="p-6 border border-gray-300 rounded-xl min-w-0">
      <div className="flex items-center justify-between mb-6 gap-4">
        <h3 className="text-base font-semibold text-gray-800">
          {metric.replaceAll("_", " ")}
        </h3>

        <span className="text-2xl font-bold text-gray-900">
          {total?.toLocaleString() ?? 0}
        </span>
      </div>

      <div className="w-full h-62.5">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart
            data={points ?? []}
            margin={{
              top: 10,
              right: 20,
              left: 0,
              bottom: 10,
            }}
          >
            <CartesianGrid
              strokeDasharray="3 3"
              vertical={false}
              stroke="#e5e7eb"
            />

            <XAxis
              dataKey="date"
              tickFormatter={(date) => dayjs(date).format("DD MMM")}
              tick={{ fill: "#64748b", fontSize: 12 }}
              tickLine={false}
              axisLine={false}
              minTickGap={20}
            />

            <YAxis
              allowDecimals={false}
              tick={{ fill: "#64748b", fontSize: 12 }}
              tickLine={false}
              axisLine={false}
              width={40}
            />

            <Tooltip
              labelFormatter={(date) => dayjs(date).format("DD MMM YYYY")}
              formatter={(value) => [value, metric.replaceAll("_", " ")]}
            />

            <Line
              type="monotone"
              dataKey="value"
              name={metric.replaceAll("_", " ")}
              stroke={CHART_COLORS[idx] || "#2563eb"}
              dot={false}
              strokeWidth={2}
              activeDot={{ r: 5 }}
            />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
};

export default DashboardGraphs;
