import { z } from "zod";
export const uuid = z.uuid().toLowerCase();
const email = z.email().max(254).toLowerCase();
const amount = z.number().int().min(1).max(2147483647);
const label = (max) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((v) => !v.includes("\0"));
export const credentials = z.strictObject({
  email,
  password: z.string().min(12).max(128),
});
export const group = z.strictObject({
  name: label(100),
  currency: z.enum(["INR", "USD", "EUR", "GBP", "CAD", "AUD"]).default("INR"),
});
export const member = z.strictObject({ email });
export const expense = z.strictObject({
  requestId: uuid,
  description: label(200),
  amount,
  method: z.enum(["equal", "exact", "percent"]),
  participants: z
    .array(z.strictObject({ userId: uuid, value: amount.optional() }))
    .min(1)
    .max(100),
});
export const settlement = z.strictObject({
  requestId: uuid,
  fromId: uuid,
  amount,
});
export const page = z.strictObject({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).max(1000000).default(0),
});
