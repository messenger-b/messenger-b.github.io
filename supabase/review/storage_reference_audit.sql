-- READ ONLY. Set mb.audit_origin to the exact trusted Supabase API origin in
-- the authorized SQL session. If not set, URLs are intentionally unresolved.
-- No names, URLs, signed tokens or row contents are returned.
WITH refs AS (
 SELECT attachment_url AS value FROM public.messages WHERE attachment_url IS NOT NULL
 UNION ALL SELECT avatar_url FROM public.profiles WHERE avatar_url IS NOT NULL
), origins AS (
 SELECT current_setting('mb.audit_origin',true)||'/storage/v1/object/'||kind||'/messenger-files/' AS prefix
 FROM unnest(ARRAY['public','sign','authenticated']) AS t(kind)
), normalized AS (
 SELECT CASE
  WHEN value ~ '^(avatars|chat_[0-9]+)/' THEN value
  WHEN strpos(value,'%')=0 THEN (
   SELECT split_part(substr(value,length(prefix)+1),'?',1)
   FROM origins WHERE starts_with(value,prefix) LIMIT 1
  ) ELSE NULL END AS path
 FROM refs
), objects AS (
 SELECT name FROM storage.objects WHERE bucket_id='messenger-files'
)
SELECT (SELECT count(*) FROM refs) AS references,
 (SELECT count(*) FROM normalized WHERE path IS NULL) AS unresolved_references,
 (SELECT count(*) FROM normalized n WHERE n.path IS NOT NULL AND NOT EXISTS(SELECT 1 FROM objects o WHERE o.name=n.path)) AS missing_reference_targets,
 count(*) AS objects,
 count(*) FILTER(WHERE EXISTS(SELECT 1 FROM normalized n WHERE n.path=objects.name)) AS exact_referenced,
 count(*) FILTER(WHERE NOT EXISTS(SELECT 1 FROM normalized n WHERE n.path=objects.name)) AS unmatched_not_safe_to_delete
FROM objects;
