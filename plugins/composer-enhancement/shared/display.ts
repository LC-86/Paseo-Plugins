import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

export const displayPreferences = defineSettings({
  id: "display",
  scope: "device",
  version: 1,
  schema: z.object({
    inlineSkills: z.boolean().default(true),
    inlineImages: z.boolean().default(true),
    inlineAgents: z.boolean().default(true),
  }),
});
