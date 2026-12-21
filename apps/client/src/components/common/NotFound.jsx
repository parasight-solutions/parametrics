import { useNavigate } from "react-router-dom";
import { ShieldX, ArrowLeft } from "lucide-react";

import CustomButton from "../ui/CustomButton";

export default function NotFound() {
  const navigate = useNavigate();

  return (
    <div className="h-full flex items-center justify-center">
      <div className="w-full max-w-md">
        <div className="flex flex-col items-center text-center gap-5">
          <div className="p-4 bg-purple-50 rounded-full">
            <ShieldX size={40} className="text-[#7851A9]" />
          </div>

          <div>
            <h1 className="text-5xl font-bold text-[#191C1E]">404</h1>

            <h2 className="mt-2 text-xl font-semibold text-[#191C1E]">
              Unauthorized Access
            </h2>

            <p className="mt-2 text-sm text-[#64748B]">
              You don't have permission to access this page or the resource
              you're looking for doesn't exist.
            </p>
          </div>

          <CustomButton
            onClick={() => navigate(-1)}
            icon={ArrowLeft}
            name="Go Back"
          />
        </div>
      </div>
    </div>
  );
}
