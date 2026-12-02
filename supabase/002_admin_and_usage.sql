-- Advanced Combat — admin panel + usage tracking (applied 2026-11-25 as migration "admin_and_usage_tracking").
-- Adds: events (usage log, insert-only from clients), admins (no client access), is_admin(),
-- and admin_* read functions that raise 'not authorized' for anyone not in public.admins.
-- To add another admin, run in the SQL editor:
--   insert into public.admins (user_id) select id from auth.users where email = '<their email>';
-- The full function bodies live in the Supabase project (Database → Functions); see list_migrations.

-- Map stats (games started/finished per map). Events from before the map picker have no map and count as 'classic'.
create or replace function public.admin_maps(days_back integer default 30)
returns json language plpgsql stable security definer set search_path to '' as $function$
declare r json; since timestamptz := now() - make_interval(days => least(greatest(coalesce(days_back,30),1),365));
begin
  if not public.is_admin() then raise exception 'not authorized' using errcode = '42501'; end if;
  with e as (
    select kind, device_id, coalesce(nullif(data->>'map',''), 'classic') as map, data
    from public.events where created_at > since and kind in ('game_start','game_end')
  )
  select coalesce(json_agg(row_to_json(t) order by t.started desc), '[]'::json) into r from (
    select map,
      count(*) filter (where kind='game_start') started,
      count(distinct device_id) filter (where kind='game_start') devices,
      count(*) filter (where kind='game_start' and data->>'mode'='ai') vs_ai,
      count(*) filter (where kind='game_start' and data->>'mode'='hot') hot_seat,
      count(*) filter (where kind='game_end') finished,
      count(*) filter (where kind='game_end' and data->>'mode'='ai') ai_finished,
      count(*) filter (where kind='game_end' and (data->>'won')::boolean) ai_won,
      round(avg((data->>'days')::numeric) filter (where kind='game_end'), 1) avg_days
    from e group by map
  ) t;
  return r;
end $function$;
revoke all on function public.admin_maps(integer) from public, anon;
grant execute on function public.admin_maps(integer) to authenticated;

-- Difficulty levels + quit tracking (game_leave = page hidden mid-game, game_abandon = new game started mid-game).
alter table public.events drop constraint if exists events_kind_check;
alter table public.events add constraint events_kind_check check (kind = any (array['session_start','game_start','game_end','guide_view','tip_click','game_leave','game_abandon']));
-- admin_quits(days_back): per-difficulty outcomes and the last snapshot of every unfinished game (see live DB for body).

-- Online multiplayer: public.matches + create_match / match_preview / join_match / submit_turn / resign_match / my_matches
-- (applied as migration "online_matches"; see the live database for the function bodies).

-- admin_invites(days_back): online (VS Invite) game funnel — created / accepted / finished + live counts (body in live DB).
