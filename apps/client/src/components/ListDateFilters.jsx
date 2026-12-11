import { useId } from "react";
import CustomButton from "./ui/CustomButton";
import CustomDatepicker from "./ui/CustomDatepicker";
import FormField from "./ui/FormField";

export default function ListDateFilters({
  params,
  changeParams,
  clearDates,
  error,
  help,
}) {
  const id = useId();
  const { startDate, endDate } = params;
  const description = error ? `${id}-help ${id}-error` : `${id}-help`;
  return (
    <>
      <FormField
        id={`${id}-start`}
        label="Start Date"
        colSpan="col-span-12 sm:col-span-6"
      >
        <CustomDatepicker
          id={`${id}-start`}
          value={startDate}
          aria-describedby={description}
          aria-invalid={Boolean(error)}
          onChange={(e) => changeParams("startDate", e.target.value)}
        />
      </FormField>
      <FormField
        id={`${id}-end`}
        label="End Date"
        colSpan="col-span-12 sm:col-span-6"
      >
        <CustomDatepicker
          id={`${id}-end`}
          value={endDate}
          aria-describedby={description}
          aria-invalid={Boolean(error)}
          onChange={(e) => changeParams("endDate", e.target.value)}
        />
      </FormField>
      <div className="col-span-12 flex items-center justify-between gap-3 text-gray-600">
        <p id={`${id}-help`}>{help}</p>
        {(startDate || endDate) && (
          <CustomButton
            type="button"
            variant="white"
            sizeVariant="small"
            name="Clear dates"
            onClick={clearDates}
          />
        )}
      </div>
      {error && (
        <p id={`${id}-error`} role="alert" className="col-span-12 text-red-700">
          {error}
        </p>
      )}
    </>
  );
}
