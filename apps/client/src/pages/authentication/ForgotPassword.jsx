import { useState } from "react";

import { Link } from "react-router-dom";
import { Mail } from "lucide-react";

import { useForm } from "react-hook-form";

import AuthenticationWrapper from "../../components/authentication/AuthenticationWrapper";

import FormField from "../../components/ui/FormField";
import FieldError from "../../components/ui/FieldError";
import CustomInput from "../../components/ui/CustomInput";
import CustomButton from "../../components/ui/CustomButton";

import { emailValidation } from "../../utils/formValidations";

import { authEndpoints } from "../../services/auth.service";

import useApi from "../../hooks/useApi";

const ForgotPassword = () => {
  const { loading, callApi } = useApi({ submitting: false });
  const submitting = loading?.submitting;

  const [confirmation, setConfirmation] = useState(false);

  const {
    register,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm({
    mode: "onChange",
  });

  const onSubmit = (payload) => {
    setConfirmation(false);

    return callApi("submitting", () => authEndpoints.forgotPassword(payload), {
      onSuccess: () => setConfirmation(true),
      onError: (error) => {
        setError("root.server", {
          type: "server",
          message:
            error?.statusCode === 429
              ? "Too many requests. Please try again later."
              : "Unable to request a reset link. Please try again.",
        });
      },
    });
  };

  return (
    <AuthenticationWrapper
      formHeading="Forgot password"
      formSubHeading="Enter your email address below to receive password reset instructions."
      submitting={submitting}
      formContent={
        <>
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
                setValueAs: (value) => value.trim().toLowerCase(),
                maxLength: {
                  value: 254,
                  message: "Use at most 254 characters.",
                },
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

          {confirmation && (
            <p role="status">
              If an account exists for this email address, password reset
              instructions will be sent.
            </p>
          )}

          <CustomButton
            type="submit"
            name={submitting ? "Sending..." : "Send reset Link"}
            loading={submitting}
            className="w-full"
          />
        </>
      }
      formSubContent={
        <div className="text-center">
          <span>Back to </span>

          <Link
            className="font-medium text-[#7851A9] hover:text-[#66448f] hover:underline"
            to="/signin"
          >
            Sign in?
          </Link>
        </div>
      }
      onSubmit={(event) => handleSubmit(onSubmit)(event)}
    />
  );
};

export default ForgotPassword;
