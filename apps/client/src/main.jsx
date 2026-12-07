import { createRoot } from "react-dom/client";
import { ConfigProvider } from "antd";

import "./index.css";
import App from "./App.jsx";

import { AuthProvider } from "./context/auth/AuthContext.jsx";
import { LocationProvider } from "./context/location/LocationContext";
import { NotificationsProvider } from "./context/notification/NotificationsProvider.jsx";

createRoot(document.getElementById("root")).render(
  <ConfigProvider
    theme={{
      token: {
        fontFamily: "Poppins, sans-serif",
      },
    }}
  >
    <NotificationsProvider>
      <AuthProvider>
        <LocationProvider>
          <App />
        </LocationProvider>
      </AuthProvider>
    </NotificationsProvider>
  </ConfigProvider>,
);
