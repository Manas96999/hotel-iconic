ALTER TABLE public.menu ADD COLUMN IF NOT EXISTS short_code text;
ALTER TABLE public.menu ADD COLUMN IF NOT EXISTS short_code_2 text;
ALTER TABLE public.menu ADD COLUMN IF NOT EXISTS choice text NOT NULL DEFAULT 'Veg';
ALTER TABLE public.menu ADD COLUMN IF NOT EXISTS dine_in boolean NOT NULL DEFAULT true;
ALTER TABLE public.menu ADD COLUMN IF NOT EXISTS pickup boolean NOT NULL DEFAULT true;
ALTER TABLE public.menu ADD COLUMN IF NOT EXISTS delivery boolean NOT NULL DEFAULT true;
ALTER TABLE public.menu ADD COLUMN IF NOT EXISTS base_price numeric;
ALTER TABLE public.menu ADD COLUMN IF NOT EXISTS ac_price numeric;
ALTER TABLE public.menu ADD COLUMN IF NOT EXISTS garden_price numeric;
ALTER TABLE public.menu ADD COLUMN IF NOT EXISTS rooftop_price numeric;
ALTER TABLE public.menu ADD COLUMN IF NOT EXISTS terrace_price numeric;
ALTER TABLE public.menu ADD COLUMN IF NOT EXISTS home_delivery_price numeric;
ALTER TABLE public.menu ADD COLUMN IF NOT EXISTS ac_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE public.menu ADD COLUMN IF NOT EXISTS garden_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE public.menu ADD COLUMN IF NOT EXISTS rooftop_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE public.menu ADD COLUMN IF NOT EXISTS terrace_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE public.menu ADD COLUMN IF NOT EXISTS home_delivery_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE public.menu ADD COLUMN IF NOT EXISTS hsn_code text;
ALTER TABLE public.menu ADD COLUMN IF NOT EXISTS ignore_tax boolean NOT NULL DEFAULT false;
ALTER TABLE public.menu ADD COLUMN IF NOT EXISTS ignore_discount boolean NOT NULL DEFAULT false;
ALTER TABLE public.menu ADD COLUMN IF NOT EXISTS description text;
-- Older menu schemas may not have this legacy flag, but the choice backfill below uses it.
ALTER TABLE public.menu ADD COLUMN IF NOT EXISTS is_veg boolean;

UPDATE public.menu
SET base_price = price
WHERE base_price IS NULL AND price IS NOT NULL;

UPDATE public.menu
SET choice = CASE WHEN is_veg = false THEN 'Non-Veg' ELSE 'Veg' END
WHERE choice IS NULL OR btrim(choice) = '';

CREATE INDEX IF NOT EXISTS menu_short_code_idx ON public.menu (short_code);
CREATE INDEX IF NOT EXISTS menu_short_code_2_idx ON public.menu (short_code_2);
