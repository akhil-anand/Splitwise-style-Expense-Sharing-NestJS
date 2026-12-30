import { PrismaClient } from "@prisma/client";
import { encode } from "../src/auth.js";
const db = new PrismaClient();
try {
  const secret = process.env.DEMO_PASSWORD;
  if (!secret || secret.length < 12)
    throw Error("Set DEMO_PASSWORD in .env for local seeding");
  const users = [];
  for (const name of ["alice", "bob", "cara"]) {
    users.push({
      email: name + "@example.test",
      password: await encode(secret),
    });
  }
  await db.$transaction(async (tx) => {
    // Never attach unrelated accounts to the sample group.
    if (
      await tx.user.count({
        where: { email: { in: users.map((u) => u.email) } },
      })
    )
      return;
    const members = [];
    for (const data of users)
      members.push({ userId: (await tx.user.create({ data })).id });
    await tx.group.create({
      data: {
        ownerId: members[0].userId,
        name: "Weekend trip",
        currency: "INR",
        members: { create: members },
      },
    });
  });
} finally {
  await db.$disconnect();
}
