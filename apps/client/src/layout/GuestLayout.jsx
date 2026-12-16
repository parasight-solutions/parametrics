import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Outlet } from "react-router-dom";
import { X } from "lucide-react";

import ResponsiveMenuModal from "../components/common/ResponsiveMenuModal";

import GuestFooter from "../components/home/GuestFooter";
import { GuestHeader, GuestNavigation } from "../components/home/GuestHeader";

export default function GuestLayout() {
  const [isMenuOpen, setIsMenuOpen] = useState(false);

  const menuId = useId();
  const menuButton = useRef(null);
  const closeButton = useRef(null);

  const closeMenu = useCallback(() => {
    setIsMenuOpen(false);
    menuButton.current?.focus();
  }, []);

  useEffect(() => {
    if (!isMenuOpen) return;

    closeButton.current?.focus();
    function handleEscape(event) {
      if (event.key === "Escape") closeMenu();
    }

    document.addEventListener("keydown", handleEscape);
    return () => document.removeEventListener("keydown", handleEscape);
  }, [isMenuOpen, closeMenu]);

  return (
    <div className="flex min-h-screen flex-col bg-[#F7F9FB] text-gray-900">
      <GuestHeader
        menuId={menuId}
        isMenuOpen={isMenuOpen}
        onOpenMenu={() => setIsMenuOpen(true)}
        menuButtonRef={menuButton}
      />

      <ResponsiveMenuModal
        isOpen={isMenuOpen}
        onClose={closeMenu}
        modalOpenDirection="right"
        sideModalClass="w-60 max-w-[85vw] overflow-y-auto shadow-xl lg:hidden"
        sideModal={
          <div id={menuId} inert={!isMenuOpen}>
            <div className="flex items-center justify-between border-b border-gray-200 px-5 py-4">
              <span className="font-semibold text-[#7851A9]">Menu</span>
              <button
                ref={closeButton}
                type="button"
                aria-label="Close navigation"
                onClick={closeMenu}
                className="rounded-md p-2 text-gray-600 hover:bg-purple-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7851A9]"
              >
                <X size={22} aria-hidden="true" />
              </button>
            </div>

            <GuestNavigation mobile onNavigate={closeMenu} />
          </div>
        }
      />

      <main
        id="main-content"
        className="mx-auto w-full max-w-6xl flex-1 px-5 py-10 sm:px-8 sm:py-14"
      >
        <Outlet />
      </main>

      <GuestFooter />
    </div>
  );
}
