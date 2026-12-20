-- Read-only. Run on the explicitly verified target as postgres before hardening.
-- The runner must independently verify host/project reference and Firebase ID;
-- a PostgreSQL database named postgres does not establish project identity.
begin read only;
set local statement_timeout='30s';
select 'identity' as check_name,'INFO' as status,jsonb_build_object(
  'database',current_database(),'role',current_user,'read_only',current_setting('transaction_read_only'),
  'version',version(),'server_address',inet_server_addr()) as evidence
union all
select 'migration_owner_version',case when current_user='postgres' and current_setting('server_version_num')::int>=170000 then 'PASS' else 'FAIL' end,'{}'
union all
select 'application_relations',case when count(*)=15 and bool_and(c.relrowsecurity and pg_get_userbyid(c.relowner)='postgres') then 'PASS' else 'FAIL' end,
  jsonb_build_object('count',count(*),'relations',jsonb_agg(jsonb_build_object('table',c.relname,'owner',pg_get_userbyid(c.relowner),'rls',c.relrowsecurity)))
from pg_class c where c.relnamespace='public'::regnamespace and c.relkind='r' and c.relname in
  ('profiles','hackathons','hackathon_sync_state','saved_hackathons','teams','projects','team_members','team_required_skills',
   'team_join_requests','match_feedback','team_tasks','hackathon_suggestions','hackathon_audit_log','team_messages','team_activity')
union all
select 'previous_hardening_marker',case when to_regclass('workspace_private.security_hardening_20261217') is null then 'PASS' else 'FAIL' end,
  jsonb_build_object('marker',to_regclass('workspace_private.security_hardening_20261217'))
union all
select 'archive_rpc_collision',case when to_regprocedure('public.archive_team(text,uuid)') is null then 'PASS' else 'FAIL' end,'{}'
union all
select 'policy_inventory','REVIEW',coalesce(jsonb_agg(to_jsonb(p)),'[]') from pg_policies p where schemaname in ('public','storage','realtime')
union all
select 'firebase_database_gate','INFO',jsonb_build_object('rows',count(*),'configured_projects',coalesce(jsonb_agg(firebase_project_id),'[]'))
from workspace_private.realtime_config
union all
select 'storage_prerequisite',case when relrowsecurity then 'PASS' else 'FAIL' end,jsonb_build_object('owner',pg_get_userbyid(relowner),'rls',relrowsecurity,
  'policy_grants',current_setting('supautils.policy_grants',true))
from pg_class where oid='storage.objects'::regclass
union all
select 'function_owners','REVIEW',jsonb_agg(jsonb_build_object('signature',p.oid::regprocedure,'owner',pg_get_userbyid(proowner),'config',proconfig))
from pg_proc p where pronamespace in ('public'::regnamespace,'workspace_private'::regnamespace)
union all
select 'defaults','REVIEW',coalesce(jsonb_agg(jsonb_build_object('owner',pg_get_userbyid(defaclrole),'schema',n.nspname,'kind',defaclobjtype,'acl',defaclacl)),'[]')
from pg_default_acl d left join pg_namespace n on n.oid=d.defaclnamespace;
rollback;
