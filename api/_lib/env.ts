// NEW FILE — api/_lib/env.ts
// (Files starting with "_" inside api/ are shared helpers, not public endpoints.)
//
// Loads local env files for `vercel dev` and creates the service-role Supabase
// client. On Vercel itself the variables already exist and nothing is read from disk.

import { createClient, type SupabaseClient } from '@supabase/supabase-js'

let envLoaded = false

/** Local dev only. Node 20.12+; never overrides variables that are already set. */
export const loadLocalEnv = () => {
  if (envLoaded) return
  envLoaded = true
  for (const file of ['.env.webhook.local', '.env.local', '.env']) {
    try {
      ;(process as any).loadEnvFile(file)
    } catch {
      /* file missing or Node too old — ignore */
    }
  }
}

let admin: SupabaseClient | null = null

/**
 * Service-role client — bypasses row-level security. Server-side only, never
 * in browser code. Uses the same variable names as api/paystack-webhook.ts.
 */
export const getAdminClient = (): SupabaseClient => {
  if (admin) return admin
  loadLocalEnv()
  const url = process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_KEY ?? process.env.LOCAL_SUPABASE_SERVICE_KEY
  if (!url || !key) {
    throw new Error('SUPABASE_URL / SUPABASE_SERVICE_KEY are not set')
  }
  admin = createClient(url, key, { auth: { persistSession: false } })
  return admin
}
