import { useEffect, useRef, useState } from "react";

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

import { getLoginErrorMessage } from "./loginHelpers";
import { useAuth } from "../../context/auth/useAuth";
import { useNotify } from "../../context/notification/useNotify";

const ResetPassword = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const [token, setToken] = useState(() => {
    const tokens = searchParams.getAll("token");
    return tokens.length === 1 && tokens[0].length === 43 &&
      /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/.test(tokens[0]) ? tokens[0] : null;
  });
  const pending = useRef(false);

  const navigate = useNavigate();
  const { clearAuthentication } = useAuth();
  const { notify } = useNotify();

  const { loading, callApi } = useApi({ submitting: false });
  const submitting = loading?.submitting;

  const {
    register,
    handleSubmit,
    setError,
    reset,
    formState: { errors },
  } = useForm({
    mode: "onChange",
  });

  const onSubmit = ({ newPassword }) => {
    if (!token || pending.current) return;
    pending.current = true;
    return callApi("submitting", () => authEndpoints.resetPassword({ token, newPassword }), {
      log: false,
      onSuccess: ({ success, message }) => {
        if (!success) throw new Error("Unable to confirm the password reset.");
        reset();
        clearAuthentication();
        notify.msgSuccess(message || "Password reset successfully. Please sign in.");
        navigate("/signin", { replace: true });
      },
      onError: (error) => {
        if (error?.errors?.[0]?.code === "invalid_or_expired_reset_token") {
          reset();
          setToken(null);
          return;
        }
        setError("root.server", {
          type: "server",
          message: getLoginErrorMessage(error),
        });
      },
      atLast: () => { pending.current = false; },
    });
  };

  useEffect(() => {
    if (searchParams.has("token")) {
      const remaining = new URLSearchParams(searchParams);
      remaining.delete("token");
      setSearchParams(remaining, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  return token ? (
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
                validate: (value) => new TextEncoder().encode(value).length <= 72 ||
                  "Password must be at most 72 UTF-8 bytes.",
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
      formSubHeading="Open the original link from your email or request a new one."
      formSubContent={<Link to="/forgot-password" className="text-center font-semibold text-[#7851A9] hover:underline">Request a new reset link</Link>}
    />
  );
};

export default ResetPassword;
