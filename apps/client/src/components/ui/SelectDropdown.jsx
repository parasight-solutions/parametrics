import { useEffect, useId, useRef, useState } from "react";

import {
  FloatingPortal,
  autoUpdate,
  flip,
  offset,
  shift,
  size,
  useClick,
  useDismiss,
  useFloating,
  useInteractions,
} from "@floating-ui/react";
import { ChevronDown, Loader2, Search, X } from "lucide-react";

import CustomInput from "./CustomInput";

import { inputClass } from "../../utils/getInputClass";

export default function SelectDropdown({
  id,
  icon,
  options,
  selectedOptions = [],
  placeholder,
  isSelected,
  onSelect,
  multiple = false,
  allowClear = false,
  onClear,
  error,
  loading = false,
  disabled = false,
  required = false,
  className = "",
  onBlur,
  optionPageSize = Infinity,
  ariaLabel,
}) {
  const Icon = icon;

  const [isOpen, setIsOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [visibleCount, setVisibleCount] = useState(optionPageSize);
  const searchInputRef = useRef(null);
  const generatedId = useId();
  const listboxId = id ? `${id}-listbox` : `${generatedId}-listbox`;

  const normalizedSearchQuery = searchQuery.trim().toLowerCase();
  const filteredOptions = normalizedSearchQuery
    ? options.filter((option) =>
        String(option.label).toLowerCase().includes(normalizedSearchQuery),
      )
    : options;

  const hasSelection = selectedOptions.length > 0;
  const showClear =
    allowClear && !multiple && hasSelection && !normalizedSearchQuery;

  const { refs, floatingStyles, context } = useFloating({
    open: isOpen,
    onOpenChange: (open, _event, reason) => {
      if (disabled) return;

      setIsOpen(open);

      if (!open) {
        setSearchQuery("");
        setVisibleCount(optionPageSize);
        if (reason === "escape-key") refs.domReference.current?.focus();
      }
    },
    placement: "bottom-start",
    strategy: "fixed",
    whileElementsMounted: autoUpdate,
    middleware: [
      offset(5),
      flip({ padding: 8 }),
      shift({ padding: 8 }),
      size({
        padding: 8,
        apply({ availableHeight, elements, rects }) {
          Object.assign(elements.floating.style, {
            width: `${rects.reference.width}px`,
            maxHeight: `${Math.max(80, Math.min(240, availableHeight))}px`,
          });
        },
      }),
    ],
  });

  // useClick adds Enter/Space handling for non-button references automatically.
  const click = useClick(context, { enabled: !disabled });
  const dismiss = useDismiss(context);
  const { getReferenceProps, getFloatingProps } = useInteractions([
    click,
    dismiss,
  ]);

  useEffect(() => {
    if (isOpen) searchInputRef.current?.focus();
  }, [isOpen]);

  const handleSelect = (optionValue) => {
    onSelect(optionValue);
    setSearchQuery("");
    setVisibleCount(optionPageSize);

    if (!multiple) {
      setIsOpen(false);
      refs.domReference.current?.focus();
    } else {
      searchInputRef.current?.focus();
    }
  };

  const handleRemove = (event, optionValue) => {
    event.stopPropagation();
    if (disabled) return;
    onSelect(optionValue);
  };

  const handleClear = () => {
    onClear?.();
    setSearchQuery("");
    setIsOpen(false);
    refs.domReference.current?.focus();
  };

  const handleOptionKeys = (event) => {
    if (!["ArrowDown", "ArrowUp", "Enter"].includes(event.key)) return;
    const items = [
      ...event.currentTarget.querySelectorAll(
        "[role='option']:not(:disabled), [data-more-options]",
      ),
    ];
    const index = items.indexOf(event.target);
    if (event.key === "Enter") {
      const item =
        items[index] ??
        (event.target === searchInputRef.current && items.length === 1
          ? items[0]
          : null);
      if (item) {
        event.preventDefault();
        item.click();
      }
      return;
    }
    event.preventDefault();
    if (event.key === "ArrowUp" && index === 0) searchInputRef.current?.focus();
    else if (index === -1 && event.key === "ArrowUp") items.at(-1)?.focus();
    else items[index + (event.key === "ArrowDown" ? 1 : -1)]?.focus();
  };

  const referenceProps = getReferenceProps({
    id,
    role: "combobox",
    tabIndex: disabled ? -1 : 0,
    onBlur,
    "aria-label": ariaLabel,
    "aria-controls": listboxId,
    "aria-expanded": isOpen,
    "aria-haspopup": "listbox",
    "aria-invalid": error ? true : undefined,
    "aria-required": required || undefined,
    "aria-disabled": disabled || undefined,
  });

  return (
    <>
      <div
        ref={(node) => refs.setReference(node)}
        {...referenceProps}
        onKeyDown={(event) => {
          if (disabled || event.key !== "ArrowDown") {
            referenceProps.onKeyDown?.(event);
            return;
          }
          event.preventDefault();
          if (isOpen) searchInputRef.current?.focus();
          else setIsOpen(true);
        }}
        className={`${Icon && "pl-9"} ${inputClass(error)} ${className} ${
          multiple ? "h-auto min-h-10" : ""
        } flex items-center justify-between gap-3 text-left ${
          disabled ? "cursor-not-allowed opacity-60" : "cursor-pointer"
        }`}
      >
        {Icon && (
          <Icon
            size={16}
            className="absolute top-1/2 -translate-y-1/2 left-3"
            color="#717781"
          />
        )}

        {multiple ? (
          <div className="flex min-w-0 flex-1 flex-wrap gap-2">
            {hasSelection ? (
              selectedOptions.map((option) => (
                <span
                  key={option.value}
                  className="flex max-w-full items-center gap-1 rounded bg-gray-200 py-0.5 pr-1 pl-2 text-xs"
                >
                  <span className="truncate">{option.label}</span>
                  <button
                    type="button"
                    tabIndex={disabled ? -1 : 0}
                    disabled={disabled}
                    aria-label={`Remove ${option.label}`}
                    onClick={(event) => handleRemove(event, option.value)}
                    className="shrink-0 rounded p-0.5 hover:bg-gray-300 disabled:cursor-not-allowed"
                  >
                    <X size={12} aria-hidden="true" />
                  </button>
                </span>
              ))
            ) : (
              <span className="text-[#C1C7D1]">
                {placeholder || "Select an option"}
              </span>
            )}
          </div>
        ) : (
          <span
            className={`min-w-0 flex-1 truncate ${
              hasSelection ? "text-black" : "text-[#C1C7D1]"
            }`}
          >
            {selectedOptions[0]?.label || placeholder || "Select an option"}
          </span>
        )}

        {loading ? (
          <Loader2
            size={18}
            className="shrink-0 transition-transform animate-spin"
          />
        ) : (
          <ChevronDown
            aria-hidden="true"
            size={18}
            className={`shrink-0 transition-transform ${
              isOpen ? "rotate-180" : ""
            }`}
          />
        )}
      </div>

      {isOpen && !disabled && (
        <FloatingPortal>
          <div
            ref={(node) => refs.setFloating(node)}
            style={floatingStyles}
            {...getFloatingProps()}
            onKeyDown={handleOptionKeys}
            className="z-10000 flex flex-col overflow-hidden rounded-md border border-[#C3C6D7] bg-white shadow-md"
          >
            <div className="relative shrink-0 border-b border-[#C3C6D7] p-2">
              <CustomInput
                ref={searchInputRef}
                icon={Search}
                type="search"
                value={searchQuery}
                onChange={(event) => {
                  setSearchQuery(event.target.value);
                  setVisibleCount(optionPageSize);
                }}
                aria-label="Search options"
                placeholder="Search options..."
                className={inputClass()}
              />
            </div>

            <div
              id={listboxId}
              role="listbox"
              aria-multiselectable={multiple || undefined}
              className="min-h-0 flex flex-1 flex-col gap-1 overflow-y-auto p-1"
            >
              {showClear && (
                <button
                  type="button"
                  onClick={handleClear}
                  className="w-full rounded px-3 py-2 text-left text-sm text-gray-500 transition-colors hover:bg-gray-200"
                >
                  Clear selection
                </button>
              )}

              {filteredOptions.length ? (
                filteredOptions.slice(0, visibleCount).map((option) => {
                  const selected = isSelected(option.value);

                  return (
                    <button
                      key={option.value}
                      type="button"
                      role="option"
                      aria-selected={selected}
                      disabled={option.disabled}
                      onClick={() => handleSelect(option.value)}
                      className={`w-full rounded px-3 py-2 text-left text-sm transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                        selected
                          ? "bg-gray-200 font-medium"
                          : "hover:bg-gray-200"
                      }`}
                    >
                      {option.label}{" "}
                      {selected && <span aria-hidden="true">✔</span>}
                    </button>
                  );
                })
              ) : (
                <p className="px-3 py-2 text-sm">
                  {options.length ? "No options found" : "No options available"}
                </p>
              )}
            </div>
            {visibleCount < filteredOptions.length && (
              <button
                type="button"
                data-more-options
                className="shrink-0 border-t border-gray-200 px-3 py-2 text-left text-sm hover:bg-gray-100"
                onClick={() => {
                  setVisibleCount(visibleCount + optionPageSize);
                  // The new options precede this button. Return focus to search if it disappears.
                  if (visibleCount + optionPageSize >= filteredOptions.length)
                    searchInputRef.current?.focus();
                }}
              >
                Show more options ({filteredOptions.length - visibleCount}{" "}
                remaining)
              </button>
            )}
          </div>
        </FloatingPortal>
      )}
    </>
  );
}
