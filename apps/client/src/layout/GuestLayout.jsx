import { Outlet } from "react-router-dom";
import GuestHeader from "../components/GuestHeader";

const GuestLayout = () => {
  return (
    <div>
      <GuestHeader />
      <Outlet />
    </div>
  );
};

export default GuestLayout;
