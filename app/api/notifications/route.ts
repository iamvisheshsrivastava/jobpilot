import { NextResponse } from "next/server";
import { getUser, isDemoAccount } from "@/lib/auth-ext";
import { prisma } from "@/lib/prisma";

// GET /api/notifications — list notifications for user
export async function GET(req: Request) {
  const user = await getUser(req);
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const unreadOnly = searchParams.get("unread") === "true";

  // Honor an explicit `limit`; default to 50 to preserve the previous
  // hardcoded behavior for callers that don't pass one (e.g. the Inbox
  // page), capped at 50 to avoid an unbounded query.
  const parsedLimit = Number(searchParams.get("limit"));
  const limit = Number.isFinite(parsedLimit) && parsedLimit > 0
    ? Math.min(Math.trunc(parsedLimit), 50)
    : 50;

  // Cursor-based pagination: the client passes the id of the last
  // notification it has, and we skip past it (`cursor` + `skip: 1`) rather
  // than relying on an offset, so results stay consistent even as new
  // notifications are created between page loads.
  const cursor = searchParams.get("cursor");

  const notifications = await prisma.notification.findMany({
    where: { userId: user.id, ...(unreadOnly ? { read: false } : {}) },
    orderBy: { createdAt: "desc" },
    take: limit + 1,
    ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
  });

  const hasMore = notifications.length > limit;
  const page = hasMore ? notifications.slice(0, limit) : notifications;
  const nextCursor = hasMore ? page[page.length - 1]?.id ?? null : null;

  const unreadCount = await prisma.notification.count({ where: { userId: user.id, read: false } });

  return NextResponse.json({ notifications: page, unreadCount, hasMore, nextCursor });
}

// PATCH /api/notifications — mark all as read
export async function PATCH(req: Request) {
  const user = await getUser(req);
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (isDemoAccount(user.email)) return NextResponse.json({ error: "Demo account is read-only" }, { status: 403 });

  await prisma.notification.updateMany({ where: { userId: user.id, read: false }, data: { read: true } });
  return NextResponse.json({ ok: true });
}
