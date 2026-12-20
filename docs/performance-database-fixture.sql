-- psql ONLY. Isolated, bounded synthetic fixture; every row change rolls back.
\set ON_ERROR_STOP on
begin;
set local statement_timeout='20s';
set local lock_timeout='2s';
do $$
declare team uuid; actor text := 'e2etest-query-plan-'||gen_random_uuid();
begin
 if current_user<>'postgres' or not exists(select from workspace_private.realtime_config where firebase_project_id='pulsepoint-workspace-e2e')
   or exists(select from workspace_private.realtime_config where firebase_project_id<>'pulsepoint-workspace-e2e') then
   raise exception 'Isolated E2E Firebase gate required';
 end if;
 team:=public.create_team_with_project(actor,
   '{"team_name":"E2E Test Query Plans","description":"Transactional synthetic query plan fixture","college":"E2E Test University","max_members":4,"positions_open":3}',
   '{"project_name":"E2E Test Query Plans","description":"Bounded SQL profiling","problem_statement":"Measure indexed synthetic history","domain":"Developer Tools","category":"Web application","development_stage":"Idea"}','[]');
 perform set_config('pulsepoint.perf_team',team::text,true);
 perform set_config('pulsepoint.perf_actor',actor,true);
 insert into public.team_messages(team_id,sender_uid,client_key,body)
 select team,actor,gen_random_uuid(),'E2E Test message '||g from generate_series(1,1000) g;
 -- Test-only seeding with a verified newly created team; no production path or
 -- service-role grant is widened. No per-row Realtime load is generated.
 insert into public.team_tasks(team_id,created_by,title,details,status)
 select team,actor,'E2E Test task '||g,'Synthetic plan fixture',case when g%3=0 then 'done' when g%3=1 then 'todo' else 'in_progress' end
 from generate_series(1,30) g;
end $$;
select current_timestamp as observed_at,'1000 synthetic messages / 30 tasks / one team; rolled back' as dataset;
explain(analyze,buffers,format json)
select id,body,created_at from public.team_messages where team_id=current_setting('pulsepoint.perf_team')::uuid order by id desc limit 40;
explain(analyze,buffers,format json)
select id,title,status,assignee_uid from public.team_tasks where team_id=current_setting('pulsepoint.perf_team')::uuid
order by case status when 'todo' then 0 when 'in_progress' then 1 else 2 end,created_at,id;
-- Read RPCs also acquire authorization row locks; use the isolated rollback
-- transaction, never BEGIN READ ONLY or a production mutating plan.
explain(analyze,buffers,format json)
select public.workspace_messages(current_setting('pulsepoint.perf_team')::uuid,current_setting('pulsepoint.perf_actor'));
rollback;
