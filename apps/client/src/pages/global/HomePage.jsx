import { Link } from "react-router-dom";

export default function HomePage() {
  return (
    <section className="mx-auto max-w-4xl py-12 sm:py-20">
      <p className="mb-3 text-sm font-semibold uppercase tracking-widest text-[#7851A9]">Business presence management</p>
      <h1 className="text-4xl font-bold tracking-tight text-gray-900 sm:text-5xl">Manage your business presence with ParaMetrics</h1>
      <p className="mt-6 max-w-2xl text-lg leading-8 text-gray-600">
        Manage connected business profiles, prepare and publish posts, and review performance reports from one workspace.
      </p>
      <div className="mt-8 flex flex-wrap gap-3">
        <Link to="/login" className="rounded-lg bg-[#7851A9] px-5 py-3 font-semibold text-white hover:bg-[#674494]">Sign in to ParaMetrics</Link>
        <Link to="/privacy-policy" className="rounded-lg border border-gray-300 bg-white px-5 py-3 font-medium text-gray-700 hover:border-[#7851A9]">Privacy &amp; data practices</Link>
      </div>
      <p className="mt-10 text-sm leading-6 text-gray-500">
        Facebook Page reporting and post management are planned integrations; availability depends on platform permissions and activation.
      </p>
    </section>
  );
}
