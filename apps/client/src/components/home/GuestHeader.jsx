import { Link, NavLink, useNavigate } from "react-router-dom";

import CustomButton from "../ui/CustomButton";

import { useAuth } from "../../context/auth/useAuth";

const links = [
  { to: "/", label: "Home", end: true },
  { to: "/privacy-policy", label: "Privacy" },
  { to: "/terms-of-service", label: "Terms" },
  { to: "/user-data", label: "Data deletion" },
];

const GuestHeader = () => {
  const { isAuthenticated } = useAuth();

  const navigate = useNavigate();

  return (
    <header className="border-b border-gray-200 bg-white">
      <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-4 px-5 py-4 sm:px-8">
        <Link
          to="/"
          className="text-xl font-bold tracking-tight text-[#7851A9]"
          aria-label="ParaMetrics home"
        >
          ParaMetrics
        </Link>

        <nav
          aria-label="Public navigation"
          className="flex flex-wrap items-center gap-3 text-sm sm:gap-5"
        >
          {links.map(({ to, label, end }) => (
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

          {isAuthenticated ? (
            <CustomButton
              name="Dashboard"
              onClick={() => navigate("/dashboard")}
            />
          ) : (
            <>
              <CustomButton
                name="Sign in"
                onClick={() => navigate("/signin")}
              />

              <CustomButton
                name="Sign up"
                variant="purple_white"
                className="sm:-ml-2"
                onClick={() => navigate("/signup")}
              />
            </>
          )}
        </nav>
      </div>
    </header>
  );
};

export default GuestHeader;
