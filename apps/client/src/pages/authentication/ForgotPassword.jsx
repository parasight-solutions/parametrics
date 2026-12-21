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

import { getLoginErrorMessage } from "./loginHelpers";

const ForgotPassword = () => {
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

  const onSubmit = (payload) =>
    callApi("submitting", () => authEndpoints.forgotPassword(payload), {
      onSuccess: () => {},
      onError: (error) => {
        setError("root.server", {
          type: "server",
          message: getLoginErrorMessage(error),
        });
      },
    });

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
              {...register("email", emailValidation())}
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
            name={submitting ? "Sending..." : "Send reset Link"}
            loading={submitting}
            className="w-full"
          />
        </>
      }
      onSubmit={handleSubmit(onSubmit)}
    />
  );
};

export default ForgotPassword;
