function cliError(code, message) {
  return Object.assign(new Error(message), { code });
}

function valueOf(argv, name) {
  const inline = argv.find((value) => String(value).startsWith(`--${name}=`));
  if (inline) return String(inline).slice(name.length + 3).trim();
  const index = argv.indexOf(`--${name}`);
  return index >= 0 ? String(argv[index + 1] || "").trim() : "";
}

function has(argv, name) {
  return argv.includes(`--${name}`);
}

function localUri(uri) {
  if (!String(uri).startsWith("mongodb://")) return false;
  try {
    const parsed = new URL(String(uri).replace("mongodb://", "http://"));
    return ["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

export function resolveLocationAiProfileMigrationCli({ argv = [], env = {} } = {}) {
  if (valueOf(argv, "uri")) {
    throw cliError("location_ai_profile_uri_argument_forbidden", "MongoDB URI arguments are forbidden");
  }
  const databaseName = valueOf(argv, "db");
  const userId = valueOf(argv, "user-id");
  const locationId = valueOf(argv, "location-id");
  if (!databaseName || !/^[A-Za-z0-9._-]+$/.test(databaseName) || !userId) {
    throw cliError("location_ai_profile_target_required", "--db and --user-id are required");
  }
  const uri = String(env.LOCATION_AI_PROFILE_MIGRATION_MONGODB_URI || "").trim() || "mongodb://localhost:27017";
  const remote = !localUri(uri);
  if (remote && !has(argv, "allow-remote-migration")) {
    throw cliError("location_ai_profile_remote_authorization_required", "remote access requires --allow-remote-migration");
  }
  const apply = has(argv, "apply");
  const manifestChecksum = valueOf(argv, "manifest-sha256").toLowerCase();
  if (apply) {
    if (valueOf(argv, "confirm-db") !== databaseName) {
      throw cliError("location_ai_profile_database_confirmation_required", "--confirm-db must exactly match --db");
    }
    if (!has(argv, "backup-confirmed")) {
      throw cliError("location_ai_profile_backup_confirmation_required", "--backup-confirmed is required");
    }
    if (!has(argv, "approve-location-ai-profile-migration")) {
      throw cliError("location_ai_profile_approval_required", "explicit migration approval is required");
    }
    if (!/^[a-f0-9]{64}$/.test(manifestChecksum)) {
      throw cliError("location_ai_profile_manifest_required", "--manifest-sha256 is required");
    }
  }
  return {
    databaseName,
    uri,
    remote,
    apply,
    manifestChecksum,
    target: { userId, ...(locationId ? { locationId } : {}) },
  };
}
