-- Synthetic-only DDL canary. Never populate this fixture from production.
CREATE TABLE public.alce_schema_canary_probe (
  id integer PRIMARY KEY,
  marker text DEFAULT 'ALCE_SYNTHETIC_SCHEMA_CANARY_4f85c1e9d6a34b31a821'
);
CREATE FUNCTION public.alce_schema_canary_function()
RETURNS text LANGUAGE sql IMMUTABLE
AS $function$ SELECT 'ALCE_SYNTHETIC_SCHEMA_CANARY_4f85c1e9d6a34b31a821' $function$;
COMMENT ON TABLE public.alce_schema_canary_probe IS
  'ALCE_SYNTHETIC_SCHEMA_CANARY_4f85c1e9d6a34b31a821';
