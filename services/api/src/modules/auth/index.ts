import crypto from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { StaffLoginSchema } from '@rms/shared';
import type { StaffRole } from '@rms/shared';
import { hashPin } from '../../adapters/db/memory.js';
import type { AppContext } from '../../context.js';
import { logAudit, sendError } from '../../context.js';

export interface TokenClaims {
  sub: string;
  role: 'GUEST' | StaffRole;
  name?: string;
  tableId?: string;
  tableCode?: string;
  sessionId?: string;
  exp: number;
}

export function signToken(claims: Omit<TokenClaims, 'exp'>, secret: string, ttlSec = 43200): string {
  const payload: TokenClaims = { ...claims, exp: Math.floor(Date.now() / 1000) + ttlSec };
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyToken(token: string, secret: string): TokenClaims | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expected = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as TokenClaims;
    if (!parsed.exp || parsed.exp < Math.floor(Date.now() / 1000)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function extractClaims(req: FastifyRequest, secret: string): TokenClaims | null {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) return null;
  return verifyToken(header.slice(7).trim(), secret);
}

export function signQrToken(tableId: string, version: number, secret: string): string {
  const data = `${tableId}.${version}`;
  const sig = crypto.createHmac('sha256', secret).update(data).digest('base64url').slice(0, 16);
  return `${data}.${sig}`;
}

export function verifyHmacWebhook(
  rawBody: string,
  timestamp: string | undefined,
  signature: string | undefined,
  secret: string,
): boolean {
  if (!timestamp || !signature) return false;
  const tsMs = Date.parse(timestamp);
  if (Number.isNaN(tsMs) || Math.abs(Date.now() - tsMs) > 5 * 60_000) return false;
  const expected = crypto.createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex');
  const provided = signature.replace(/^sha256=/, '');
  const a = Buffer.from(expected);
  const b = Buffer.from(provided);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function registerAuthRoutes(app: FastifyInstance, ctx: AppContext): void {
  app.post('/v1/auth/staff/login', async (req, reply) => {
    const parsed = StaffLoginSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(reply, 400, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid PIN');
    }

    const digest = hashPin(parsed.data.pin);
    const staff = [...ctx.store.staff.values()].find((s) => s.active && s.pinHash === digest);
    if (!staff) {
      return sendError(reply, 401, 'INVALID_PIN', 'Unrecognized staff PIN');
    }

    const token = signToken(
      { sub: staff.id, role: staff.role, name: staff.name },
      ctx.config.jwtSecret,
    );
    logAudit(ctx, staff.id, staff.role, 'auth.staff_login', 'StaffUser', staff.id);

    const { pinHash: _, ...publicStaff } = staff;
    return { token, staff: publicStaff };
  });

  app.get('/v1/auth/me', async (req, reply) => {
    const claims = extractClaims(req, ctx.config.jwtSecret);
    if (!claims) return sendError(reply, 401, 'UNAUTHORIZED', 'Missing or invalid token');
    return { claims };
  });

  app.get('/v1/auth/staff/list', async () => {
    return {
      staff: [...ctx.store.staff.values()].map(({ pinHash: _, ...publicStaff }) => publicStaff),
    };
  });
}
