// DEV NOTE: FULL-UI-18 factual in-product notifications. Session-authenticated
// exactly like every other account-scoped surface (product_account.routes.ts) -
// this file never accepts a caller-supplied recipient id.

import { rateLimit } from "express-rate-limit";
import { accountRateLimitKey } from "./rate_limit_key.js";
import {
  Router,
  type NextFunction,
  type Request,
  type Response
} from "express";

import {
  PRODUCT_SESSION_COOKIE,
  ProductAccountError,
  assertProductCsrf,
  resolveProductSession
} from "./product_account_service.js";
import {
  getUnreadNotificationCount,
  listNotificationsForRecipient,
  markAllNotificationsRead,
  markNotificationRead,
  markNotificationUnread,
  ProductNotificationError
} from "./product_notification_service.js";
import {
  ProductPushError,
  deletePushSubscription,
  pushConfig,
  pushSubscriptionCount,
  savePushSubscription
} from "./product_push_service.js";
import { badRequest, conflict, notFound } from "./http_errors.js";

export const productNotificationRouter = Router();

type AsyncHandler = (
  request: Request,
  response: Response,
  next: NextFunction
) => Promise<unknown>;

function asyncHandler(handler: AsyncHandler) {
  return (
    request: Request,
    response: Response,
    next: NextFunction
  ): void => {
    handler(request, response, next).catch(next);
  };
}

function cookieValue(request: Request, name: string): string {
  const cookieHeader = String(request.headers.cookie ?? "");

  for (const item of cookieHeader.split(";")) {
    const separatorIndex = item.indexOf("=");
    if (separatorIndex < 0) continue;

    const key = item.slice(0, separatorIndex).trim();
    if (key === name) {
      return decodeURIComponent(item.slice(separatorIndex + 1).trim());
    }
  }

  return "";
}

function sessionToken(request: Request): string {
  const token = cookieValue(request, PRODUCT_SESSION_COOKIE);
  if (!token) {
    throw new ProductAccountError("account_session_missing", 401);
  }
  return token;
}

function assertMutationAuthorised(request: Request, token: string): void {
  assertProductCsrf(token, request.get("x-kolosseum-csrf"));
}

function rethrowNotificationError(error: unknown): never {
  if (error instanceof ProductNotificationError) {
    throw error.status === 404
      ? notFound(error.message, { failure_token: error.message })
      : badRequest(error.message, { failure_token: error.message });
  }
  throw error;
}

productNotificationRouter.get(
  "/notifications",
  asyncHandler(async (request, response) => {
    const token = sessionToken(request);
    const session = await resolveProductSession(token);
    const result = await listNotificationsForRecipient(session.account_row.user_id);
    return response.status(200).json(result);
  })
);

productNotificationRouter.get(
  "/notifications/unread-count",
  asyncHandler(async (request, response) => {
    const token = sessionToken(request);
    const session = await resolveProductSession(token);
    const unread_count = await getUnreadNotificationCount(session.account_row.user_id);
    return response.status(200).json({ unread_count });
  })
);

productNotificationRouter.post(
  "/notifications/:notification_id/read",
  asyncHandler(async (request, response) => {
    const token = sessionToken(request);
    assertMutationAuthorised(request, token);
    const session = await resolveProductSession(token);

    try {
      await markNotificationRead(
        session.account_row.user_id,
        String(request.params.notification_id)
      );
    }
    catch (error) {
      rethrowNotificationError(error);
    }

    return response.status(200).json({ ok: true });
  })
);

productNotificationRouter.post(
  "/notifications/:notification_id/unread",
  asyncHandler(async (request, response) => {
    const token = sessionToken(request);
    assertMutationAuthorised(request, token);
    const session = await resolveProductSession(token);

    try {
      await markNotificationUnread(
        session.account_row.user_id,
        String(request.params.notification_id)
      );
    }
    catch (error) {
      rethrowNotificationError(error);
    }

    return response.status(200).json({ ok: true });
  })
);

productNotificationRouter.post(
  "/notifications/mark-all-read",
  asyncHandler(async (request, response) => {
    const token = sessionToken(request);
    assertMutationAuthorised(request, token);
    const session = await resolveProductSession(token);

    await markAllNotificationsRead(session.account_row.user_id);

    return response.status(200).json({ ok: true });
  })
);

// --- Web Push: notifications on this phone (product_push_service.ts) -------

// A phone turns notifications on or off a handful of times at most.
const pushSubscriptionRateLimit = rateLimit({ keyGenerator: accountRateLimitKey, windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false });

function rethrowPushError(error: unknown): never {
  if (error instanceof ProductPushError) {
    throw error.status === 409
      ? conflict(error.message, { failure_token: error.message })
      : badRequest(error.message, { failure_token: error.message });
  }
  throw error;
}

productNotificationRouter.get(
  "/notifications/push",
  asyncHandler(async (request, response) => {
    const token = sessionToken(request);
    const session = await resolveProductSession(token);
    const subscriptions = await pushSubscriptionCount(session.account_row.user_id);
    return response.status(200).json({ ...pushConfig(), subscription_count: subscriptions });
  })
);

productNotificationRouter.post(
  "/notifications/push/subscribe",
  pushSubscriptionRateLimit,
  asyncHandler(async (request, response) => {
    const token = sessionToken(request);
    assertMutationAuthorised(request, token);
    const session = await resolveProductSession(token);
    try {
      await savePushSubscription(session.account_row.user_id, request.body);
    }
    catch (error) {
      rethrowPushError(error);
    }
    return response.status(200).json({ ok: true });
  })
);

productNotificationRouter.post(
  "/notifications/push/unsubscribe",
  pushSubscriptionRateLimit,
  asyncHandler(async (request, response) => {
    const token = sessionToken(request);
    assertMutationAuthorised(request, token);
    const session = await resolveProductSession(token);
    try {
      await deletePushSubscription(session.account_row.user_id, request.body);
    }
    catch (error) {
      rethrowPushError(error);
    }
    return response.status(200).json({ ok: true });
  })
);

// Last in the file, so it covers every route above (the push routes were
// once added below it, and a signed-out call to them answered 500).
// ProductAccountError is not an ApiError, so without this router-scoped
// handler it would otherwise reach the generic error mapper, which
// mistakes its string `code` field for a Postgres error code and returns a
// misleading 500 instead of the correct 401/423.
productNotificationRouter.use(
  (
    error: unknown,
    _request: Request,
    response: Response,
    next: NextFunction
  ) => {
    if (!(error instanceof ProductAccountError)) {
      next(error);
      return;
    }

    response.status(error.status).json({
      error: error.code,
      account_state: error.account_state ?? null
    });
  }
);
