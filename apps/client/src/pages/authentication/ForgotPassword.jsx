import { Mail } from "lucide-react";
import { useRef, useState } from "react";
import { Link } from "react-router-dom";

import { useForm } from "react-hook-form";

import AuthenticationWrapper from "../../components/authentication/AuthenticationWrapper";

import FormField from "../../components/ui/FormField";
import FieldError from "../../components/ui/FieldError";
import CustomInput from "../../components/ui/CustomInput";
import CustomButton from "../../components/ui/CustomButton";

import { emailValidation } from "../../utils/formValidations";

import { authEndpoints } from "../../services/auth.service";

import useApi from "../../hooks/useApi";

import { getLoginErrorMessage } from "./loginHelpers";

const ForgotPassword = () => {
  const pending = useRef(false);
  const [sent, setSent] = useState(false);
  const { loading, callApi } = useApi({ submitting: false });
  const submitting = loading?.submitting;

  const {
    register,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm({
    mode: "onChange",
  });

  const onSubmit = ({ email }) => {
    if (pending.current) return;
    pending.current = true;
    return callApi("submitting", () => authEndpoints.forgotPassword({ email }), {
      log: false,
      onSuccess: ({ success }) => {
        if (!success) throw new Error("Unable to request a password reset.");
        setSent(true);
      },
      onError: (error) => {
        setError("root.server", {
          type: "server",
          message: getLoginErrorMessage(error),
        });
      },
      atLast: () => { pending.current = false; },
    });
  };

  return (
    <AuthenticationWrapper
      formHeading="Forgot password"
      formSubHeading={sent ? undefined : "Enter your email address below to receive password reset instructions."}
      submitting={submitting}
      formContent={
        sent ? (
          <div role="status" className="rounded-lg bg-purple-50 px-4 py-3 text-gray-700">
            If an account exists for this email address, password reset instructions will be sent.
          </div>
        ) : <>
          <FormField
            id="email"
            label="Registered email"
            required
            error={errors.email?.message}
          >
            <CustomInput
              id="email"
              type="email"
              autoComplete="username"
              aria-invalid={Boolean(errors.email)}
              placeholder="name@example.com"
              icon={Mail}
              disabled={submitting}
              {...register("email", {
                ...emailValidation(),
                maxLength: { value: 254, message: "Use at most 254 characters." },
                setValueAs: (value) => value.trim().toLowerCase(),
              })}
            />
          </FormField>

          <div className="sr-only" role="status">
            {[errors.email]
              .map((error) => error?.message)
              .filter(Boolean)
              .join(" ")}
          </div>

          {errors.root?.server && (
            <div role="alert">
              <FieldError error={errors.root.server.message} />
            </div>
          )}

          <CustomButton
            type="submit"
            name={submitting ? "Sending..." : "Send reset link"}
            loading={submitting}
            className="w-full"
          />
        </>
      }
      formSubContent={<Link to="/signin" className="text-center font-semibold text-[#7851A9] hover:underline">Back to sign in</Link>}
      onSubmit={(event) => handleSubmit(onSubmit)(event)}
    />
  );
};

export default ForgotPassword;
