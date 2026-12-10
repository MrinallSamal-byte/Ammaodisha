-- Atomic admin queue page: rows + hasMore + membership version from ONE
-- statement snapshot, so offset-paginated refetches can detect concurrent
-- membership changes (insert/delete/moderation flip) instead of assembling
-- a torn snapshot. The edge function falls back to its two-query path when
-- this function is absent, so deploying the function is safe before/after
-- the edge deploy.

create or replace function public.admin_queue_page(p_status text, p_limit int, p_offset int)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with page as (
    select *
    from public.garbage_reports
    where moderation_status = p_status
    order by created_at desc, id desc
    offset greatest(coalesce(p_offset, 0), 0)
    limit greatest(coalesce(p_limit, 0), 0) + 1
  ),
  capped as (
    select *
    from page
    order by created_at desc, id desc
    limit greatest(coalesce(p_limit, 0), 0)
  ),
  version as (
    select
      count(*)::text
      || ':'
      || coalesce(sum(hashtext(id::text)::bigint), 0)::text
      || ':'
      || coalesce(max(created_at)::text, '') as v
    from public.garbage_reports
    where moderation_status = p_status
  )
  select jsonb_build_object(
    'reports', (
      select coalesce(jsonb_agg(row_to_json(c.*) order by c.created_at desc, c.id desc), '[]'::jsonb)
      from capped c
    ),
    'hasMore', (select count(*) > greatest(coalesce(p_limit, 0), 0) from page),
    'queueVersion', (select v from version)
  );
$$;

revoke all on function public.admin_queue_page(text, int, int) from public, anon, authenticated;
grant execute on function public.admin_queue_page(text, int, int) to service_role;
