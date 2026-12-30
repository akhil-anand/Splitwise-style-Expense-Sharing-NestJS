import { ForbiddenException, NotFoundException } from "@nestjs/common";
const paging = ({ limit, offset }) => ({ take: limit, skip: offset });
export const shares = { orderBy: { userId: "asc" } };
export class GroupRepository {
  constructor(db) {
    this.db = db;
  }
  create(ownerId, data) {
    return this.db.group.create({
      data: { ...data, ownerId, members: { create: { userId: ownerId } } },
    });
  }
  list(userId, page) {
    return this.db.group.findMany({
      where: { members: { some: { userId } } },
      orderBy: { id: "asc" },
      ...paging(page),
    });
  }
  async access(groupId, userId, db = this.db) {
    const membership = await db.member.findUnique({
      where: { groupId_userId: { groupId, userId } },
      include: { group: true },
    });
    if (!membership) throw new ForbiddenException();
    return membership.group;
  }
  write(groupId, userId, operation) {
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Group" WHERE id=${groupId}::uuid FOR UPDATE`;
      const group = await this.access(groupId, userId, tx);
      return operation(tx, group);
    });
  }
  add(groupId, actor, email) {
    return this.write(groupId, actor, async (tx, group) => {
      if (group.ownerId !== actor) throw new ForbiddenException();
      const user = await tx.user.findUnique({
        where: { email },
        select: { id: true },
      });
      if (!user) throw new NotFoundException("Register this user first");
      return tx.member.create({ data: { groupId, userId: user.id } });
    });
  }
  async members(groupId, userId) {
    await this.access(groupId, userId);
    return this.db.user.findMany({
      where: { memberships: { some: { groupId } } },
      select: { id: true, email: true },
      orderBy: { id: "asc" },
    });
  }
  async history(groupId, userId, type, page) {
    await this.access(groupId, userId);
    return this.db[type].findMany({
      where: { groupId },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      ...paging(page),
      ...(type === "expense" && { include: { shares } }),
    });
  }
  async balances(groupId, db = this.db) {
    const rows = await db.$queryRaw`WITH entries AS (
 SELECT "payerId" AS uid,amount AS delta FROM "Expense" WHERE "groupId"=${groupId}::uuid
 UNION ALL SELECT s."userId",-s.amount FROM "Share" s JOIN "Expense" e ON e.id=s."expenseId" WHERE e."groupId"=${groupId}::uuid
 UNION ALL SELECT "fromId",amount FROM "Settlement" WHERE "groupId"=${groupId}::uuid
 UNION ALL SELECT "toId",-amount FROM "Settlement" WHERE "groupId"=${groupId}::uuid
)
SELECT m."userId",COALESCE(sum(delta),0) AS net FROM "Member" m LEFT JOIN entries ON uid=m."userId"
WHERE m."groupId"=${groupId}::uuid GROUP BY m."userId" ORDER BY m."userId"`;
    return rows.map(({ userId, net }) => {
      if (!Number.isSafeInteger(Number(net)))
        throw new RangeError("Balance outside supported range");
      return { userId, net: Number(net) };
    });
  }
}
