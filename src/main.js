import { build } from "./app.js";
import { config } from "./config.js";
const options = config(process.env);
const { app, log } = await build(options);
app.enableShutdownHooks();
await app.listen(options.PORT, "0.0.0.0");

const url = "http://localhost:" + (options.PUBLIC_PORT ?? options.PORT);
log.info(
  { url, docs: url + "/api", health: url + "/health" },
  `Expense Sharing listening at ${url} | Swagger ${url}/api | Health ${url}/health`,
);
