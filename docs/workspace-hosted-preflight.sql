-- READ-ONLY catalog inventory. Run manually ONLY in the verified E2E project's
-- SQL Editor. Results need comparison with the seven baseline migrations.
-- Object existence alone does not establish that a migration was applied.
begin read only;

select current_database(), current_user, version(),
       to_regclass('supabase_migrations.schema_migrations') as migration_ledger;
-- If a ledger exists, inspect it separately. Manual SQL Editor applications
-- may not have recorded migration versions.
-- The database name (usually postgres) is NOT proof of the project identity.
-- Record the E2E project reference from the dashboard alongside this output.
-- If the ledger exists, a separate read-only query is:
-- select version from supabase_migrations.schema_migrations order by version;

with expected(name) as (values
  ('profiles'), ('hackathons'), ('hackathon_sync_state'), ('saved_hackathons'),
  ('teams'), ('projects'), ('team_members'), ('team_required_skills'),
  ('team_join_requests'), ('match_feedback'), ('team_tasks'),
  ('hackathon_suggestions'), ('hackathon_audit_log')
)
select e.name, c.oid is not null as present, c.relrowsecurity,
       pg_get_userbyid(c.relowner) as owner, c.relacl
from expected e
left join pg_namespace n on n.nspname = 'public'
left join pg_class c on c.relnamespace = n.oid and c.relname = e.name
order by e.name;

-- Function presence is a dependency check, not proof of matching definitions.
-- Compare the definitions/ACLs below against the FINAL baseline after #1-#7.
with expected(migration, signature) as (values
  ('20261102000000', 'public.set_profile_updated_at()'),
  ('20261107000000', 'public.set_hackathons_updated_at()'),
  ('20261107190000', 'public.acquire_hackathon_sync_lock()'),
  ('20261107190000', 'public.release_hackathon_sync_lock(uuid,text,boolean,integer,integer,integer,integer,integer,text,jsonb)'),
  ('20261112000000', 'public.set_team_formation_updated_at()'),
  ('20261112000000', 'public.create_team_with_project(text,jsonb,jsonb,jsonb)'),
  ('20261112000000', 'public.accept_team_join_request(text,uuid)'),
  ('20261112000000', 'public.decide_team_join_request(text,uuid,text)'),
  ('20261112000000', 'public.remove_team_member(text,uuid,text)'),
  ('20261112000000', 'public.transfer_team_leadership(text,uuid,text)'),
  ('20261112000000', 'public.create_team_join_request(text,uuid,text,text)'),
  ('20261112000000', 'public.update_team_with_project(text,uuid,jsonb,jsonb,jsonb)'),
  ('20261116000000', 'public.set_team_tasks_updated_at()'),
  ('20261117000000', 'public.archive_expired_hackathons()'),
  ('20261117000000', 'public.set_hackathon_suggestions_updated_at()')
)
select migration, signature, to_regprocedure(signature) is not null as present
from expected order by migration, signature;

select table_name, column_name, data_type, udt_name, is_nullable, column_default
from information_schema.columns
where table_schema = 'public'
order by table_name, ordinal_position;

select conrelid::regclass as relation, conname, pg_get_constraintdef(oid) as definition
from pg_constraint where connamespace = 'public'::regnamespace
order by conrelid::regclass::text, conname;

select tablename, indexname, indexdef from pg_indexes
where schemaname = 'public' order by tablename, indexname;

select tgrelid::regclass as relation, tgname, pg_get_triggerdef(oid) as definition
from pg_trigger where not tgisinternal
and tgrelid in (select c.oid from pg_class c join pg_namespace n on n.oid=c.relnamespace
               where n.nspname='public')
order by tgrelid::regclass::text, tgname;

select p.oid::regprocedure as signature, pg_get_userbyid(p.proowner) as owner,
       p.prosecdef, p.proconfig, p.proacl, pg_get_functiondef(p.oid) as definition
from pg_proc p join pg_namespace n on n.oid=p.pronamespace
where n.nspname in ('public','workspace_private') and p.prokind='f'
and not exists (select from pg_depend d where d.classid='pg_proc'::regclass
                and d.objid=p.oid and d.deptype='e')
order by p.oid::regprocedure::text;

select schemaname, tablename, policyname, permissive, roles, cmd, qual, with_check
from pg_policies where schemaname in ('public','workspace_private','realtime','storage')
order by schemaname, tablename, policyname;

select table_schema, table_name, grantee, privilege_type
from information_schema.table_privileges
where table_schema in ('public','workspace_private','realtime')
order by table_schema, table_name, grantee, privilege_type;

select table_schema, table_name, column_name, grantee, privilege_type
from information_schema.column_privileges where table_schema='public'
order by table_name,column_name,grantee,privilege_type;

-- Include raw schema/default ACLs and effective EXECUTE privileges: a NULL
-- function ACL can still mean PUBLIC EXECUTE through PostgreSQL defaults.
select nspname, pg_get_userbyid(nspowner) as owner, nspacl
from pg_namespace where nspname in ('public','workspace_private','realtime','auth')
order by nspname;
select pg_get_userbyid(d.defaclrole) as owner, n.nspname, d.defaclobjtype, d.defaclacl
from pg_default_acl d left join pg_namespace n on n.oid=d.defaclnamespace
order by owner, n.nspname, d.defaclobjtype;
select p.oid::regprocedure as signature, r.rolname,
       has_function_privilege(r.oid,p.oid,'EXECUTE') as can_execute
from pg_proc p join pg_namespace n on n.oid=p.pronamespace
cross join pg_roles r
where n.nspname in ('public','workspace_private') and p.prokind='f'
and r.rolname in ('anon','authenticated','service_role')
and (p.proname like 'workspace_%' or p.proname in (
  'allowed_topic','remove_team_member','create_team_with_project',
  'accept_team_join_request','decide_team_join_request','transfer_team_leadership',
  'create_team_join_request','update_team_with_project',
  'acquire_hackathon_sync_lock','release_hackathon_sync_lock','archive_expired_hackathons'))
order by p.oid::regprocedure::text, r.rolname;
select c.oid::regclass as sequence, c.relacl
from pg_class c join pg_namespace n on n.oid=c.relnamespace
where c.relkind='S' and n.nspname in ('public','workspace_private')
order by c.oid::regclass::text;

select c.oid::regclass as relation, pg_get_userbyid(c.relowner) as owner,
       c.relrowsecurity, c.relacl
from pg_class c where c.oid=to_regclass('realtime.messages');
select to_regprocedure('auth.jwt()') as jwt_function,
       to_regprocedure('realtime.topic()') as topic_function,
       to_regprocedure('realtime.send(jsonb,text,text,boolean)') as send_function,
       current_setting('supautils.policy_grants', true) as delegated_policy_grants;
select extname, extversion from pg_extension where extname='supautils';
-- No pg_extension row or NULL setting alone is not proof that delegation is
-- absent. Do not attempt ALTER TABLE or managed-role grants to "test" ownership.
select has_function_privilege(current_user,
         to_regprocedure('realtime.send(jsonb,text,text,boolean)'), 'EXECUTE')
       as operator_can_execute_send;

-- Bucket configuration is required baseline state, not a schema definition.
-- Supabase supplies storage.buckets. Do not run local-platform.sql on hosted.
select id, name, public, file_size_limit, allowed_mime_types
from storage.buckets where id in ('team-logos','profile-photos') order by id;
-- team-logos: public=true, 5242880 bytes, JPEG/PNG/WebP/GIF (migration #4).
-- profile-photos is an existing app prerequisite, not created by these seven files.

-- Existing workspace objects mean this is no longer a clean pre-application state.
select to_regnamespace('workspace_private') as private_schema,
       to_regclass('public.team_messages') as messages,
       to_regclass('public.team_activity') as activity;

commit;

-- Additional READ-ONLY queries, run separately AFTER their tables are confirmed:
-- select source, status, metadata->>'approval_status' as approval_status
-- from public.hackathon_sync_state order by source;
-- Confirm global and the eight disabled external source rows from #2/#3.
-- Do not change or enable any source as part of this preflight.
--
-- select count(*) as leaders_without_membership
-- from public.teams t where not exists (
--   select from public.team_members m
--   where m.team_id=t.id and m.user_uid=t.leader_uid);
-- Expected: zero. A nonzero result blocks application pending reconciliation.
--
-- AFTER workspace application, as postgres:
-- select singleton, firebase_project_id from workspace_private.realtime_config;
-- Expected: zero rows until the separately authorized channel-test stage.
