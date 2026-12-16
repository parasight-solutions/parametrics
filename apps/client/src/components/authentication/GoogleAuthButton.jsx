import { BASE_URL } from "../../constant";

import googleLogo from "../../assets/google.svg";

function googleSignInUrl(returnOrigin) {
  const baseUrl = (BASE_URL || "/api/v1").replace(/\/+$/, "");
  const query = new URLSearchParams({ returnOrigin });
  return `${baseUrl}/auth/google/start?${query}`;
}

const GoogleAuthButton = ({ disabled = false }) => {
  return (
    <a
      href={disabled ? undefined : googleSignInUrl(window.location.origin)}
      aria-disabled={disabled || undefined}
      className="relative flex min-h-11 items-center justify-center rounded-full border border-gray-300 px-10 text-sm font-medium text-gray-700 hover:bg-gray-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7851A9] aria-disabled:opacity-50"
    >
      <img src={googleLogo} alt="" className="absolute left-3 size-5" />
      Continue with Google
    </a>
  );
};

export default GoogleAuthButton;
