import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
const secret = () => randomBytes(24).toString("hex");
const password = secret();
writeFileSync(
  ".env",
  readFileSync(".env.example", "utf8")
    .replace("POSTGRES_PASSWORD=", "POSTGRES_PASSWORD=" + password)
    .replace(
      "DATABASE_URL=",
      "DATABASE_URL=postgresql://expenses:" +
        password +
        "@127.0.0.1:55450/expenses",
    )
    .replace("DEMO_PASSWORD=", "DEMO_PASSWORD=" + secret()),
  { flag: "wx", mode: 0o600 },
);
