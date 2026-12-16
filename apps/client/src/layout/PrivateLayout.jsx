import { useState } from "react";

import { Link, Outlet, useLocation } from "react-router-dom";
import { useLocation as useLocationScope } from "../context/location/useLocation";

import Header from "../components/common/Header";
import SideBar from "../components/common/SideBar";
import ResponsiveMenuModal from "../components/common/ResponsiveMenuModal";

const PrivateLayout = () => {
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);

  const {
    activeLocation,
    scopeLoaded,
    scopeError,
    timezone,
    timezoneLoading,
    timezoneError,
  } = useLocationScope();

  const { pathname: routePath } = useLocation();
  const pathname = routePath.replace(/\/$/, "") || "/";
  const needsLocationScope =
    !pathname.startsWith("/integrations") && !pathname.startsWith("/account/");

  let notice;
  if (needsLocationScope) {
    if (scopeError) notice = { error: scopeError };
    else if (!scopeLoaded)
      notice = { text: "Loading selected account locations…" };
    else if (!activeLocation)
      notice = {
        text: (
          <>
            Select a location or{" "}
            <Link className="underline" to="/integrations">
              configure a Google workspace
            </Link>
            .
          </>
        ),
      };
    else if (pathname !== "/ai-profile") {
      if (timezoneError) notice = { error: timezoneError };
      else if (timezoneLoading) notice = { text: "Loading location timezone…" };
      else if (!timezone)
        notice = {
          text: (
            <>
              Set the location timezone in{" "}
              <Link className="underline" to="/ai-profile">
                AI Profile
              </Link>
              .
            </>
          ),
        };
    }
  }

  return (
    <div className="flex h-screen max-w-405 mx-auto">
      <ResponsiveMenuModal
        isOpen={isSidebarOpen}
        onClose={() => setIsSidebarOpen(false)}
        sideModal={
          <SideBar
            isOpen={isSidebarOpen}
            onClose={() => setIsSidebarOpen(false)}
          />
        }
        sideModalClass="md:static md:translate-x-0 min-w-50"
        modalOpenDirection="left"
      />

      <div className="flex flex-col w-full overflow-hidden">
        <Header onClick={() => setIsSidebarOpen(true)} />

        <div className="flex-1 w-full p-5 md:px-10 md:py-6 overflow-y-auto">
          {notice && (
            <p
              role={notice.error ? "alert" : "status"}
              className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950"
            >
              {notice.error || notice.text}
            </p>
          )}

          <Outlet key={needsLocationScope ? activeLocation : undefined} />
        </div>
      </div>
    </div>
  );
};

export default PrivateLayout;
