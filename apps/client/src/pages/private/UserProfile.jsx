import { useEffect, useState } from "react";

import { useForm } from "react-hook-form";
import { Mail, Phone } from "lucide-react";

import FormField from "../../components/ui/FormField";
import PageHeader from "../../components/ui/PageHeader";
import CustomInput from "../../components/ui/CustomInput";
import CustomButton from "../../components/ui/CustomButton";
import UploadUserImage from "../../components/UploadUserImage";

import { userEndpoints } from "../../services/user.service";

import useApi from "../../hooks/useApi";

import { useAuth } from "../../context/auth/useAuth";
import { useNotify } from "../../context/notification/useNotify";

const requiredName = {
  validate: (value) => {
    const length = value.trim().length;
    if (!length) return "Required";
    return length <= 100 || "Use at most 100 characters";
  },
};

function profileFields(user) {
  const [firstName, ...lastName] = (user.full_name ?? "").trim().split(/\s+/);
  return {
    first_name: user.first_name ?? firstName ?? "",
    last_name: user.last_name ?? lastName.join(" "),
    mobile_no: user.mobile_no ?? "",
    address: {
      line1: user.address?.line1 ?? "",
      line2: user.address?.line2 ?? "",
      city: user.address?.city ?? "",
      state: user.address?.state ?? "",
      postal_code: user.address?.postal_code ?? "",
      country: user.address?.country ?? "",
    },
  };
}

const UserProfile = () => {
  const { notify } = useNotify();
  const { user, updateUser } = useAuth();

  const { callApi } = useApi();

  const [profileResult, setProfileResult] = useState(null);

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm({
    mode: "onChange",
    defaultValues: profileFields(user),
  });

  const userId = user.id;

  useEffect(() => {
    const controller = new AbortController();

    callApi("profile", () => userEndpoints.getCurrentUser(controller.signal), {
      loading: false,
      onSuccess: (response) => {
        if (controller.signal.aborted) return;
        const profile = response.data?.user;
        if (profile) {
          reset(profileFields(profile));
          updateUser(userId, { image: profile.image });
        }
        setProfileResult(
          profile ? { profile } : { error: "Profile is unavailable" },
        );
      },
      onError: (error) => {
        if (!controller.signal.aborted)
          setProfileResult({
            error: error?.message || "Unable to load your profile",
          });
      },
    });

    return () => controller.abort();
  }, [callApi, reset, updateUser, userId]);

  const saveProfile = (fields) =>
    callApi("save", () => userEndpoints.updateUser(fields), {
      onSuccess: (response) => {
        const saved = response.data.user;
        const { first_name, last_name, full_name, mobile_no, address } = saved;
        updateUser(userId, {
          first_name,
          last_name,
          full_name,
          mobile_no,
          address,
        });
        reset(profileFields(saved));
        notify.msgSuccess(response.message || "Profile saved");
      },
      onError: (error) =>
        notify.msgError(error?.message || "Unable to save your profile"),
    });

  return (
    <div className="flex flex-col gap-6">
      <PageHeader heading="My Profile" />

      {!profileResult ? (
        <p role="status">Loading your profile…</p>
      ) : profileResult.error ? (
        <p role="alert">{profileResult.error}</p>
      ) : (
        <>
          <UploadUserImage />

          <form onSubmit={handleSubmit(saveProfile)} noValidate>
            <fieldset
              disabled={isSubmitting}
              className="p-5 grid sm:grid-cols-2 gap-5 rounded-xl border border-gray-300"
            >
              {/* First Name */}
              <FormField
                id="first-name"
                label="First name"
                required
                error={errors.first_name?.message}
              >
                <CustomInput
                  id="first-name"
                  autoComplete="given-name"
                  {...register("first_name", requiredName)}
                />
              </FormField>

              {/* Last Name */}
              <FormField
                id="last-name"
                label="Last name"
                required
                error={errors.last_name?.message}
              >
                <CustomInput
                  id="last-name"
                  autoComplete="family-name"
                  {...register("last_name", requiredName)}
                />
              </FormField>

              {/* Email */}
              <FormField id="email" label="Email">
                <CustomInput
                  id="email"
                  icon={Mail}
                  type="email"
                  value={profileResult.profile.email ?? ""}
                  readOnly
                />
              </FormField>

              {/* Mobile No. */}
              <FormField
                id="mobile"
                label="Mobile no."
                error={errors.mobile_no?.message}
              >
                <CustomInput
                  id="mobile"
                  icon={Phone}
                  type="tel"
                  autoComplete="tel"
                  maxLength={40}
                  {...register("mobile_no", {
                    validate: (value) =>
                      !value.trim() ||
                      /^(?=.*\d)\+?[\d ().-]+$/.test(value.trim()) ||
                      "Enter a valid mobile number",
                  })}
                />
              </FormField>

              {/* Address Line 1 */}
              <FormField id="address-line1" label="Address line 1">
                <CustomInput
                  id="address-line1"
                  autoComplete="address-line1"
                  maxLength={200}
                  {...register("address.line1")}
                />
              </FormField>

              {/* Address Line 2 */}
              <FormField id="address-line2" label="Address line 2">
                <CustomInput
                  id="address-line2"
                  autoComplete="address-line2"
                  maxLength={200}
                  {...register("address.line2")}
                />
              </FormField>

              {/* City */}
              <FormField id="city" label="City">
                <CustomInput
                  id="city"
                  autoComplete="address-level2"
                  maxLength={100}
                  {...register("address.city")}
                />
              </FormField>

              {/* State */}
              <FormField id="state" label="State">
                <CustomInput
                  id="state"
                  autoComplete="address-level1"
                  maxLength={100}
                  {...register("address.state")}
                />
              </FormField>

              {/* Postal code */}
              <FormField id="postal-code" label="Postal code">
                <CustomInput
                  id="postal-code"
                  autoComplete="postal-code"
                  maxLength={30}
                  {...register("address.postal_code")}
                />
              </FormField>

              {/* Country */}
              <FormField id="country" label="Country">
                <CustomInput
                  id="country"
                  autoComplete="country-name"
                  maxLength={100}
                  {...register("address.country")}
                />
              </FormField>

              <CustomButton
                type="submit"
                name="Save profile"
                loading={isSubmitting}
                className="w-fit md:col-span-2 justify-self-end"
              />
            </fieldset>
          </form>
        </>
      )}
    </div>
  );
};

export default UserProfile;
