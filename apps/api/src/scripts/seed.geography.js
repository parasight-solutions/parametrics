#!/usr/bin/env node
// Offline, explicit import of the pinned dr5hn country/state/city JSON dataset.
// This is never invoked on API startup. Run dry-run first, then explicit --apply.
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { gunzipSync } from "node:zlib";
import { getDb, closeDb } from "../lib/mongo.js";

export const DATASET_SOURCE = "dr5hn/countries-states-cities-database";
export const DATASET_VERSION = "v6.4.0-export.1";

const parseArgs = (args) => {
  const values = {};
  for (let i = 0; i < args.length; i++) {
    if (!args[i].startsWith("--")) throw new Error("Unexpected argument");
    const key = args[i].slice(2);
    if (key === "apply") { values.apply = true; continue; }
    if (!["db", "confirm", "countries", "states", "cities"].includes(key) || !args[i + 1] || args[i + 1].startsWith("--")) {
      throw new Error(`Invalid or missing argument --${key}`);
    }
    values[key] = args[++i];
  }
  return values;
};

async function loadJson(path, label) {
  const data = await readFile(path);
  const bytes = path.endsWith(".gz") ? gunzipSync(data) : data;
  const records = JSON.parse(bytes.toString("utf8"));
  if (!Array.isArray(records) || !records.length) throw new Error(`${label} must be a nonempty JSON array`);
  return {
    records,
    sha256: createHash("sha256").update(data).digest("hex"),
  };
}

function cleanId(value, label) {
  if (!Number.isSafeInteger(value) || value <= 0) throw new Error(`Invalid ${label}`);
  return value;
}

function cleanName(value, label) {
  if (typeof value !== "string" || !value.trim() || value.trim().length > 300) throw new Error(`Invalid ${label}`);
  return value.trim();
}

export function prepareGeoDataset({ countries, states, cities }) {
  const countryIds = new Set();
  const stateCountry = new Map();
  const cityIds = new Set();
  const normalizedCountries = countries.map((row) => {
    const id = cleanId(row.id, "country id");
    if (countryIds.has(id)) throw new Error("Duplicate country id");
    countryIds.add(id);
    return { id, name: cleanName(row.name, "country name"), iso2: String(row.iso2 || ""), iso3: String(row.iso3 || "") };
  });
  const normalizedStates = states.map((row) => {
    const id = cleanId(row.id, "state id");
    const country_id = cleanId(row.country_id, "state country id");
    if (!countryIds.has(country_id)) throw new Error("State references unknown country");
    if (stateCountry.has(id)) throw new Error("Duplicate state id");
    stateCountry.set(id, country_id);
    return { id, name: cleanName(row.name, "state name"), country_id, iso2: String(row.iso2 || "") };
  });
  const normalizedCities = cities.map((row) => {
    const id = cleanId(row.id, "city id");
    const state_id = cleanId(row.state_id, "city state id");
    const country_id = cleanId(row.country_id, "city country id");
    if (stateCountry.get(state_id) !== country_id) throw new Error("City parent mismatch or unknown state");
    if (cityIds.has(id)) throw new Error("Duplicate city id");
    cityIds.add(id);
    return { id, name: cleanName(row.name, "city name"), state_id, country_id };
  });
  return {
    countries: normalizedCountries,
    states: normalizedStates,
    cities: normalizedCities,
  };
}

export async function upsertGeoRecords(collection, records, meta, batchSize = 500) {
  for (let start = 0; start < records.length; start += batchSize) {
    const chunk = records.slice(start, start + batchSize);
    await collection.bulkWrite(chunk.map((record) => ({
      updateOne: {
        filter: { id: record.id },
        update: { $set: { ...record, dataset_version: meta.version } },
        upsert: true,
      },
    })), { ordered: true });
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.db || !args.countries || !args.states || !args.cities) {
    throw new Error("Usage: --db DB --countries FILE --states FILE --cities FILE [--apply --confirm DB]");
  }
  if (!/^[a-zA-Z0-9_-]{2,100}$/.test(args.db)) throw new Error("Invalid database name");
  if (args.apply && args.confirm !== args.db) throw new Error("Apply requires --confirm matching --db");
  if (!args.apply && args.confirm) throw new Error("--confirm requires --apply");
  const envDb = process.env.MONGO_DB || process.env.MONGO_DB_NAME || process.env.MONGODB_DB;
  if (!envDb || envDb !== args.db || !process.env.MONGODB_URI && !process.env.MONGO_URI) {
    throw new Error("Explicit matching MONGO_DB and MONGODB_URI or MONGO_URI required");
  }
  const inputs = await Promise.all([
    loadJson(args.countries, "countries"),
    loadJson(args.states, "states"),
    loadJson(args.cities, "cities"),
  ]);
  const dataset = prepareGeoDataset({
    countries: inputs[0].records,
    states: inputs[1].records,
    cities: inputs[2].records,
  });
  const summary = {
    source: DATASET_SOURCE, version: DATASET_VERSION,
    database: args.db, mode: args.apply ? "apply" : "dry-run",
    counts: Object.fromEntries(Object.entries(dataset).map(([key, records]) => [key, records.length])),
    input_sha256: Object.fromEntries(["countries", "states", "cities"].map((key, index) => [key, inputs[index].sha256])),
  };
  // Do not print credentials or geographical profile data.
  console.log(JSON.stringify(summary, null, 2));
  if (!args.apply) return;

  const db = await getDb();
  for (const [kind, docs] of Object.entries(dataset)) {
    const collection = db.collection(`geo_${kind}`);
    await collection.createIndex({ id: 1 }, { unique: true, name: `uniq_geo_${kind}_id` });
    await upsertGeoRecords(collection, docs, { version: DATASET_VERSION });
  }
  console.log("[geo-seed] upsert complete. No existing records removed.");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error("[geo-seed]", error.message);
    process.exitCode = 1;
  }).finally(() => closeDb());
}
