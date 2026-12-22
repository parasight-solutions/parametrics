import { useRef, useState } from "react";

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

const ResetPassword = () => {
  const { notify } = useNotify();

  const [searchParams] = useSearchParams();
  const token = searchParams.get("token");
  const navigate = useNavigate();
  const pending = useRef(false);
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

  const onSubmit = ({ newPassword }) => {
    if (pending.current) return;
    pending.current = true;

    return callApi(
      "submitting",
      async () => {
        try {
          await authEndpoints.resetPassword({ token, newPassword });
        } catch (error) {
          if (
            error?.errors?.[0]?.code === "invalid_or_expired_reset_token" ||
            error?.errors?.[0]?.code === "invalid_password_reset_request"
          ) {
            setRejectedToken(token);
          }
          // useApi logs rejected values, so only pass fixed messages.
          throw {
            message:
              error?.statusCode === 429
                ? "Too many requests. Please try again later."
                : "Unable to reset your password. Please try again.",
          };
        }
      },
      {
        onSuccess: () => {
          notify.msgSuccess("Password reset successfully. Please sign in.");
          navigate("/signin", { replace: true });
        },
        onError: (error) => {
          setError("root.server", {
            type: "server",
            message: error.message,
          });
        },
        atLast: () => {
          pending.current = false;
        },
      },
    );
  };

  return token && token !== rejectedToken ? (
    <AuthenticationWrapper
      formHeading="Reset password"
      formSubHeading="Enter a new password for your account."
      submitting={submitting}
      formContent={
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
      }
      onSubmit={(event) => handleSubmit(onSubmit)(event)}
    />
  ) : (
    <AuthenticationWrapper
      formHeading="This reset link is unavailable"
      formSubHeading="Request a new link to reset your password."
      formSubContent={
        <Link
          className="text-[#7851A9] font-semibold hover:underline"
          to="/forgot-password"
        >
          Request a new reset link
        </Link>
      }
    />
  );
};

export default ResetPassword;
