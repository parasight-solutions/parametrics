import { useForm } from "react-hook-form";
import { LockKeyhole } from "lucide-react";

import FormField from "../../components/ui/FormField";
import PageHeader from "../../components/ui/PageHeader";
import CustomButton from "../../components/ui/CustomButton";
import CustomInputPassword from "../../components/ui/CustomInputPassword";

import { userEndpoints } from "../../services/user.service";

import useApi from "../../hooks/useApi";

import { useAuth } from "../../context/auth/useAuth";
import { useNotify } from "../../context/notification/useNotify";

const ChangePassword = () => {
  const { user, login } = useAuth();

  const { notify } = useNotify();

  const { callApi } = useApi();

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm({ mode: "onChange" });

  const changePassword = ({ currentPassword, newPassword }) =>
    callApi(
      "password",
      () => userEndpoints.changePassword({ currentPassword, newPassword }),
      {
        onSuccess: (response) => {
          reset({ currentPassword: "", newPassword: "", confirmPassword: "" });
          if (response.data?.requiresLogin) {
            notify.msgSuccess(
              "Password changed. Sign in again with your new password.",
            );
            login(null);
            return;
          }
          notify.msgSuccess(response.message || "Password changed");
        },
        onError: (error) =>
          notify.msgError(error?.message || "Unable to change your password"),
      },
    );

  return (
    <div className="flex flex-col gap-6">
      <PageHeader heading="Security" />

      {user.authMethods?.password ? (
        <form onSubmit={handleSubmit(changePassword)} noValidate>
          <fieldset
            disabled={isSubmitting}
            className="grid grid-cols-2 gap-5 rounded-xl border border-gray-300 p-6"
          >
            {/* Current Password */}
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
                  validate: (value) => {
                    const length = value.trim().length;
                    if (!length) return "Required";
                    return length >= 12 || "Use at least 12 characters";
                  },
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
                {...register("confirmPassword", {
                  required: "Confirm your new password",
                  validate: (value, fields) =>
                    value === fields.newPassword || "Passwords must match",
                })}
              />
            </FormField>

            <CustomButton
              type="submit"
              name="Change password"
              loading={isSubmitting}
              className="col-span-2 w-fit justify-self-end"
            />
          </fieldset>
        </form>
      ) : (
        <p className="max-w-lg rounded-xl border border-gray-300 p-6 text-sm">
          {user.authMethods?.google
            ? "You sign in with Google. This account has no ParaMetrics password."
            : "This account has no password configured. Contact support for help with sign-in."}
        </p>
      )}
    </div>
  );
};

export default ChangePassword;
