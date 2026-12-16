import { useEffect, useState } from "react";
import { Clock3, MapPin, Menu } from "lucide-react";

import CustomSelect from "../ui/CustomSelect";

import { useLocation } from "../../context/location/useLocation";

const MINUTE_MS = 60_000;

function LocationClock({ timezone }) {
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    let timer;
    const scheduleNextMinute = () => {
      timer = setTimeout(
        () => {
          setNow(Date.now());
          scheduleNextMinute();
        },
        MINUTE_MS - (Date.now() % MINUTE_MS),
      );
    };
    scheduleNextMinute();
    return () => clearTimeout(timer);
  }, []);

  const time = new Intl.DateTimeFormat("en-IN", {
    timeZone: timezone,
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(now);

  return (
    <div className="flex h-10 shrink-0 items-center gap-2 rounded-lg border border-purple-100 bg-purple-50/70 px-2">
      <span className="grid size-7 shrink-0 place-items-center rounded-md bg-white text-[#7851A9]">
        <Clock3 size={15} aria-hidden="true" />
      </span>
      <div className="flex flex-col gap-0.5">
        <time
          dateTime={new Date(now).toISOString()}
          className="whitespace-nowrap text-sm leading-none font-semibold text-gray-900 uppercase tabular-nums"
        >
          {time}
        </time>
        <span
          title={timezone}
          className="max-w-24 truncate text-[11px] leading-none text-gray-600 sm:max-w-none"
        >
          {timezone}
        </span>
      </div>
    </div>
  );
}

const Header = ({ onClick }) => {
  const {
    locations,
    locationsLoading,
    handleLocationChange,
    activeLocation,
    timezone,
    disableLocationUpdate,
  } = useLocation();

  return (
    <div className="z-10 h-15 px-5 flex items-center justify-between md:justify-end gap-3 shadow-sm">
      <Menu size={22} onClick={onClick} className="shrink-0 md:hidden" />

      {activeLocation && timezone && <LocationClock timezone={timezone} />}

      <div className="min-w-0 w-50 md:w-80">
        <CustomSelect
          id="locationId"
          icon={MapPin}
          placeholder="Select Location"
          value={activeLocation}
          options={locations}
          onChange={handleLocationChange}
          loading={locationsLoading}
          disabled={disableLocationUpdate}
        />
      </div>
    </div>
  );
};

export default Header;
