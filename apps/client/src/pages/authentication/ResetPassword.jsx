import { useState } from "react";

import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useForm } from "react-hook-form";
import { LockKeyhole } from "lucide-react";

import AuthenticationWrapper from "../../components/authentication/AuthenticationWrapper";

import FormField from "../../components/ui/FormField";
import FieldError from "../../components/ui/FieldError";
import CustomButton from "../../components/ui/CustomButton";
import CustomInputPassword from "../../components/ui/CustomInputPassword";

import {
  confirmPasswordValidation,
  passwordValidation,
} from "../../utils/formValidations";

import { authEndpoints } from "../../services/auth.service";

import useApi from "../../hooks/useApi";

import { useNotify } from "../../context/notification/useNotify";

const invalidLinkCodes = [
  "invalid_or_expired_reset_token",
  "invalid_password_reset_request",
];

const ResetPassword = () => {
  const { notify } = useNotify();

  const [searchParams] = useSearchParams();
  const token = searchParams.get("token");
  const navigate = useNavigate();

  const [rejectedToken, setRejectedToken] = useState(null);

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

  const onSubmit = ({ newPassword }) =>
    callApi(
      "submitting",
      () => authEndpoints.resetPassword({ token, newPassword }),
      {
        onSuccess: () => {
          notify.msgSuccess("Password reset successfully. Please sign in.");
          navigate("/signin", { replace: true });
        },
        onError: (error) => {
          const code = error?.errors?.[0]?.code;
          if (invalidLinkCodes.includes(code)) {
            setRejectedToken(token);
            return;
          }
          setError("root.server", {
            type: "server",
            message:
              code === "password_reused"
                ? "Choose a different password."
                : error?.statusCode === 429
                  ? "Too many requests. Please try again later."
                  : "Unable to reset your password. Please try again.",
          });
        },
      },
    );

  return (
    <AuthenticationWrapper
      formHeading="Reset password"
      formSubHeading="Enter a new password for your account."
      submitting={submitting}
      formContent={
        token && token !== rejectedToken ? (
          <>
            {/* New Password */}
            <FormField
              id="new-password"
              label="New password"
              required
              error={errors.newPassword?.message}
            >
              <CustomInputPassword
                id="new-password"
                icon={LockKeyhole}
                autoComplete="new-password"
                {...register("newPassword", {
                  ...passwordValidation(),
                  validate: (value) =>
                    new TextEncoder().encode(value).length <= 72 ||
                    "Use at most 72 UTF-8 bytes.",
                })}
              />
            </FormField>

            {/* Confirm New Password */}
            <FormField
              id="confirm-password"
              label="Confirm new password"
              required
              error={errors.confirmPassword?.message}
            >
              <CustomInputPassword
                id="confirm-password"
                icon={LockKeyhole}
                autoComplete="new-password"
                {...register("confirmPassword", confirmPasswordValidation())}
              />
            </FormField>

            <div className="sr-only" role="status">
              {[errors.newPassword, errors.confirmPassword]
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
              name={submitting ? "Resetting..." : "Reset"}
              loading={submitting}
              className="w-full"
            />
          </>
        ) : (
          <div className="space-y-1 text-center">
            <div>This reset link is unavailable.</div>

            <Link
              className="font-medium text-[#7851A9] hover:text-[#66448f] hover:underline"
              to="/forgot-password"
            >
              Request a new reset link?
            </Link>
          </div>
        )
      }
      onSubmit={(event) => handleSubmit(onSubmit)(event)}
    />
  );
};

export default ResetPassword;
