import { z } from "zod";
import { withState } from "./state.schema";
import { createCountrySchema } from "./country.schema";
import { ALL_COUNTRY_CODES } from "./all-countries";
import { getAvailableCountries } from "./utils";

// Where Meta's services are blocked. Elsewhere, a country Meta AI does not
// serve answers "not available in your region" and the attempt fails.
const META_AI_BLOCKED_COUNTRIES: string[] = [
  "CN", // China
  "RU", // Russia
];

export const META_AI_AVAILABLE_COUNTRIES = getAvailableCountries(
  ALL_COUNTRY_CODES,
  META_AI_BLOCKED_COUNTRIES,
);

export const metaAiSchema = withState({
  prompt: z
    .string("Prompt cannot be empty")
    .min(1, "Prompt cannot be empty")
    .max(10_000, "Prompt is too long (max 10,000 characters)")
    .trim(),
  country: createCountrySchema(ALL_COUNTRY_CODES, META_AI_BLOCKED_COUNTRIES),
  include: z
    .object({
      html: z.boolean(),
      markdown: z.boolean(),
    })
    .partial()
    .optional(),
});
