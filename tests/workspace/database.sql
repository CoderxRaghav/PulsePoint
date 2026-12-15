-- Run with psql -X -v ON_ERROR_STOP=1 against a disposable LOCAL cluster.
-- The transaction rolls back synthetic fixtures, configuration and role changes.
begin;
do $$ begin
  if inet_server_addr() not in ('127.0.0.1'::inet,'::1'::inet) or inet_server_addr() is null
    or current_user <> 'workspace_test' then raise exception 'Disposable localhost workspace_test connection required'; end if;
end $$;
insert into public.teams(id,team_name,description,leader_uid,college,max_members,member_count)
values ('00000000-0000-4000-8000-000000000001','E2E Test Workspace','Temporary test team','e2etest-lead','Test College',5,2),
       ('00000000-0000-4000-8000-000000000002','E2E Test Other','Temporary test team','e2etest-other','Test College',5,1);
insert into public.team_members(team_id,user_uid)
values ('00000000-0000-4000-8000-000000000001','e2etest-lead'),('00000000-0000-4000-8000-000000000001','e2etest-member'),
       ('00000000-0000-4000-8000-000000000002','e2etest-other');

do $$
declare
  team constant uuid := '00000000-0000-4000-8000-000000000001';
  actor constant text := 'e2etest-lead';
  member constant text := 'e2etest-member';
  k uuid := gen_random_uuid();
  first_msg jsonb; second_msg jsonb; task jsonb; n int;
begin
  assert public.workspace_state(team,actor)->>'topic' is null;
  first_msg := public.workspace_post(team,actor,'Hello <team>',k);
  assert public.workspace_post(team,actor,'Hello <team>',k) = first_msg;
  begin perform public.workspace_post(team,actor,'Different',k); raise exception 'Conflicting retry accepted';
    exception when sqlstate 'P0001' then if sqlerrm = 'Conflicting retry accepted' then raise; end if; end;
  assert (select unread from public.workspace_inbox(member)) = 1;
  assert (select unread from public.workspace_inbox(actor)) = 0;
  second_msg := public.workspace_post(team,actor,'Second',gen_random_uuid());
  assert jsonb_array_length(public.workspace_messages(team,member,(second_msg->>'id')::bigint))=1;
  perform public.workspace_mark_read(team,member,(second_msg->>'id')::bigint);
  perform public.workspace_mark_read(team,member,(first_msg->>'id')::bigint);
  assert (select unread from public.workspace_inbox(member))=0;
  begin perform public.workspace_mark_read(team,member,999999); raise exception 'Unknown marker accepted';
    exception when invalid_parameter_value then null; end;
  begin perform public.workspace_messages(team,'e2etest-other',null); raise exception 'Outsider read chat';
    exception when insufficient_privilege then null; end;
  begin perform public.workspace_post(team,member,E' \t ',gen_random_uuid()); raise exception 'Blank accepted';
    exception when check_violation then null; end;
  for n in 1..28 loop perform public.workspace_post(team,actor,'rate test',gen_random_uuid()); end loop;
  begin perform public.workspace_post(team,actor,'excess',gen_random_uuid()); raise exception 'Rate limit missing';
    exception when sqlstate 'PT429' then null; end;
  assert public.workspace_post(team,actor,'Hello <team>',k) = first_msg;
  for n in 1..18 loop perform public.workspace_post(team,member,'page test',gen_random_uuid()); end loop;
  assert jsonb_array_length(public.workspace_messages(team,actor))=40;
  assert jsonb_array_length(public.workspace_messages(team,actor,(public.workspace_messages(team,actor)->0->>'id')::bigint))=8;
  begin perform public.workspace_task(team,member,'create',null,'{"title":"No"}',null); raise exception 'Member created task';
    exception when insufficient_privilege then null; end;
  task := public.workspace_task(team,actor,'create',null,jsonb_build_object('title','Demo task','assigneeUid',member),null);
  assert task->>'status'='todo';
  assert public.workspace_tasks(team,member)->'tasks'->0->>'id'=task->>'id';
  assert public.workspace_tasks(team,member)->>'can_edit'='true';
  begin perform public.workspace_task(team,member,'edit',(task->>'id')::uuid,'{"title":"No"}',null); raise exception 'Member edited metadata';
    exception when insufficient_privilege then null; end;
  begin perform public.workspace_task(team,member,'edit',(task->>'id')::uuid,'{"status":"done"}','2000-01-01'); raise exception 'Stale edit accepted';
    exception when sqlstate 'PT409' then null; end;
  perform public.workspace_task(team,member,'edit',(task->>'id')::uuid,'{"status":"done"}',(task->>'updated_at')::timestamptz);
  perform public.workspace_task(team,member,'edit',(task->>'id')::uuid,'{"status":"done"}',null);
  assert (select count(*) from public.team_activity where team_id=team and action='status' and actor_uid=member)=1;
  perform public.workspace_task(team,actor,'delete',(task->>'id')::uuid,'{}',null);
  assert public.workspace_activity(team,actor)->0->>'action'='deleted';
end $$;

insert into workspace_private.realtime_config(firebase_project_id) values ('workspace-fixture');
select set_config('realtime.topic',public.workspace_state('00000000-0000-4000-8000-000000000001','e2etest-member')->>'topic',true);
select set_config('request.jwt.claims','{"sub":"e2etest-member","role":"authenticated","aud":"workspace-fixture","iss":"https://securetoken.google.com/workspace-fixture"}',true);
-- The workspace guards must still restrict the namespace in the presence of
-- permissive policies belonging to a different feature.
create policy fixture_read on realtime.messages for select to authenticated using (true);
create policy fixture_write on realtime.messages for insert to authenticated with check (true);
set local role authenticated;
do $$ declare previous_topic text:=realtime.topic(); begin
  assert workspace_private.allowed_topic();
  assert not has_function_privilege(current_user,'public.workspace_post(uuid,text,text,uuid)','EXECUTE');
  assert not has_table_privilege(current_user,'public.team_messages','SELECT');
  insert into realtime.messages(topic,extension) values(realtime.topic(),'presence');
  begin insert into realtime.messages(topic,extension) values(realtime.topic(),'broadcast'); raise exception 'Client published a durable event';
    exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claims','{"sub":"e2etest-other","role":"authenticated","aud":"workspace-fixture","iss":"https://securetoken.google.com/workspace-fixture"}',true);
  assert not workspace_private.allowed_topic();
  assert not exists(select from realtime.messages);
  perform set_config('realtime.topic','other-feature',true);
  assert not exists(select from realtime.messages);
  perform set_config('realtime.topic',previous_topic,true);
  perform set_config('request.jwt.claims','{"sub":"e2etest-member","role":"authenticated","aud":"other-project","iss":"https://securetoken.google.com/other-project"}',true);
  assert not workspace_private.allowed_topic();
end $$;
reset role;
do $$
declare team constant uuid:='00000000-0000-4000-8000-000000000001'; previous text:=realtime.topic();
begin
  perform public.remove_team_member('e2etest-lead',team,'e2etest-member');
  assert public.workspace_state(team,'e2etest-lead')->>'topic' <> previous;
  assert public.workspace_activity(team,'e2etest-lead')->0->>'action'='removed';
  assert (select actor_uid from public.team_activity where team_id=team and action='removed')='e2etest-lead';
  begin perform public.workspace_post(team,'e2etest-member','Removed',gen_random_uuid()); raise exception 'Removed member posted';
    exception when insufficient_privilege then null; end;
  update public.teams set archived_at=now() where id=team;
  assert public.workspace_activity(team,'e2etest-lead')->0->>'action'='archived';
  assert public.workspace_tasks(team,'e2etest-lead')->>'can_edit'='false';
  assert not exists(select from public.workspace_inbox('e2etest-lead'));
  begin perform public.workspace_messages(team,'e2etest-lead'); raise exception 'Archived chat accessible';
    exception when sqlstate 'P0001' then if sqlerrm='Archived chat accessible' then raise; end if; end;
  delete from public.teams where id=team;
  assert not exists(select from public.team_activity where team_id=team);
end $$;
rollback;
