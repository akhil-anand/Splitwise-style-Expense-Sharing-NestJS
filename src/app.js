import "reflect-metadata";
import { Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { SwaggerModule, DocumentBuilder } from "@nestjs/swagger";
import { PrismaClient } from "@prisma/client";
import pino from "pino";
import { controller } from "./controller.js";
import { LedgerService } from "./service.js";
import { GroupRepository } from "./repository.js";
import { AuthService } from "./auth.js";
import { middleware } from "./http.js";
export async function build(options) {
  const db = new PrismaClient({ datasourceUrl: options.DATABASE_URL });
  const log = pino({ level: options.LOG_LEVEL });
  const service = new LedgerService(new GroupRepository(db));
  const auth = new AuthService(db);
  class ExpenseModule {
    async onModuleDestroy() {
      await db.$disconnect();
      log.info("Database disconnected");
    }
  }
  Module({ controllers: [controller(auth, service)] })(ExpenseModule);
  const app = await NestFactory.create(ExpenseModule, {
    logger: false,
    abortOnError: false,
  });
  middleware(app, options, log);
  const spec = new DocumentBuilder()
    .setTitle("Expense Sharing")
    .setVersion("1")
    .setDescription(
      "Log in and authorize with the returned token. Amounts are integer minor units. Equal splits omit value, exact splits use minor units, percent splits use basis points (10000 total). The signed-in member is the expense payer or settlement recipient.",
    )
    .addBearerAuth()
    .build();
  SwaggerModule.setup("api", app, SwaggerModule.createDocument(app, spec));
  await db.$connect();
  log.info("Database connected");
  return { app, db, log };
}
