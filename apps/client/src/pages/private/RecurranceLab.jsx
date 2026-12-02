import { useEffect, useState } from "react";
import PageHeader from "../../components/ui/PageHeader";
import FormField from "../../components/ui/FormField";
import CustomButton from "../../components/ui/CustomButton";
import CustomInput from "../../components/ui/CustomInput";
import CustomSelect from "../../components/ui/CustomSelect";
import CustomCheckbox from "../../components/ui/CustomCheckbox";
import { useLocation } from "../../context/location/useLocation";
import { useLocationFirstCapability } from "../../hooks/useLocationFirstCapability";
import {
  locationFirstRequest,
  locationFirstUi,
} from "../../services/locationFirst.service";
import { buildRecurrenceRulePayload } from "../../services/recurrence.service";

const defaults = {
  enabled: false,
  mode: "manual",
  frequency: "weekly",
  count: 1,
  timezone: "Asia/Kolkata",
  windowStart: "10:00",
  windowEnd: "18:00",
  summary: "",
  ai_image_enabled: false,
};
const profileFields = {
  name: "Business name",
  website: "Website",
  industry: "Industry",
  description: "Description",
  timezone: "Timezone",
  language_code: "Language",
  tone: "Writing tone",
  keywords: "Keywords (comma separated)",
};

function Fields({ prefix, fields, values, update, disabled }) {
  return (
    <div className="grid gap-4 md:grid-cols-2">
      {Object.entries(fields).map(([name, label]) => (
        <FormField key={name} id={`${prefix}-${name}`} label={label}>
          <CustomInput
            id={`${prefix}-${name}`}
            value={values[name]}
            disabled={disabled}
            type={
              name.startsWith("window")
                ? "time"
                : name === "count"
                  ? "number"
                  : "text"
            }
            onChange={(event) => update(name, event.target.value)}
          />
        </FormField>
      ))}
    </div>
  );
}

function LocationRecurrence({ locationId }) {
  const path = `/recurrence?locationId=${encodeURIComponent(locationId)}`;
  const subpath = (name) => path.replace("?", `/${name}?`);
  const [loaded, setLoaded] = useState(null);
  const [rule, setRule] = useState(defaults);
  const [profile, setProfile] = useState({});
  const [posts, setPosts] = useState([]);
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    const request = (name) =>
      locationFirstRequest(name, { signal: controller.signal });
    Promise.all([
      request(path),
      request(subpath("profile")),
      request(subpath("posts")),
    ])
      .then(([ruleResult, profileResult, postsResult]) => {
        if (controller.signal.aborted) return;
        const existing = ruleResult.data.rule || {};
        const business = profileResult.data.profile || {};
        setLoaded(existing);
        setRule({
          ...defaults,
          ...existing,
          windowStart: existing.window_start || defaults.windowStart,
          windowEnd: existing.window_end || defaults.windowEnd,
          summary: existing.template_summary || "",
        });
        setProfile(
          Object.fromEntries(
            Object.keys(profileFields).map((key) => [
              key,
              key === "keywords"
                ? (business.keywords || []).join(", ")
                : key === "tone"
                  ? business.onboarding?.tone || ""
                  : business[key] ||
                    (key === "timezone" ? defaults.timezone : ""),
            ]),
          ),
        );
        setPosts(postsResult.data.posts || []);
      })
      .catch((error) => {
        if (!controller.signal.aborted)
          setMessage(error.message || "Unable to load recurrence.");
      });
    return () => controller.abort();
    // The parent remounts this form whenever the location changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path]);

  async function act(name, action) {
    setBusy(name);
    setMessage("");
    try {
      setMessage(await action());
    } catch (error) {
      setMessage(error.message || "The request failed.");
    } finally {
      setBusy("");
    }
  }

  if (!loaded) return <p role="status">{message || "Loading recurrence…"}</p>;
  const locked = Boolean(busy);
  return (
    <div className="space-y-5 text-sm">
      <section className="space-y-4 rounded-xl border border-gray-300 p-5">
        <h2 className="font-semibold">Location AI profile</h2>
        <Fields
          prefix="profile"
          fields={profileFields}
          values={profile}
          disabled={locked}
          update={(key, value) =>
            setProfile((current) => ({ ...current, [key]: value }))
          }
        />
        <CustomButton
          name="Save AI profile"
          loading={busy === "profile"}
          disabled={locked || !profile.name?.trim()}
          onClick={() =>
            act("profile", async () => {
              await locationFirstRequest(subpath("profile"), {
                method: "PUT",
                body: {
                  ...profile,
                  keywords: profile.keywords
                    .split(",")
                    .map((item) => item.trim())
                    .filter(Boolean),
                },
              });
              return "Location AI profile saved.";
            })
          }
        />
      </section>
      <section className="space-y-4 rounded-xl border border-gray-300 p-5">
        <h2 className="font-semibold">Recurrence rule</h2>
        <label className="flex gap-2">
          <CustomCheckbox
            checked={rule.enabled}
            disabled={locked}
            onChange={(event) =>
              setRule({ ...rule, enabled: event.target.checked })
            }
          />{" "}
          Enable recurrence
        </label>
        <label className="flex gap-2">
          <CustomCheckbox
            checked={rule.ai_image_enabled}
            disabled={locked}
            onChange={(event) =>
              setRule({ ...rule, ai_image_enabled: event.target.checked })
            }
          />{" "}
          Enable AI images
        </label>
        {Object.entries({
          mode: ["manual", "auto"],
          frequency: ["daily", "weekly", "monthly", "yearly"],
        }).map(([key, items]) => (
          <FormField
            key={key}
            id={key}
            label={key === "mode" ? "Mode" : "Frequency"}
          >
            <CustomSelect
              id={key}
              value={rule[key]}
              options={items.map((value) => ({ value, label: value }))}
              required
              disabled={locked}
              onChange={(value) => setRule({ ...rule, [key]: value })}
            />
          </FormField>
        ))}
        <Fields
          prefix="rule"
          fields={{
            count: "Posts per period",
            timezone: "Schedule timezone",
            windowStart: "Window start",
            windowEnd: "Window end",
            summary: "Post instructions",
          }}
          values={rule}
          disabled={locked}
          update={(key, value) => setRule({ ...rule, [key]: value })}
        />
        <div className="flex flex-wrap gap-3">
          <CustomButton
            name="Save rule"
            loading={busy === "rule"}
            disabled={locked}
            onClick={() =>
              act("rule", async () => {
                const { data } = await locationFirstRequest(path, {
                  method: "PUT",
                  body: buildRecurrenceRulePayload(rule, loaded),
                });
                setLoaded(data.rule);
                return "Recurrence rule saved.";
              })
            }
          />
          <CustomButton
            name="Plan now"
            variant="purple_white"
            loading={busy === "plan"}
            disabled={locked || !loaded.enabled}
            onClick={() =>
              act("plan", async () => {
                const { data } = await locationFirstRequest(
                  subpath("plan-now"),
                  { method: "POST" },
                );
                if (data.error)
                  throw new Error(
                    data.error.startsWith("location_ai_profile_")
                      ? "Save a valid location AI profile before planning."
                      : data.error,
                  );
                setPosts(
                  (await locationFirstRequest(subpath("posts"))).data.posts ||
                    [],
                );
                return `Planned ${data.planned || 0} posts.`;
              })
            }
          />
          <CustomButton
            name="Refresh posts"
            variant="white"
            loading={busy === "refresh"}
            disabled={locked}
            onClick={() =>
              act("refresh", async () => {
                setPosts(
                  (await locationFirstRequest(subpath("posts"))).data.posts ||
                    [],
                );
                return "Planned posts refreshed.";
              })
            }
          />
        </div>
      </section>
      {message && <p role="status">{message}</p>}
      <section className="space-y-2 rounded-xl border border-gray-300 p-5">
        <h2 className="font-semibold">Planned posts</h2>
        {posts.length ? (
          <ul className="space-y-2">
            {posts.map((post) => (
              <li key={post.id}>
                {post.summary} · {post.ai_status || post.status}
                {post.planned_for
                  ? ` · ${new Date(post.planned_for).toLocaleString()}`
                  : ""}
              </li>
            ))}
          </ul>
        ) : (
          <p>No planned posts yet.</p>
        )}
      </section>
    </div>
  );
}

export default function RecurranceLab() {
  const { activeLocation } = useLocation();
  const capability = useLocationFirstCapability(
    locationFirstRequest,
    locationFirstUi,
    "locationFirstRecurrence",
  );
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        heading="Recurrence Lab"
        subHeading="Plan recurring Google Business Profile posts"
      />
      {locationFirstUi &&
        (capability?.enabled && activeLocation ? (
          <LocationRecurrence
            key={activeLocation}
            locationId={activeLocation}
          />
        ) : (
          <p role="status">
            {capability?.error ||
              (capability?.enabled
                ? "Select a location to manage recurrence."
                : capability
                  ? "Location AI profiles and recurrence are pending backend rollout."
                  : "Checking recurrence availability…")}
          </p>
        ))}
    </div>
  );
}
