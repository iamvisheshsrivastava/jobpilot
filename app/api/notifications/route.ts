import { NextResponse } from "next/server";
import { getUser } from "@/lib/auth-ext";
import { prisma } from "@/lib/prisma";

// GET /api/notifications — list notifications for user
export async function GET(req: Request) {
  const user = await getUser(req);
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const unreadOnly = searchParams.get("unread") === "true";
  const rawLimit = searchParams.get("limit");
  const limit = rawLimit === null ? 50 : Number(rawLimit);
  if (!Number.isInteger(limit) || limit < 1 || limit > 50 || (rawLimit !== null && !/^\d+$/.test(rawLimit))) {
    return NextResponse.json({ error: "limit must be an integer from 1 to 50" }, { status: 400 });
  }

  const after = searchParams.get("after");
  const cursor = after === null ? null : /^(-?\d{1,16}):(.{1,128})$/.exec(after);
  const cursorAt = cursor ? new Date(Number(cursor[1])) : null;
  if (after !== null && (!cursorAt || Number.isNaN(cursorAt.getTime()))) {
    return NextResponse.json({ error: "invalid notification cursor" }, { status: 400 });
  }

  const notifications = await prisma.notification.findMany({
    where: {
      userId: user.id,
      ...(unreadOnly ? { read: false } : {}),
      ...(cursor && cursorAt ? {
        OR: [
          { createdAt: { lt: cursorAt } },
          { createdAt: cursorAt, id: { lt: cursor[2] } },
        ],
      } : {}),
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: limit + 1,
  });

  const unreadCount = await prisma.notification.count({ where: { userId: user.id, read: false } });

  const page = notifications.slice(0, limit);
  const last = page[page.length - 1];
  const nextCursor = notifications.length > limit
    ? `${last.createdAt.getTime()}:${last.id}`
    : null;

  return NextResponse.json({ notifications: page, unreadCount, nextCursor });
}

// PATCH /api/notifications — mark all as read
export async function PATCH(req: Request) {
  const user = await getUser(req);
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  await prisma.notification.updateMany({ where: { userId: user.id, read: false }, data: { read: true } });
  return NextResponse.json({ ok: true });
}
