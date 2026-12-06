import { z } from 'zod'
import { bearerToken, createSession, destroySession, hashPassword, verifyPassword } from '../auth'
import { prisma } from '../db'
import { HttpError } from '../errors'
import { readJson, route } from '../http'

const registerSchema = z.object({
  email: z.email().max(254).transform((s) => s.trim().toLowerCase()),
  name: z.string().trim().min(1).max(80),
  password: z.string().min(10, 'Password must be at least 10 characters').max(128),
})
const loginSchema = z.object({ email: z.email().max(254).transform((s) => s.trim().toLowerCase()), password: z.string().min(1).max(128) })

let dummyHash: Promise<string> | null = null

route('POST', '/api/auth/register', { auth: false, bucket: 'auth' }, async (ctx) => {
  const body = await readJson(ctx.req, registerSchema)
  const exists = await prisma.user.findUnique({ where: { email: body.email } })
  if (exists) throw new HttpError(409, 'An account with this email already exists', 'EMAIL_TAKEN')
  const user = await prisma.user.create({ data: { email: body.email, name: body.name, passwordHash: await hashPassword(body.password) } })
  const token = await createSession(user.id)
  return { token, user: { id: user.id, email: user.email, name: user.name } }
})

route('POST', '/api/auth/login', { auth: false, bucket: 'auth' }, async (ctx) => {
  const body = await readJson(ctx.req, loginSchema)
  const user = await prisma.user.findUnique({ where: { email: body.email } })
  // Verify against a dummy hash when the user is unknown so response timing does not reveal account existence.
  dummyHash ??= hashPassword('chainwitness-dummy-password')
  const ok = await verifyPassword(body.password, user?.passwordHash ?? (await dummyHash))
  if (!user || !ok) throw new HttpError(401, 'Invalid email or password', 'BAD_CREDENTIALS')
  const token = await createSession(user.id)
  return { token, user: { id: user.id, email: user.email, name: user.name } }
})

route('POST', '/api/auth/logout', {}, async (ctx) => {
  const token = bearerToken(ctx.req)
  if (token) await destroySession(token)
  return { ok: true }
})

route('GET', '/api/auth/me', {}, (ctx) => Promise.resolve({ user: ctx.user }))
