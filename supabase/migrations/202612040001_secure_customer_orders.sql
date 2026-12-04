-- GORDWINE'S DATA HUB: secure public order submission
-- Run this in Supabase SQL Editor before enabling the public order form.

-- Visitors must not insert directly into customer_orders.
revoke insert on table public.customer_orders from anon;
revoke insert on table public.customer_orders from authenticated;

-- Keep recent-order checks efficient.
create index if not exists customer_orders_phone_created_at_idx
on public.customer_orders (phone, created_at desc);

-- Remove the old anonymous insert policy if it exists.
drop policy if exists "Customers can submit orders" on public.customer_orders;

-- The submit-order Edge Function uses the server-only service role key.
-- Do not put that key in index.html or share it in chat.
