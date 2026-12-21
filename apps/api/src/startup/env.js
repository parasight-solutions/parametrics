// apps/api/src/startup/env.js
import fs from "fs";
import dotenv from "dotenv";
import { assertSafeJwtConfig } from "../lib/authConfig.js";
import { getApiEnvCandidates } from "./envPaths.js";

const FLAG = "__PARAMETRICS_ENV_LOADED__";

function isBlank(v) {
  return v == null || String(v).trim() === "";
}

function applyIfMissingOrBlank(parsed, sourceLabel) {
  let applied = 0;
  for (const [k, v] of Object.entries(parsed || {})) {
    if (isBlank(process.env[k])) {
      process.env[k] = String(v);
      applied++;
    }
  }
  return applied;
}

function loadFile(filePath) {
  if (!fs.existsSync(filePath)) return { loaded: false, applied: 0 };
  const raw = fs.readFileSync(filePath, "utf8");
  const parsed = dotenv.parse(raw);
  const applied = applyIfMissingOrBlank(parsed, filePath);
  return { loaded: true, applied };
}

if (!globalThis[FLAG]) {
  globalThis[FLAG] = true;

  const loaded = [];
  for (const f of getApiEnvCandidates()) {
    const out = loadFile(f);
    if (out.loaded) loaded.push({ file: f, applied: out.applied });
  }

  // minimal logs (no secrets)
  if (!process.argv.includes("--quiet-env")) {
    const ok = (name) => !isBlank(process.env[name]);
    console.log("[env] loaded files:", loaded.map(x => `${x.file} (applied:${x.applied})`));
    console.log(
      "[env] APP_ENC_KEY set =", ok("APP_ENC_KEY"),
      "JWT_SECRET set =", ok("JWT_SECRET"),
      "MONGODB_URI set =", ok("MONGODB_URI"),
      "OPENAI_API_KEY set =", ok("OPENAI_API_KEY")
    );
  }

  assertSafeJwtConfig();
}
