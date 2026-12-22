import { useForm } from "react-hook-form";
import { LockKeyhole } from "lucide-react";

import FormField from "../../components/ui/FormField";
import PageHeader from "../../components/ui/PageHeader";
import CustomButton from "../../components/ui/CustomButton";
import CustomInputPassword from "../../components/ui/CustomInputPassword";

import {
  confirmPasswordValidation,
  passwordValidation,
} from "../../utils/formValidations";

import { userEndpoints } from "../../services/user.service";

import useApi from "../../hooks/useApi";
import useFieldErrors from "../../hooks/useFieldErrors";

import { useAuth } from "../../context/auth/useAuth";
import { useNotify } from "../../context/notification/useNotify";

const ChangePassword = () => {
  const { user, login, updateUser } = useAuth();
  const { password: hasPassword, google } = user.authMethods ?? {};

  const { notify } = useNotify();

  const { callApi } = useApi();

  const {
    register,
    handleSubmit,
    reset,
    setError,
    clearErrors,
    formState: { errors, isSubmitting },
  } = useForm({ mode: "onChange", shouldUnregister: true });
  const { addErrors } = useFieldErrors(setError);

  const changePassword = ({ currentPassword, newPassword }) =>
    callApi(
      "password",
      () =>
        userEndpoints.changePassword(
          hasPassword ? { currentPassword, newPassword } : { newPassword },
        ),
      {
        onSuccess: (response) => {
          reset({
            ...(hasPassword && { currentPassword: "" }),
            newPassword: "",
            confirmPassword: "",
          });

          if (response.data?.requiresLogin) {
            notify.msgSuccess(
              hasPassword
                ? "Password changed. Sign in again with your new password."
                : "Password set. Sign in again with your new password.",
            );

            login(null);
            return;
          }

          if (!hasPassword) {
            updateUser(user.id, {
              authMethods: { ...user.authMethods, password: true },
            });
          }

          notify.msgSuccess(
            response.message ||
              (hasPassword ? "Password changed" : "Password set"),
          );
        },
        onError: (error) => {
          notify.msgError(error?.message || "Unable to save your password");
          addErrors(error);
          if (!hasPassword) clearErrors("currentPassword");
        },
      },
    );

  return (
    <div className="flex flex-col gap-6">
      <PageHeader heading="Security" />

      {hasPassword || google ? (
        <form onSubmit={handleSubmit(changePassword)} noValidate>
          <fieldset
            disabled={isSubmitting}
            className="p-5 grid grid-cols-2 gap-5 rounded-xl border border-gray-300"
          >
            {hasPassword && (
              <FormField
                id="current-password"
                label="Current password"
                colSpan="col-span-2 sm:col-span-1"
                required
                error={errors.currentPassword?.message}
              >
                <CustomInputPassword
                  id="current-password"
                  icon={LockKeyhole}
                  autoComplete="current-password"
                  {...register("currentPassword", {
                    required: "Enter your current password",
                  })}
                />
              </FormField>
            )}

            {/* New Password */}
            <FormField
              id="new-password"
              label="New password"
              colSpan="col-span-2 sm:col-span-1"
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
              colSpan="col-span-2 sm:col-span-1"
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

            <CustomButton
              type="submit"
              name={hasPassword ? "Change password" : "Set password"}
              loading={isSubmitting}
              className="col-span-2 w-fit justify-self-end"
            />
          </fieldset>
        </form>
      ) : (
        <p className="max-w-lg rounded-xl border border-gray-300 p-6 text-sm">
          This account has no password configured. Contact support for help with
          sign-in.
        </p>
      )}
    </div>
  );
};

export default ChangePassword;
