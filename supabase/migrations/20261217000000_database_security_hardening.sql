-- Additive hardening after the eight installed migrations. Environment neutral:
-- Firebase identity remains in server env / workspace_private.realtime_config.
-- Run the documented preflight and export its evidence before applying.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

create table workspace_private.security_hardening_20261217 (
  singleton boolean primary key default true check (singleton),
  applied boolean not null default false,
  created_at timestamptz not null default clock_timestamp(),
  rollback_commands jsonb not null check (jsonb_typeof(rollback_commands) = 'array')
);
alter table workspace_private.security_hardening_20261217 enable row level security;
revoke all on workspace_private.security_hardening_20261217 from public, anon, authenticated, service_role;

-- Save exact pre-change ACLs (including column grants and grant options), policies
-- and the affected postgres default ACLs. No user data or credentials are copied.
-- Rollback deliberately retains the additive archive RPC for app compatibility.
do $$
declare
  obj record;
  col record;
  permission record;
  policy record;
  scope record;
  commands text[] := '{}';
  role_sql text;
  schema_sql text;
  object_sql text;
  target_tables text[] := array[
    'profiles','hackathons','hackathon_sync_state','saved_hackathons','teams',
    'projects','team_members','team_required_skills','team_join_requests',
    'match_feedback','team_tasks','hackathon_suggestions','hackathon_audit_log',
    'team_messages','team_activity'
  ];
begin
  if current_user <> 'postgres' or current_setting('server_version_num')::int < 170000 then
    raise exception 'Hardening requires the inspected postgres owner and PostgreSQL 17 or newer';
  end if;
  if (select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace
      where n.nspname='public' and c.relname=any(target_tables) and c.relkind='r'
      and c.relowner=(select oid from pg_roles where rolname='postgres') and c.relrowsecurity) <> 15 then
    raise exception 'Application relation ownership/RLS drift: inspect before proceeding';
  end if;
  if to_regprocedure('public.archive_team(text,uuid)') is not null then
    raise exception 'archive_team already exists: inspect before proceeding';
  end if;
  if exists(select from pg_class where relnamespace='public'::regnamespace and relkind='r' and relname<>all(target_tables))
      or (select count(*) from pg_proc where pronamespace in ('public'::regnamespace,'workspace_private'::regnamespace))<>33 then
    raise exception 'Application table/function inventory drift: inspect before proceeding';
  end if;
  if exists (select from pg_policies where schemaname='public' and tablename=any(target_tables)
      and policyname not in (
        'Firebase users can read their own profile','Firebase users can create their own profile',
        'Firebase users can update their own profile','Users can read own saved hackathons',
        'Users can save hackathons','Users can delete own saved hackathons',
        'Allow public read access to hackathons','Allow public read access to sync state')) then
    raise exception 'Unreviewed application policies: inspect before proceeding';
  end if;
  if not exists (select from pg_class where oid='storage.objects'::regclass and relrowsecurity) then
    raise exception 'Storage RLS prerequisite missing';
  end if;

  for obj in select c.oid,c.relname,c.relacl from pg_class c join pg_namespace n on n.oid=c.relnamespace
      where n.nspname='public' and c.relname=any(target_tables) order by c.relname loop
    commands := array_append(commands,format('revoke all on table public.%I from public,anon,authenticated,service_role',obj.relname));
    for col in select attname,attacl from pg_attribute where attrelid=obj.oid and attnum>0 and not attisdropped order by attnum loop
      commands := array_append(commands,format('revoke all (%I) on table public.%I from public,anon,authenticated,service_role',col.attname,obj.relname));
      for permission in select a.*,r.rolname from aclexplode(case when cardinality(col.attacl)>0 then col.attacl end) a
          left join pg_roles r on r.oid=a.grantee where a.grantee=0 or r.rolname in ('anon','authenticated','service_role') loop
        role_sql := case when permission.grantee=0 then 'public' else quote_ident(permission.rolname) end;
        commands := array_append(commands,format('grant %s (%I) on table public.%I to %s%s',permission.privilege_type,col.attname,obj.relname,role_sql,
          case when permission.is_grantable then ' with grant option' else '' end));
      end loop;
    end loop;
    for permission in select a.*,r.rolname from aclexplode(case when cardinality(obj.relacl)>0 then obj.relacl end) a
        left join pg_roles r on r.oid=a.grantee where a.grantee=0 or r.rolname in ('anon','authenticated','service_role') loop
      role_sql := case when permission.grantee=0 then 'public' else quote_ident(permission.rolname) end;
      commands := array_append(commands,format('grant %s on table public.%I to %s%s',permission.privilege_type,obj.relname,role_sql,
        case when permission.is_grantable then ' with grant option' else '' end));
    end loop;
  end loop;

  for obj in select c.oid,c.relname,c.relacl from pg_class c join pg_namespace n on n.oid=c.relnamespace
      where n.nspname='public' and c.relkind='S' and c.relname in ('team_messages_id_seq','team_activity_id_seq') loop
    commands := array_append(commands,format('revoke all on sequence public.%I from public,anon,authenticated,service_role',obj.relname));
    for permission in select a.*,r.rolname from aclexplode(case when cardinality(obj.relacl)>0 then obj.relacl end) a
        left join pg_roles r on r.oid=a.grantee where a.grantee=0 or r.rolname in ('anon','authenticated','service_role') loop
      role_sql := case when permission.grantee=0 then 'public' else quote_ident(permission.rolname) end;
      commands := array_append(commands,format('grant %s on sequence public.%I to %s%s',permission.privilege_type,obj.relname,role_sql,
        case when permission.is_grantable then ' with grant option' else '' end));
    end loop;
  end loop;

  for obj in select p.oid,p.oid::regprocedure::text as signature,p.proacl,p.proowner
      from pg_proc p join pg_namespace n on n.oid=p.pronamespace
      where n.nspname in ('public','workspace_private') order by p.oid loop
    if obj.proowner <> (select oid from pg_roles where rolname='postgres') then
      raise exception 'Unreviewed function ownership: %',obj.signature;
    end if;
    commands := array_append(commands,format('revoke all on function %s from public,anon,authenticated,service_role',obj.signature));
    for permission in select a.*,r.rolname from aclexplode(coalesce(obj.proacl,acldefault('f',obj.proowner))) a
        left join pg_roles r on r.oid=a.grantee where a.grantee=0 or r.rolname in ('anon','authenticated','service_role') loop
      role_sql := case when permission.grantee=0 then 'public' else quote_ident(permission.rolname) end;
      commands := array_append(commands,format('grant execute on function %s to %s%s',obj.signature,role_sql,
        case when permission.is_grantable then ' with grant option' else '' end));
    end loop;
  end loop;

  for policy in select * from pg_policies where schemaname='public' and tablename=any(target_tables) order by tablename,policyname loop
    commands := array_append(commands,format('drop policy if exists %I on public.%I',policy.policyname,policy.tablename));
    commands := array_append(commands,format('create policy %I on public.%I as %s for %s to %s%s%s',
      policy.policyname,policy.tablename,policy.permissive,policy.cmd,
      (select string_agg(case when r='public' then 'public' else quote_ident(r) end,',') from unnest(policy.roles) r),
      case when policy.qual is not null then ' using ('||policy.qual||')' else '' end,
      case when policy.with_check is not null then ' with check ('||policy.with_check||')' else '' end));
  end loop;
  commands := array_append(commands,'drop policy if exists pulsepoint_server_uploads_only on storage.objects');

  for scope in select * from (values (''::text,'f'::"char",'functions'),('public','f'::"char",'functions'),
      ('public','r'::"char",'tables'),('public','S'::"char",'sequences')) s(schema_name,kind,kind_sql) loop
    schema_sql := case when scope.schema_name='' then '' else ' in schema '||quote_ident(scope.schema_name) end;
    object_sql := 'alter default privileges for role postgres'||schema_sql;
    commands := array_append(commands,object_sql||' revoke all on '||scope.kind_sql||' from public,anon,authenticated,service_role');
    for permission in select a.*,r.rolname from aclexplode(coalesce(
        (select d.defaclacl from pg_default_acl d where d.defaclrole=(select oid from pg_roles where rolname='postgres')
          and d.defaclobjtype=scope.kind and d.defaclnamespace=case when scope.schema_name='' then 0 else 'public'::regnamespace::oid end),
        case when scope.schema_name='' then acldefault(scope.kind,(select oid from pg_roles where rolname='postgres')) end)) a
        left join pg_roles r on r.oid=a.grantee where a.grantee=0 or r.rolname in ('anon','authenticated','service_role') loop
      role_sql := case when permission.grantee=0 then 'public' else quote_ident(permission.rolname) end;
      commands := array_append(commands,object_sql||format(' grant %s on %s to %s%s',permission.privilege_type,scope.kind_sql,role_sql,
        case when permission.is_grantable then ' with grant option' else '' end));
    end loop;
  end loop;
  insert into workspace_private.security_hardening_20261217(rollback_commands) values (to_jsonb(commands));
end $$;

-- Clear table AND independently granted column privileges. RLS alone does not
-- constrain TRUNCATE, REFERENCES, TRIGGER or MAINTAIN privileges.
do $$
declare obj record; col record;
begin
  for obj in select c.oid,c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace
      where n.nspname='public' and c.relkind='r' and c.relname in (
        'profiles','hackathons','hackathon_sync_state','saved_hackathons','teams','projects','team_members',
        'team_required_skills','team_join_requests','match_feedback','team_tasks','hackathon_suggestions',
        'hackathon_audit_log','team_messages','team_activity') loop
    execute format('revoke all on table public.%I from public,anon,authenticated,service_role',obj.relname);
    for col in select attname from pg_attribute where attrelid=obj.oid and attnum>0 and not attisdropped loop
      execute format('revoke all (%I) on table public.%I from public,anon,authenticated,service_role',col.attname,obj.relname);
    end loop;
  end loop;
  for obj in select policyname,tablename from pg_policies where schemaname='public' and tablename in (
      'profiles','hackathons','hackathon_sync_state','saved_hackathons','teams','projects','team_members',
      'team_required_skills','team_join_requests','match_feedback','team_tasks','hackathon_suggestions',
      'hackathon_audit_log','team_messages','team_activity') loop
    execute format('drop policy %I on public.%I',obj.policyname,obj.tablename);
  end loop;
end $$;

-- Actual application dependencies plus ownership-checked fixture cleanup.
grant select,insert,update,delete on public.profiles,public.hackathons,public.hackathon_suggestions to service_role;
grant select,insert,delete on public.saved_hackathons,public.match_feedback,public.hackathon_audit_log to service_role;
grant select,delete on public.teams to service_role;
grant select on public.projects,public.team_members,public.team_required_skills,
  public.team_join_requests,public.team_tasks,public.hackathon_sync_state to service_role;
revoke all on sequence public.team_messages_id_seq,public.team_activity_id_seq from public,anon,authenticated,service_role;

-- Existing SECURITY DEFINER functions retain owner access; browser RPCs cannot
-- supply their own actor UID. Trigger helpers need no direct caller grants.
revoke all on all functions in schema public,workspace_private from public,anon,authenticated,service_role;
grant execute on function public.acquire_hackathon_sync_lock(),
  public.release_hackathon_sync_lock(uuid,text,boolean,integer,integer,integer,integer,integer,text,jsonb),
  public.create_team_with_project(text,jsonb,jsonb,jsonb),public.accept_team_join_request(text,uuid),
  public.decide_team_join_request(text,uuid,text),public.transfer_team_leadership(text,uuid,text),
  public.create_team_join_request(text,uuid,text,text),public.update_team_with_project(text,uuid,jsonb,jsonb,jsonb),
  public.remove_team_member(text,uuid,text),public.archive_expired_hackathons(),
  public.workspace_messages(uuid,text,bigint),public.workspace_activity(uuid,text,bigint),
  public.workspace_post(uuid,text,text,uuid),public.workspace_mark_read(uuid,text,bigint),
  public.workspace_inbox(text),public.workspace_state(uuid,text),public.workspace_tasks(uuid,text),
  public.workspace_task(uuid,text,text,uuid,jsonb,timestamptz) to service_role;
grant execute on function workspace_private.allowed_topic() to authenticated;

create function public.archive_team(p_actor_uid text,p_team_id uuid) returns uuid
language plpgsql security definer set search_path='' as $$
declare archived uuid;
begin
  update public.teams set archived_at=clock_timestamp(),recruitment_status='closed',positions_open=0
    where id=p_team_id and leader_uid=p_actor_uid and archived_at is null returning id into archived;
  if archived is null then raise insufficient_privilege; end if;
  return archived;
end $$;
revoke all on function public.archive_team(text,uuid) from public,anon,authenticated;
grant execute on function public.archive_team(text,uuid) to service_role;

-- Per-schema REVOKE cannot negate the implicit global PUBLIC EXECUTE default.
alter default privileges for role postgres revoke execute on functions from public;
alter default privileges for role postgres in schema public revoke all on functions from public,anon,authenticated,service_role;
alter default privileges for role postgres in schema public revoke all on tables from public,anon,authenticated,service_role;
alter default privileges for role postgres in schema public revoke all on sequences from public,anon,authenticated,service_role;
-- Platform-owned supabase_admin defaults and managed table ACLs are not altered.

-- Public bucket downloads remain public; all client object operations for app
-- uploads must pass the validated server endpoints, even if a permissive policy
-- is added later. Service-role uploads do not match this policy's target roles.
create policy pulsepoint_server_uploads_only on storage.objects as restrictive for all to anon,authenticated
  using (bucket_id not in ('team-logos','profile-photos'))
  with check (bucket_id not in ('team-logos','profile-photos'));

update workspace_private.security_hardening_20261217 set applied=true where singleton;
notify pgrst,'reload schema';
commit;
