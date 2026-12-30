import { BadRequestException } from "@nestjs/common";
// Use UUID order for deterministic ties, including when a retry reorders participants.
export function split({ amount, method, participants }) {
  const people = [...participants].sort((a, b) =>
    a.userId.localeCompare(b.userId),
  );
  if (new Set(people.map((p) => p.userId)).size !== people.length)
    throw new BadRequestException("Duplicate participant");
  const equal = method === "equal";
  if (people.some((p) => equal !== (p.value === undefined)))
    throw new BadRequestException(
      "Provide values only for exact and percent splits",
    );
  const denominator = equal
    ? people.length
    : method === "exact"
      ? amount
      : 10000;
  const weights = people.map((p) => p.value ?? 1);
  if (weights.reduce((a, b) => a + b, 0) !== denominator)
    throw new BadRequestException(
      "Shares must total the amount or 10000 basis points",
    );
  if (method === "exact") return people.map((p) => ({ ...p, amount: p.value }));
  // Products are bounded by INT_MAX * 10000, below the safe integer limit.
  const rows = people.map(({ userId, value }, i) => ({
    userId,
    value: value ?? null,
    amount: Math.floor((amount * weights[i]) / denominator),
  }));
  const leftover = amount - rows.reduce((sum, p) => sum + p.amount, 0);
  const ranks = weights
    .map((weight, i) => ({ i, remainder: (amount * weight) % denominator }))
    .sort((a, b) => b.remainder - a.remainder);
  for (const { i } of ranks.slice(0, leftover)) rows[i].amount++;
  return rows;
}
export function simplify(balances) {
  const side = (sign) =>
    balances
      .filter((b) => sign * b.net > 0)
      .map((b) => ({ id: b.userId, left: Math.abs(b.net) }))
      .sort((a, b) => b.left - a.left || a.id.localeCompare(b.id));
  const debtors = side(-1),
    creditors = side(1),
    payments = [];
  let i = 0,
    j = 0;
  while (i < debtors.length && j < creditors.length) {
    const from = debtors[i],
      to = creditors[j];
    const amount = Math.min(from.left, to.left, 2147483647);
    payments.push({ fromId: from.id, toId: to.id, amount });
    from.left -= amount;
    to.left -= amount;
    if (!from.left) i++;
    if (!to.left) j++;
  }
  return payments;
}
