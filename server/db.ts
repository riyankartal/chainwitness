import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from './generated/prisma/client'
import { env } from './env'

if (!env.databaseUrl) {
  console.error('[db] DATABASE_URL is not set. Add it to .env (postgres://user:pass@host:5432/db).')
}

export const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: env.databaseUrl ?? '' }),
})

export async function dbHealthy(): Promise<boolean> {
  try {
    await prisma.$queryRaw`SELECT 1`
    return true
  } catch {
    return false
  }
}
