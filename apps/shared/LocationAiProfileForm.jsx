import { useEffect, useState } from "react";

const fields = { name: "Business name", website: "Website", industry: "Industry", description: "Description",
  timezone: "Timezone", language_code: "Language", tone: "Writing tone", keywords: "Keywords (comma separated)" };

export default function LocationAiProfileForm({ request, path }) {
  const [form, setForm] = useState(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  useEffect(() => {
    let current = true;
    request(path).then(({ profile }) => {
      if (current) setForm(Object.fromEntries(Object.keys(fields).map((field) => [field,
        field === "keywords" ? (profile?.keywords || []).join(", ") :
          field === "tone" ? profile?.onboarding?.tone || "" :
            profile?.[field] || (field === "timezone" ? "Asia/Kolkata" : "")])));
    }).catch((error) => { if (current) setMessage(error.message); });
    return () => { current = false; };
  }, [path, request]);
  if (!form) return <p role="status">{message || "Loading location AI profile…"}</p>;
  return <div className="space-y-2 rounded border p-4">
    <h3 className="font-semibold">Location AI profile</h3>
    <div className="grid gap-2 sm:grid-cols-2">
      {Object.entries(fields).map(([field, label]) => <label key={field}>{label}
        <input className="block w-full rounded border p-2" value={form[field]} disabled={saving}
          onChange={(event) => setForm({ ...form, [field]: event.target.value })} />
      </label>)}
    </div>
    <button type="button" className="rounded border px-3 py-2" disabled={saving} onClick={async () => {
      setSaving(true);
      setMessage("");
      try {
        await request(path, { method: "PUT", body: JSON.stringify({
          ...form, keywords: form.keywords.split(",").map((value) => value.trim()).filter(Boolean),
        }) });
        setMessage("Location AI profile saved.");
      } catch (error) { setMessage(error.message || "Unable to save profile."); }
      finally { setSaving(false); }
    }}>Save AI profile</button>
    {message && <p role="status">{message}</p>}
  </div>;
}
