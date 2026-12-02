function cliError(code, message) {
  return Object.assign(new Error(message), { code });
}

function valueOf(argv, name) {
  const prefix = `--${name}=`;
  const inline = argv.find((value) => String(value).startsWith(prefix));
  if (inline) return String(inline).slice(prefix.length).trim();
  const index = argv.indexOf(`--${name}`);
  return index >= 0 ? String(argv[index + 1] || "").trim() : "";
}

function hasFlag(argv, name) {
  return argv.includes(`--${name}`);
}

function isLocalMongoUri(uri) {
  const value = String(uri || "").trim();
  if (!value.startsWith("mongodb://")) return false;
  const authority = value.slice("mongodb://".length).split("/")[0];
  if (!authority || authority.includes(",")) return false;
  const hostPort = authority.includes("@") ? authority.slice(authority.lastIndexOf("@") + 1) : authority;
  const host = hostPort.startsWith("[") ? hostPort.slice(0, hostPort.indexOf("]") + 1) : hostPort.split(":")[0];
  return ["localhost", "127.0.0.1", "[::1]"].includes(host.toLowerCase());
}

export function resolveLocationFirstPhase2Cli({ argv = [], env = {} } = {}) {
  if (valueOf(argv, "uri")) {
    throw cliError("phase2_uri_argument_forbidden", "MongoDB URI arguments are forbidden; use LOCATION_FIRST_PHASE2_MONGODB_URI");
  }
  const databaseName = valueOf(argv, "db");
  const target = {
    userId: valueOf(argv, "user-id"),
    locationId: valueOf(argv, "location-id"),
    integrationId: valueOf(argv, "integration-id"),
    providerAccountName: valueOf(argv, "provider-account"),
    providerLocationName: valueOf(argv, "provider-location"),
  };
  if (!databaseName || !/^[A-Za-z0-9._-]+$/.test(databaseName) || Object.values(target).some((value) => !value)) {
    throw cliError("phase2_target_required", "--db and every exact Phase 2 target field are required");
  }
  if (!/^accounts\/\d+$/.test(target.providerAccountName) || !/^locations\/\d+$/.test(target.providerLocationName)) {
    throw cliError("phase2_target_required", "provider resources must match accounts/<id> and locations/<id>");
  }

  const uri = String(env.LOCATION_FIRST_PHASE2_MONGODB_URI || "").trim() || "mongodb://localhost:27017";
  const remote = !isLocalMongoUri(uri);
  if (remote && !hasFlag(argv, "allow-remote-migration")) {
    throw cliError("phase2_remote_authorization_required", "remote migration access requires --allow-remote-migration");
  }
  const apply = hasFlag(argv, "apply");
  const manifestPath = valueOf(argv, "manifest");
  const manifestOutputPath = valueOf(argv, "manifest-out");
  const manifestChecksum = valueOf(argv, "manifest-sha256").toLowerCase();
  if (apply) {
    if (valueOf(argv, "confirm-db") !== databaseName) {
      throw cliError("phase2_database_confirmation_required", "--confirm-db must exactly match --db");
    }
    if (!hasFlag(argv, "backup-confirmed")) {
      throw cliError("phase2_backup_confirmation_required", "--backup-confirmed is required");
    }
    if (!hasFlag(argv, "approve-phase2-migration")) {
      throw cliError("phase2_approval_required", "--approve-phase2-migration is required");
    }
    if (!manifestPath || !/^[a-f0-9]{64}$/.test(manifestChecksum)) {
      throw cliError("phase2_manifest_confirmation_required", "--manifest and --manifest-sha256 are required for apply");
    }
  }
  return {
    databaseName,
    target,
    uri,
    remote,
    connectionLabel: remote ? "explicit-environment-remote" : "local",
    apply,
    manifestPath,
    manifestOutputPath,
    manifestChecksum,
  };
}

function blocker(code) {
  return {
    status: "blocked",
    code,
    diagnostic: "Refresh or reconnect the approved Google integration through ParaMetrics, then promptly rerun the dry-run command; the migration CLI never refreshes OAuth tokens.",
  };
}

export async function verifyGoogleAccessReadOnly(input, dependencies = {}) {
  let secrets;
  try {
    secrets = dependencies.decryptSecrets(input?.integration?.secrets_json || "{}");
  } catch {
    return blocker("read_only_credentials_unavailable");
  }
  const accessToken = typeof secrets?.access_token === "string" ? secrets.access_token : "";
  let expiresAt = Number(secrets?.expiry_date || 0);
  if (expiresAt > 10_000_000_000) expiresAt = Math.floor(expiresAt / 1000);
  const now = Number(dependencies.nowSeconds());
  if (!accessToken || !Number.isFinite(expiresAt) || expiresAt <= now + 60) {
    return blocker("read_only_access_token_unavailable");
  }
  try {
    const accounts = await dependencies.listAccounts(accessToken);
    const accountAccessible = (accounts?.accounts || []).some((account) => account?.name === input.providerAccountName);
    if (!accountAccessible) return { status: "blocked", code: "google_account_inaccessible", accountAccessible: false, locationAccessible: false };
    const locations = await dependencies.listLocations(accessToken, input.providerAccountName);
    const locationAccessible = (locations?.locations || []).some((location) => location?.name === input.providerLocationName);
    if (!locationAccessible) return { status: "blocked", code: "google_location_inaccessible", accountAccessible: true, locationAccessible: false };
    return { status: "verified", accountAccessible: true, locationAccessible: true };
  } catch (error) {
    return blocker(error?.status === 401 ? "read_only_access_token_rejected" : "google_verification_failed");
  }
}
