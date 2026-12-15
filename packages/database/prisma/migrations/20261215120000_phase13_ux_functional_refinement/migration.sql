-- Phase 13: End-User UX & Functional Refinement (strictly additive, RLS-preserving)

-- 1. Expand DietaryType enum for Vegan, Jain & Not Applicable (beverages, desserts, etc.)
ALTER TYPE "DietaryType" ADD VALUE IF NOT EXISTS 'VEGAN';
ALTER TYPE "DietaryType" ADD VALUE IF NOT EXISTS 'JAIN';
ALTER TYPE "DietaryType" ADD VALUE IF NOT EXISTS 'NOT_APPLICABLE';

-- 2. Explicit availability status on outlet_product_overrides
--    Values: AVAILABLE | OUT_OF_STOCK | TEMPORARILY_UNAVAILABLE | PERMANENTLY_DISABLED
ALTER TABLE public.outlet_product_overrides
  ADD COLUMN IF NOT EXISTS availability_status TEXT NOT NULL DEFAULT 'AVAILABLE';

-- 3. Weekly OFF support on staff_shift_rosters
ALTER TABLE public.staff_shift_rosters
  ADD COLUMN IF NOT EXISTS is_weekly_off BOOLEAN NOT NULL DEFAULT FALSE;

-- 4. Order type & category scoping on menu_schedules
ALTER TABLE public.menu_schedules
  ADD COLUMN IF NOT EXISTS category_ids TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN IF NOT EXISTS order_types TEXT[] NOT NULL DEFAULT ARRAY['DINE_IN', 'TAKEAWAY', 'DELIVERY']::TEXT[];
