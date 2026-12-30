import { randomBytes, createHash, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { UnauthorizedException } from "@nestjs/common";
const derive = promisify(scrypt);
export const digest = (value) =>
  createHash("sha256").update(value).digest("hex");
async function key(password, salt) {
  return derive(password, salt, 64, { N: 131072, maxmem: 160 * 1024 * 1024 });
}
export async function encode(password) {
  const salt = randomBytes(16).toString("hex");
  return salt + "." + (await key(password, salt)).toString("hex");
}
export class AuthService {
  constructor(db) {
    this.db = db;
  }
  async register({ email, password }) {
    return this.db.user.create({
      data: { email, password: await encode(password) },
      select: { id: true, email: true },
    });
  }
  async login({ email, password }) {
    const user = await this.db.user.findUnique({ where: { email } });
    const [salt, hash] = user?.password.split(".") ?? ["missing"];
    const candidate = await key(password, salt);
    if (!user || !timingSafeEqual(candidate, Buffer.from(hash, "hex")))
      throw new UnauthorizedException();
    const token = randomBytes(32).toString("hex");
    const expires = new Date(Date.now() + 86400000);
    await this.db.session.deleteMany({
      where: { expires: { lte: new Date() } },
    });
    await this.db.session.create({
      data: { userId: user.id, digest: digest(token), expires },
    });
    return { token, expires, id: user.id };
  }
  async verify(token) {
    if (!token) throw new UnauthorizedException();
    const session = await this.db.session.findUnique({
      where: { digest: digest(token) },
    });
    if (!session || session.expires <= new Date())
      throw new UnauthorizedException();
    return session;
  }
  async logout({ digest }) {
    const result = await this.db.session.deleteMany({ where: { digest } });

    return result;
  }
}
