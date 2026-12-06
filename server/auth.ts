import { randomBytes } from 'node:crypto'
import { sha256Hex } from '../shared/canonical'
import { prisma } from './db'
import { env } from './env'

export interface AuthUser {
  id: string
  email: string
  name: string
}

export function bearerToken(req: Request): string | null {
  const h = req.headers.get('authorization')
  if (!h) return null
  const m = /^Bearer\s+([A-Za-z0-9_-]{32,128})$/.exec(h)
  return m?.[1] ?? null
}

export async function getUserFromRequest(req: Request): Promise<AuthUser | null> {
  const token = bearerToken(req)
  if (!token) return null
  const tokenHash = await sha256Hex(token)
  const session = await prisma.session.findUnique({ where: { tokenHash }, include: { user: true } })
  if (!session || session.expiresAt.getTime() < Date.now()) return null
  return { id: session.user.id, email: session.user.email, name: session.user.name }
}

export async function createSession(userId: string): Promise<string> {
  const token = randomBytes(32).toString('base64url')
  await prisma.session.create({
    data: {
      userId,
      tokenHash: await sha256Hex(token),
      expiresAt: new Date(Date.now() + env.sessionDays * 86_400_000),
    },
  })
  return token
}

export async function destroySession(token: string): Promise<void> {
  await prisma.session.deleteMany({ where: { tokenHash: await sha256Hex(token) } })
}

export function hashPassword(password: string): Promise<string> {
  return Bun.password.hash(password, { algorithm: 'argon2id' })
}

export function verifyPassword(password: string, hash: string): Promise<boolean> {
  return Bun.password.verify(password, hash)
}
