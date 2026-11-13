import "dotenv/config";
import { z } from "zod";
export function readConfig() {
  const result = z
    .object({
      DATABASE_URL: z.string().min(1),
      PORT: z.coerce.number().int().min(1).max(65535).default(3001),
      HOST: z.string().default("0.0.0.0"),
      NODE_ENV: z
        .enum(["development", "test", "production"])
        .default("development"),
      CORS_ORIGINS: z.string().default("http://localhost:8081"),
      SESSION_TTL_SECONDS: z.coerce
        .number()
        .int()
        .min(60)
        .max(86400)
        .default(3600),
    })
    .safeParse(process.env);
  if (!result.success) {
    const invalidFields = result.error.issues.map(issue => issue.path.join(".") || "environment");
    throw new Error(`Invalid server configuration: check ${[...new Set(invalidFields)].join(", ")}.`);
  }
  if ((result.data.NODE_ENV === 'production' || process.env.MARKETPLACE_ENABLED === 'true') && Buffer.byteLength(process.env.JWT_SECRET ?? '') < 32) {
    throw new Error('Marketplace requires a JWT_SECRET of at least 32 bytes.');
  }
  return result.data;
}
