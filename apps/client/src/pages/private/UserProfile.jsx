import { useEffect, useState } from "react";

import { Controller, useForm, useWatch } from "react-hook-form";
import { Mail, Phone } from "lucide-react";

import FormField from "../../components/ui/FormField";
import PageHeader from "../../components/ui/PageHeader";
import CustomInput from "../../components/ui/CustomInput";
import CustomButton from "../../components/ui/CustomButton";
import CustomSelect from "../../components/ui/CustomSelect";
import UploadUserImage from "../../components/UploadUserImage";

import { mergeSelectOptions } from "../../utils/mergeSelectOptions";
import {
  mobileValidation,
  optionalName,
  requiredName,
} from "../../utils/formValidations";

import { userEndpoints } from "../../services/user.service";

import useApi from "../../hooks/useApi";
import useFieldErrors from "../../hooks/useFieldErrors";
import useStates from "../../hooks/useStates";
import useCities from "../../hooks/useCities";
import useCountries from "../../hooks/useCountries";

import { useAuth } from "../../context/auth/useAuth";
import { useNotify } from "../../context/notification/useNotify";

const geography = ["country", "state", "city"];

function profileFields(user) {
  const [firstName, ...lastName] = (user.full_name ?? "").trim().split(/\s+/);
  return {
    first_name: user.first_name ?? firstName ?? "",
    last_name: user.last_name ?? lastName.join(" "),
    mobile_no: user.mobile_no ?? "",
    address: {
      line1: user.address?.line1 ?? "",
      line2: user.address?.line2 ?? "",
      city: user.addressOptions?.city?.label ?? user.address?.city ?? "",
      city_id: user.addressOptions?.city?.value ?? null,
      state: user.addressOptions?.state?.label ?? user.address?.state ?? "",
      state_id: user.addressOptions?.state?.value ?? null,
      postal_code: user.address?.postal_code ?? "",
      country:
        user.addressOptions?.country?.label ?? user.address?.country ?? "",
      country_id: user.addressOptions?.country?.value ?? null,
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
    control,
    setValue,
    setError,
    formState: { errors, isSubmitting, dirtyFields },
  } = useForm({
    mode: "onChange",
    defaultValues: profileFields(user),
  });

  const { addErrors } = useFieldErrors(setError);
  const userId = user.id;
  const address = useWatch({ control, name: "address" });
  const {
    countriesLoading,
    countries,
    fetchCountries,
    error: countriesError,
  } = useCountries();
  const {
    statesLoading,
    states,
    fetchStates,
    error: statesError,
  } = useStates(address.country_id);
  const {
    citiesLoading,
    cities,
    fetchCities,
    error: citiesError,
  } = useCities(address.state_id);
  const lookupError = countriesError || statesError || citiesError;

  function selectedGeography(name) {
    return address[name]
      ? {
          value: address[`${name}_id`] ?? `legacy:${name}`,
          label: address[name],
        }
      : null;
  }

  function updateGeography(name, field, option) {
    const selected = Number.isSafeInteger(option?.value) ? option : null;
    field.onChange(selected?.value ?? null);
    setValue(`address.${name}`, selected?.label ?? "", { shouldDirty: true });
    for (const child of geography.slice(geography.indexOf(name) + 1)) {
      setValue(`address.${child}_id`, null, { shouldDirty: true });
      setValue(`address.${child}`, "", { shouldDirty: true });
    }
  }

  useEffect(() => {
    const controller = new AbortController();

    callApi("profile", () => userEndpoints.getCurrentUser(controller.signal), {
      loading: false,
      onSuccess: (response) => {
        if (controller.signal.aborted) return;

        const profile = response.data?.user;
        if (profile) {
          reset(profileFields(profile));
          updateUser(userId, {
            image: profile.image,
            address: profile.address,
            addressOptions: profile.addressOptions,
          });
        }
        setProfileResult(
          profile ? { profile } : { error: "Profile is unavailable" },
        );
      },
      onError: (error) => {
        if (controller.signal.aborted) return;

        setProfileResult({
          error: error?.message || "Unable to load your profile",
        });
      },
    });

    return () => controller.abort();
  }, [callApi, reset, updateUser, userId]);

  const saveProfile = (fields) => {
    const payload = { ...fields, address: { ...fields.address } };
    for (const name of geography) {
      const key = `${name}_id`;
      delete payload.address[name];
      if (
        fields.address[key] == null &&
        !dirtyFields.address?.[name] &&
        !dirtyFields.address?.[key]
      ) {
        delete payload.address[key];
      }
    }
    return callApi("save", () => userEndpoints.updateUser(payload), {
      onSuccess: (response) => {
        const saved = response.data.user;
        const {
          first_name,
          last_name,
          full_name,
          mobile_no,
          address,
          addressOptions,
        } = saved;
        updateUser(userId, {
          first_name,
          last_name,
          full_name,
          mobile_no,
          address,
          addressOptions,
        });
        reset(profileFields(saved));
        notify.msgSuccess(response.message || "Profile saved");
      },
      onError: (error) => {
        notify.msgError(error?.message || "Unable to save your profile");
        addErrors(error, [
          "first_name", "last_name", "mobile_no", "address.line1", "address.line2",
          "address.postal_code", "address.country_id",
          ...(address.country_id ? ["address.state_id"] : []),
          ...(address.state_id ? ["address.city_id"] : []),
        ]);
      },
    });
  };

  return (
    <div className="flex flex-col gap-6">
      <PageHeader heading="My Profile" />

      {profileResult?.error && <p role="alert">{profileResult?.error}</p>}
      {lookupError && <p role="alert">{lookupError}</p>}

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
              {...register("first_name", {
                required: "First name is required!",
                ...requiredName,
              })}
            />
          </FormField>

          {/* Last Name */}
          <FormField
            id="last-name"
            label="Last name"
            error={errors.last_name?.message}
          >
            <CustomInput
              id="last-name"
              autoComplete="family-name"
              {...register("last_name", optionalName)}
            />
          </FormField>

          {/* Email */}
          <FormField id="email" label="Email">
            <CustomInput
              id="email"
              icon={Mail}
              type="email"
              value={profileResult?.profile.email ?? ""}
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
              {...register("mobile_no", mobileValidation(false))}
            />
          </FormField>

          {/* Address Line 1 */}
          <FormField id="address-line1" label="Address line 1" error={errors.address?.line1?.message}>
            <CustomInput
              id="address-line1"
              autoComplete="address-line1"
              maxLength={200}
              {...register("address.line1")}
            />
          </FormField>

          {/* Address Line 2 */}
          <FormField id="address-line2" label="Address line 2" error={errors.address?.line2?.message}>
            <CustomInput
              id="address-line2"
              autoComplete="address-line2"
              maxLength={200}
              {...register("address.line2")}
            />
          </FormField>

          {/* Country */}
          <FormField
            id="country"
            label="Country"
            error={errors.address?.country_id?.message}
          >
            <Controller
              name="address.country_id"
              control={control}
              render={({ field }) => (
                <CustomSelect
                  id="country"
                  aria-label="Location country"
                  placeholder="Select country"
                  value={selectedGeography("country")?.value ?? ""}
                  options={mergeSelectOptions(
                    selectedGeography("country"),
                    countries,
                  )}
                  onChange={(_value, option) =>
                    updateGeography("country", field, option)
                  }
                  onSearch={(search) => fetchCountries({ search })}
                  onBlur={field.onBlur}
                  error={errors.address?.country_id?.message}
                  loading={countriesLoading}
                  disabled={isSubmitting}
                />
              )}
            />
          </FormField>

          {/* State */}
          <FormField
            id="state"
            label="State"
            error={errors.address?.state_id?.message}
          >
            <Controller
              name="address.state_id"
              control={control}
              render={({ field }) => (
                <CustomSelect
                  key={address.country_id}
                  id="state"
                  aria-label="Location state"
                  placeholder="Select state"
                  value={selectedGeography("state")?.value ?? ""}
                  options={mergeSelectOptions(
                    selectedGeography("state"),
                    states,
                  )}
                  onChange={(_value, option) =>
                    updateGeography("state", field, option)
                  }
                  onSearch={(search) => fetchStates({ search })}
                  onBlur={field.onBlur}
                  error={errors.address?.state_id?.message}
                  loading={statesLoading}
                  disabled={isSubmitting || !address.country_id}
                />
              )}
            />
          </FormField>

          {/* City */}
          <FormField
            id="city"
            label="City"
            error={errors.address?.city_id?.message}
          >
            <Controller
              name="address.city_id"
              control={control}
              render={({ field }) => (
                <CustomSelect
                  key={address.state_id}
                  id="city"
                  aria-label="Location city"
                  placeholder="Select city"
                  value={selectedGeography("city")?.value ?? ""}
                  options={mergeSelectOptions(
                    selectedGeography("city"),
                    cities,
                  )}
                  onChange={(_value, option) =>
                    updateGeography("city", field, option)
                  }
                  onSearch={(search) => fetchCities({ search })}
                  onBlur={field.onBlur}
                  error={errors.address?.city_id?.message}
                  loading={citiesLoading}
                  disabled={isSubmitting || !address.state_id}
                />
              )}
            />
          </FormField>

          {/* Postal code */}
          <FormField id="postal-code" label="Postal code" error={errors.address?.postal_code?.message}>
            <CustomInput
              id="postal-code"
              autoComplete="postal-code"
              maxLength={30}
              {...register("address.postal_code")}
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
    </div>
  );
};

export default UserProfile;
