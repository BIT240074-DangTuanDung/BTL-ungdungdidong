import test from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import type { PrismaClient } from "@prisma/client";
import { createApp } from "../src/app";
import { Sessions } from "../src/services/sessions";
import { closeExpiredContracts } from "../src/services/contract-expiry";

// These renewal tests exercise the legacy contract workflow, which the marketplace hides.
process.env.MARKETPLACE_ENABLED = 'false';

const userId = "10000000-0000-4000-8000-000000000001";
const tenantId = "30000000-0000-4000-8000-000000000001";
const roomId = "20000000-0000-4000-8000-000000000001";
type Args = Record<string, unknown>;
type Override = (args: Args) => unknown;

function mockDb(role: "host" | "tenant", overrides: Record<string, Override> = {}) {
  const calls: { key: string; args: Args }[] = [];
  const db: Record<string, unknown> = {};
  const delegate = (table: string) => new Proxy({}, {
    get: (_target, action: string) => async (args: Args = {}) => {
      const key = `${table}.${action}`;
      calls.push({ key, args });
      if (overrides[key]) return overrides[key](args);
      if (action === "findMany") return [];
      if (action === "updateMany" || action === "deleteMany") return { count: 1 };
      return null;
    },
  });
  const proxy = new Proxy(db, {
    get: (_target, table: string) => {
      if (table === "$queryRaw") return async () => 1;
      if (table === "$transaction") return async (callback: (tx: unknown) => unknown) => callback(proxy);
      return delegate(table);
    },
  });
  const sessions = new Sessions();
  const token = sessions.issue(userId, "password-hash").token;
  overrides["user.findUnique"] ??= () => ({ id: userId, role, tenantId: role === "tenant" ? tenantId : null, passwordHash: "password-hash", disabled: false });
  return { db: proxy as unknown as PrismaClient, sessions, token, calls };
}

const activeContract = {
  id: userId,
  roomId,
  tenantId,
  startDate: new Date("2026-01-01T00:00:00.000Z"),
  endDate: null as Date | null,
  active: true,
  monthlyRent: "3000000",
  room: { id: roomId, code: "101", property: { ownerId: userId } },
};

test("tenant submits a renewal request and the host is notified", async () => {
  const requestDate = new Date(Date.now() + 90 * 86400000).toISOString().slice(0, 10);
  const state = mockDb("tenant", {
    "contract.findFirst": () => activeContract,
    "rentalRequest.findFirst": () => null,
    "rentalRequest.create": args => ({ id: roomId, status: "pending", ...(args.data as object) }),
  });
  const response = await request(createApp(state.db, { sessions: state.sessions }))
    .post("/api/rental-requests")
    .set("Authorization", `Bearer ${state.token}`)
    .send({ contractId: userId, type: "renewal", requestedEndDate: requestDate, reason: "Tiếp tục thuê" })
    .expect(201);
  assert.equal(response.body.data.status, "pending");
  assert.ok(state.calls.some(call => call.key === "notification.upsert"));
});

test("host approval extends the rental contract", async () => {
  const requestDate = new Date(Date.now() + 90 * 86400000);
  const item = {
    id: roomId,
    contractId: userId,
    tenantId,
    type: "renewal",
    requestedEndDate: requestDate,
    reason: "Tiếp tục thuê",
    status: "pending",
    contract: { ...activeContract, room: { ...activeContract.room, property: { ownerId: userId } } },
    tenant: { user: { id: tenantId } },
  };
  let contractPatch: Args | undefined;
  const state = mockDb("host", {
    "rentalRequest.findFirst": () => item,
    "contract.findUniqueOrThrow": () => activeContract,
    "contract.update": args => { contractPatch = args; return activeContract; },
    "contractAmendment.create": args => args.data,
    "rentalRequest.update": args => ({ ...item, ...(args.data as object) }),
    "auditLog.create": args => args.data,
  });
  const response = await request(createApp(state.db, { sessions: state.sessions }))
    .patch(`/api/rental-requests/${roomId}`)
    .set("Authorization", `Bearer ${state.token}`)
    .send({ status: "accepted" })
    .expect(200);
  assert.equal(response.body.data.status, "accepted");
  assert.equal(new Date((contractPatch?.data as Args).endDate as Date).toISOString().slice(0, 10), requestDate.toISOString().slice(0, 10));
});

test("expired contracts close and make their rooms vacant", async () => {
  const state = mockDb("host", {
    "contract.findMany": () => [{ id: userId, roomId, tenantId }],
    "contract.updateMany": () => ({ count: 1 }),
    "room.findUniqueOrThrow": () => ({ currentOccupantsCount: 1 }),
    "tenancy.count": () => 0,
    "tenant.findUnique": () => ({ user: { id: tenantId } }),
  });
  const closed = await closeExpiredContracts(state.db, new Date("2026-11-05T12:00:00.000Z"));
  assert.equal(closed, 1);
  const roomUpdate = state.calls.find(call => call.key === "room.update")?.args.data as Args;
  assert.equal(roomUpdate.status, "vacant");
  assert.ok(state.calls.some(call => call.key === "notification.upsert"));
});
