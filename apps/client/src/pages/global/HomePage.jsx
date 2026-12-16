import { useNavigate } from "react-router-dom";

import CustomButton from "../../components/ui/CustomButton";

export default function HomePage() {
  const navigate = useNavigate();

  return (
    <section className="mx-auto max-w-4xl py-12 sm:py-20">
      <p className="mb-3 text-sm font-semibold uppercase tracking-widest text-[#7851A9]">
        Business presence management
      </p>

      <h1 className="text-4xl font-bold tracking-tight text-gray-900 sm:text-5xl">
        Manage your business presence with ParaMetrics
      </h1>

      <p className="mt-6 max-w-2xl text-lg leading-8 text-gray-600">
        Manage connected business profiles, prepare and publish posts, and
        review performance reports from one workspace.
      </p>

      <div className="mt-8 flex flex-wrap gap-3">
        <CustomButton
          name="Sign in to ParaMetrics"
          sizeVariant="large"
          onClick={() => navigate("/signin")}
        />

        <CustomButton
          name="Privacy &amp; data practices"
          variant="white"
          sizeVariant="large"
          onClick={() => navigate("/privacy-policy")}
        />
      </div>

      <p className="mt-10 text-sm leading-6 text-gray-500">
        Facebook Page reporting and post management are planned integrations;
        availability depends on platform permissions and activation.
      </p>
    </section>
  );
}
