import type { ErrorRequestHandler, RequestHandler } from "express";
import { ZodError } from "zod";
import {
  badRequest,
  HttpProblem,
  internal,
  notFound as notFoundProblem,
  problemFromPgError,
  validationFailed,
} from "../lib/problem";
import { requestId } from "./request-context";

export const notFound: RequestHandler = (_req, _res, next) => next(notFoundProblem("Route"));

function toProblem(err: unknown): HttpProblem | undefined {
  if (err instanceof HttpProblem) return err;
  if (err instanceof ZodError) {
    return validationFailed(
      err.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message })),
    );
  }
  // body-parser failures (malformed JSON, payload too large)
  const type = (err as { type?: unknown } | null)?.type;
  if (type === "entity.parse.failed") return badRequest("Request body is not valid JSON");
  if (type === "entity.too.large") {
    return new HttpProblem({ status: 413, slug: "payload-too-large", title: "Payload too large" });
  }
  if (type === "charset.unsupported" || type === "encoding.unsupported") {
    return badRequest("Unsupported request encoding");
  }
  return problemFromPgError(err);
}

/**
 * Central error handler: every failure leaves as RFC 9457 problem+json. Unknown errors become a
 * bare 500 — the error goes to the log only, never to the client. A database error is logged
 * without its message and bound values (lib/safe-error.ts); the request id ties the two together.
 */
export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  let problem = toProblem(err);
  if (!problem) {
    req.log.error({ err }, "unhandled error");
    problem = internal();
  } else if (problem.status >= 500) {
    req.log.error({ err }, "server error");
  }

  if (res.headersSent) {
    res.destroy();
    return;
  }
  if (problem.headers) res.set(problem.headers);
  res
    .status(problem.status)
    .type("application/problem+json")
    .send(JSON.stringify(problem.toBody(req.originalUrl.split("?")[0] ?? "/", requestId(req))));
};
