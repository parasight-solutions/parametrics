import Badge from "../ui/Badge";
import CustomButton from "../ui/CustomButton";

import { downloadReport } from "../../services/reports.service";
import { formatDateInAlphaNumericWithTime } from "../../utils/dateAndTime";

import useApi from "../../hooks/useApi";

import { useNotify } from "../../context/notification/useNotify";

export default function ReportCard({ run }) {
  const { notify } = useNotify();

  const { loading, callApi } = useApi();
  const downloading = Object.values(loading).some(Boolean);

  const downloadOutput = ({ format, filename }) =>
    callApi(format, () => downloadReport(run.id, format, filename), {
      onError: (error) =>
        notify.msgError(error?.message || "Unable to download the report."),
    });

  const outputs = (run.outputs || []).filter(
    ({ status, storage_key, storage_provider }) =>
      status === "succeeded" && storage_key && storage_provider,
  );

  return (
    <section className="grid grid-cols-12 gap-3 rounded-xl border border-gray-300 p-4 text-sm">
      <div className="self-center col-span-12 md:col-span-6">
        <h2 className="font-medium">{run.report_name}</h2>
        <p className="text-gray-600">
          {formatDateInAlphaNumericWithTime(run.created_at)}
        </p>
      </div>

      <Badge
        className="h-fit self-center col-span-12 md:col-span-2"
        variant={run.status === "succeeded" ? "green" : "gray"}
        text={run.status}
      />

      <div className="h-fit self-center col-span-12 md:col-span-4 flex flex-wrap gap-2">
        {outputs.map((output) => (
          <CustomButton
            key={output.format}
            variant="purple_white"
            loading={loading[output.format]}
            disabled={downloading}
            name={`Download ${output.format.toUpperCase()}`}
            onClick={() => downloadOutput(output)}
          />
        ))}
      </div>
    </section>
  );
}
