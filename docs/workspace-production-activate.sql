-- PREPARED ONLY. Requires explicit production change + residual-risk approval.
-- The operator must independently verify fjbqwnkpqcsqlqeiyqrb using the connection
-- username/dashboard. Database name postgres alone does not verify the target.
begin;
set local lock_timeout='5s';
set local statement_timeout='15s';
do $$ begin
  if current_user<>'postgres' or not exists(select from workspace_private.security_hardening_20261217 where singleton and applied) then
    raise exception 'Reviewed security hardening must already be applied';
  end if;
  if exists(select from workspace_private.realtime_config where firebase_project_id<>'pulsepoint-721e2') then
    raise exception 'Unexpected configured Firebase identity';
  end if;
end $$;
insert into workspace_private.realtime_config(firebase_project_id)
values('pulsepoint-721e2') on conflict(singleton) do nothing;
select singleton,firebase_project_id from workspace_private.realtime_config;
commit;
