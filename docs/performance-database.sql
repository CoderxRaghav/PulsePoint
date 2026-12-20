-- ISOLATED E2E ONLY. Safe read-only plans, never mutating EXPLAIN ANALYZE.
-- Run as postgres with the fixed E2E pooler username and verified TLS.
begin read only;
set local statement_timeout='15s';
set local lock_timeout='2s';
do $$ begin
  if current_user<>'postgres' or not exists(select from workspace_private.realtime_config where firebase_project_id='pulsepoint-workspace-e2e')
    or exists(select from workspace_private.realtime_config where firebase_project_id<>'pulsepoint-workspace-e2e') then
    raise exception 'Exact isolated identity gate required';
  end if;
end $$;
select current_timestamp as observed_at,version(),current_database(),current_user;
select relname,n_live_tup,seq_scan,idx_scan,n_dead_tup from pg_stat_user_tables where schemaname='public' order by relname;
select tablename,indexname,indexdef from pg_indexes where schemaname='public' order by tablename,indexname;
select state,wait_event_type,count(*) from pg_stat_activity where datname=current_database() group by state,wait_event_type;
select locktype,mode,granted,count(*) from pg_locks where database=(select oid from pg_database where datname=current_database()) group by locktype,mode,granted;
select extname,extversion,n.nspname as schema from pg_extension e join pg_namespace n on n.oid=e.extnamespace where extname='pg_stat_statements';
-- Aggregate counters are shared/cumulative, not an isolated workload delta.
-- Query text is deliberately omitted from evidence.
-- psql executes only the generated SELECT, if the extension exists.
select format('select queryid,calls,total_exec_time,mean_exec_time,rows,shared_blks_hit,shared_blks_read from %I.pg_stat_statements order by total_exec_time desc limit 20',n.nspname)
from pg_extension e join pg_namespace n on n.oid=e.extnamespace where extname='pg_stat_statements'
\gexec
-- LIMIT 1 selects an explicitly tagged benchmark team only. Empty fixtures yield
-- an empty plan and MUST NOT be reported as representative history performance.
explain (analyze,buffers,format json)
select id,body,created_at from public.team_messages
where team_id=(select id from public.teams where team_name like 'E2E Test Perf %' order by created_at desc limit 1)
order by id desc limit 40;
explain (analyze,buffers,format json)
select id,title,status,assignee_uid from public.team_tasks
where team_id=(select id from public.teams where team_name like 'E2E Test Perf %' order by created_at desc limit 1)
order by case status when 'todo' then 0 when 'in_progress' then 1 else 2 end,created_at,id;
select 'fixture_counts' as category,
 (select count(*) from public.teams where team_name like 'E2E Test Perf %') as teams,
 (select count(*) from public.team_messages m join public.teams t on t.id=m.team_id where t.team_name like 'E2E Test Perf %') as messages,
 (select count(*) from public.team_tasks m join public.teams t on t.id=m.team_id where t.team_name like 'E2E Test Perf %') as tasks;
rollback;
