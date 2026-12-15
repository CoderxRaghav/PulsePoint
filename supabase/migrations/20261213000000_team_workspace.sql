begin;

-- This schema is outside the PostgREST exposed schemas. Its settings row is
-- intentionally absent until an operator configures a verified Firebase project.
create schema workspace_private;
revoke all on schema workspace_private from public, anon, authenticated;
create table workspace_private.realtime_config (
  singleton boolean primary key default true check (singleton),
  firebase_project_id text not null check (firebase_project_id ~ '^[a-z0-9][a-z0-9-]{3,62}$')
);
revoke all on workspace_private.realtime_config from public, anon, authenticated, service_role;

alter table public.teams add column workspace_epoch uuid not null default gen_random_uuid();
alter table public.team_members add column last_read_message bigint not null default 0;

create table public.team_messages (
  id bigint generated always as identity primary key,
  team_id uuid not null references public.teams on delete cascade,
  sender_uid text not null,
  client_key uuid not null,
  body text not null check (char_length(body) between 1 and 2000 and body ~ '[^[:space:]]'),
  created_at timestamptz not null default clock_timestamp(),
  unique (team_id, sender_uid, client_key)
);
create index team_messages_history on public.team_messages(team_id, id desc);
create index team_messages_rate on public.team_messages(team_id, sender_uid, created_at desc);

create table public.team_activity (
  id bigint generated always as identity primary key,
  team_id uuid not null references public.teams on delete cascade,
  actor_uid text not null,
  action text not null check (action in ('created','updated','assigned','status','deleted','joined','removed','left','leadership','archived')),
  task_title text,
  target_uid text,
  status text,
  created_at timestamptz not null default clock_timestamp()
);
create index team_activity_history on public.team_activity(team_id, id desc);

alter table public.team_messages enable row level security;
alter table public.team_activity enable row level security;
-- Default deny for all browser roles. Service RPCs below perform membership checks.
revoke all on public.team_messages, public.team_activity from public, anon, authenticated, service_role;
revoke all on sequence public.team_messages_id_seq, public.team_activity_id_seq from public, anon, authenticated, service_role;

create function workspace_private.topic(team uuid, epoch uuid) returns text
language sql immutable strict set search_path = '' as $$
  select 'team:' || team::text || ':' || epoch::text
$$;

-- Lock the same parent row as membership RPCs. Sequence allocation, read markers,
-- archive and task permissions are consequently ordered within each team.
create function workspace_private.authorize(team uuid, actor text, allow_archived boolean default false)
returns public.teams language plpgsql set search_path = '' as $$
declare t public.teams;
begin
  select * into t from public.teams where id = team for update;
  if not found then raise sqlstate 'P0002' using message = 'Team not found'; end if;
  if not exists (select from public.team_members where team_id = team and user_uid = actor) then
    raise insufficient_privilege;
  end if;
  if t.archived_at is not null and not allow_archived then
    raise sqlstate 'P0001' using message = 'Team is archived';
  end if;
  return t;
end $$;

create function workspace_private.notify(room text, kind text) returns void
language plpgsql set search_path = '' as $$
begin
  if exists (select from workspace_private.realtime_config) then
    perform realtime.send('{}'::jsonb, kind, room, true);
  end if;
end $$;

create function workspace_private.person(uid text) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('name', coalesce(info->>'fullName', 'Private member'), 'photo', info->>'photoUrl')
  from (select (select p.profile from public.profiles p where p.uid = $1
                and (p.profile->'visibleToStudents') is distinct from 'false'::jsonb) info) p
$$;

create function workspace_private.message_json(m public.team_messages, viewer text) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('id', m.id::text, 'body', m.body, 'at', m.created_at,
    'sender', workspace_private.person(m.sender_uid), 'mine', m.sender_uid = viewer,
    'key', case when m.sender_uid = viewer then m.client_key end)
$$;

create function public.workspace_post(team uuid, actor text, body text, client_key uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare t public.teams; m public.team_messages;
begin
  t := workspace_private.authorize(team, actor);
  select * into m from public.team_messages x where x.team_id = team and x.sender_uid = actor and x.client_key = $4;
  if found then
    if m.body is distinct from body then raise sqlstate 'P0001' using message = 'Message key already used'; end if;
  else
    if (select count(*) from public.team_messages x where x.team_id = team and x.sender_uid = actor
        and x.created_at > clock_timestamp() - interval '1 minute') >= 30 then
      raise sqlstate 'PT429' using message = 'Message limit reached';
    end if;
    insert into public.team_messages(team_id,sender_uid,body,client_key) values (team,actor,$3,$4) returning * into m;
    perform workspace_private.notify(workspace_private.topic(team,t.workspace_epoch), 'messages');
  end if;
  return workspace_private.message_json(m,actor);
end $$;

create function public.workspace_messages(team uuid, actor text, before_id bigint default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform workspace_private.authorize(team, actor);
  return (select coalesce(jsonb_agg(workspace_private.message_json(m,actor) order by m.id), '[]')
    from (select x.* from public.team_messages x where x.team_id = team and (before_id is null or x.id < before_id)
          order by x.id desc limit 40) m);
end $$;

create function public.workspace_mark_read(team uuid, actor text, message_id bigint) returns void
language plpgsql security definer set search_path = '' as $$
declare t public.teams;
begin
  t := workspace_private.authorize(team, actor);
  if not exists (select from public.team_messages where team_id = team and id = message_id) then
    raise invalid_parameter_value;
  end if;
  update public.team_members set last_read_message = message_id
    where team_id = team and user_uid = actor and last_read_message < message_id;
  if found then perform workspace_private.notify(workspace_private.topic(team,t.workspace_epoch), 'reads'); end if;
end $$;

create function public.workspace_inbox(actor text) returns table(team_id uuid, topic text, unread bigint)
language sql stable security definer set search_path = '' as $$
  select t.id, case when exists (select from workspace_private.realtime_config)
    then workspace_private.topic(t.id,t.workspace_epoch) end,
    (select count(*) from public.team_messages x where x.team_id = t.id and x.id > m.last_read_message and x.sender_uid <> actor)
  from public.team_members m join public.teams t on t.id = m.team_id
  where m.user_uid = actor and t.archived_at is null
$$;

create function public.workspace_state(team uuid, actor text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare t public.teams;
begin
  t := workspace_private.authorize(team,actor);
  return jsonb_build_object(
    'topic', case when exists (select from workspace_private.realtime_config) then workspace_private.topic(team,t.workspace_epoch) end,
    'self', (select id from public.team_members where team_id = team and user_uid = actor),
    'roster', (select jsonb_agg(workspace_private.person(m.user_uid) || jsonb_build_object('id',m.id) order by m.joined_at)
               from public.team_members m where m.team_id = team),
    'unread', (select count(*) from public.team_messages x join public.team_members m on m.team_id=x.team_id
      where x.team_id=team and m.user_uid=actor and x.id>m.last_read_message and x.sender_uid<>actor));
end $$;

create function public.workspace_activity(team uuid, actor text, before_id bigint default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform workspace_private.authorize(team, actor,true);
  return (select coalesce(jsonb_agg(jsonb_build_object('id', a.id::text, 'at',a.created_at,'action',a.action,
    'actor',workspace_private.person(a.actor_uid)->>'name','title',a.task_title,'status',a.status,
    'target',case when a.target_uid is not null then workspace_private.person(a.target_uid)->>'name' end)
    order by a.id desc), '[]') from (select * from public.team_activity where team_id = team
    and (before_id is null or id < before_id) order by id desc limit 30) a);
end $$;

create function workspace_private.task_json(task public.team_tasks) returns jsonb
language sql stable set search_path = '' as $$
  select to_jsonb(task) || jsonb_build_object('assignee_name',case when task.assignee_uid is not null
    then workspace_private.person(task.assignee_uid)->>'name' end)
$$;

create function public.workspace_tasks(team uuid, actor text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare t public.teams;
begin
  t := workspace_private.authorize(team,actor,true);
  return jsonb_build_object('can_edit',t.archived_at is null,'tasks',
    (select coalesce(jsonb_agg(workspace_private.task_json(x) order by
      case x.status when 'todo' then 0 when 'in_progress' then 1 else 2 end,x.created_at,x.id),'[]')
     from public.team_tasks x where x.team_id=team));
end $$;

-- Keep version comparisons valid even for rapid consecutive edits.
create or replace function public.set_team_tasks_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := greatest(clock_timestamp(),old.updated_at + interval '1 microsecond');
  return new;
end $$;

-- One activity per task mutation. A no-op edit creates no event. Older API
-- callers may omit the version, while interactive edits compare updated_at.
create function public.workspace_task(team uuid, actor text, operation text, task uuid, patch jsonb, expected timestamptz)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare t public.teams; previous public.team_tasks; result public.team_tasks; kind text;
begin
  t := workspace_private.authorize(team,actor);
  if operation not in ('create','edit','delete') or operation is null then raise invalid_parameter_value; end if;
  if operation <> 'create' then
    select * into previous from public.team_tasks where id = task and team_id = team for update;
    if not found then raise sqlstate 'P0002' using message = 'Task not found'; end if;
  end if;
  if t.leader_uid <> actor and (operation <> 'edit' or previous.assignee_uid is distinct from actor
     or jsonb_typeof(patch) is distinct from 'object' or patch - 'status' <> '{}' or not (patch ? 'status')) then
    raise insufficient_privilege;
  end if;
  if expected is not null and previous.updated_at is distinct from expected then
    raise sqlstate 'PT409' using message = 'Task has changed';
  end if;
  if patch->>'assigneeUid' is not null and not exists (select from public.team_members
      where team_id = team and user_uid = patch->>'assigneeUid') then raise invalid_parameter_value; end if;
  if operation = 'create' then
    insert into public.team_tasks(team_id,created_by,title,details,assignee_uid,due_date)
      values (team,actor,patch->>'title',coalesce(patch->>'details',''),patch->>'assigneeUid',(patch->>'dueDate')::date)
      returning * into result;
    kind := 'created';
  elsif operation = 'delete' then
    delete from public.team_tasks where id = task returning * into result;
    kind := 'deleted';
  else
    result := previous;
    if patch ? 'status' then result.status := patch->>'status'; end if;
    if patch ? 'title' then result.title := patch->>'title'; end if;
    if patch ? 'details' then result.details := patch->>'details'; end if;
    if patch ? 'assigneeUid' then result.assignee_uid := patch->>'assigneeUid'; end if;
    if patch ? 'dueDate' then result.due_date := (patch->>'dueDate')::date; end if;
    if result is not distinct from previous then return workspace_private.task_json(result); end if;
    kind := case when result.status <> previous.status then 'status'
      when result.assignee_uid is distinct from previous.assignee_uid then 'assigned' else 'updated' end;
    update public.team_tasks set status=result.status,title=result.title,details=result.details,
      assignee_uid=result.assignee_uid,due_date=result.due_date where id=task returning * into result;
  end if;
  insert into public.team_activity(team_id,actor_uid,action,task_title,target_uid,status)
    values (team,actor,kind,result.title,result.assignee_uid,result.status);
  perform workspace_private.notify(workspace_private.topic(team,t.workspace_epoch), 'tasks');
  return workspace_private.task_json(result);
end $$;

-- Retain the existing atomic membership implementation and capture its verified
-- actor transaction-locally so a voluntary departure is distinguishable from removal.
alter function public.remove_team_member(text,uuid,text) set schema workspace_private;
revoke all on function workspace_private.remove_team_member(text,uuid,text) from service_role;
create function public.remove_team_member(p_actor_uid text,p_team_id uuid,p_user_uid text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform set_config('pulsepoint.member_actor',p_actor_uid,true);
  return workspace_private.remove_team_member(p_actor_uid,p_team_id,p_user_uid);
end $$;

create function workspace_private.membership_event() returns trigger
language plpgsql security definer set search_path = '' as $$
declare t public.teams; actor text; room text;
begin
  select * into t from public.teams where id = coalesce(new.team_id,old.team_id);
  if not found then return null; end if; -- Team deletion cascades discard history.
  room := workspace_private.topic(t.id,t.workspace_epoch);
  if tg_op = 'INSERT' then
    new.last_read_message := coalesce((select max(id) from public.team_messages where team_id=t.id),0);
    insert into public.team_activity(team_id,actor_uid,action) values (t.id,new.user_uid,'joined');
    perform workspace_private.notify(room,'roster');
    return new;
  end if;
  actor := coalesce(nullif(current_setting('pulsepoint.member_actor',true),''),old.user_uid);
  insert into public.team_activity(team_id,actor_uid,action,target_uid)
    values (t.id,actor,case when actor = old.user_uid then 'left' else 'removed' end,old.user_uid);
  -- Notify cached subscribers only to re-authorize. All subsequent events use
  -- a fresh epoch. The removed user cannot discover or subscribe to that epoch.
  perform workspace_private.notify(room,'roster');
  update public.teams set workspace_epoch = gen_random_uuid() where id=t.id;
  return old;
end $$;
create trigger workspace_join before insert on public.team_members for each row execute function workspace_private.membership_event();
create trigger workspace_depart after delete on public.team_members for each row execute function workspace_private.membership_event();

create function workspace_private.team_event() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.archived_at is distinct from old.archived_at or new.leader_uid <> old.leader_uid then
    insert into public.team_activity(team_id,actor_uid,action,target_uid) values
      (old.id,old.leader_uid,case when new.archived_at is distinct from old.archived_at then 'archived' else 'leadership' end,new.leader_uid);
    perform workspace_private.notify(workspace_private.topic(old.id,old.workspace_epoch),'roster');
    new.workspace_epoch := gen_random_uuid();
  end if;
  return new;
end $$;
create trigger workspace_team_event before update of archived_at,leader_uid on public.teams
  for each row execute function workspace_private.team_event();

create function workspace_private.allowed_topic() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select from workspace_private.realtime_config c
    join public.team_members m on m.user_uid = (select auth.jwt()->>'sub')
    join public.teams t on t.id = m.team_id
    where (select auth.jwt()->>'iss') = 'https://securetoken.google.com/' || c.firebase_project_id
    and (select auth.jwt()->>'aud') = c.firebase_project_id and (select auth.jwt()->>'role') = 'authenticated'
    and t.archived_at is null and workspace_private.topic(t.id,t.workspace_epoch) = (select realtime.topic())
  )
$$;
revoke all on all functions in schema workspace_private from public,anon,authenticated;
grant usage on schema workspace_private to authenticated;
grant execute on function workspace_private.allowed_topic() to authenticated;
-- Protect this namespace even if another feature installs permissive policies.
create policy workspace_identity_guard on realtime.messages as restrictive for all to public
using ((coalesce(topic,'') not like 'team:%' and coalesce((select realtime.topic()),'') not like 'team:%')
  or current_user = 'authenticated')
with check ((coalesce(topic,'') not like 'team:%' and coalesce((select realtime.topic()),'') not like 'team:%')
  or current_user = 'authenticated');
create policy workspace_read_guard on realtime.messages as restrictive for select to authenticated
using ((coalesce(topic,'') not like 'team:%' and coalesce((select realtime.topic()),'') not like 'team:%') or
  (extension in ('presence','broadcast') and topic = (select realtime.topic()) and (select workspace_private.allowed_topic())));
create policy workspace_write_guard on realtime.messages as restrictive for insert to authenticated
with check ((coalesce(topic,'') not like 'team:%' and coalesce((select realtime.topic()),'') not like 'team:%') or
  (extension = 'presence' and topic = (select realtime.topic()) and (select workspace_private.allowed_topic())));
create policy workspace_read on realtime.messages for select to authenticated
using (extension in ('presence','broadcast') and (select workspace_private.allowed_topic()));
create policy workspace_track on realtime.messages for insert to authenticated
with check (extension = 'presence' and (select workspace_private.allowed_topic()));

revoke all on function public.workspace_messages(uuid,text,bigint),public.workspace_activity(uuid,text,bigint),
  public.workspace_post(uuid,text,text,uuid),public.workspace_mark_read(uuid,text,bigint),
  public.workspace_inbox(text),public.workspace_state(uuid,text),public.workspace_tasks(uuid,text),public.workspace_task(uuid,text,text,uuid,jsonb,timestamptz),
  public.remove_team_member(text,uuid,text) from public, anon, authenticated;
grant execute on function public.workspace_messages(uuid,text,bigint),public.workspace_activity(uuid,text,bigint),
  public.workspace_post(uuid,text,text,uuid),public.workspace_mark_read(uuid,text,bigint),
  public.workspace_inbox(text),public.workspace_state(uuid,text),public.workspace_tasks(uuid,text),public.workspace_task(uuid,text,text,uuid,jsonb,timestamptz),
  public.remove_team_member(text,uuid,text) to service_role;
commit;
