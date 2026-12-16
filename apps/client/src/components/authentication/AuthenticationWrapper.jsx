import GoogleAuthButton from "./GoogleAuthButton";

const AuthenticationWrapper = ({
  formHeading,
  formSubHeading,
  formContent,
  formSubContent,
  onSubmit,
}) => {
  return (
    <main className="min-h-screen bg-[#F7F9FB] flex items-center justify-center p-6 text-sm">
      <div className="w-full max-w-md p-8 flex flex-col gap-5 rounded-xl border border-[#E5E7EB] bg-white shadow-sm">
        <div>
          <h1 className="text-2xl font-semibold text-gray-900">
            {formHeading}
          </h1>

          <p className="mt-1 text-sm text-gray-500">{formSubHeading}</p>
        </div>

        <form onSubmit={onSubmit} className="flex flex-col gap-5">
          {formContent}
        </form>

        <div className="flex items-center gap-2">
          <div className="flex-1 border-b border-gray-400"></div>
          <span className="text-xs text-gray-500">OR</span>
          <div className="flex-1 border-b border-gray-400"></div>
        </div>

        <GoogleAuthButton />

        {formSubContent && formSubContent}
      </div>
    </main>
  );
};

export default AuthenticationWrapper;
