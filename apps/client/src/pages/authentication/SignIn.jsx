import { LockKeyhole, Mail } from "lucide-react";

import { Link, useLocation } from "react-router-dom";
import { useForm } from "react-hook-form";

import AuthenticationWrapper from "../../components/authentication/AuthenticationWrapper";

import FormField from "../../components/ui/FormField";
import FieldError from "../../components/ui/FieldError";
import CustomInput from "../../components/ui/CustomInput";
import CustomButton from "../../components/ui/CustomButton";
import CustomInputPassword from "../../components/ui/CustomInputPassword";

import { emailValidation } from "../../utils/formValidations";

import { authEndpoints } from "../../services/auth.service";

import useApi from "../../hooks/useApi";

import { useAuth } from "../../context/auth/useAuth";

import { getLoginErrorMessage } from "./loginHelpers";

const SignIn = () => {
  const { login } = useAuth();

  const location = useLocation();

  const { loading, callApi } = useApi({ submitting: false });
  const submitting = loading?.submitting;

  const {
    register,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm({
    mode: "onChange",
    defaultValues: {
      email:
        typeof location.state?.email === "string" ? location.state.email : "",
      password: "",
    },
  });

  const onSubmit = (values) =>
    callApi("submitting", () => authEndpoints.login(values), {
      onSuccess: ({ data }) => {
        if (!data?.user) {
          throw new Error("Invalid login response");
        }

        login(data.user);
      },
      onError: (error) => {
        setError("root.server", {
          type: "server",
          message: getLoginErrorMessage(error),
        });
      },
    });

  return (
    <AuthenticationWrapper
      formHeading="Sign in"
      formSubHeading="Access your ParaMetrics workspace."
      googleAuthButton
      submitting={submitting}
      formContent={
        <>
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
              {...register("email", emailValidation())}
            />
          </FormField>

          <FormField
            id="password"
            label="Password"
            attachment={
              <Link
                to="/forgot-password"
                className="font-medium text-[#7851A9] hover:text-[#66448f] hover:underline"
              >
                Forgot Password?
              </Link>
            }
            required
            error={errors.password?.message}
          >
            <CustomInputPassword
              id="password"
              autoComplete="current-password"
              aria-invalid={Boolean(errors.password)}
              placeholder="Enter your password"
              icon={LockKeyhole}
              disabled={submitting}
              {...register("password", {
                required: "Password is required.",
              })}
            />
          </FormField>

          <div className="sr-only" role="status">
            {[errors.email, errors.password]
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
            name={submitting ? "Signing in..." : "Sign in"}
            loading={submitting}
            className="w-full"
          />
        </>
      }
      formSubContent={
        <div className="text-center">
          <span>Don't have an account yet? </span>

          <Link
            to="/signup"
            className="font-medium text-[#7851A9] hover:text-[#66448f] hover:underline cursor-pointer transition-colors"
          >
            Sign up
          </Link>
        </div>
      }
      onSubmit={handleSubmit(onSubmit)}
    />
  );
};

export default SignIn;
