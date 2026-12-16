import { LockKeyhole, Mail } from "lucide-react";

import { Link, useLocation, useNavigate } from "react-router-dom";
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

function getPostLoginPath(from) {
  const pathname = from?.pathname;

  if (
    typeof pathname !== "string" ||
    !pathname.startsWith("/") ||
    pathname.startsWith("//")
  ) {
    return "/";
  }

  return `${pathname}${from?.search ?? ""}${from?.hash ?? ""}`;
}

function getLoginErrorMessage(error) {
  const backendError = error?.errors?.[0];

  if (backendError?.code === "invalid") {
    return "Invalid email or password.";
  }

  if (
    Number.isInteger(error?.statusCode) &&
    typeof error?.message === "string" &&
    error.message
  ) {
    return error.message;
  }

  if (
    Number.isInteger(error?.statusCode) &&
    typeof backendError?.message === "string" &&
    backendError.message
  ) {
    return backendError.message;
  }

  return "Unable to sign in. Please try again.";
}

const SignIn = () => {
  const { login } = useAuth();

  const navigate = useNavigate();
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
  });

  const onSubmit = (values) =>
    callApi("submitting", () => authEndpoints.login(values), {
      onSuccess: ({ data }) => {
        if (!data?.user) {
          throw new Error("Invalid login response");
        }

        login(data.user);
        navigate(getPostLoginPath(location.state?.from), { replace: true });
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
      formHeading="Sign In"
      formSubHeading="Enter your credentials to continue."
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
              placeholder="name@example.com"
              icon={Mail}
              disabled={submitting}
              {...register("email", emailValidation())}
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
              autoComplete="current-password"
              placeholder="Enter your password"
              icon={LockKeyhole}
              disabled={submitting}
              {...register("password", {
                required: "Password is required.",
              })}
            />
          </FormField>

          <FieldError error={errors.root?.server?.message} />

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
            className="font-semibold text-[#7851A9] hover:text-[#66448f] cursor-pointer transition-colors"
          >
            Sign Up
          </Link>
        </div>
      }
      onSubmit={handleSubmit(onSubmit)}
    />
  );
};

export default SignIn;
