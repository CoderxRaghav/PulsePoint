-- Read-only verification after hardening. Every FAIL must block release.
begin read only;
set local statement_timeout='30s';
with
application_tables as (
  select oid,relname from pg_class where relnamespace='public'::regnamespace and relkind='r' and relname in
  ('profiles','hackathons','hackathon_sync_state','saved_hackathons','teams','projects','team_members','team_required_skills',
   'team_join_requests','match_feedback','team_tasks','hackathon_suggestions','hackathon_audit_log','team_messages','team_activity')
),
browser_checks as (
  select t.relname,r.role,p.privilege,has_table_privilege(r.role,t.oid,p.privilege) as granted
  from application_tables t cross join (values('anon'),('authenticated')) r(role)
  cross join (values('SELECT'),('INSERT'),('UPDATE'),('DELETE'),('TRUNCATE'),('REFERENCES'),('TRIGGER'),('MAINTAIN')) p(privilege)
),
service_expectations(table_name,privileges) as (values
  ('profiles','SELECT,INSERT,UPDATE,DELETE'),('hackathons','SELECT,INSERT,UPDATE,DELETE'),('hackathon_suggestions','SELECT,INSERT,UPDATE,DELETE'),
  ('saved_hackathons','SELECT,INSERT,DELETE'),('match_feedback','SELECT,INSERT,DELETE'),('hackathon_audit_log','SELECT,INSERT,DELETE'),
  ('teams','SELECT,DELETE'),('projects','SELECT'),('team_members','SELECT'),('team_required_skills','SELECT'),('team_join_requests','SELECT'),
  ('team_tasks','SELECT'),('hackathon_sync_state','SELECT'),('team_messages',''),('team_activity','')
),
service_checks as (
  select e.table_name,p.privilege,has_table_privilege('service_role',t.oid,p.privilege) as actual,
    p.privilege=any(string_to_array(e.privileges,',')) as expected
  from service_expectations e join application_tables t on t.relname=e.table_name
  cross join (values('SELECT'),('INSERT'),('UPDATE'),('DELETE'),('TRUNCATE'),('REFERENCES'),('TRIGGER'),('MAINTAIN')) p(privilege)
),
functions as (
  select p.oid,p.oid::regprocedure::text as signature,n.nspname,p.proname,p.proconfig,p.prosecdef
  from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','workspace_private')
)
select 'browser_table_privileges' as check_name,case when count(*)=240 and not bool_or(granted) then 'PASS' else 'FAIL' end as status,
  jsonb_build_object('checks',count(*),'unexpected',coalesce(jsonb_agg(to_jsonb(b)) filter(where granted),'[]')) as evidence from browser_checks b
union all
select 'browser_column_privileges',case when not bool_or(has_any_column_privilege(r.role,t.oid,'SELECT,INSERT,UPDATE,REFERENCES')) then 'PASS' else 'FAIL' end,'{}'
from application_tables t cross join (values('anon'),('authenticated')) r(role)
union all
select 'service_privileges',case when count(*)=120 and bool_and(actual=expected) then 'PASS' else 'FAIL' end,
  coalesce(jsonb_agg(to_jsonb(s)) filter(where actual<>expected),'[]') from service_checks s
union all
select 'browser_function_boundary',case when bool_and(has_function_privilege(r.role,f.oid,'EXECUTE')=
  (r.role='authenticated' and f.nspname='workspace_private' and f.proname='allowed_topic')) then 'PASS' else 'FAIL' end,'{}'
from functions f cross join (values('anon'),('authenticated')) r(role)
union all
select 'service_function_boundary',case when bool_and(has_function_privilege('service_role',f.oid,'EXECUTE')=(f.nspname='public' and f.prosecdef)) then 'PASS' else 'FAIL' end,'{}'
from functions f
union all
select 'security_definer_paths',case when bool_and(proconfig @> array['search_path=""']) then 'PASS' else 'FAIL' end,'{}'
from functions where prosecdef
union all
select 'application_rls_policies',case when count(*)=0 then 'PASS' else 'FAIL' end,coalesce(jsonb_agg(to_jsonb(p)),'[]')
from pg_policies p where schemaname='public' and tablename in(select relname from application_tables)
union all
select 'storage_guard',case when count(*)=1 then 'PASS' else 'FAIL' end,coalesce(jsonb_agg(to_jsonb(p)),'[]')
from pg_policies p where schemaname='storage' and tablename='objects' and policyname='pulsepoint_server_uploads_only'
  and permissive='RESTRICTIVE' and cmd='ALL' and roles @> array['anon','authenticated']::name[]
union all
select 'identity_sequences',case when not bool_or(has_sequence_privilege(r.role,c.oid,'USAGE,SELECT,UPDATE')) then 'PASS' else 'FAIL' end,'{}'
from pg_class c cross join (values('anon'),('authenticated'),('service_role')) r(role)
where c.oid in ('public.team_messages_id_seq'::regclass,'public.team_activity_id_seq'::regclass)
union all
select 'archive_rpc',case when has_function_privilege('service_role','public.archive_team(text,uuid)','EXECUTE') then 'PASS' else 'FAIL' end,'{}'
union all
select 'hardening_marker',case when applied then 'PASS' else 'FAIL' end,jsonb_build_object('created_at',created_at,'rollback_commands',jsonb_array_length(rollback_commands))
from workspace_private.security_hardening_20261217 where singleton
union all
select 'firebase_database_gate','INFO',jsonb_build_object('rows',count(*),'configured_projects',coalesce(jsonb_agg(firebase_project_id),'[]'))
from workspace_private.realtime_config
union all
select 'default_privileges','REVIEW',coalesce(jsonb_agg(jsonb_build_object('owner',pg_get_userbyid(defaclrole),'schema',n.nspname,'kind',defaclobjtype,'acl',defaclacl)),'[]')
from pg_default_acl d left join pg_namespace n on n.oid=d.defaclnamespace;
rollback;
