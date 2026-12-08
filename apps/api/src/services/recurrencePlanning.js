export function buildRecurrencePostDocument({
  id,
  rule,
  location,
  plannedFor,
  recurrenceKey,
  legacyOrganizationId = null,
  aiProfile = null,
  now = new Date(),
}) {
  const mode = String(rule.mode || "manual").toLowerCase();
  return {
    id,
    user_id: rule.user_id,
    organization_id: location.organization_id,
    client_id: location.client_id,
    location_id: rule.location_id,
    integration_id: location.integration_id,
    provider_account_name: location.provider_account_name,
    provider_location_name: location.provider_location_name,
    summary: "(Generating content...)",
    image_url: null,
    call_to_action_url: rule.template_cta_url || null,
    call_to_action_type: rule.template_cta_type || null,
    topic_type: rule.template_topic_type || "STANDARD",
    language_code: rule.template_language_code || "en-US",
    status: "draft",
    scheduled_at: null,
    planned_for: plannedFor,
    auto_publish_at: mode === "auto" ? plannedFor : null,
    recurrence_mode: mode,
    recurrence_rule_id: rule.id,
    recurrence_key: recurrenceKey,
    ai_status: "pending",
    ai_org_id: legacyOrganizationId,
    ai_profile_schema_version: aiProfile?.schema_version || null,
    ai_error: null,
    provider_post_name: null,
    provider_error: null,
    created_at: now,
    updated_at: now,
  };
}

export async function insertPlannedPost(posts, document, session) {
  const result = await posts.updateOne(
    { recurrence_key: document.recurrence_key },
    { $setOnInsert: document },
    { upsert: true, ...(session && { session }) },
  );
  if (result.upsertedCount === 1) return true;
  if (result.matchedCount === 1) return false;
  throw new Error("Recurrence upsert neither inserted nor matched a post");
}
