import { Controller, Get, Post, Delete, Req } from "@nestjs/common";
import {
  ApiBearerAuth,
  ApiParam,
  ApiQuery,
  ApiBody,
  ApiOperation,
} from "@nestjs/swagger";
import { z } from "zod";
import * as schema from "./schemas.js";
export function controller(auth, service) {
  const repo = service.repo;
  class ExpenseController {
    async health() {
      await repo.db.$queryRaw`SELECT 1`;
      return { status: "ok" };
    }
    register(body) {
      return auth.register(body);
    }
    login(body) {
      return auth.login(body);
    }
    logout(_, session) {
      return auth.logout(session);
    }
    groups(query, { userId }) {
      return repo.list(userId, query);
    }
    createGroup(body, { userId }) {
      return repo.create(userId, body);
    }
    addMember({ email }, { userId }, id) {
      return repo.add(id, userId, email);
    }
    members(_, { userId }, id) {
      return repo.members(id, userId);
    }
    expense(body, { userId }, id) {
      return service.expense(id, userId, body);
    }
    expenses(query, { userId }, id) {
      return repo.history(id, userId, "expense", query);
    }
    balances(_, { userId }, id) {
      return service.report(id, userId);
    }
    receive(body, { userId }, id) {
      return service.settle(id, userId, body);
    }
    settlements(query, { userId }, id) {
      return repo.history(id, userId, "settlement", query);
    }
  }
  Controller()(ExpenseController);
  // Use native JavaScript decorators as functions so Node can run ESM directly.
  function route(method, path, name, validator, secure = true) {
    const proto = ExpenseController.prototype;
    const descriptor = Object.getOwnPropertyDescriptor(proto, name);
    const handler = descriptor.value;
    descriptor.value = async function (req) {
      const session = secure
        ? await auth.verify(
            req.headers.authorization?.match(/^Bearer ([a-f0-9]{64})$/i)?.[1],
          )
        : undefined;
      const id = path.includes(":id")
        ? schema.uuid.parse(req.params.id)
        : undefined;
      const data = validator?.parse(method === Get ? req.query : req.body);
      const result = await handler.call(this, data, session, id);
      if (method !== Get) {
        req.res.set("Cache-Control", "no-store");
        req.log.info(
          {
            actor: session?.userId,
            groupId: id,
            action: name,
            recordId: result.id,
          },
          "Operation completed",
        );
      }
      return result;
    };
    Object.defineProperty(descriptor.value, "name", { value: name });
    Object.defineProperty(proto, name, descriptor);
    Req()(proto, name, 0);
    const apply = (d) => d(proto, name, descriptor);
    apply(method(path));
    apply(
      ApiOperation({
        summary:
          name === "receive"
            ? "Confirm money you received from a debtor"
            : name,
      }),
    );
    if (secure) apply(ApiBearerAuth());
    if (path.includes(":id"))
      apply(ApiParam({ name: "id", type: String, format: "uuid" }));
    if (validator) {
      if (method === Get) {
        for (const key of ["offset", "limit"])
          apply(ApiQuery({ name: key, type: Number, required: false }));
      } else
        apply(ApiBody({ schema: z.toJSONSchema(validator, { io: "input" }) }));
    }
  }
  route(Get, "health", "health", null, false);
  route(Post, "auth/register", "register", schema.credentials, false);
  route(Post, "auth/login", "login", schema.credentials, false);
  route(Delete, "auth/session", "logout");
  route(Get, "groups", "groups", schema.page);
  route(Post, "groups", "createGroup", schema.group);
  route(Get, "groups/:id/members", "members");
  route(Post, "groups/:id/members", "addMember", schema.member);
  route(Post, "groups/:id/expenses", "expense", schema.expense);
  route(Get, "groups/:id/expenses", "expenses", schema.page);
  route(Get, "groups/:id/balances", "balances");
  route(Post, "groups/:id/settlements", "receive", schema.settlement);
  route(Get, "groups/:id/settlements", "settlements", schema.page);
  return ExpenseController;
}
