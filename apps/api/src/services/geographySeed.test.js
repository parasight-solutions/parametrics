import assert from "node:assert/strict";
import { test } from "node:test";
import { DATASET_VERSION, prepareGeoDataset, upsertGeoRecords } from "../scripts/seed.geography.js";

const fixture = {
  countries: [{ id: 101, name: "India", iso2: "IN", iso3: "IND" }],
  states: [{ id: 4008, name: "Maharashtra", country_id: 101, iso2: "MH" }],
  cities: [{ id: 5678, name: "Kalyan", country_id: 101, state_id: 4008 }],
};

test("dataset conversion retains source ids and parent relationships", () => {
  const data = prepareGeoDataset(fixture);
  assert.deepEqual(data.countries[0], { id: 101, name: "India", iso2: "IN", iso3: "IND" });
  assert.deepEqual(data.states[0], { id: 4008, name: "Maharashtra", country_id: 101, iso2: "MH" });
  assert.deepEqual(data.cities[0], { id: 5678, name: "Kalyan", state_id: 4008, country_id: 101 });
  assert.equal(DATASET_VERSION, "v6.4.0-export.1");
});

test("dataset rejects missing or conflicting references before writes", () => {
  assert.throws(() => prepareGeoDataset({ ...fixture, cities: [{ id: 3, name: "Wrong", state_id: 4008, country_id: 999 }] }), /parent mismatch/);
  assert.throws(() => prepareGeoDataset({ ...fixture, states: [{ id: 7, name: "Wrong", country_id: 999 }] }), /unknown country/);
  assert.throws(() => prepareGeoDataset({ ...fixture, cities: [fixture.cities[0], fixture.cities[0]] }), /Duplicate city/);
});

test("upserts are repeatable and preserve documents not in input", async () => {
  const stored = new Map([[999, { id: 999, name: "Existing" }]]);
  const collection = {
    async bulkWrite(operations) {
      for (const { updateOne } of operations) {
        stored.set(updateOne.filter.id, { ...stored.get(updateOne.filter.id), ...updateOne.update.$set });
      }
    },
  };
  const docs = prepareGeoDataset(fixture).cities;
  await upsertGeoRecords(collection, docs, { version: DATASET_VERSION }, 1);
  await upsertGeoRecords(collection, docs, { version: DATASET_VERSION }, 1);
  assert.equal(stored.size, 2);
  assert.equal(stored.get(999).name, "Existing");
  assert.equal(stored.get(5678).dataset_version, DATASET_VERSION);
});
