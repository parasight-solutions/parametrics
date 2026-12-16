import { Router } from "express";
import { col } from "../lib/mongo.js";
import { authenticate } from "../middleware/auth.js";
import { sendError, sendSuccess } from "../utils/apiResponse.js";
import {
  listLookup,
  listTimezoneOptions,
  requireLookupId,
} from "../services/geographyLookup.js";

export function createGeographyRouter({ collection = col } = {}) {
  const router = Router();

  const reply = (resource, loader) => async (req, res) => {
    try {
      const data = await loader(req);
      return sendSuccess(res, {
        data: { [resource]: data.items, pagination: data.pagination },
        message: `${resource[0].toUpperCase() + resource.slice(1)} fetched successfully`,
      });
    } catch (error) {
      const statusCode = error?.status === 400 ? 400 : 500;
      const message = statusCode === 400 ? error.message : "Unable to load lookup options";
      return sendError(res, {
        statusCode,
        message,
        errors: [{ code: statusCode === 400 ? "bad_request" : "lookup_unavailable", message }],
      });
    }
  };

  router.get("/countries", authenticate, reply("countries", async ({ query }) =>
    listLookup(await collection("geo_countries"), { query, fields: ["iso2", "iso3"] })));
  router.get("/states", authenticate, reply("states", async ({ query }) => {
    const countryId = requireLookupId(query.countryId, "countryId");
    return listLookup(await collection("geo_states"), {
      parent: { country_id: countryId },
      query,
      fields: ["country_id", "iso2"],
    });
  }));
  router.get("/cities", authenticate, reply("cities", async ({ query }) => {
    const stateId = requireLookupId(query.stateId, "stateId");
    return listLookup(await collection("geo_cities"), {
      parent: { state_id: stateId },
      query,
      fields: ["state_id", "country_id"],
    });
  }));
  router.get("/timezones", authenticate, reply("timezones", async ({ query }) => listTimezoneOptions(query)));
  return router;
}

export default createGeographyRouter();
