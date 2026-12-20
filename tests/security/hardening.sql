-- Run only on the disposable localhost cluster AFTER the new migration.
begin;
do $$
declare t record; r text; p text; count_checked int:=0;
begin
  if current_user<>'postgres' or inet_server_addr()<>'127.0.0.1'::inet then
    raise exception 'Disposable localhost postgres connection required';
  end if;
  for t in select oid,relname from pg_class where relnamespace='public'::regnamespace and relkind='r' loop
    foreach r in array array['anon','authenticated'] loop
      foreach p in array array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER','MAINTAIN'] loop
        assert not has_table_privilege(r,t.oid,p),format('%s has %s on %s',r,p,t.relname);
        count_checked:=count_checked+1;
      end loop;
      assert not has_any_column_privilege(r,t.oid,'SELECT,INSERT,UPDATE,REFERENCES'),format('Residual column grant on %s',t.relname);
    end loop;
  end loop;
  assert count_checked=240;
  assert not exists(select from pg_policies where schemaname='public');
  assert has_function_privilege('authenticated','workspace_private.allowed_topic()','EXECUTE');
  assert not has_function_privilege('anon','workspace_private.allowed_topic()','EXECUTE');
  assert not has_table_privilege('service_role','workspace_private.security_hardening_20261217','SELECT');
  assert not has_table_privilege('service_role','public.teams','UPDATE');
  assert not has_table_privilege('service_role','public.team_members','INSERT');
  assert not has_table_privilege('service_role','public.team_tasks','UPDATE');
  assert has_table_privilege('service_role','public.saved_hackathons','INSERT,DELETE');
end $$;

-- Future postgres-owned objects must not inherit browser access, including the
-- otherwise implicit global PUBLIC function EXECUTE default.
create table public.e2etest_future_table(id int);
create sequence public.e2etest_future_sequence;
create function public.e2etest_future_function() returns int language sql as 'select 1';
do $$ begin
  assert not has_table_privilege('authenticated','public.e2etest_future_table','SELECT');
  assert not has_table_privilege('anon','public.e2etest_future_table','TRUNCATE');
  assert not has_sequence_privilege('authenticated','public.e2etest_future_sequence','USAGE');
  assert not has_function_privilege('anon','public.e2etest_future_function()','EXECUTE');
  assert not has_function_privilege('authenticated','public.e2etest_future_function()','EXECUTE');
  assert not has_function_privilege('service_role','public.e2etest_future_function()','EXECUTE');
  assert not has_table_privilege('service_role','public.e2etest_future_table','SELECT');
  assert not has_sequence_privilege('service_role','public.e2etest_future_sequence','USAGE');
end $$;

insert into public.teams(id,team_name,description,leader_uid,college,max_members,member_count)
values('00000000-0000-4000-8000-000000000911','E2E Test Security','Temporary security test','e2etest-security-lead','E2E Test University',4,2);
insert into public.team_members(team_id,user_uid) values
('00000000-0000-4000-8000-000000000911','e2etest-security-lead'),
('00000000-0000-4000-8000-000000000911','e2etest-security-member');

set local role authenticated;
do $$ begin
  begin perform from public.profiles; raise exception 'Direct profile read accepted'; exception when insufficient_privilege then null; end;
  begin insert into public.profiles(uid,profile) values('e2etest-forged','{}'); raise exception 'Direct profile write accepted'; exception when insufficient_privilege then null; end;
  begin update public.profiles set profile='{}'; raise exception 'Direct profile update accepted'; exception when insufficient_privilege then null; end;
  begin truncate public.profiles; raise exception 'TRUNCATE accepted'; exception when insufficient_privilege then null; end;
  begin perform from public.saved_hackathons; raise exception 'Direct bookmark read accepted'; exception when insufficient_privilege then null; end;
  begin perform public.archive_team('e2etest-security-lead','00000000-0000-4000-8000-000000000911'); raise exception 'Browser archive RPC accepted'; exception when insufficient_privilege then null; end;
end $$;
reset role;

-- Storage policy remains a restriction even if a permissive policy appears.
create policy e2etest_permissive_storage on storage.objects for all to authenticated using(true) with check(true);
set local role authenticated;
do $$ begin
  begin insert into storage.objects(bucket_id,name) values('profile-photos','e2etest-forged'); raise exception 'Direct avatar upload accepted'; exception when insufficient_privilege then null; end;
  begin insert into storage.objects(bucket_id,name) values('team-logos','e2etest-forged'); raise exception 'Direct logo upload accepted'; exception when insufficient_privilege then null; end;
end $$;
reset role;

set local role service_role;
insert into public.profiles(uid,profile) values('e2etest-security-profile','{"uid":"e2etest-security-profile","fullName":"New student"}');
update public.profiles set profile=profile||'{"fullName":"Edited student"}' where uid='e2etest-security-profile';
insert into public.hackathons(id,slug,title,source_platform,source_url,apply_url,sync_hash)
values('curated-e2etest-security','e2etest-security','E2E Test Security','Curated','https://example.invalid','https://example.invalid','e2etest-security');
insert into public.saved_hackathons(user_id,hackathon_id) values('e2etest-security-profile','curated-e2etest-security') on conflict(user_id,hackathon_id) do nothing;
insert into public.saved_hackathons(user_id,hackathon_id) values('e2etest-security-profile','curated-e2etest-security') on conflict(user_id,hackathon_id) do nothing;
do $$ begin
  assert (select profile->>'fullName'='Edited student' from public.profiles where uid='e2etest-security-profile');
  assert (select count(*)=1 from public.saved_hackathons where user_id='e2etest-security-profile');
  begin perform public.archive_team('e2etest-security-member','00000000-0000-4000-8000-000000000911'); raise exception 'Non-leader archive accepted'; exception when insufficient_privilege then null; end;
  assert public.archive_team('e2etest-security-lead','00000000-0000-4000-8000-000000000911')='00000000-0000-4000-8000-000000000911'::uuid;
  assert (select archived_at is not null and positions_open=0 and recruitment_status='closed'
    from public.teams where id='00000000-0000-4000-8000-000000000911');
end $$;
delete from public.saved_hackathons where user_id='e2etest-security-profile';
do $$
declare team uuid; request uuid; task jsonb; message jsonb;
begin
  team:=public.create_team_with_project('e2etest-rpc-lead',
    '{"team_name":"E2E Test RPC Team","description":"Temporary team permission regression","college":"E2E Test University","max_members":4,"positions_open":3}',
    '{"project_name":"E2E Test Project","description":"Temporary project permission regression","problem_statement":"Verify RPC ownership preserves authorized mutations","domain":"Developer Tools","category":"Web application","development_stage":"Idea"}','[]');
  request:=public.create_team_join_request('e2etest-rpc-member',team,'E2E Test request','Member');
  perform public.accept_team_join_request('e2etest-rpc-lead',request);
  assert (select member_count=2 and positions_open=2 from public.teams where id=team);
  task:=public.workspace_task(team,'e2etest-rpc-lead','create',null,'{"title":"E2E Test task","assigneeUid":"e2etest-rpc-member"}',null);
  perform public.workspace_task(team,'e2etest-rpc-member','edit',(task->>'id')::uuid,'{"status":"done"}',null);
  assert public.workspace_tasks(team,'e2etest-rpc-member')->'tasks'->0->>'status'='done';
  message:=public.workspace_post(team,'e2etest-rpc-lead','E2E Test message',gen_random_uuid());
  assert jsonb_array_length(public.workspace_messages(team,'e2etest-rpc-member'))=1;
  assert (select unread=1 from public.workspace_inbox('e2etest-rpc-member') where team_id=team);
  perform public.workspace_mark_read(team,'e2etest-rpc-member',(message->>'id')::bigint);
  assert (select unread=0 from public.workspace_inbox('e2etest-rpc-member') where team_id=team);
  assert jsonb_array_length(public.workspace_activity(team,'e2etest-rpc-lead'))>=3;
  perform public.remove_team_member('e2etest-rpc-lead',team,'e2etest-rpc-member');
  assert (select member_count=1 from public.teams where id=team);
  delete from public.teams where id=team;
end $$;
reset role;
rollback;
select 'PASS: 240 browser table denials, columns/defaults/storage, profile/bookmarks, team membership, tasks/chat/activity/unread RPCs and archive' as result;
