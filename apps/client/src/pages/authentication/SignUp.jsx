import { useForm } from "react-hook-form";
import { Link, useNavigate } from "react-router-dom";
import { LockKeyhole, Mail } from "lucide-react";

import AuthenticationWrapper from "../../components/authentication/AuthenticationWrapper";

import FormField from "../../components/ui/FormField";
import FieldError from "../../components/ui/FieldError";
import CustomInput from "../../components/ui/CustomInput";
import CustomButton from "../../components/ui/CustomButton";
import CustomInputPassword from "../../components/ui/CustomInputPassword";

import { emailValidation, requiredName } from "../../utils/formValidations";

import { authEndpoints } from "../../services/auth.service";

import useApi from "../../hooks/useApi";

import { useNotify } from "../../context/notification/useNotify";

const SignUp = () => {
  const { notify } = useNotify();

  const navigate = useNavigate();

  const { loading, callApi } = useApi({ submitting: false });
  const submitting = loading?.submitting;

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm({
    mode: "onChange",
  });

  const onSubmit = (values) =>
    callApi("submitting", () => authEndpoints.register(values), {
      onSuccess: ({ data }) => {
        if (!data?.user) {
          throw new Error("Invalid registration response");
        }

        notify.msgSuccess(data?.message || "Registration successful!");
        navigate("/signin");
      },
      onError: (error) => {
        notify.msgError(error?.message || "Registration failed!");
      },
    });

  return (
    <AuthenticationWrapper
      formHeading="Sign Up"
      formSubHeading="Enter your credentials to continue."
      formContent={
        <>
          <FormField
            id="first_name"
            label="First name"
            required
            error={errors.first_name?.message}
          >
            <CustomInput
              id="first_name"
              type="first_name"
              placeholder="John"
              icon={Mail}
              disabled={submitting}
              {...register("first_name", emailValidation())}
            />
          </FormField>

          <FormField
            id="last_name"
            label="Last name"
            error={errors.last_name?.message}
          >
            <CustomInput
              id="last_name"
              type="last_name"
              placeholder="Doe"
              icon={Mail}
              disabled={submitting}
              {...register("last_name", requiredName)}
            />
          </FormField>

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
            className="font-semibold text-[#7851A9] hover:text-[#66448f] cursor-pointer transition-colors"
          >
            Sign In
          </Link>
        </div>
      }
      onSubmit={handleSubmit(onSubmit)}
    />
  );
};

export default SignUp;
