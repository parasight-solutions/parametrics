import { useCallback } from "react";

import normalizeFieldErrors from "../utils/normalizeFieldErrors";

const useFieldErrors = (setError) => {
  const addErrors = useCallback(
    (error, fields, aliases = {}) => {
      const fieldErrors = normalizeFieldErrors(error);

      fieldErrors.forEach(([field, message]) => {
        const name = Object.hasOwn(aliases, field) ? aliases[field] : field;
        if (fields && !fields.includes(name)) return;
        setError(name, {
          type: "server",
          message,
        });
      });
    },
    [setError],
  );

  return { addErrors };
};

export default useFieldErrors;
