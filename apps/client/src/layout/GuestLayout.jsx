import { Link, Outlet } from "react-router-dom";
import GuestHeader from "../components/GuestHeader";

export default function GuestLayout() {
  return (
    <div className="flex min-h-screen flex-col bg-[#F7F9FB] text-gray-900">
      <GuestHeader />
      <main id="main-content" className="mx-auto w-full max-w-6xl flex-1 px-5 py-10 sm:px-8 sm:py-14">
        <Outlet />
      </main>
      <footer className="border-t border-gray-200 bg-white">
        <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-3 px-5 py-5 text-sm text-gray-600 sm:px-8">
          <span>© {new Date().getFullYear()} ParaMetrics</span>
          <nav aria-label="Legal links" className="flex flex-wrap gap-x-5 gap-y-2">
            <Link className="hover:text-[#7851A9]" to="/privacy-policy">Privacy Policy</Link>
            <Link className="hover:text-[#7851A9]" to="/terms-of-service">Terms of Service</Link>
            <Link className="hover:text-[#7851A9]" to="/user-data">Data Deletion</Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}
