import { Outlet } from "react-router-dom";

import GuestHeader from "../components/home/GuestHeader";
import GuestFooter from "../components/home/GuestFooter";

export default function GuestLayout() {
  return (
    <div className="flex min-h-screen flex-col bg-[#F7F9FB] text-gray-900">
      <GuestHeader />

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
