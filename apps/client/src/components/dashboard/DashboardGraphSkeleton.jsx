import { Skeleton } from "antd";

const DashboardGraphSkeleton = ({ count = 2 }) => {
  return Array.from({ length: count }, (_, idx) => (
    <div
      key={idx}
      className="p-6 border border-gray-300 rounded-xl min-w-0"
      aria-hidden="true"
    >
      {/* Card Header */}
      <div className="flex items-center justify-between mb-6 gap-4">
        <Skeleton.Input active size="small" style={{ width: 150 }} />

        <Skeleton.Input active size="small" style={{ width: 60 }} />
      </div>

      {/* Chart Placeholder */}
      <div className="w-full h-62.5">
        <Skeleton.Button active block shape="default" style={{ height: 250 }} />
      </div>
    </div>
  ));
};

export default DashboardGraphSkeleton;
