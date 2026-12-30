import { BadRequestException, ConflictException } from "@nestjs/common";
import { split, simplify } from "./algorithms.js";
import { shares } from "./repository.js";
function replay(row, valid) {
  if (!valid) throw new ConflictException("Request ID already used");
  return row;
}
export class LedgerService {
  constructor(repo) {
    this.repo = repo;
  }
  async report(groupId, userId) {
    const { currency } = await this.repo.access(groupId, userId);
    const balances = await this.repo.balances(groupId);
    return { currency, balances, suggestions: simplify(balances) };
  }
  expense(groupId, payerId, input) {
    return this.repo.write(groupId, payerId, async (tx) => {
      const allocation = split(input);
      const { participants, ...fields } = input;
      const existing = await tx.expense.findUnique({
        where: { groupId_requestId: { groupId, requestId: input.requestId } },
        include: { shares },
      });
      if (existing)
        return replay(
          existing,
          existing.payerId === payerId &&
            Object.entries(fields).every(([k, v]) => existing[k] === v) &&
            existing.shares.length === allocation.length &&
            allocation.every(
              ({ userId, value }, i) =>
                existing.shares[i].userId === userId &&
                existing.shares[i].value === value,
            ),
        );
      const count = await tx.member.count({
        where: { groupId, userId: { in: participants.map((p) => p.userId) } },
      });
      if (count !== participants.length)
        throw new BadRequestException("All participants must be members");
      return tx.expense.create({
        data: { ...fields, groupId, payerId, shares: { create: allocation } },
        include: { shares },
      });
    });
  }
  settle(groupId, toId, { requestId, fromId, amount }) {
    return this.repo.write(groupId, toId, async (tx) => {
      const existing = await tx.settlement.findUnique({
        where: { groupId_requestId: { groupId, requestId } },
      });
      if (existing)
        return replay(
          existing,
          existing.fromId === fromId &&
            existing.toId === toId &&
            existing.amount === amount,
        );
      const balances = await this.repo.balances(groupId, tx);
      const net = new Map(balances.map((b) => [b.userId, b.net]));
      if (fromId === toId || !net.has(fromId))
        throw new BadRequestException("Choose another group member");
      if (net.get(toId) < amount || net.get(fromId) > -amount)
        throw new ConflictException("Payment exceeds the outstanding balance");
      return tx.settlement.create({
        data: { groupId, requestId, fromId, toId, amount },
      });
    });
  }
}
