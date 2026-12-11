// Run with: node --test scripts/test-notifications-pagination.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

const source = readFileSync(new URL("../app/api/notifications/route.ts", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
});

function notificationRoute() {
  const notifications = Array.from({ length: 52 }, (_, index) => ({
    id: `fixture-${String(index + 1).padStart(3, "0")}`,
    userId: "fixture-user",
    read: index % 2 === 0,
    // Three rows share most timestamps, including the first page boundary.
    createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, Math.floor(index / 3))),
  }));
  const rows = [
    ...notifications,
    { ...notifications[0], id: "not-ours", userId: "different-user", read: false },
  ];
  const prisma = {
    notification: {
      async findMany({ where, orderBy, take }) {
        const ordered = rows.filter((item) =>
          item.userId === where.userId && (where.read === undefined || where.read === item.read),
        );
        ordered.sort((a, b) =>
          b.createdAt - a.createdAt || (Array.isArray(orderBy) ? b.id.localeCompare(a.id) : 0),
        );
        if (!where.OR) return ordered.slice(0, take);
        const [older, tied] = where.OR;
        return ordered.filter((item) =>
          item.createdAt < older.createdAt.lt ||
          (+item.createdAt === +tied.createdAt && item.id < tied.id.lt),
        ).slice(0, take);
      },
      async count({ where }) {
        return rows.filter((item) => item.userId === where.userId && item.read === where.read).length;
      },
    },
  };
  const mocks = {
    "next/server": { NextResponse: { json: Response.json } },
    "@/lib/auth-ext": { getUser: async () => ({ id: "fixture-user" }) },
    "@/lib/prisma": { prisma },
  };
  const loaded = { exports: {} };
  new Function("require", "module", "exports", outputText)((name) => {
    assert.ok(mocks[name], `Unexpected import: ${name}`);
    return mocks[name];
  }, loaded, loaded.exports);
  return {
    notifications,
    get: (params) => loaded.exports.GET(new Request(`https://jobpilot.test/api/notifications?${params}`)),
    addNewer: () => rows.push({
      ...notifications.at(-1),
      id: "newer",
      read: true,
      createdAt: new Date(Date.UTC(2026, 0, 2)),
    }),
  };
}

test("walks all notification pages without duplicates if a new notification arrives", async () => {
  const route = notificationRoute();
  const seen = [];
  let after = null;
  for (const limit of [20, 20, 20]) {
    const params = new URLSearchParams({ limit: String(limit) });
    if (after) params.set("after", after);
    const response = await route.get(params);
    assert.equal(response.status, 200);
    const page = await response.json();
    assert.equal(page.notifications.length, Math.min(limit, 52 - seen.length));
    assert.equal(page.unreadCount, 26);
    seen.push(...page.notifications.map(({ id }) => id));
    after = page.nextCursor;
    if (seen.length < 52) assert.equal(typeof after, "string");
    else assert.equal(after, null);
    if (seen.length === 20) route.addNewer();
  }
  assert.equal(after, null);
  assert.deepEqual(seen, route.notifications.map(({ id }) => id).reverse());
});

test("keeps the default 50, honors limit, and counts unread notifications across pages", async () => {
  const route = notificationRoute();
  const defaultPage = await (await route.get("")).json();
  assert.equal(defaultPage.notifications.length, 50);
  const unreadPage = await (await route.get("unread=true&limit=5")).json();
  assert.equal(unreadPage.notifications.length, 5);
  assert.ok(unreadPage.notifications.every((item) => !item.read && item.userId === "fixture-user"));
  assert.equal(unreadPage.unreadCount, 26);
});

test("rejects invalid page parameters without returning a notification page", async () => {
  const route = notificationRoute();
  for (const query of ["limit=0", "limit=1.5", "limit=51", "after=invalid"]) {
    const response = await route.get(query);
    assert.equal(response.status, 400, query);
    assert.equal(typeof (await response.json()).error, "string", query);
  }
});
