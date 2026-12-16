import { NavLink } from "react-router-dom";

const LINKS = [
  { to: "/privacy-policy", label: "Privacy" },
  { to: "/terms-of-service", label: "Terms" },
  { to: "/user-data", label: "Data deletion" },
];

const GuestFooter = () => {
  return (
    <footer className="border-t border-gray-200 bg-white">
      <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-3 px-5 py-5 text-sm text-gray-600 sm:px-8">
        <span>© {new Date().getFullYear()} ParaMetrics</span>

        <nav
          aria-label="Legal links"
          className="flex flex-wrap gap-x-5 gap-y-2"
        >
          {LINKS.map(({ to, label, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) =>
                `transition-colors hover:text-[#7851A9] ${isActive ? "font-semibold text-[#7851A9]" : "text-gray-600"}`
              }
            >
              {label}
            </NavLink>
          ))}
        </nav>
      </div>
    </footer>
  );
};

export default GuestFooter;
