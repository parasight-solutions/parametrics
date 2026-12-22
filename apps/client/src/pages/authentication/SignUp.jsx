import { useRef } from "react";
import { useForm } from "react-hook-form";
import { Link, useNavigate } from "react-router-dom";
import { LockKeyhole, Mail } from "lucide-react";

import AuthenticationWrapper from "../../components/authentication/AuthenticationWrapper";

import FormField from "../../components/ui/FormField";
import FieldError from "../../components/ui/FieldError";
import CustomInput from "../../components/ui/CustomInput";
import CustomButton from "../../components/ui/CustomButton";
import CustomInputPassword from "../../components/ui/CustomInputPassword";

import {
  emailValidation,
  optionalName,
  passwordValidation,
  requiredName,
} from "../../utils/formValidations";

import { authEndpoints } from "../../services/auth.service";

import useApi from "../../hooks/useApi";

import { useNotify } from "../../context/notification/useNotify";

const SignUp = () => {
  const { notify } = useNotify();

  const navigate = useNavigate();
  const pending = useRef(false);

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

  const onSubmit = (values) => {
    if (pending.current) return;
    pending.current = true;

    return callApi("submitting", () => authEndpoints.register(values), {
      onSuccess: ({ success, statusCode, message }) => {
        if (success !== true || statusCode !== 201) {
          throw new Error(
            "Unable to confirm your registration. Please try again.",
          );
        }
        notify.msgSuccess(
          message || "Registration successful. Please sign in.",
        );
        navigate("/signin", {
          replace: true,
          state: { email: values.email },
        });
      },
      onError: (error) =>
        setError("root.server", {
          type: "server",
          message: error?.message || "Unable to register. Please try again.",
        }),
      atLast: () => {
        pending.current = false;
      },
    });
  };

  return (
    <AuthenticationWrapper
      formHeading="Create your account"
      formSubHeading="Get started with your ParaMetrics workspace."
      googleAuthButton
      submitting={submitting}
      formContent={
        <>
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField
              id="first_name"
              label="First name"
              required
              error={errors.first_name?.message}
            >
              <CustomInput
                id="first_name"
                type="text"
                autoComplete="given-name"
                aria-invalid={Boolean(errors.first_name)}
                disabled={submitting}
                {...register("first_name", {
                  ...requiredName,
                  setValueAs: (value) => value.trim(),
                })}
              />
            </FormField>

            <FormField
              id="last_name"
              label="Last name"
              error={errors.last_name?.message}
            >
              <CustomInput
                id="last_name"
                type="text"
                autoComplete="family-name"
                aria-invalid={Boolean(errors.last_name)}
                disabled={submitting}
                {...register("last_name", {
                  ...optionalName,
                  setValueAs: (value) => value.trim(),
                })}
              />
            </FormField>
          </div>

          <FormField
            id="email"
            label="Email"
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
              {...register("email", {
                ...emailValidation(),
                setValueAs: (value) => value.trim().toLowerCase(),
                maxLength: {
                  value: 254,
                  message: "Use at most 254 characters.",
                },
              })}
            />
          </FormField>

          <FormField
            id="password"
            label="Password"
            required
            error={errors.password?.message}
          >
            <CustomInputPassword
              id="password"
              autoComplete="new-password"
              aria-invalid={Boolean(errors.password)}
              placeholder="Enter your password"
              icon={LockKeyhole}
              disabled={submitting}
              {...register("password", {
                ...passwordValidation(),
                validate: (value) =>
                  new TextEncoder().encode(value).length <= 72 ||
                  "Password must be at most 72 UTF-8 bytes.",
              })}
            />
          </FormField>

          <div className="sr-only" role="status">
            {[
              errors.first_name,
              errors.last_name,
              errors.email,
              errors.password,
            ]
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
            name={submitting ? "Creating..." : "Create Account"}
            loading={submitting}
            className="w-full"
          />
        </>
      }
      formSubContent={
        <div className="text-center">
          <span>Already have an account? </span>

          <Link
            to="/signin"
            className="font-medium text-[#7851A9] hover:text-[#66448f] hover:underline cursor-pointer transition-colors"
          >
            Sign in
          </Link>
        </div>
      }
      onSubmit={(event) => handleSubmit(onSubmit)(event)}
    />
  );
};

export default SignUp;
