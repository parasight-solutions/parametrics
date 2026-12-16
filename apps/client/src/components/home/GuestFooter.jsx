import { Link } from "react-router-dom";

const GuestFooter = () => {
  return (
    <footer className="border-t border-gray-200 bg-white">
      <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-3 px-5 py-5 text-sm text-gray-600 sm:px-8">
        <span>© {new Date().getFullYear()} ParaMetrics</span>

        <nav
          aria-label="Legal links"
          className="flex flex-wrap gap-x-5 gap-y-2"
        >
          <Link className="hover:text-[#7851A9]" to="/privacy-policy">
            Privacy Policy
          </Link>

          <Link className="hover:text-[#7851A9]" to="/terms-of-service">
            Terms of Service
          </Link>

          <Link className="hover:text-[#7851A9]" to="/user-data">
            Data Deletion
          </Link>
        </nav>
      </div>
    </footer>
  );
};

export default GuestFooter;
