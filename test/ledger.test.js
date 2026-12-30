import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import request from "supertest";
import { build } from "../src/app.js";
import { config } from "../src/config.js";
import { split, simplify } from "../src/algorithms.js";
import { errorResponse } from "../src/http.js";
test("largest remainders preserve every unit and ignore input order", () => {
  const people = ["c", "a", "b"].map((userId) => ({ userId }));
  const run = (method, participants, amount = 100) =>
    split({ amount, method, participants });
  assert.deepEqual(
    run("equal", people).map((p) => p.amount),
    [34, 33, 33],
  );
  assert.deepEqual(run("equal", people), run("equal", [...people].reverse()));
  const weighted = people.map((p, i) => ({
    ...p,
    value: [3334, 3333, 3333][i],
  }));
  assert.deepEqual(
    run("percent", weighted).map((p) => p.amount),
    [33, 33, 34],
  );
  for (const amount of [1, 2, 101, 2147483647])
    assert.equal(
      run("percent", weighted, amount).reduce((s, p) => s + p.amount, 0),
      amount,
    );
  assert.equal(run("exact", weighted, 10000)[0].amount, 3333);
  assert.throws(() => run("equal", weighted));
  assert.throws(() => run("percent", people));
  assert.throws(() => run("exact", weighted));
  assert.throws(() => run("equal", [people[0], people[0]]));
});
test("suggested transfers clear net debts including ties", () => {
  const rows = [-20, -20, 15, 25].map((net, i) => ({ net, userId: String(i) }));
  const payments = simplify(rows);
  for (const { fromId, toId, amount } of payments) {
    rows[fromId].net += amount;
    rows[toId].net -= amount;
  }
  assert.ok(rows.every((b) => b.net === 0));
  assert.deepEqual(simplify(rows), []);
  assert.throws(() => config({}));
  assert.deepEqual(errorResponse(Error("private")), [
    503,
    "Service unavailable",
  ]);
});
test("expense sharing HTTP and database", { timeout: 60000 }, async (t) => {
  const schema = "ledger_test_" + randomUUID().replaceAll("-", "");
  const url = new URL(process.env.DATABASE_URL);
  url.searchParams.set("schema", schema);
  const env = { ...process.env, DATABASE_URL: url.href, LOG_LEVEL: "silent" };
  execFileSync(
    process.execPath,
    ["node_modules/prisma/build/index.js", "migrate", "deploy"],
    { env, stdio: "pipe" },
  );
  const { app, db } = await build(config(env));
  t.after(async () => {
    try {
      await db.$executeRawUnsafe('DROP SCHEMA "' + schema + '" CASCADE');
    } finally {
      await app.close();
    }
  });
  await app.init();
  const api = request(app.getHttpServer());
  const send = (user, verb, path) =>
    api[verb](path).auth(user.token, { type: "bearer" });
  const account = async (email) => {
    const data = { email, password: randomUUID() };
    await api.post("/auth/register").send(data).expect(201);
    return {
      email,
      ...(await api.post("/auth/login").send(data).expect(201)).body,
    };
  };
  await api.get("/health").expect(200, { status: "ok" });
  assert.ok(
    (await api.get("/api-json").expect(200)).body.paths["/groups/{id}/expenses"]
      .post.requestBody,
  );
  await api.get("/groups").expect(401);
  await api
    .post("/auth/login")
    .send({ email: "none@example.com", password: randomUUID() })
    .expect(401);
  const a = await account("alice@example.com"),
    b = await account("bob@example.com"),
    c = await account("cara@example.com");
  await api
    .post("/auth/login")
    .send({ email: a.email, password: randomUUID() })
    .expect(401);
  const group = (
    await send(a, "post", "/groups").send({ name: "Trip" }).expect(201)
  ).body;
  const path = "/groups/" + group.id;
  const get = (part, user = a) => send(user, "get", path + "/" + part);
  const post = (part, body, user = a) =>
    send(user, "post", path + "/" + part).send(body);
  const balances = async () => (await get("balances").expect(200)).body;
  await t.test("owner controls membership and private groups", async () => {
    await get("balances", c).expect(403);
    await post("members", { email: "nobody@example.com" }).expect(404);
    await post("members", { email: b.email }).expect(201);
    await post("members", { email: b.email }).expect(409);
    await post("members", { email: c.email }, b).expect(403);
    assert.equal((await get("members", b)).body.length, 2);
    assert.equal(
      (await send(b, "get", "/groups?limit=1")).body[0].id,
      group.id,
    );
  });
  const participants = [a, b, c].map((u) => ({ userId: u.id }));
  const data = {
    description: "Dinner",
    requestId: randomUUID(),
    amount: 300,
    method: "equal",
    participants,
  };
  await t.test("concurrent retry creates one expense", async () => {
    await post("expenses", data).expect(400);
    await post("members", { email: c.email }).expect(201);
    const results = await Promise.all([
      post("expenses", data),
      post("expenses", { ...data, participants: [...participants].reverse() }),
    ]);
    assert.equal(results[0].status, 201);
    assert.deepEqual(results[0].body, results[1].body);
    await post("expenses", { ...data, amount: 301 }).expect(409);
    await post("expenses", { ...data, amount: -1 }).expect(400);
    assert.equal((await get("expenses")).body.length, 1);
    const report = await balances();
    assert.equal(report.balances.find((x) => x.userId === a.id).net, 200);
    assert.equal(report.suggestions.length, 2);
  });
  await t.test("concurrent settlement cannot overpay", async () => {
    const first = { requestId: randomUUID(), fromId: b.id, amount: 100 };
    await post("settlements", { ...first, fromId: a.id }).expect(400);
    const other = { ...first, requestId: randomUUID() };
    const results = await Promise.all(
      [first, other].map((body) => post("settlements", body)),
    );
    assert.deepEqual(results.map((r) => r.status).sort(), [201, 409]);
    const winner = results[0].status === 201 ? first : other;
    await post("settlements", winner).expect(201);
    await post("settlements", { ...winner, amount: 99 }).expect(409);
    assert.equal((await get("settlements")).body.length, 1);
    await post("settlements", {
      ...first,
      fromId: c.id,
      requestId: randomUUID(),
    }).expect(201);
    assert.deepEqual((await balances()).suggestions, []);
  });
  await t.test(
    "mixed splits cancel intermediate debt and support partial receipts",
    async () => {
      // Bob owes Alice 101. Cara owes Bob 101. Only Cara needs to pay Alice.
      const exact = {
        ...data,
        method: "exact",
        amount: 101,
        requestId: randomUUID(),
        participants: [{ userId: b.id, value: 101 }],
      };
      await post("expenses", exact).expect(201);
      await post(
        "expenses",
        {
          ...exact,
          method: "percent",
          amount: 202,
          requestId: randomUUID(),
          participants: [
            { userId: b.id, value: 5000 },
            { userId: c.id, value: 5000 },
          ],
        },
        b,
      ).expect(201);
      assert.deepEqual((await balances()).suggestions, [
        { fromId: c.id, toId: a.id, amount: 101 },
      ]);
      await post("settlements", {
        requestId: randomUUID(),
        fromId: c.id,
        amount: 41,
      }).expect(201);
      assert.equal((await balances()).suggestions[0].amount, 60);
    },
  );
  await send(a, "delete", "/auth/session").expect(200);
  await get("members").expect(401);
});
