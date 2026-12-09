import { useState } from "react";

import { Outlet, useLocation } from "react-router-dom";
import { useLocation as useLocationScope } from "../context/location/useLocation";

import Header from "../components/Header";
import SideBar from "../components/SideBar";
import ResponsiveMenuModal from "../components/ResponsiveMenuModal";

const PrivateLayout = () => {
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);

  const { activeLocation, scopeLoaded, scopeError } = useLocationScope();

  const { pathname } = useLocation();
  const needsLocationScope =
    pathname !== "/integrations" && !pathname.startsWith("/account/");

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
          {!scopeLoaded && needsLocationScope ? (
            <p role="status">
              {scopeError || "Loading selected account locations…"}
            </p>
          ) : (
            <Outlet key={needsLocationScope ? activeLocation : undefined} />
          )}
        </div>
      </div>
    </div>
  );
};

export default PrivateLayout;
