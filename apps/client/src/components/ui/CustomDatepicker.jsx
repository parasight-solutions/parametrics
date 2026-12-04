import { forwardRef, useRef, useCallback } from "react";

import { CalendarDays } from "lucide-react";

import { inputClass } from "../../utils/getInputClass";

const CustomDatepicker = forwardRef(function CustomDatepicker(
  { icon = CalendarDays, error, className = "", ...props },
  ref,
) {
  const Icon = icon;
  const dateRef = useRef(null);

  // Merge internal ref and React Hook Form ref.
  const mergedRef = useCallback(
    (element) => {
      dateRef.current = element;

      if (typeof ref === "function") {
        ref(element);
      } else if (ref) {
        ref.current = element;
      }
    },
    [ref],
  );

  const handleOpenPicker = () => {
    const input = dateRef.current;

    if (!input || input.disabled || input.readOnly) return;

    input.focus();

    if (typeof input.showPicker === "function") {
      input.showPicker();
    }
  };

  return (
    <div className="relative">
      <input
        {...props}
        ref={mergedRef}
        type="date"
        className={`${Icon ? "pl-9 [&::-webkit-calendar-picker-indicator]:hidden appearance-none" : ""} ${className} ${inputClass(
          error,
        )}`}
      />

      {Icon && (
        <button
          type="button"
          onClick={handleOpenPicker}
          disabled={props.disabled || props.readOnly}
          aria-label="Open date picker"
          className="absolute top-1/2 -translate-y-1/2 left-3 cursor-pointer disabled:cursor-not-allowed"
        >
          <Icon size={18} color="#717781" />
        </button>
      )}
    </div>
  );
});

export default CustomDatepicker;
