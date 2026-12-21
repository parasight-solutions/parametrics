import { useEffect } from "react";

import { useNavigate, useSearchParams } from "react-router-dom";
import { useForm } from "react-hook-form";
import { LockKeyhole } from "lucide-react";

import NotFound from "../../components/common/NotFound";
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

const ResetPassword = () => {
  const [searchParams] = useSearchParams();

  const token = searchParams.get("token");
  const navigate = useNavigate();

  const { loading, callApi } = useApi({ submitting: false });
  const submitting = loading?.submitting;

  const {
    register,
    handleSubmit,
    setError,
    setValue,
    formState: { errors },
  } = useForm({
    mode: "onChange",
  });

  const onSubmit = (payload) =>
    callApi("submitting", () => authEndpoints.resetPassword(payload), {
      onSuccess: () => {
        navigate("/signin");
      },
      onError: (error) => {
        setError("root.server", {
          type: "server",
          message: getLoginErrorMessage(error),
        });
      },
    });

  useEffect(() => {
    setValue("token", token);
  }, [token, setValue]);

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
              {...register("newPassword", passwordValidation())}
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
      onSubmit={handleSubmit(onSubmit)}
    />
  ) : (
    <div className="min-h-screen p-10 flex items-center justify-center">
      <NotFound />
    </div>
  );
};

export default ResetPassword;
