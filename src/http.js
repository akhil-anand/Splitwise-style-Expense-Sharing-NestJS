import helmet from "helmet";
import { rateLimit } from "express-rate-limit";
import { randomUUID } from "node:crypto";
import { ZodError } from "zod";
import { HttpException } from "@nestjs/common";
const databaseErrors = {
  P2002: [409, "Already exists"],
  P2003: [404, "Unknown record"],
  P2025: [404, "Record not found"],
};
export function errorResponse(error) {
  if (error instanceof ZodError)
    return [400, "Invalid input", error.issues.map((i) => i.path.join("."))];
  if (error instanceof HttpException) return [error.getStatus(), error.message];
  return databaseErrors[error.code] ?? [503, "Service unavailable"];
}
export function middleware(app, options, log) {
  app.use((req, res, next) => {
    const requestId = randomUUID();
    req.id = requestId;
    req.log = log.child({ requestId });
    res.setHeader("X-Request-ID", requestId);
    const start = performance.now();
    res.on("finish", () =>
      req.log.info(
        {
          method: req.method,
          route: req.route?.path,
          status: res.statusCode,
          durationMs: Math.round(performance.now() - start),
        },
        "Request finished",
      ),
    );
    next();
  });
  app.use(
    helmet({
      contentSecurityPolicy: { directives: { upgradeInsecureRequests: null } },
    }),
  );
  app.enableCors({ origin: options.ORIGIN, exposedHeaders: ["X-Request-ID"] });
  app.use(
    rateLimit({
      windowMs: 60000,
      limit: 180,
      skip: (req) => req.path === "/health",
    }),
  );
  app.use("/auth", rateLimit({ windowMs: 60000, limit: 20 }));
  app.useGlobalFilters({
    catch(error, host) {
      const ctx = host.switchToHttp();
      const req = ctx.getRequest();
      const [status, message, fields] = errorResponse(error);
      req.log[status >= 500 ? "error" : "warn"](
        { status, type: error.name, code: error.code },
        "Request failed",
      );
      ctx
        .getResponse()
        .status(status)
        .json({ status, message, fields, requestId: req.id });
    },
  });
}
