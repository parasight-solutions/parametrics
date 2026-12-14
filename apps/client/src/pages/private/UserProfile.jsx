import { useEffect, useState } from "react";

import { Controller, useForm, useWatch } from "react-hook-form";
import { Mail, Phone } from "lucide-react";

import FormField from "../../components/ui/FormField";
import PageHeader from "../../components/ui/PageHeader";
import CustomInput from "../../components/ui/CustomInput";
import CustomButton from "../../components/ui/CustomButton";
import UploadUserImage from "../../components/UploadUserImage";

import { mobileValidation, requiredName } from "../../utils/formValidations";

import { userEndpoints } from "../../services/user.service";

import useApi from "../../hooks/useApi";

import { useAuth } from "../../context/auth/useAuth";
import { useNotify } from "../../context/notification/useNotify";
import useCountries from "../../hooks/useCountries";
import CustomSelect from "../../components/ui/CustomSelect";
import useStates from "../../hooks/useStates";
import useCities from "../../hooks/useCities";
import useSavedGeography, {
  geographyName,
} from "../../hooks/useSavedGeography";
import { commonEndpoints } from "../../services/common.service";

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

function ProfileGeographyField({
  name,
  label,
  control,
  resolution,
  lookup,
  parentScope,
  disabled,
  onSelect,
  error,
}) {
  return (
    <FormField id={name} label={label} error={error}>
      <Controller
        name={`address.${name}`}
        control={control}
        render={({ field }) => {
          const savedName = geographyName(field.value);
          const selected =
            resolution.option ??
            (savedName
              ? { value: `saved:${savedName}`, label: savedName }
              : null);
          return (
            <>
              <CustomSelect
                id={name}
                aria-label={`Location ${name}`}
                placeholder={`Select ${name}`}
                value={selected?.value ?? ""}
                selectedOption={selected}
                options={lookup.options}
                onChange={(_value, option) => {
                  onSelect?.(option, field.value);
                  field.onChange(option ?? "");
                }}
                onBlur={field.onBlur}
                disabled={disabled}
                error={error}
                loading={lookup.loading}
                onSearch={lookup.fetch}
                searchScope={parentScope}
                searchResultQuery={lookup.search}
                searchError={lookup.error}
                onSearchRetry={lookup.retry}
                required
              />
              {resolution.loading && (
                <p role="status" className="text-xs">
                  Verifying saved {name}…
                </p>
              )}
              {resolution.status && (
                <p className="text-xs text-gray-600">
                  {resolution.status === "ambiguous"
                    ? `Multiple matches for the saved ${name}. Choose the correct one.`
                    : `The saved ${name} wasn’t found. Choose an updated value if needed.`}
                </p>
              )}
              {resolution.error && (
                <p role="alert" className="text-xs">
                  {resolution.error}{" "}
                  <button
                    type="button"
                    className="underline"
                    onClick={resolution.retry}
                  >
                    Retry
                  </button>
                </p>
              )}
            </>
          );
        }}
      />
    </FormField>
  );
}

function geographyChanged(resolution, previous, next) {
  return (
    geographyName(previous) !== geographyName(next) ||
    (resolution.option && resolution.option.id !== next?.id)
  );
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
    formState: { errors, isSubmitting },
  } = useForm({
    mode: "onChange",
    defaultValues: profileFields(user),
  });

  const userId = user.id;
  const [country, state, city] = useWatch({
    control,
    name: ["address.country", "address.state", "address.city"],
  });
  const countryResolution = useSavedGeography(country, {
    load: commonEndpoints.getCountries,
    resource: "countries",
  });
  const countryId = countryResolution.option?.id;
  const stateResolution = useSavedGeography(state, {
    load: commonEndpoints.getStates,
    resource: "states",
    parentKey: "countryId",
    parentId: countryId,
  });
  const stateId = stateResolution.option?.id;
  const cityResolution = useSavedGeography(city, {
    load: commonEndpoints.getCities,
    resource: "cities",
    parentKey: "stateId",
    parentId: stateId,
  });
  const { countries, countriesLoading, fetchCountries, ...countryStatus } =
    useCountries();
  const { states, statesLoading, fetchStates, ...stateStatus } =
    useStates(countryId);
  const { cities, citiesLoading, fetchCities, ...cityStatus } =
    useCities(stateId);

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
        if (controller.signal.aborted) return;

        setProfileResult({
          error: error?.message || "Unable to load your profile",
        });
      },
    });

    return () => controller.abort();
  }, [callApi, reset, updateUser, userId]);

  const saveProfile = (fields) => {
    const address = {
      ...fields.address,
      country: geographyName(fields.address.country),
      state: geographyName(fields.address.state),
      city: geographyName(fields.address.city),
    };

    return callApi(
      "save",
      () => userEndpoints.updateUser({ ...fields, address }),
      {
        onSuccess: (response) => {
          const saved = response.data.user;
          const { first_name, last_name, full_name, mobile_no, address } =
            saved;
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
      },
    );
  };

  return (
    <div className="flex flex-col gap-6">
      <PageHeader heading="My Profile" />

      {profileResult?.error && <p role="alert">{profileResult?.error}</p>}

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
            required
            error={errors.last_name?.message}
          >
            <CustomInput
              id="last-name"
              autoComplete="family-name"
              {...register("last_name", {
                required: "Last name is required!",
                ...requiredName,
              })}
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
              {...register("mobile_no", mobileValidation())}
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

          <ProfileGeographyField
            name="country"
            label="Country"
            control={control}
            resolution={countryResolution}
            lookup={{
              ...countryStatus,
              options: countries,
              loading: countriesLoading,
              fetch: fetchCountries,
            }}
            parentScope={userId}
            error={errors.address?.country?.message}
            onSelect={(next, previous) => {
              if (!geographyChanged(countryResolution, previous, next)) return;
              setValue("address.state", "", { shouldDirty: true });
              setValue("address.city", "", { shouldDirty: true });
            }}
          />

          <ProfileGeographyField
            name="state"
            label="State"
            control={control}
            resolution={stateResolution}
            lookup={{
              ...stateStatus,
              options: states,
              loading: statesLoading,
              fetch: fetchStates,
            }}
            parentScope={countryId}
            disabled={!countryId}
            error={errors.address?.state?.message}
            onSelect={(next, previous) => {
              if (geographyChanged(stateResolution, previous, next)) {
                setValue("address.city", "", { shouldDirty: true });
              }
            }}
          />

          <ProfileGeographyField
            name="city"
            label="City"
            control={control}
            resolution={cityResolution}
            lookup={{
              ...cityStatus,
              options: cities,
              loading: citiesLoading,
              fetch: fetchCities,
            }}
            parentScope={stateId}
            disabled={!stateId}
            error={errors.address?.city?.message}
          />

          {/* Postal code */}
          <FormField id="postal-code" label="Postal code">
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
