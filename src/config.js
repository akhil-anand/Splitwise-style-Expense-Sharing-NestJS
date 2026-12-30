import { z } from "zod";
const port = z.coerce.number().int().min(1).max(65535);
export function config(env) {
  const options = z
    .object({
      DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
      PORT: port.default(3700),
      PUBLIC_PORT: port.optional(),
      ORIGIN: z.url({ protocol: /^https?$/ }).default("http://localhost:5173"),
      LOG_LEVEL: z
        .enum(["silent", "debug", "info", "warn", "error"])
        .default("info"),
    })
    .safeParse(env);
  if (!options.success)
    throw Error(
      "Invalid environment: " +
        options.error.issues.map((i) => i.path.join(".")).join(", "),
    );
  return options.data;
}
