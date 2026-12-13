-- ============================================================================
-- HOTEL WHITE BLISS — PRODUCTION DATABASE & ROW-LEVEL SECURITY (RLS) HARDENING
-- ============================================================================
-- Run this in your Supabase SQL Editor to permanently seal:
-- 1. Owner Credentials Leakage (hotel_settings)
-- 2. Orders & Financial Data Scraping (orders)
-- 3. Menu Image Bucket Storage Tampering
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. LOCK DOWN OWNER SETTINGS TABLE (hotel_settings)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.hotel_settings (
  key TEXT PRIMARY KEY,
  value JSONB NOT NULL,
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Enable RLS
ALTER TABLE public.hotel_settings ENABLE ROW LEVEL SECURITY;

-- Drop any previous permissive policies
DROP POLICY IF EXISTS "Allow public read access" ON public.hotel_settings;
DROP POLICY IF EXISTS "Public Read Settings" ON public.hotel_settings;
DROP POLICY IF EXISTS "Public Access" ON public.hotel_settings;
DROP POLICY IF EXISTS "Service Role Only" ON public.hotel_settings;

-- REVOKE all access from public anonymous and authenticated web clients
REVOKE ALL ON public.hotel_settings FROM anon;
REVOKE ALL ON public.hotel_settings FROM authenticated;

-- GRANT full access strictly to backend service_role (used by Next.js server APIs)
GRANT ALL ON public.hotel_settings TO service_role;

CREATE POLICY "Service Role Only" 
ON public.hotel_settings 
FOR ALL 
TO service_role 
USING (true) 
WITH CHECK (true);

-- SECURITY: no default owner row is inserted. The owner logs in with OWNER_EMAIL / OWNER_PASSWORD
-- from the server environment. If an older version of this script already inserted the default row, remove it:
DELETE FROM public.hotel_settings WHERE key = 'owner_auth' AND value->>'password' = 'WhiteBliss@2026';

-- ----------------------------------------------------------------------------
-- 2. HARDEN ORDERS TABLE (orders)
-- ----------------------------------------------------------------------------
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;

-- Drop previous open policy
DROP POLICY IF EXISTS "Allow public read access" ON public.orders;
DROP POLICY IF EXISTS "Allow service role insert" ON public.orders;
DROP POLICY IF EXISTS "Allow service role update" ON public.orders;
DROP POLICY IF EXISTS "Service Role Full Access" ON public.orders;

-- Grant full control to backend service_role
GRANT ALL ON public.orders TO service_role;

CREATE POLICY "Service Role Full Access" 
ON public.orders 
FOR ALL 
TO service_role 
USING (true) 
WITH CHECK (true);

-- NO anonymous access to orders at all. The browser never talks to this table directly:
-- every read/write goes through the Next.js API (service role), which enforces staff auth /
-- signed table tokens. (Orders contain customer phone numbers and payment data.)
REVOKE ALL ON public.orders FROM anon, authenticated;

-- Indexes for the polling queries (kitchen / POS / captain / guest tracking)
CREATE INDEX IF NOT EXISTS orders_status_created_idx ON public.orders (status, created_at DESC);
CREATE INDEX IF NOT EXISTS orders_table_created_idx ON public.orders (table_number, created_at DESC);

-- ----------------------------------------------------------------------------
-- 3. HARDEN MENU TABLE (menu)
-- ----------------------------------------------------------------------------
ALTER TABLE public.menu ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow public read menu" ON public.menu;
DROP POLICY IF EXISTS "Service Role Menu Edit" ON public.menu;

-- Anyone can read available menu items for dining
CREATE POLICY "Allow public read menu" 
ON public.menu 
FOR SELECT 
TO anon, authenticated, service_role 
USING (true);

-- Only backend service_role can add, edit, or delete menu items
CREATE POLICY "Service Role Menu Edit" 
ON public.menu 
FOR ALL 
TO service_role 
USING (true) 
WITH CHECK (true);

REVOKE INSERT, UPDATE, DELETE ON public.menu FROM anon, authenticated;

-- Storage: image uploads go through /api/admin/upload-image (service role). In Supabase Dashboard ->
-- Storage -> menu-images -> Policies, make sure there is NO anon INSERT/UPDATE/DELETE policy (public read only).
GRANT ALL ON public.menu TO service_role;

-- Hardening Complete!


-- ----------------------------------------------------------------------------
-- 4. APP STATE (inventory, captains, table layout, Z-reports, login lockouts, waiter calls)
-- ----------------------------------------------------------------------------
-- Everything that used to live in local files now lives here, so it survives Vercel
-- deployments / cold starts and is shared by every serverless instance.
CREATE TABLE IF NOT EXISTS public.app_state (
  key        TEXT PRIMARY KEY,
  value      JSONB NOT NULL,
  version    BIGINT NOT NULL DEFAULT 1,      -- optimistic concurrency (compare-and-swap)
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);
ALTER TABLE public.app_state ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_state FROM anon, authenticated;
GRANT ALL ON public.app_state TO service_role;
DROP POLICY IF EXISTS "Service Role Only" ON public.app_state;
CREATE POLICY "Service Role Only" ON public.app_state FOR ALL TO service_role USING (true) WITH CHECK (true);

-- Carry over Z-reports already saved by older versions
INSERT INTO public.app_state (key, value)
SELECT 'day_close_reports', jsonb_build_object('list', value)
FROM public.hotel_settings
WHERE key = 'day_close_reports' AND jsonb_typeof(value) = 'array'
ON CONFLICT (key) DO NOTHING;

-- ----------------------------------------------------------------------------
-- 5. ORDERS: duplicate-submit protection
-- ----------------------------------------------------------------------------
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS client_key TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS orders_client_key_uniq ON public.orders (client_key) WHERE client_key IS NOT NULL;

-- Realtime: the app uses Realtime *Broadcast* (no table access needed). Leave Realtime enabled
-- and "Allow public access" on in Supabase -> Realtime -> Settings.
