import test from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import bcrypt from "bcryptjs";
import { Prisma, type PrismaClient } from "@prisma/client";
import { createApp } from "../src/app";
import { Sessions } from "../src/services/sessions";
import { invoiceTotal } from "../src/services/rental";
import { processOverdueInvoices } from "../src/services/invoice-overdue";
import * as validators from "../src/validators";

// Regression coverage for the pre-marketplace API during the staged migration.
// The real PostgreSQL marketplace suite explicitly enables publication checks.
process.env.MARKETPLACE_ENABLED = 'false';
process.env.JWT_SECRET = '';

test("room PATCH preserves omitted fields and rejects empty body", () => {
  assert.deepEqual(validators.roomPatch.parse({ price: "200" }), { price: "200" });
  assert.equal(validators.roomPatch.safeParse({}).success, false);
});

const uid = "10000000-0000-4000-8000-000000000001",
  rid = "20000000-0000-4000-8000-000000000001",
  tid = "30000000-0000-4000-8000-000000000001";
type Args = Record<string, unknown>;
type Handler = (args: Args) => unknown;
function fixture(
  role = "host",
  overrides: Record<string, Handler> = {},
  sessions = new Sessions(),
) {
  const calls: { name: string; args: Args }[] = [];
  const actor = { id: uid, role, tenantId: role === "tenant" ? tid : null };
  const tables = [
    "user",
    "tenant",
    "tenantInvitation",
    "tenancy",
    "tenancyDepartureRequest",
    "property",
    "room",
    "contract",
    "invoice",
    "invoiceLatePaymentReason",
    "inquiry",
    "repairRequest",
    "favorite",
    "viewing",
    "notification",
    "payment",
    "hostApplication",
    "passwordReset",
    "authSession",
    "rentalRequest",
    "review",
    "violationReport",
    "auditLog",
  ];
  const db: Record<string, unknown> = {};
  for (const table of tables) {
    const delegate: Record<string, Handler> = {};
    for (const action of [
      "findUnique",
      "findUniqueOrThrow",
      "findFirst",
      "findMany",
      "count",
      "create",
      "update",
      "updateMany",
      "delete",
      "deleteMany",
      "upsert",
    ]) {
      const name = table + "." + action;
      delegate[action] = async (args) => {
        calls.push({ name, args });
        if (overrides[name]) return overrides[name](args);
        if (table === "user" && action === "findUnique") return actor;
        if (action === "findMany") return [];
        if (action === "count") return 0;
        if (table === "room" && action === "findUniqueOrThrow") return { currentOccupantsCount: 1 };
        if (action === "updateMany" || action === "deleteMany")
          return { count: 1 };
        return null;
      };
    }
    db[table] = delegate;
  }
  db.$queryRaw = async () => 1;
  db.$transaction = async (fn: (tx: unknown) => unknown) => fn(db);
  const token = sessions.issue(uid).token;
  const app = createApp(db as unknown as PrismaClient, {
    sessions,
    origins: ["http://localhost:8081"],
  });
  return { app, token, calls, db };
}
const auth = (token: string) => "Bearer " + token;
const room = {
  id: rid,
  propertyId: uid,
  property: { ownerId: uid },
  code: "101",
  status: "vacant",
  currentOccupantsCount: 0,
  electricityRate: new Prisma.Decimal(3),
  waterRate: new Prisma.Decimal(2),
};

test("guest public room search exposes only listed vacant rooms", async () => {
  let query: Args | undefined;
  const f = fixture("tenant", {
    "room.findMany": (args) => { query = args; return [room]; },
  });
  const response = await request(f.app).get("/api/public/rooms").expect(200);
  assert.equal(response.body.data.length, 1);
  assert.deepEqual(query?.where, {
    listed: true,
    status: "vacant",
    propertyId: undefined,
    type: undefined,
    price: { gte: undefined, lte: undefined },
  });
  await request(f.app).get("/api/rooms").expect(401);
});

test("public room detail rejects rooms that are not listed and vacant", async () => {
  const f = fixture("tenant", { "room.findFirst": () => null });
  await request(f.app).get("/api/public/rooms/" + rid).expect(404);
});
test("tenant can view their own occupied room without exposing it to another tenant", async () => {
  const privateRoom = { ...room, status: "occupied", listed: false };
  const own = fixture("tenant", {
    "room.findFirst": () => privateRoom,
    "tenancy.findFirst": () => ({ id: rid }),
  });
  await request(own.app).get("/api/rooms/" + rid).set("Authorization", auth(own.token)).expect(200);
  const unrelated = fixture("tenant", {
    "room.findFirst": () => null,
  });
  await request(unrelated.app).get("/api/rooms/" + rid).set("Authorization", auth(unrelated.token)).expect(404);
});
test("host invitation inbox returns only their pending room requests", async () => {
  let query: Args | undefined;
  const f = fixture("host", {
    "tenantInvitation.findMany": args => { query = args; return []; },
  });
  await request(f.app).get("/api/v1/tenancies/invitations/pending")
    .set("Authorization", auth(f.token)).expect(200);
  assert.equal((query?.where as Args).ownerId, uid);
  assert.equal((query?.where as Args).status, "pending");
});
test("roommate can request a resident departure only for an active shared room", async () => {
  const f = fixture("tenant", {
    "tenancy.findFirst": () => ({ id: rid, tenant: { fullName: "Resident A" }, room: { code: "101", property: { ownerId: uid, name: "House" } } }),
    "tenancyDepartureRequest.findFirst": () => null,
    "tenancyDepartureRequest.create": args => ({ id: rid, ...(args.data as Args) }),
    "tenant.findUniqueOrThrow": () => ({ fullName: "Requester" }),
  });
  await request(f.app).post("/api/v1/tenancies/rooms/" + rid + "/departure-requests")
    .set("Authorization", auth(f.token)).send({ departingTenantId: tid, reason: "Chuyển công tác" }).expect(201);
  assert.ok(f.calls.some(call => call.name === "tenancyDepartureRequest.create"));
});
test("host acceptance ends only the named resident's tenancy", async () => {
  const item = { id: rid, roomId: rid, requesterTenantId: tid, departingTenantId: tid, status: "pending",
    room: { id: rid, code: "101" }, requesterTenant: { id: tid, fullName: "Resident A", user: null }, departingTenant: { id: tid, fullName: "Resident A", user: null } };
  const f = fixture("host", {
    "tenancyDepartureRequest.findFirst": () => item,
    "tenancy.findFirst": () => ({ id: tid }),
  });
  await request(f.app).patch("/api/v1/tenancies/departure-requests/" + rid)
    .set("Authorization", auth(f.token)).send({ status: "accepted" }).expect(200);
  assert.ok(f.calls.some(call => call.name === "tenancy.updateMany"));
  const contractSearch = f.calls.find(call => call.name === "contract.findMany");
  assert.equal((contractSearch?.args.where as Args).tenantId, tid);
});

test("host can relist a room after maintenance ends", async () => {
  const f = fixture("host", {
    "room.findFirst": () => ({ ...room, status: "maintenance", listed: false }),
    "room.update": (args) => ({ ...room, ...(args.data as Record<string, unknown>) }),
  });
  const response = await request(f.app)
    .patch("/api/rooms/" + rid + "/status")
    .set("Authorization", auth(f.token))
    .send({ status: "vacant", listed: true })
    .expect(200);
  assert.equal(response.body.data.status, "vacant");
  assert.equal(response.body.data.listed, true);
});

test("host can update occupant count only within room capacity", async () => {
  const occupiedRoom = { ...room, status: "occupied", maxOccupants: 4 };
  const f = fixture("host", {
    "room.findFirst": () => occupiedRoom,
    "room.update": (args) => ({ ...occupiedRoom, ...(args.data as Record<string, unknown>) }),
  });
  const response = await request(f.app)
    .patch("/api/rooms/" + rid + "/occupants")
    .set("Authorization", auth(f.token))
    .send({ count: 3 })
    .expect(200);
  assert.equal(response.body.data.currentOccupantsCount, 3);
  await request(f.app)
    .patch("/api/rooms/" + rid + "/occupants")
    .set("Authorization", auth(f.token))
    .send({ count: 5 })
    .expect(400);
});

test("tenant can book a future viewing for an available room", async () => {
  const scheduledAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();
  let created: Args | undefined;
  const f = fixture("tenant", {
    "room.findFirst": () => ({ ...room, listed: true }),
    "viewing.findFirst": () => null,
    "viewing.create": (args) => {
      created = args;
      const data = args.data as Args;
      return { id: rid, ...data, status: "pending", user: { fullName: "Tenant", phone: "0900000000" } };
    },
  });
  const response = await request(f.app)
    .post("/api/viewings")
    .set("Authorization", auth(f.token))
    .send({ roomId: rid, scheduledAt })
    .expect(201);
  assert.equal((created?.data as Args).userId, uid);
  assert.equal(response.body.data.name, "Tenant");
  assert.equal(response.body.data.status, "pending");
});

test("duplicate viewing is rejected and guests cannot create appointments", async () => {
  const f = fixture("tenant", {
    "room.findFirst": () => ({ ...room, listed: true }),
    "viewing.findFirst": () => ({ id: tid, status: "pending" }),
  });
  await request(f.app)
    .post("/api/viewings")
    .set("Authorization", auth(f.token))
    .send({ roomId: rid, scheduledAt: new Date(Date.now() + 60 * 60 * 1000).toISOString() })
    .expect(409);
  await request(f.app).post("/api/viewings").send({ roomId: rid, scheduledAt: new Date(Date.now() + 60 * 60 * 1000).toISOString() }).expect(401);
});
const contract = {
  id: uid,
  roomId: rid,
  tenantId: tid,
  startDate: new Date("2026-01-01"),
  endDate: new Date("2027-01-01"),
  active: true,
  monthlyRent: new Prisma.Decimal(100),
  room,
};
const invoice = {
  id: uid,
  roomId: rid,
  tenantId: tid,
  status: "unpaid",
  rent: new Prisma.Decimal(100),
  electricityOld: new Prisma.Decimal(0),
  electricityNew: new Prisma.Decimal(2),
  electricityRate: new Prisma.Decimal(3),
  waterOld: new Prisma.Decimal(0),
  waterNew: new Prisma.Decimal(1),
  waterRate: new Prisma.Decimal(2),
  other: new Prisma.Decimal(5),
};
test("health queries database", async () => {
  const f = fixture();
  const r = await request(f.app).get("/api/health");
  assert.equal(r.status, 200);
  assert.equal(r.body.data.database, "connected");
});
test("health database failure is 503 without details", async () => {
  const f = fixture();
  f.db.$queryRaw = async () => {
    throw Error("secret");
  };
  const r = await request(f.app).get("/api/health");
  assert.equal(r.status, 503);
  assert.ok(!r.text.includes("secret"));
});
test("invalid token rejected", async () => {
  const f = fixture();
  assert.equal(
    (
      await request(f.app)
        .get("/api/rooms")
        .set("Authorization", "Bearer invalid")
    ).status,
    401,
  );
});
test("expired token rejected", async () => {
  let now = 0;
  const sessions = new Sessions(1000, () => now);
  const f = fixture("host", {}, sessions);
  now = 1001;
  assert.equal(
    (await request(f.app).get("/api/rooms").set("Authorization", auth(f.token)))
      .status,
    401,
  );
});
test("logout revokes token", async () => {
  const f = fixture();
  assert.equal(
    (
      await request(f.app)
        .post("/api/auth/logout")
        .set("Authorization", auth(f.token))
    ).status,
    204,
  );
  assert.equal(
    (await request(f.app).get("/api/rooms").set("Authorization", auth(f.token)))
      .status,
    401,
  );
});
test("registration hashes password and fixes role", async () => {
  let hash = "";
  const f = fixture("tenant", {
    "tenant.create": () => ({ id: tid }),
    "user.create": (args) => {
      const data = args.data as Record<string, string>;
      hash = data.passwordHash;
      assert.equal(data.role, "tenant");
      return { id: uid, role: "tenant" };
    },
  });
  const r = await request(f.app)
    .post("/api/auth/register")
    .send({
      username: " Alice ",
      password: "strong-password-123",
      fullName: "Alice",
      phone: "0901234567",
      email: "alice@example.com",
    });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.ok(await bcrypt.compare("strong-password-123", hash));
  assert.ok(!r.text.includes("password"));
});
test("public host registration activates host access without admin approval", async () => {
  let passwordHash = "";
  const f = fixture("host", {
    "user.create": args => {
      const data = args.data as { passwordHash: string; role: string; tenant?: unknown; landlordProfile: { create: { status: string } } };
      assert.equal(data.role, "host");
      assert.equal(data.tenant, undefined);
      assert.equal(data.landlordProfile.create.status, "APPROVED");
      passwordHash = data.passwordHash;
      return { id: uid, role: data.role };
    },
    "user.findMany": () => [{ id: uid, role: "host", passwordHash }],
  });
  const credentials = { username: "landlord", password: "strong-password-123" };
  const registration = await request(f.app).post("/api/auth/register").send({ ...credentials, role: "host", fullName: "Owner", phone: "0901234567", email: "owner@example.com", propertyAddress: "12 Main Street, District 1", propertyRoomCount: 20 }).expect(201);
  assert.equal(registration.body.data.role, "host");
  const initialProperty = f.calls.find(call => call.name === "property.create");
  assert.equal((initialProperty?.args.data as Record<string, unknown>).address, "12 Main Street, District 1");
  assert.equal((initialProperty?.args.data as Record<string, unknown>).registeredRoomCount, 20);
  assert.ok(!f.calls.some(call => call.name === "room.create"), "registration must leave the new property empty");
  await request(f.app).post("/api/auth/login").send(credentials).expect(200);
});
test("host registration requires a property address and declared room count", async () => {
  const f = fixture("host");
  await request(f.app).post("/api/auth/register").send({ username: "landlord", password: "strong-password-123", role: "host", fullName: "Owner", phone: "0901234567", email: "owner@example.com" }).expect(400);
  assert.equal(f.calls.length, 0);
});
test("registration rejects supplied admin role", async () => {
  const f = fixture();
  const r = await request(f.app)
    .post("/api/auth/register")
    .send({
      username: "alice",
      password: "strong-password-123",
      fullName: "Alice",
      phone: "0901234567",
      role: "admin",
      email: "alice@example.com",
    });
  assert.equal(r.status, 400);
  assert.equal(f.calls.length, 0);
});
test("login succeeds without exposing hash", async () => {
  const passwordHash = await bcrypt.hash("strong-password-123", 4);
  const f = fixture("tenant", {
    "user.findMany": () => [{ id: uid, passwordHash }],
  });
  const r = await request(f.app)
    .post("/api/auth/login")
    .send({ username: "alice", password: "strong-password-123" });
  assert.equal(r.status, 200);
  assert.equal(r.body.data.token.length, 43);
  assert.ok(!r.text.includes(passwordHash));
});
test("login accepts email and phone identifiers and extends remembered sessions", async () => {
  const passwordHash = await bcrypt.hash("strong-password-123", 4);
  let captured: Record<string, unknown> | undefined;
  const f = fixture("tenant", {
    "user.findMany": (args) => {
      captured = args.where as Record<string, unknown>;
      return [{ id: uid, passwordHash }];
    },
  });
  const result = await request(f.app)
    .post("/api/auth/login")
    .send({ username: "ALICE@EXAMPLE.COM", password: "strong-password-123", rememberMe: true });
  assert.equal(result.status, 200);
  assert.equal(result.body.data.expiresIn, 30 * 24 * 60 * 60);
  assert.deepEqual((captured?.OR as Array<Record<string, string>>).map(item => Object.values(item)[0]), ["alice@example.com", "alice@example.com", "ALICE@EXAMPLE.COM"]);
});
test("wrong password rejected", async () => {
  const passwordHash = await bcrypt.hash("strong-password-123", 4);
  const f = fixture("tenant", {
    "user.findMany": () => [{ id: uid, passwordHash }],
  });
  assert.equal(
    (
      await request(f.app)
        .post("/api/auth/login")
        .send({ username: "alice", password: "wrong-password-123" })
    ).status,
    401,
  );
});
test("authentication endpoints rate limited", async () => {
  const f = fixture();
  let status = 0;
  for (let i = 0; i < 21; i++)
    status = (await request(f.app).post("/api/auth/login").send({})).status;
  assert.equal(status, 429);
});
test("tenant cannot create property or mark paid", async () => {
  const f = fixture("tenant");
  for (const path of ["/api/properties", "/api/invoices/" + uid + "/pay"])
    assert.equal(
      (
        await request(f.app)
          .post(path)
          .set("Authorization", auth(f.token))
          .send({})
      ).status,
      403,
    );
});
test("property creation owner is server assigned", async () => {
  const f = fixture("host", { "property.create": (args) => args.data });
  const r = await request(f.app)
    .post("/api/properties")
    .set("Authorization", auth(f.token))
    .send({ name: "TroHome", address: "Ha Noi" });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.data.ownerId, uid);
});
test("property patch has ownership filter", async () => {
  const f = fixture("host", {
    "property.updateMany": (args) => {
      assert.deepEqual(args.where, { id: rid, ownerId: uid });
      return { count: 0 };
    },
  });
  assert.equal(
    (
      await request(f.app)
        .patch("/api/properties/" + rid)
        .set("Authorization", auth(f.token))
        .send({ name: "Other" })
    ).status,
    404,
  );
});
test("room creation checks property ownership", async () => {
  const f = fixture("host", {
    "property.findFirst": (args) => {
      assert.deepEqual(args.where, { id: uid, ownerId: uid });
      return null;
    },
  });
  const r = await request(f.app)
    .post("/api/rooms")
    .set("Authorization", auth(f.token))
    .send({
      propertyId: uid,
      code: "1",
      floor: 1,
      area: "20",
      price: "100",
      deposit: "100",
      electricityRate: "3",
      waterRate: "2",
    });
  assert.equal(r.status, 404);
  assert.ok(!f.calls.some((c) => c.name === "room.create"));
});
test("registered room limit rejects creation after the host reaches the cap", async () => {
  const property = { id: uid, ownerId: uid, registeredRoomCount: 1 };
  const f = fixture("host", {
    "property.findFirst": () => property,
    "room.count": () => 1,
  });
  const r = await request(f.app).post("/api/rooms").set("Authorization", auth(f.token)).send({
    propertyId: uid, code: "2", floor: 1, area: "20", price: "100", electricityRate: "3", waterRate: "2",
  });
  assert.equal(r.status, 409);
  assert.equal(r.body.error.code, "ROOM_LIMIT_REACHED");
  assert.ok(!f.calls.some(call => call.name === "room.create"));
});
test("registered room limit allows creation below the cap", async () => {
  const property = { id: uid, ownerId: uid, registeredRoomCount: 2 };
  const f = fixture("host", {
    "property.findFirst": () => property,
    "room.count": () => 1,
    "room.create": args => ({ id: rid, ...(args.data as Args) }),
  });
  const r = await request(f.app).post("/api/rooms").set("Authorization", auth(f.token)).send({
    propertyId: uid, code: "2", floor: 1, area: "20", price: "100", electricityRate: "3", waterRate: "2",
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.data.propertyId, uid);
});
test("room patch cannot mass assign owner or occupancy", async () => {
  const f = fixture();
  assert.equal(
    (
      await request(f.app)
        .patch("/api/rooms/" + rid)
        .set("Authorization", auth(f.token))
        .send({ currentOccupantsCount: 9 })
    ).status,
    400,
  );
});
test("room valid patch and safe deletion", async () => {
  const f = fixture("host", {
    "room.findFirst": () => room,
    "room.update": (args) => ({ ...room, ...(args.data as object) }),
    "room.delete": () => room,
  });
  assert.equal(
    (
      await request(f.app)
        .patch("/api/rooms/" + rid)
        .set("Authorization", auth(f.token))
        .send({ price: "200" })
    ).status,
    200,
  );
  assert.equal(
    (
      await request(f.app)
        .delete("/api/rooms/" + rid)
        .set("Authorization", auth(f.token))
    ).status,
    204,
  );
});
test("invalid query and UUID rejected", async () => {
  const f = fixture();
  for (const path of [
    "/api/rooms?limit=500",
    "/api/rooms/not-uuid",
    "/api/rooms?ownerId=x",
  ])
    assert.equal(
      (await request(f.app).get(path).set("Authorization", auth(f.token)))
        .status,
      400,
    );
});
test("tenant invoices scoped to own tenant ID", async () => {
  const f = fixture("tenant", {
    "invoice.findMany": (args) => {
      assert.equal((args.where as Record<string, string>).tenantId, tid);
      return [];
    },
  });
  assert.equal(
    (
      await request(f.app)
        .get("/api/invoices")
        .set("Authorization", auth(f.token))
    ).status,
    200,
  );
});
test("foreign invoice detail unavailable", async () => {
  const f = fixture("tenant", {
    "invoice.findFirst": (args) => {
      assert.equal((args.where as Record<string, string>).tenantId, tid);
      return null;
    },
  });
  assert.equal(
    (
      await request(f.app)
        .get("/api/invoices/" + uid)
        .set("Authorization", auth(f.token))
    ).status,
    404,
  );
});
test("inquiry uses authenticated identity", async () => {
  const f = fixture("tenant", {
    "room.findFirst": () => room,
    "user.findUniqueOrThrow": () => ({
      fullName: "Alice",
      phone: "0901234567",
    }),
    "inquiry.create": (args) => args.data,
  });
  const r = await request(f.app)
    .post("/api/inquiries")
    .set("Authorization", auth(f.token))
    .send({ roomId: rid, message: "Hello" });
  assert.equal(r.status, 201);
  assert.equal(r.body.data.userId, uid);
});
test("tenant inquiry can include contact details and request a viewing arrangement", async () => {
  let created: Record<string, unknown> | undefined;
  const f = fixture("tenant", {
    "room.findFirst": () => room,
    "user.findUniqueOrThrow": () => ({ fullName: "Alice", phone: "0901234567" }),
    "inquiry.create": (args) => (created = args.data as Record<string, unknown>),
  });
  const r = await request(f.app).post("/api/inquiries").set("Authorization", auth(f.token)).send({ roomId: rid, name: "Alice Nguyen", phone: "0912345678", message: "Please call to arrange a viewing." }).expect(201);
  assert.equal(r.body.data.userId, uid);
  assert.equal(created?.name, "Alice Nguyen");
  assert.equal(created?.phone, "0912345678");
});
test("inquiry acceptance reserves room and rejects competitors", async () => {
  const item = { id: uid, roomId: rid, status: "new" };
  const f = fixture("host", {
    "inquiry.findFirst": () => item,
    "inquiry.findUniqueOrThrow": () => item,
    "room.findFirst": () => room,
    "inquiry.update": () => ({ ...item, status: "accepted" }),
  });
  assert.equal(
    (
      await request(f.app)
        .patch("/api/inquiries/" + uid + "/status")
        .set("Authorization", auth(f.token))
        .send({ status: "accepted" })
    ).status,
    200,
  );
  assert.ok(f.calls.some((c) => c.name === "room.update"));
  assert.ok(f.calls.some((c) => c.name === "inquiry.updateMany"));
});
test("tenant cannot accept inquiry", async () => {
  const f = fixture("tenant", {
    "inquiry.findFirst": () => ({ id: uid, roomId: rid, status: "new" }),
  });
  assert.equal(
    (
      await request(f.app)
        .patch("/api/inquiries/" + uid + "/status")
        .set("Authorization", auth(f.token))
        .send({ status: "accepted" })
    ).status,
    403,
  );
});
test("contract creation occupies room in transaction", async () => {
  const f = fixture("host", {
    "room.findFirst": () => room,
    "tenant.findFirst": () => ({ id: tid }),
    "contract.create": () => contract,
  });
  assert.equal(
    (
      await request(f.app)
        .post("/api/contracts")
        .set("Authorization", auth(f.token))
        .send({
          roomId: rid,
          tenantId: tid,
          startDate: "2026-01-01",
          monthlyRent: "100",
          deposit: "100",
        })
    ).status,
    201,
  );
  assert.ok(f.calls.some((c) => c.name === "room.update"));
});
test("occupied room rejects new contract", async () => {
  const f = fixture("host", {
    "room.findFirst": () => ({ ...room, status: "occupied" }),
  });
  assert.equal(
    (
      await request(f.app)
        .post("/api/contracts")
        .set("Authorization", auth(f.token))
        .send({
          roomId: rid,
          tenantId: tid,
          startDate: "2026-01-01",
          monthlyRent: "100",
          deposit: "100",
        })
    ).status,
    409,
  );
});
test("contract after invitation reuses the active tenancy and preserves occupants", async () => {
  const activeTenancy = { id: tid, roomId: rid, tenantId: tid, endedAt: null };
  const f = fixture("host", {
    "room.findFirst": () => ({ ...room, status: "occupied", currentOccupantsCount: 2 }),
    "tenancy.findFirst": () => activeTenancy,
    "tenant.findFirst": () => ({ id: tid }),
    "contract.create": () => contract,
  });
  await request(f.app).post("/api/contracts").set("Authorization", auth(f.token)).send({
    roomId: rid, tenantId: tid, startDate: "2026-01-01", monthlyRent: "100", deposit: "100",
  }).expect(201);
  assert.ok(f.calls.some(call => call.name === "tenancy.update"));
  assert.ok(!f.calls.some(call => call.name === "tenancy.create"));
  const roomUpdate = f.calls.find(call => call.name === "room.update");
  assert.equal((roomUpdate?.args.data as { currentOccupantsCount: number }).currentOccupantsCount, 2);
});
test("contract cannot use unrelated tenant", async () => {
  const f = fixture("host", { "room.findFirst": () => room });
  assert.equal(
    (
      await request(f.app)
        .post("/api/contracts")
        .set("Authorization", auth(f.token))
        .send({
          roomId: rid,
          tenantId: tid,
          startDate: "2026-01-01",
          monthlyRent: "100",
          deposit: "100",
        })
    ).status,
    404,
  );
});
test("end contract releases room", async () => {
  const f = fixture("host", {
    "contract.findFirst": () => contract,
    "contract.findUniqueOrThrow": () => ({ ...contract, active: false }),
  });
  assert.equal(
    (
      await request(f.app)
        .post("/api/contracts/" + uid + "/end")
        .set("Authorization", auth(f.token))
        .send({ endDate: "2026-11-01" })
    ).status,
    200,
  );
  assert.ok(f.calls.some((c) => c.name === "room.update"));
});
const bill = {
  contractId: uid,
  period: "2026-02",
  electricityOld: "0",
  electricityNew: "2",
  waterOld: "0",
  waterNew: "1",
};
test("invoice creation snapshots rates and rent", async () => {
  const f = fixture("host", {
    "contract.findFirst": () => contract,
    "invoice.create": (args) => {
      const d = args.data as Record<string, unknown>;
      assert.equal(d.rent, contract.monthlyRent);
      assert.equal(d.tenantId, tid);
      return { ...d, ...invoice };
    },
  });
  const r = await request(f.app)
    .post("/api/invoices")
    .set("Authorization", auth(f.token))
    .send(bill);
  assert.equal(r.status, 201);
  assert.equal(r.body.data.total, "113.00");
  const invoiceCreate = f.calls.find(call => call.name === "invoice.create");
  assert.equal(((invoiceCreate?.args.data as Args).dueDate as Date).toISOString().slice(0, 10), "2026-03-05");
});
test("tenant can send a reason for their overdue invoice", async () => {
  const f = fixture("tenant", {
    "invoice.findFirst": () => ({ id: rid, roomId: rid, contractId: uid, tenantId: tid, period: "2026-10", status: "overdue", dueDate: new Date("2026-10-01T00:00:00.000Z"), room: { code: "101", property: { ownerId: uid } } }),
    "contract.findFirst": () => ({ id: uid }),
    "tenancy.findFirst": () => ({ id: tid }),
    "invoiceLatePaymentReason.findUnique": () => null,
    "invoiceLatePaymentReason.create": args => ({ id: rid, ...(args.data as Args) }),
    "tenant.findUniqueOrThrow": () => ({ fullName: "Tenant" }),
  });
  await request(f.app).post("/api/invoices/" + rid + "/late-payment-reason")
    .set("Authorization", auth(f.token)).send({ reason: "Tôi đang nằm viện và xin gia hạn đến cuối tháng." }).expect(201);
});
test("overdue job ends the stay after 30 days when no reason exists", async () => {
  const oldInvoice = { id: rid, roomId: rid, contractId: uid, tenantId: tid, period: "2026-09", status: "unpaid", dueDate: new Date("2026-10-01T00:00:00.000Z"), room: { code: "101", property: { ownerId: uid } }, tenant: { fullName: "Tenant", user: null } };
  const f = fixture("host", {
    "invoice.findMany": () => [{ id: rid, roomId: rid, contractId: uid, tenantId: tid }],
    "invoice.findUnique": () => oldInvoice,
    "invoiceLatePaymentReason.findUnique": () => null,
    "contract.findFirst": () => contract,
    "tenancy.findFirst": () => ({ id: tid }),
  });
  const result = await processOverdueInvoices(f.db as unknown as PrismaClient, new Date("2026-11-12T12:00:00.000Z"));
  assert.deepEqual(result, { overdueCount: 1, removedCount: 1 });
  assert.ok(f.calls.some(call => call.name === "tenancy.updateMany"));
});
test("overdue job pauses automatic removal while a reason awaits review", async () => {
  const oldInvoice = { id: rid, roomId: rid, contractId: uid, tenantId: tid, period: "2026-09", status: "overdue", dueDate: new Date("2026-10-01T00:00:00.000Z"), room: { code: "101", property: { ownerId: uid } }, tenant: { fullName: "Tenant", user: null } };
  const f = fixture("host", {
    "invoice.findMany": () => [{ id: rid, roomId: rid, contractId: uid, tenantId: tid }],
    "invoice.findUnique": () => oldInvoice,
    "invoiceLatePaymentReason.findUnique": () => ({ status: "pending" }),
  });
  const result = await processOverdueInvoices(f.db as unknown as PrismaClient, new Date("2026-11-12T12:00:00.000Z"));
  assert.deepEqual(result, { overdueCount: 0, removedCount: 0 });
  assert.ok(!f.calls.some(call => call.name === "contract.updateMany"));
});
test("overdue job pauses automatic removal while a cash payment report awaits review", async () => {
  const oldInvoice = { id: rid, roomId: rid, contractId: uid, tenantId: tid, period: "2026-09", status: "overdue", dueDate: new Date("2026-10-01T00:00:00.000Z"), room: { code: "101", property: { ownerId: uid } }, tenant: { fullName: "Tenant", user: null } };
  const f = fixture("host", {
    "invoice.findMany": () => [{ id: rid, roomId: rid, contractId: uid, tenantId: tid }],
    "invoice.findUnique": () => oldInvoice,
    "invoiceLatePaymentReason.findUnique": () => null,
    "payment.findFirst": () => ({ id: tid }),
  });
  const result = await processOverdueInvoices(f.db as unknown as PrismaClient, new Date("2026-11-12T12:00:00.000Z"));
  assert.deepEqual(result, { overdueCount: 0, removedCount: 0 });
  assert.ok(!f.calls.some(call => call.name === "contract.updateMany"));
});
test("duplicate invoice mapped to conflict", async () => {
  const f = fixture("host", {
    "contract.findFirst": () => contract,
    "invoice.create": () => {
      throw new Prisma.PrismaClientKnownRequestError("duplicate", {
        code: "P2002",
        clientVersion: "6.19.3",
      });
    },
  });
  assert.equal(
    (
      await request(f.app)
        .post("/api/invoices")
        .set("Authorization", auth(f.token))
        .send(bill)
    ).status,
    409,
  );
});
test("out of contract period rejected", async () => {
  const f = fixture("host", { "contract.findFirst": () => contract });
  assert.equal(
    (
      await request(f.app)
        .post("/api/invoices")
        .set("Authorization", auth(f.token))
        .send({ ...bill, period: "2025-12" })
    ).status,
    409,
  );
});
test("host records confirmed payment with idempotency key; paidAt is server time", async () => {
  const f = fixture("host", {
    "invoice.findFirst": () => invoice,
    "payment.findUnique": () => null,
    "payment.create": (args) => ({ id: uid, ...(args.data as Record<string, unknown>) }),
    "invoice.updateMany": () => ({ count: 1 }),
  });
  assert.equal(
    (
      await request(f.app)
        .post("/api/invoices/" + uid + "/pay")
        .set("Authorization", auth(f.token))
        .send({ method: "cash", idempotencyKey: "payment-key-0001" })
    ).status,
    200,
  );
  const payment = f.calls.find((c) => c.name === "payment.create")!;
  assert.equal((payment.args.data as Record<string, unknown>).recordedById, uid);
  assert.equal((payment.args.data as Record<string, unknown>).status, "confirmed");
  const call = f.calls.find((c) => c.name === "invoice.updateMany")!;
  assert.ok((call.args.data as Record<string, unknown>).paidAt instanceof Date);
});
test("tenant cash payment report stays pending until the host confirms it", async () => {
  const f = fixture("tenant", {
    "invoice.findFirst": () => ({ ...invoice, id: rid, roomId: rid, tenantId: tid, status: "overdue" }),
    "payment.findFirst": () => null,
    "payment.create": args => ({ id: tid, ...(args.data as Args) }),
    "room.findUnique": () => ({ property: { ownerId: uid } }),
  });
  const response = await request(f.app)
    .post(`/api/invoices/${rid}/payment-report`)
    .set("Authorization", auth(f.token))
    .send({ idempotencyKey: "tenant-cash-report-01", note: "Đã giao tiền chiều nay." })
    .expect(201);
  assert.equal(response.body.data.method, "cash");
  assert.equal(response.body.data.status, "pending");
  assert.ok(!f.calls.some(call => call.name === "invoice.updateMany"));
  assert.ok(f.calls.some(call => call.name === "notification.upsert"));
});
test("tenant cannot create a second pending cash report for the same invoice", async () => {
  const f = fixture("tenant", {
    "invoice.findFirst": () => ({ ...invoice, id: rid, roomId: rid, tenantId: tid, status: "unpaid" }),
    "payment.findFirst": () => ({ id: uid, status: "pending" }),
  });
  await request(f.app)
    .post(`/api/invoices/${rid}/payment-report`)
    .set("Authorization", auth(f.token))
    .send({ idempotencyKey: "tenant-cash-report-02" })
    .expect(409);
  assert.ok(!f.calls.some(call => call.name === "payment.create"));
});
test("tenant cannot report payment for another tenant's invoice", async () => {
  const f = fixture("tenant", { "invoice.findFirst": () => null });
  await request(f.app)
    .post(`/api/invoices/${rid}/payment-report`)
    .set("Authorization", auth(f.token))
    .send({ idempotencyKey: "tenant-cash-report-foreign" })
    .expect(404);
  assert.ok(!f.calls.some(call => call.name === "payment.create"));
});
test("retrying the same cash report returns the original pending report", async () => {
  const prior = { id: tid, invoiceId: rid, recordedById: uid, idempotencyKey: "tenant-cash-report-retry", status: "pending", method: "cash" };
  const f = fixture("tenant", {
    "invoice.findFirst": () => ({ ...invoice, id: rid, roomId: rid, tenantId: tid, status: "unpaid" }),
    "payment.findUnique": () => prior,
  });
  const response = await request(f.app)
    .post(`/api/invoices/${rid}/payment-report`)
    .set("Authorization", auth(f.token))
    .send({ idempotencyKey: prior.idempotencyKey })
    .expect(201);
  assert.equal(response.body.data.id, prior.id);
  assert.ok(!f.calls.some(call => call.name === "payment.create"));
});
test("host confirmation accepts the tenant report and marks the invoice paid", async () => {
  const report = { id: rid, status: "pending", amount: new Prisma.Decimal(100), note: "Đã giao tiền.", invoice: { id: uid, roomId: tid, period: "2026-10", status: "overdue" }, recordedBy: { id: tid, fullName: "Tenant" } };
  const f = fixture("host", {
    "payment.findFirst": () => report,
    "payment.update": args => ({ ...report, ...(args.data as Args) }),
    "invoice.updateMany": () => ({ count: 1 }),
  });
  const response = await request(f.app)
    .patch(`/api/payments/${rid}/review`)
    .set("Authorization", auth(f.token))
    .send({ status: "confirmed" })
    .expect(200);
  assert.equal(response.body.data.status, "confirmed");
  const invoiceUpdate = f.calls.find(call => call.name === "invoice.updateMany");
  assert.equal((invoiceUpdate?.args.data as Args).status, "paid");
  assert.ok((invoiceUpdate?.args.data as Args).paidAt instanceof Date);
  const paymentUpdate = f.calls.find(call => call.name === "payment.update");
  assert.equal((paymentUpdate?.args.data as Args).status, "confirmed");
  assert.ok((paymentUpdate?.args.data as Args).confirmedAt instanceof Date);
});
test("host rejection preserves the unpaid invoice for follow-up", async () => {
  const report = { id: rid, status: "pending", amount: new Prisma.Decimal(100), note: "Đã giao tiền.", invoice: { id: uid, roomId: tid, period: "2026-10", status: "unpaid" }, recordedBy: { id: tid, fullName: "Tenant" } };
  const f = fixture("host", {
    "payment.findFirst": () => report,
    "payment.update": args => ({ ...report, ...(args.data as Args) }),
  });
  const response = await request(f.app)
    .patch(`/api/payments/${rid}/review`)
    .set("Authorization", auth(f.token))
    .send({ status: "rejected", decisionNote: "Chưa đối chiếu được." })
    .expect(200);
  assert.equal(response.body.data.status, "rejected");
  assert.ok(!f.calls.some(call => call.name === "invoice.updateMany"));
  assert.ok(f.calls.some(call => call.name === "auditLog.create"));
});
test("host cannot review another landlord's cash report", async () => {
  const f = fixture("host", { "payment.findFirst": () => null });
  await request(f.app)
    .patch(`/api/payments/${rid}/review`)
    .set("Authorization", auth(f.token))
    .send({ status: "confirmed" })
    .expect(404);
  assert.ok(!f.calls.some(call => call.name === "payment.update"));
});
test("repair requires current tenant contract", async () => {
  const f = fixture("tenant");
  assert.equal(
    (
      await request(f.app)
        .post("/api/repairs")
        .set("Authorization", auth(f.token))
        .send({ roomId: rid, description: "Broken tap" })
    ).status,
    404,
  );
});
test("favorites removal always scoped", async () => {
  const f = fixture("tenant");
  assert.equal(
    (
      await request(f.app)
        .delete("/api/favorites/" + rid)
        .set("Authorization", auth(f.token))
    ).status,
    204,
  );
  assert.deepEqual(
    f.calls.find((c) => c.name === "favorite.deleteMany")!.args.where,
    { roomId: rid, userId: uid },
  );
});
test("CORS rejects unknown browser origin", async () => {
  const f = fixture();
  assert.equal(
    (
      await request(f.app)
        .get("/api/health")
        .set("Origin", "https://evil.example")
    ).status,
    403,
  );
});
test("server error hides exception detail", async () => {
  const f = fixture("host", {
    "property.findMany": () => {
      throw Error("secret database password");
    },
  });
  const r = await request(f.app)
    .get("/api/properties")
    .set("Authorization", auth(f.token));
  assert.equal(r.status, 500);
  assert.ok(!r.text.includes("secret"));
});
test("decimal arithmetic and validation", () => {
  assert.equal(invoiceTotal(invoice), "113.00");
  assert.equal(validators.money.safeParse("-1").success, false);
  assert.equal(validators.date.safeParse("2026-02-30").success, false);
  assert.equal(
    validators.invoiceBody.safeParse({ ...bill, electricityOld: "3" }).success,
    false,
  );
});
test("password change revokes all sessions and rejects old credential sessions", async () => {
  let passwordHash = await bcrypt.hash("strong-password-123", 4);
  const user = () => ({ id: uid, role: "tenant", tenantId: tid, passwordHash });
  const f = fixture("tenant", {
    "user.findUnique": user,
    "user.findMany": () => [user()],
    "user.findUniqueOrThrow": user,
    "user.updateMany": (args) => {
      passwordHash = (args.data as Record<string, string>).passwordHash;
      return { count: 1 };
    },
  });
  const login = await request(f.app)
    .post("/api/auth/login")
    .send({ username: "alice", password: "strong-password-123" });
  const token = login.body.data.token;
  assert.equal(
    (
      await request(f.app)
        .post("/api/auth/change-password")
        .set("Authorization", auth(token))
        .send({
          currentPassword: "strong-password-123",
          newPassword: "new-password-456",
        })
    ).status,
    204,
  );
  assert.ok(await bcrypt.compare("new-password-456", passwordHash));
  assert.equal(
    (await request(f.app).get("/api/auth/me").set("Authorization", auth(token)))
      .status,
    401,
  );
});
test("profile update synchronizes linked tenant", async () => {
  const f = fixture("tenant", {
    "user.update": (args) => ({
      id: uid,
      tenantId: tid,
      ...(args.data as object),
    }),
  });
  assert.equal(
    (
      await request(f.app)
        .patch("/api/auth/me")
        .set("Authorization", auth(f.token))
        .send({ fullName: "New name" })
    ).status,
    200,
  );
  assert.ok(f.calls.some((c) => c.name === "tenant.update"));
});
test("reserved room cannot be allocated to unrelated previous tenant", async () => {
  const f = fixture("host", {
    "room.findFirst": () => ({ ...room, status: "reserved" }),
    "tenant.findFirst": () => ({ id: tid }),
  });
  assert.equal(
    (
      await request(f.app)
        .post("/api/contracts")
        .set("Authorization", auth(f.token))
        .send({
          roomId: rid,
          tenantId: tid,
          startDate: "2026-01-01",
          monthlyRent: "100",
          deposit: "100",
        })
    ).status,
    409,
  );
});
test("paid invoice cannot be reopened", async () => {
  const f = fixture("host", {
    "invoice.updateMany": (args) => {
      assert.deepEqual((args.where as Record<string, unknown>).status, {
        not: "paid",
      });
      return { count: 0 };
    },
  });
  assert.equal(
    (
      await request(f.app)
        .patch("/api/invoices/" + uid + "/status")
        .set("Authorization", auth(f.token))
        .send({ status: "unpaid" })
    ).status,
    409,
  );
});
test("valid repair creation and completion permissions", async () => {
  const f = fixture("tenant", {
    "contract.findFirst": () => contract,
    "repairRequest.create": (args) => args.data,
  });
  assert.equal(
    (
      await request(f.app)
        .post("/api/repairs")
        .set("Authorization", auth(f.token))
        .send({ roomId: rid, description: "Leaking tap" })
    ).status,
    201,
  );
  assert.equal(
    (
      await request(f.app)
        .patch("/api/repairs/" + uid + "/status")
        .set("Authorization", auth(f.token))
        .send({ status: "completed" })
    ).status,
    403,
  );
});

 test('admin endpoints reject non-admin actors', async()=>{
 for (const role of ['host','tenant','viewer']) {
 const f=fixture(role);
 await request(f.app).get('/api/admin/users').set('Authorization',auth(f.token)).expect(403);
 await request(f.app).patch('/api/admin/rooms/'+rid).set('Authorization',auth(f.token)).send({listed:false}).expect(403);
 }
 });
 test('admin user list excludes credentials and supports pagination',async()=>{
 const f=fixture('admin');
 await request(f.app).get('/api/admin/users?limit=10&page=2').set('Authorization',auth(f.token)).expect(200);
 const args=f.calls.find(c=>c.name==='user.findMany')!.args;
 assert.equal(args.skip,10);
 assert.equal((args.select as Record<string,unknown>).passwordHash,undefined);
 });
 test('admin cannot lock self or another administrator',async()=>{
 const f=fixture('admin');
 await request(f.app).patch('/api/admin/users/'+uid).set('Authorization',auth(f.token)).send({disabled:true}).expect(409);
 await request(f.app).patch('/api/admin/users/'+tid).set('Authorization',auth(f.token)).send({disabled:true}).expect(409);
 });
 test('disabled accounts cannot use an existing session',async()=>{
 const f=fixture('tenant',{'user.findUnique':()=>({id:uid,role:'tenant',disabled:true})});
 await request(f.app).get('/api/auth/me').set('Authorization',auth(f.token)).expect(401);
 });
 test('admin cannot publish occupied rooms',async()=>{
 const f=fixture('admin',{'room.findUnique':()=>({...room,status:'occupied'})});
 await request(f.app).patch('/api/admin/rooms/'+rid).set('Authorization',auth(f.token)).send({listed:true}).expect(409);
 assert.equal(f.calls.some(c=>c.name==='room.update'),false);
 });
 test('admin may hide a room and lock a non-admin account',async()=>{
 const f=fixture('admin',{'room.findUnique':()=>room,'room.update':()=>({...room,listed:false}),'user.findUnique':args=>(args.where as {id:string}).id===uid?{id:uid,role:'admin'}:{id:tid,role:'tenant'},'user.update':()=>({id:tid,disabled:true})});
 await request(f.app).patch('/api/admin/rooms/'+rid).set('Authorization',auth(f.token)).send({listed:false}).expect(200);
 await request(f.app).patch('/api/admin/users/'+tid).set('Authorization',auth(f.token)).send({disabled:true}).expect(200);
 });
