-- Metadata only. Execute in production SQL Editor as postgres and export results.
-- No user records, credentials, claims, configuration values, or writes.
begin read only;
set local statement_timeout = '30s';
select 'identity' as section, jsonb_build_object('database',current_database(), 'role',current_user,
  'read_only',current_setting('transaction_read_only'),'version',version()) as evidence
union all
select 'roles', to_jsonb(x) from (
  select rolname,rolsuper,rolinherit,rolcreaterole,rolcreatedb,rolcanlogin,rolbypassrls
  from pg_roles
) x
union all
select 'role_memberships', jsonb_build_object('role',r.rolname,'member',m.rolname,'admin_option',a.admin_option)
from pg_auth_members a join pg_roles r on r.oid=a.roleid join pg_roles m on m.oid=a.member
union all
select 'schema_access', jsonb_build_object('schema',n.nspname,'role',r.rolname,
  'usage',has_schema_privilege(r.oid,n.oid,'USAGE'),'create',has_schema_privilege(r.oid,n.oid,'CREATE'))
from pg_namespace n cross join pg_roles r
where n.nspname in ('public','workspace_private','realtime','storage','graphql_public')
union all
select 'table_access', jsonb_build_object('object',n.nspname||'.'||c.relname,'role',r.rolname,
  'owner',pg_get_userbyid(c.relowner),'rls',c.relrowsecurity,'force_rls',c.relforcerowsecurity,
  'select',has_table_privilege(r.oid,c.oid,'SELECT'),'insert',has_table_privilege(r.oid,c.oid,'INSERT'),
  'update',has_table_privilege(r.oid,c.oid,'UPDATE'),'delete',has_table_privilege(r.oid,c.oid,'DELETE'),
  'truncate',has_table_privilege(r.oid,c.oid,'TRUNCATE'),'references',has_table_privilege(r.oid,c.oid,'REFERENCES'),
  'trigger',has_table_privilege(r.oid,c.oid,'TRIGGER'),'acl',c.relacl)
from pg_class c join pg_namespace n on n.oid=c.relnamespace cross join pg_roles r
where n.nspname in ('public','workspace_private','realtime','storage') and c.relkind in ('r','p','v','m','f')
union all
select 'column_grants', to_jsonb(x) from (
  select table_schema,table_name,column_name,grantee,privilege_type from information_schema.column_privileges
  where table_schema in ('public','workspace_private','realtime','storage')
) x
union all
select 'sequence_access',jsonb_build_object('object',n.nspname||'.'||c.relname,'role',r.rolname,
  'usage',has_sequence_privilege(r.oid,c.oid,'USAGE'),'select',has_sequence_privilege(r.oid,c.oid,'SELECT'),
  'update',has_sequence_privilege(r.oid,c.oid,'UPDATE'))
from pg_class c join pg_namespace n on n.oid=c.relnamespace cross join pg_roles r
where n.nspname in ('public','workspace_private') and c.relkind='S'
union all
select 'function_access',jsonb_build_object('object',p.oid::regprocedure::text,'role',r.rolname,
  'execute',has_function_privilege(r.oid,p.oid,'EXECUTE'),'owner',pg_get_userbyid(p.proowner),
  'security_definer',p.prosecdef,'config',p.proconfig,'acl',p.proacl)
from pg_proc p join pg_namespace n on n.oid=p.pronamespace cross join pg_roles r
where n.nspname in ('public','workspace_private')
union all
select 'policies',to_jsonb(p) from pg_policies p
where p.schemaname in ('public','workspace_private','realtime','storage')
union all
select 'default_privileges',jsonb_build_object('owner',pg_get_userbyid(d.defaclrole),
  'schema',n.nspname,'object_type',d.defaclobjtype,'acl',d.defaclacl)
from pg_default_acl d left join pg_namespace n on n.oid=d.defaclnamespace
union all
select 'data_api_schemas',jsonb_build_object('source','current session','schemas',current_setting('pgrst.db_schemas',true))
union all
select 'data_api_schemas',jsonb_build_object('database',d.datname,'role',r.rolname,'setting',setting)
from pg_db_role_setting s left join pg_database d on d.oid=s.setdatabase
left join pg_roles r on r.oid=s.setrole cross join lateral unnest(s.setconfig) setting
where setting like 'pgrst.db_schemas=%'
union all
select 'realtime_config',jsonb_build_object('rows',count(*)) from workspace_private.realtime_config
union all
select 'migration_ledger_presence',jsonb_build_object('relation',to_regclass('supabase_migrations.schema_migrations')::text);
rollback;
-- Also run docs/workspace-production-preflight.sql for all eight migration definitions.
-- Manual application may leave no migration ledger. Do not rerun migrations.
