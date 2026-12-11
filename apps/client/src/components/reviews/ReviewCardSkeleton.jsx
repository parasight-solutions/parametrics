import { Star } from "lucide-react";

export default function ReviewCardSkeleton() {
  return (
    <div
      aria-hidden="true"
      className="flex flex-col gap-3 rounded-xl border border-gray-300 p-3"
    >
      <div className="flex items-center gap-3 motion-safe:animate-pulse">
        <div className="size-8 shrink-0 rounded-full bg-gray-200" />
        <div className="flex flex-col gap-1">
          <div className="h-4 w-28 rounded bg-gray-200" />
          <div className="flex gap-1 text-gray-200">
            {Array.from({ length: 5 }, (_, index) => (
              <Star key={index} size={16} fill="currentColor" />
            ))}
          </div>
        </div>
      </div>

      <div className="flex flex-col gap-2 px-1 motion-safe:animate-pulse">
        <div className="h-3 w-full max-w-2xl rounded bg-gray-200" />
        <div className="h-3 w-3/4 max-w-lg rounded bg-gray-100" />
      </div>

      <div className="border-b border-gray-300" />

      <div className="flex flex-col gap-1.5 px-1 motion-safe:animate-pulse">
        <div className="flex h-5 items-center justify-between gap-3">
          <div className="h-3 w-9 rounded bg-gray-200" />
          <div className="h-3 w-24 rounded bg-purple-100" />
        </div>
        <div className="h-15 rounded-md border border-gray-200 bg-[#F7F9FB]" />
      </div>

      <div className="h-9 w-26 self-end rounded-md bg-purple-100 motion-safe:animate-pulse" />
    </div>
  );
}
