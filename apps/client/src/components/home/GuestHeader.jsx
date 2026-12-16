import { Link, NavLink, useNavigate } from "react-router-dom";
import { Menu } from "lucide-react";

import CustomButton from "../ui/CustomButton";

import { useAuth } from "../../context/auth/useAuth";

const links = [
  { to: "/", label: "Home", end: true },
  { to: "/privacy-policy", label: "Privacy" },
  { to: "/terms-of-service", label: "Terms" },
  { to: "/user-data", label: "Data deletion" },
];

const GuestNavigation = ({ mobile = false, onNavigate }) => {
  const { isAuthenticated } = useAuth();
  const navigate = useNavigate();

  function goTo(path) {
    onNavigate?.();
    navigate(path);
  }

  return (
    <nav
      aria-label={mobile ? "Mobile public navigation" : "Public navigation"}
      className={
        mobile
          ? "flex flex-col items-stretch gap-4 px-5 py-4 text-sm"
          : "hidden items-center gap-5 text-sm lg:flex"
      }
    >
      {links.map(({ to, label, end }) => (
        <NavLink
          key={to}
          to={to}
          end={end}
          onClick={onNavigate}
          className={({ isActive }) =>
            `transition-colors hover:text-[#7851A9] ${mobile ? "rounded-md px-3 py-2 hover:bg-purple-50" : ""} ${isActive ? "font-semibold text-[#7851A9]" : "text-gray-600"}`
          }
        >
          {label}
        </NavLink>
      ))}

      {isAuthenticated ? (
        <CustomButton name="Dashboard" onClick={() => goTo("/dashboard")} />
      ) : (
        <>
          <CustomButton name="Sign in" onClick={() => goTo("/signin")} />

          <CustomButton
            name="Sign up"
            variant="purple_white"
            className={mobile ? "" : "sm:-ml-2"}
            onClick={() => goTo("/signup")}
          />
        </>
      )}
    </nav>
  );
};

const GuestHeader = ({ menuId, isMenuOpen, onOpenMenu, menuButtonRef }) => {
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

        <GuestNavigation />

        <button
          ref={menuButtonRef}
          type="button"
          aria-label="Open navigation"
          aria-controls={menuId}
          aria-expanded={isMenuOpen}
          onClick={onOpenMenu}
          className="rounded-md p-2 text-[#7851A9] hover:bg-purple-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7851A9] lg:hidden"
        >
          <Menu size={24} aria-hidden="true" />
        </button>
      </div>
    </header>
  );
};

export { GuestNavigation, GuestHeader };
