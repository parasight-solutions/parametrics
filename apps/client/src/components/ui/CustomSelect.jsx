import { useState } from "react";
import SelectDropdown from "./SelectDropdown";

export default function CustomSelect({
  options = [],
  error,
  value,
  onChange,
  onSearch,
  searchScope,
  searchResultQuery,
  searchError,
  onSearchRetry,
  selectedOption,
  placeholder,
  className = "",
  id,
  name,
  icon,
  loading = false,
  disabled = false,
  required = false,
  onBlur,
  "aria-label": ariaLabel,
  ...props
}) {
  const scope = JSON.stringify([id ?? name, searchScope]);
  const match = options.find(
    (option) => String(option.value) === String(value),
  );
  const [lastSelection, setLastSelection] = useState(null);
  const cached =
    lastSelection?.scope === scope && lastSelection.value === value
      ? lastSelection.option
      : null;
  if (
    onSearch &&
    (lastSelection?.scope !== scope ||
      lastSelection?.value !== value ||
      (match && match !== cached))
  ) {
    setLastSelection({ scope, value, option: match ?? cached });
  }
  const selectedItem =
    match ??
    (onSearch ? cached : null) ??
    selectedOption ??
    (onSearch && value != null && value !== ""
      ? { value, label: String(value) }
      : null);
  const nativeOptions =
    selectedItem && !match ? [...options, selectedItem] : options;

  const handleSelect = (optionValue) => {
    const isSame = String(optionValue) === String(value);

    // Clicking the selected option again unselects it (unless required).
    if (isSame && required) return;

    if (isSame) {
      onChange?.("", null);
      return;
    }

    const option =
      options.find((opt) => String(opt.value) === String(optionValue)) || null;

    onChange?.(optionValue, option);
  };

  const handleClear = () => onChange?.("", null);

  return (
    <div className="relative w-full">
      <SelectDropdown
        key={scope}
        id={id}
        icon={icon}
        options={options}
        selectedOptions={selectedItem ? [selectedItem] : []}
        placeholder={placeholder}
        isSelected={(optionValue) => String(optionValue) === String(value)}
        onSelect={handleSelect}
        allowClear={!required}
        onClear={handleClear}
        error={error}
        loading={loading}
        disabled={disabled}
        required={required}
        className={className}
        onBlur={onBlur}
        ariaLabel={ariaLabel}
        onSearch={onSearch}
        searchResultQuery={searchResultQuery}
        searchError={searchError}
        onSearchRetry={onSearchRetry}
      />

      <select
        {...props}
        name={name}
        value={value ?? ""}
        disabled={disabled}
        required={required}
        onChange={() => {}}
        tabIndex={-1}
        aria-hidden="true"
        className="sr-only"
      >
        {placeholder && (
          <option value="" disabled={required}>
            {placeholder}
          </option>
        )}

        {nativeOptions.map((option) => (
          <option
            key={option.value}
            value={option.value}
            disabled={option.disabled}
          >
            {option.label}
          </option>
        ))}
      </select>
    </div>
  );
}
