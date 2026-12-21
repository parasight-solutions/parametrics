import { CalendarDays, ChartNoAxesColumn, MessagesSquare } from "lucide-react";
import { Link } from "react-router-dom";
import GoogleAuthButton from "./GoogleAuthButton";

const preview = [
  {
    icon: CalendarDays,
    label: "Posts",
    description: "Prepare and schedule updates",
  },
  {
    icon: MessagesSquare,
    label: "Reviews",
    description: "Read and respond to feedback",
  },
  {
    icon: ChartNoAxesColumn,
    label: "Reports",
    description: "Explore location performance",
  },
];

export default function AuthenticationWrapper({
  formHeading,
  formSubHeading,
  formContent,
  formSubContent,
  onSubmit,
  googleAuthButton,
  submitting = false,
}) {
  const focus =
    "rounded-sm focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#7851A9]";

  const brand = (className) => (
    <Link
      to="/"
      aria-label="ParaMetrics home"
      className={`w-fit text-xl font-bold tracking-tight ${focus} ${className}`}
    >
      ParaMetrics
    </Link>
  );

  return (
    <main className="min-h-dvh flex items-center bg-[#F7F9FB] p-5 text-sm sm:px-8 sm:py-10">
      <div className="mx-auto grid w-full max-w-xl overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm lg:max-w-5xl lg:grid-cols-2">
        <aside className="relative hidden flex-col justify-between gap-12 overflow-hidden bg-linear-to-br from-[#462b71] via-[#66448f] to-[#7851A9] p-10 text-white lg:flex xl:p-12">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -top-28 -right-36 size-96 rounded-full border border-white/20 ring-32 ring-white/10"
          />
          <div className="relative flex flex-col gap-12">
            {brand("text-white focus-visible:outline-white")}
            <div>
              <p className="mb-3 text-xs font-semibold tracking-widest text-purple-100 uppercase">
                Your workspace
              </p>
              <h2 className="max-w-sm text-3xl leading-tight font-semibold tracking-tight xl:text-4xl">
                Manage your business presence
              </h2>
            </div>
          </div>
          <div className="relative rounded-xl border border-white/25 bg-black/15 p-4">
            <p className="mb-3 text-xs font-semibold text-purple-100">
              Workspace preview
            </p>
            <ul className="divide-y divide-white/20">
              {preview.map(({ icon: Icon, label, description }) => (
                <li key={label} className="flex items-center gap-3 py-2.5">
                  <span className="rounded-lg bg-white/15 p-2">
                    <Icon size={18} aria-hidden="true" />
                  </span>
                  <div>
                    <p className="font-semibold">{label}</p>
                    <p className="text-xs text-purple-100">{description}</p>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </aside>

        <section
          aria-labelledby="authentication-heading"
          className="flex min-w-0 flex-col justify-start gap-5 px-5 py-7 sm:px-10 sm:py-10 xl:px-12"
        >
          {brand("text-[#7851A9] lg:hidden")}

          <div>
            <h1
              id="authentication-heading"
              className="text-2xl font-semibold tracking-tight text-gray-900 sm:text-3xl"
            >
              {formHeading}
            </h1>
            <p className="mt-2 text-gray-600">{formSubHeading}</p>
          </div>

          <form onSubmit={onSubmit} noValidate aria-busy={submitting}>
            <fieldset
              disabled={submitting}
              className="flex min-w-0 flex-col gap-4"
            >
              {formContent}
            </fieldset>
          </form>

          {googleAuthButton && (
            <>
              <div className="flex items-center gap-3 text-xs text-gray-600">
                <div className="flex-1 border-b border-gray-200" />
                OR
                <div className="flex-1 border-b border-gray-200" />
              </div>

              <GoogleAuthButton disabled={submitting} />
            </>
          )}

          {formSubContent}

          <nav
            aria-label="Legal"
            className="flex flex-wrap justify-center gap-x-4 gap-y-2 text-xs text-gray-600"
          >
            <Link
              to="/privacy-policy"
              className={`hover:text-[#7851A9] ${focus}`}
            >
              Privacy policy
            </Link>
            <Link
              to="/terms-of-service"
              className={`hover:text-[#7851A9] ${focus}`}
            >
              Terms of service
            </Link>
          </nav>
        </section>
      </div>
    </main>
  );
}
