function cliError(code, message) { return Object.assign(new Error(message), { code }); }

function valueOf(argv, name) {
  const prefix = `--${name}=`;
  const inline = argv.find((value) => String(value).startsWith(prefix));
  if (inline) return String(inline).slice(prefix.length).trim();
  const index = argv.indexOf(`--${name}`);
  return index >= 0 ? String(argv[index + 1] || "").trim() : "";
}

function hasFlag(argv, name) { return argv.includes(`--${name}`); }

export function isLocalMongoUri(uri) {
  const value = String(uri || "").trim();
  if (!value.startsWith("mongodb://")) return false;
  const authority = value.slice("mongodb://".length).split("/")[0];
  if (!authority || authority.includes(",")) return false;
  const hostPort = authority.includes("@") ? authority.slice(authority.lastIndexOf("@") + 1) : authority;
  const host = hostPort.startsWith("[") ? hostPort.slice(0, hostPort.indexOf("]") + 1) : hostPort.split(":")[0];
  return ["localhost", "127.0.0.1", "[::1]"].includes(host.toLowerCase());
}

export function resolveLocationFirstAuditConnection({ argv = [], env = {} } = {}) {
  const databaseName = valueOf(argv, "db");
  if (!databaseName) throw cliError("audit_database_required", "--db is required");
  if (!/^[A-Za-z0-9._-]+$/.test(databaseName)) throw cliError("audit_database_invalid", "database name contains unsupported characters");
  const explicitUri = valueOf(argv, "uri");
  const dedicatedAuditUri = String(env.LOCATION_FIRST_AUDIT_MONGODB_URI || "").trim();
  const environmentUri = String(env.MONGODB_URI || env.MONGO_URI || "").trim();
  const uri = explicitUri || dedicatedAuditUri || environmentUri || "mongodb://localhost:27017";
  const remote = !isLocalMongoUri(uri);
  if (remote && !explicitUri && !dedicatedAuditUri) {
    throw cliError("audit_remote_environment_uri_rejected", "remote MongoDB connections must be supplied explicitly with confirmation");
  }
  if (remote) {
    if (!hasFlag(argv, "allow-remote-readonly")) throw cliError("audit_remote_confirmation_required", "remote read-only audit requires --allow-remote-readonly");
    const confirmation = valueOf(argv, "confirm-db");
    if (confirmation !== databaseName) throw cliError("audit_database_confirmation_mismatch", "--confirm-db must exactly match --db");
  }
  return { databaseName, uri, remote };
}
