-- PulsePoint Team Workspace v2 production preflight.
-- READ-ONLY: run this single statement in the production Supabase SQL Editor
-- as the postgres role. It performs no migration, insert, update, delete,
-- grant, revoke, policy, or configuration write.
--
-- The result is intentionally normalized for CSV/export: one row per check or
-- inventory item with a status, expected value, actual value, and JSON detail.
-- Function bodies are returned for manual comparison with the repository
-- migrations; SQL cannot read local migration files from the hosted database.
-- The configuration row is intentionally not dereferenced here: this statement
-- must still run and report MISSING when migration 8 has not created the table.
-- If the relation is PRESENT, run the commented follow-up query at the end to
-- inspect its rows without exposing any secret.

with
expected_relations(migration, schema_name, relation_name, expected_kind) as (
  values
    ('20261102000000', 'public', 'profiles', 'r'),
    ('20261107000000', 'public', 'hackathons', 'r'),
    ('20261107000000', 'public', 'hackathon_sync_state', 'r'),
    ('20261107000000', 'public', 'saved_hackathons', 'r'),
    ('20261112000000', 'public', 'teams', 'r'),
    ('20261112000000', 'public', 'projects', 'r'),
    ('20261112000000', 'public', 'team_members', 'r'),
    ('20261112000000', 'public', 'team_required_skills', 'r'),
    ('20261112000000', 'public', 'team_join_requests', 'r'),
    ('20261115000000', 'public', 'match_feedback', 'r'),
    ('20261116000000', 'public', 'team_tasks', 'r'),
    ('20261117000000', 'public', 'hackathon_suggestions', 'r'),
    ('20261117000000', 'public', 'hackathon_audit_log', 'r'),
    ('20261213000000', 'public', 'team_messages', 'r'),
    ('20261213000000', 'public', 'team_activity', 'r'),
    ('20261213000000', 'workspace_private', 'realtime_config', 'r')
),
expected_columns(migration, schema_name, table_name, column_name, expected_udt, expected_not_null, expected_identity) as (
  values
    ('20261102000000','public','profiles','uid','text',true,false),
    ('20261102000000','public','profiles','profile','jsonb',true,false),
    ('20261107000000','public','hackathons','id','text',true,false),
    ('20261107000000','public','hackathons','slug','text',true,false),
    ('20261107000000','public','hackathons','source_platform','text',true,false),
    ('20261107000000','public','hackathon_sync_state','source','text',true,false),
    ('20261107000000','public','hackathon_sync_state','status','text',true,false),
    ('20261107000000','public','hackathon_sync_state','metadata','jsonb',false,false),
    ('20261107000000','public','saved_hackathons','id','uuid',true,false),
    ('20261107000000','public','saved_hackathons','user_id','text',true,false),
    ('20261107000000','public','saved_hackathons','hackathon_id','text',true,false),
    ('20261107190000','public','hackathons','source_event_id','text',false,false),
    ('20261107190000','public','hackathons','verified_at','timestamptz',false,false),
    ('20261107190000','public','hackathons','archived_at','timestamptz',false,false),
    ('20261107190000','public','hackathons','last_seen_at','timestamptz',false,false),
    ('20261107190000','public','hackathon_sync_state','lock_token','uuid',false,false),
    ('20261107190000','public','hackathon_sync_state','last_successful_sync_at','timestamptz',false,false),
    ('20261107190000','public','hackathon_sync_state','total_unchanged','int4',true,false),
    ('20261107190000','public','hackathon_sync_state','total_failed','int4',true,false),
    ('20261112000000','public','teams','id','uuid',true,false),
    ('20261112000000','public','teams','leader_uid','text',true,false),
    ('20261112000000','public','teams','member_count','int4',true,false),
    ('20261112000000','public','teams','positions_open','int4',true,false),
    ('20261112000000','public','teams','archived_at','timestamptz',false,false),
    ('20261112000000','public','projects','team_id','uuid',true,false),
    ('20261112000000','public','team_members','id','uuid',true,false),
    ('20261112000000','public','team_members','team_id','uuid',true,false),
    ('20261112000000','public','team_members','user_uid','text',true,false),
    ('20261112000000','public','team_join_requests','id','uuid',true,false),
    ('20261112000000','public','team_join_requests','team_id','uuid',true,false),
    ('20261112000000','public','team_join_requests','applicant_uid','text',true,false),
    ('20261112000000','public','team_join_requests','status','text',true,false),
    ('20261115000000','public','match_feedback','team_id','uuid',true,false),
    ('20261116000000','public','team_tasks','id','uuid',true,false),
    ('20261116000000','public','team_tasks','team_id','uuid',true,false),
    ('20261116000000','public','team_tasks','title','text',true,false),
    ('20261116000000','public','team_tasks','assignee_uid','text',false,false),
    ('20261116000000','public','team_tasks','status','text',true,false),
    ('20261116000000','public','team_tasks','updated_at','timestamptz',true,false),
    ('20261117000000','public','hackathons','submitted_by','text',false,false),
    ('20261117000000','public','hackathons','curation_notes','text',false,false),
    ('20261117000000','public','hackathon_suggestions','id','uuid',true,false),
    ('20261117000000','public','hackathon_suggestions','submitted_by','text',true,false),
    ('20261117000000','public','hackathon_suggestions','status','text',true,false),
    ('20261117000000','public','hackathon_suggestions','updated_at','timestamptz',true,false),
    ('20261117000000','public','hackathon_audit_log','id','uuid',true,false),
    ('20261117000000','public','hackathon_audit_log','actor_uid','text',true,false),
    ('20261117000000','public','hackathon_audit_log','action','text',true,false),
    ('20261213000000','public','teams','workspace_epoch','uuid',true,false),
    ('20261213000000','public','team_members','last_read_message','int8',true,false),
    ('20261213000000','public','team_messages','id','int8',true,true),
    ('20261213000000','public','team_messages','team_id','uuid',true,false),
    ('20261213000000','public','team_messages','sender_uid','text',true,false),
    ('20261213000000','public','team_messages','client_key','uuid',true,false),
    ('20261213000000','public','team_messages','body','text',true,false),
    ('20261213000000','public','team_messages','created_at','timestamptz',true,false),
    ('20261213000000','public','team_activity','id','int8',true,true),
    ('20261213000000','public','team_activity','team_id','uuid',true,false),
    ('20261213000000','public','team_activity','actor_uid','text',true,false),
    ('20261213000000','public','team_activity','action','text',true,false),
    ('20261213000000','public','team_activity','created_at','timestamptz',true,false),
    ('20261213000000','workspace_private','realtime_config','singleton','bool',true,false),
    ('20261213000000','workspace_private','realtime_config','firebase_project_id','text',true,false)
),
expected_indexes(migration, schema_name, table_name, index_name) as (
  values
    ('20261107000000','public','hackathons','idx_hackathons_status'),
    ('20261107000000','public','hackathons','idx_hackathons_source'),
    ('20261107000000','public','hackathons','idx_hackathons_mode'),
    ('20261107000000','public','hackathons','idx_hackathons_deadline'),
    ('20261107000000','public','hackathons','idx_hackathons_featured'),
    ('20261107000000','public','hackathons','idx_hackathons_themes'),
    ('20261107000000','public','hackathons','idx_hackathons_skills'),
    ('20261107000000','public','saved_hackathons','idx_saved_hackathons_user'),
    ('20261107000000','public','saved_hackathons','idx_saved_hackathons_event'),
    ('20261107190000','public','hackathons','idx_hackathons_source_event'),
    ('20261107190000','public','hackathons','idx_hackathons_active_events'),
    ('20261107190000','public','hackathons','idx_hackathons_verified_at'),
    ('20261112000000','public','team_join_requests','idx_team_join_requests_one_pending'),
    ('20261112000000','public','teams','idx_teams_discovery'),
    ('20261112000000','public','teams','idx_teams_college'),
    ('20261112000000','public','projects','idx_projects_domain'),
    ('20261112000000','public','projects','idx_projects_technologies'),
    ('20261112000000','public','team_members','idx_team_members_user'),
    ('20261112000000','public','team_required_skills','idx_team_required_skills_team'),
    ('20261112000000','public','team_join_requests','idx_team_join_requests_team_status'),
    ('20261112000000','public','team_join_requests','idx_team_join_requests_applicant'),
    ('20261115000000','public','match_feedback','idx_match_feedback_team'),
    ('20261115000000','public','match_feedback','idx_match_feedback_candidate'),
    ('20261116000000','public','team_tasks','idx_team_tasks_team_status'),
    ('20261116000000','public','team_tasks','idx_team_tasks_assignee'),
    ('20261116000000','public','team_tasks','idx_team_tasks_due_date'),
    ('20261117000000','public','hackathons','idx_hackathons_curated_slug'),
    ('20261117000000','public','hackathon_suggestions','idx_hackathon_suggestions_status'),
    ('20261117000000','public','hackathon_suggestions','idx_hackathon_suggestions_submitter'),
    ('20261117000000','public','hackathon_audit_log','idx_hackathon_audit_log_created'),
    ('20261213000000','public','team_messages','team_messages_history'),
    ('20261213000000','public','team_messages','team_messages_rate'),
    ('20261213000000','public','team_activity','team_activity_history')
),
expected_constraints(migration, qualified_relation, constraint_name) as (
  values
    ('20261213000000','public.team_messages','team_messages_pkey'),
    ('20261213000000','public.team_messages','team_messages_team_id_fkey'),
    ('20261213000000','public.team_messages','team_messages_team_id_sender_uid_client_key_key'),
    ('20261213000000','public.team_messages','team_messages_body_check'),
    ('20261213000000','public.team_activity','team_activity_pkey'),
    ('20261213000000','public.team_activity','team_activity_team_id_fkey'),
    ('20261213000000','public.team_activity','team_activity_action_check'),
    ('20261213000000','workspace_private.realtime_config','realtime_config_pkey'),
    ('20261213000000','workspace_private.realtime_config','realtime_config_singleton_check'),
    ('20261213000000','workspace_private.realtime_config','realtime_config_firebase_project_id_check')
),
expected_functions(migration, schema_name, function_name, expected_arg_count, signature) as (
  values
    ('20261102000000','public','set_profile_updated_at',0,'public.set_profile_updated_at()'),
    ('20261107000000','public','set_hackathons_updated_at',0,'public.set_hackathons_updated_at()'),
    ('20261107190000','public','acquire_hackathon_sync_lock',0,'public.acquire_hackathon_sync_lock()'),
    ('20261107190000','public','release_hackathon_sync_lock',10,'public.release_hackathon_sync_lock(uuid,text,boolean,integer,integer,integer,integer,integer,text,jsonb)'),
    ('20261112000000','public','set_team_formation_updated_at',0,'public.set_team_formation_updated_at()'),
    ('20261112000000','public','create_team_with_project',4,'public.create_team_with_project(text,jsonb,jsonb,jsonb)'),
    ('20261112000000','public','accept_team_join_request',2,'public.accept_team_join_request(text,uuid)'),
    ('20261112000000','public','decide_team_join_request',3,'public.decide_team_join_request(text,uuid,text)'),
    ('20261112000000','public','transfer_team_leadership',3,'public.transfer_team_leadership(text,uuid,text)'),
    ('20261112000000','public','create_team_join_request',4,'public.create_team_join_request(text,uuid,text,text)'),
    ('20261112000000','public','update_team_with_project',5,'public.update_team_with_project(text,uuid,jsonb,jsonb,jsonb)'),
    ('20261116000000','public','set_team_tasks_updated_at',0,'public.set_team_tasks_updated_at()'),
    ('20261117000000','public','archive_expired_hackathons',0,'public.archive_expired_hackathons()'),
    ('20261117000000','public','set_hackathon_suggestions_updated_at',0,'public.set_hackathon_suggestions_updated_at()'),
    ('20261213000000','workspace_private','topic',2,'workspace_private.topic(uuid,uuid)'),
    ('20261213000000','workspace_private','authorize',3,'workspace_private.authorize(uuid,text,boolean)'),
    ('20261213000000','workspace_private','notify',2,'workspace_private.notify(text,text)'),
    ('20261213000000','workspace_private','person',1,'workspace_private.person(text)'),
    ('20261213000000','workspace_private','message_json',2,'workspace_private.message_json(public.team_messages,text)'),
    ('20261213000000','public','workspace_post',4,'public.workspace_post(uuid,text,text,uuid)'),
    ('20261213000000','public','workspace_messages',3,'public.workspace_messages(uuid,text,bigint)'),
    ('20261213000000','public','workspace_mark_read',3,'public.workspace_mark_read(uuid,text,bigint)'),
    ('20261213000000','public','workspace_inbox',1,'public.workspace_inbox(text)'),
    ('20261213000000','public','workspace_state',2,'public.workspace_state(uuid,text)'),
    ('20261213000000','public','workspace_activity',3,'public.workspace_activity(uuid,text,bigint)'),
    ('20261213000000','workspace_private','task_json',1,'workspace_private.task_json(public.team_tasks)'),
    ('20261213000000','public','workspace_tasks',2,'public.workspace_tasks(uuid,text)'),
    ('20261213000000','public','workspace_task',6,'public.workspace_task(uuid,text,text,uuid,jsonb,timestamptz)'),
    ('20261213000000','workspace_private','remove_team_member',3,'workspace_private.remove_team_member(text,uuid,text)'),
    ('20261213000000','public','remove_team_member',3,'public.remove_team_member(text,uuid,text)'),
    ('20261213000000','workspace_private','membership_event',0,'workspace_private.membership_event()'),
    ('20261213000000','workspace_private','team_event',0,'workspace_private.team_event()'),
    ('20261213000000','workspace_private','allowed_topic',0,'workspace_private.allowed_topic()')
),
expected_triggers(migration, schema_name, table_name, trigger_name) as (
  values
    ('20261102000000','public','profiles','set_profiles_updated_at'),
    ('20261107000000','public','hackathons','set_hackathons_updated_at'),
    ('20261112000000','public','teams','set_teams_updated_at'),
    ('20261112000000','public','projects','set_projects_updated_at'),
    ('20261112000000','public','team_join_requests','set_team_join_requests_updated_at'),
    ('20261116000000','public','team_tasks','set_team_tasks_updated_at'),
    ('20261117000000','public','hackathon_suggestions','set_hackathon_suggestions_updated_at'),
    ('20261213000000','public','team_members','workspace_join'),
    ('20261213000000','public','team_members','workspace_depart'),
    ('20261213000000','public','teams','workspace_team_event')
),
expected_rls(migration, schema_name, table_name, expected_rls) as (
  values
    ('20261102000000','public','profiles',true),
    ('20261107000000','public','hackathons',true),
    ('20261107000000','public','hackathon_sync_state',true),
    ('20261107000000','public','saved_hackathons',true),
    ('20261112000000','public','teams',true),
    ('20261112000000','public','projects',true),
    ('20261112000000','public','team_members',true),
    ('20261112000000','public','team_required_skills',true),
    ('20261112000000','public','team_join_requests',true),
    ('20261115000000','public','match_feedback',true),
    ('20261116000000','public','team_tasks',true),
    ('20261213000000','public','team_messages',true),
    ('20261213000000','public','team_activity',true),
    ('20261213000000','realtime','messages',true)
),
expected_realtime_policies(policy_name, policy_mode, command_name) as (
  values
    ('workspace_identity_guard','RESTRICTIVE','ALL'),
    ('workspace_read_guard','RESTRICTIVE','SELECT'),
    ('workspace_write_guard','RESTRICTIVE','INSERT'),
    ('workspace_read','PERMISSIVE','SELECT'),
    ('workspace_track','PERMISSIVE','INSERT')
),
expected_table_privileges(qualified_name, role_name, privilege_name, expected_granted) as (
  values
    ('public.team_messages','anon','SELECT',false),
    ('public.team_messages','authenticated','SELECT',false),
    ('public.team_messages','service_role','SELECT',false),
    ('public.team_messages','anon','INSERT',false),
    ('public.team_messages','authenticated','INSERT',false),
    ('public.team_messages','service_role','INSERT',false),
    ('public.team_messages','anon','UPDATE',false),
    ('public.team_messages','authenticated','UPDATE',false),
    ('public.team_messages','service_role','UPDATE',false),
    ('public.team_messages','anon','DELETE',false),
    ('public.team_messages','authenticated','DELETE',false),
    ('public.team_messages','service_role','DELETE',false),
    ('public.team_activity','anon','SELECT',false),
    ('public.team_activity','authenticated','SELECT',false),
    ('public.team_activity','service_role','SELECT',false),
    ('public.team_activity','anon','INSERT',false),
    ('public.team_activity','authenticated','INSERT',false),
    ('public.team_activity','service_role','INSERT',false),
    ('public.team_activity','anon','UPDATE',false),
    ('public.team_activity','authenticated','UPDATE',false),
    ('public.team_activity','service_role','UPDATE',false),
    ('public.team_activity','anon','DELETE',false),
    ('public.team_activity','authenticated','DELETE',false),
    ('public.team_activity','service_role','DELETE',false),
    ('public.team_members','anon','INSERT',false),
    ('public.team_members','authenticated','INSERT',false),
    ('public.team_members','anon','UPDATE',false),
    ('public.team_members','authenticated','UPDATE',false),
    ('public.team_members','anon','DELETE',false),
    ('public.team_members','authenticated','DELETE',false),
    ('public.team_members','anon','SELECT',false),
    ('public.team_members','authenticated','SELECT',false),
    ('public.team_members','service_role','SELECT',true),
    ('public.team_members','service_role','INSERT',true),
    ('public.team_members','service_role','UPDATE',true),
    ('public.team_members','service_role','DELETE',true),
    ('public.team_tasks','anon','SELECT',false),
    ('public.team_tasks','authenticated','SELECT',false),
    ('public.team_tasks','service_role','SELECT',true),
    ('public.team_tasks','service_role','INSERT',true),
    ('public.team_tasks','service_role','UPDATE',true),
    ('public.team_tasks','service_role','DELETE',true),
    ('workspace_private.realtime_config','anon','SELECT',false),
    ('workspace_private.realtime_config','authenticated','SELECT',false),
    ('workspace_private.realtime_config','service_role','SELECT',false),
    ('workspace_private.realtime_config','anon','INSERT',false),
    ('workspace_private.realtime_config','authenticated','INSERT',false),
    ('workspace_private.realtime_config','service_role','INSERT',false),
    ('workspace_private.realtime_config','anon','UPDATE',false),
    ('workspace_private.realtime_config','authenticated','UPDATE',false),
    ('workspace_private.realtime_config','service_role','UPDATE',false),
    ('workspace_private.realtime_config','anon','DELETE',false),
    ('workspace_private.realtime_config','authenticated','DELETE',false),
    ('workspace_private.realtime_config','service_role','DELETE',false)
),
expected_sequence_privileges(sequence_name, role_name, privilege_name, expected_granted) as (
  values
    ('public.team_messages_id_seq','anon','USAGE',false),
    ('public.team_messages_id_seq','authenticated','USAGE',false),
    ('public.team_messages_id_seq','service_role','USAGE',false),
    ('public.team_messages_id_seq','anon','SELECT',false),
    ('public.team_messages_id_seq','authenticated','SELECT',false),
    ('public.team_messages_id_seq','service_role','SELECT',false),
    ('public.team_messages_id_seq','anon','UPDATE',false),
    ('public.team_messages_id_seq','authenticated','UPDATE',false),
    ('public.team_messages_id_seq','service_role','UPDATE',false),
    ('public.team_activity_id_seq','anon','USAGE',false),
    ('public.team_activity_id_seq','authenticated','USAGE',false),
    ('public.team_activity_id_seq','service_role','USAGE',false),
    ('public.team_activity_id_seq','anon','SELECT',false),
    ('public.team_activity_id_seq','authenticated','SELECT',false),
    ('public.team_activity_id_seq','service_role','SELECT',false),
    ('public.team_activity_id_seq','anon','UPDATE',false),
    ('public.team_activity_id_seq','authenticated','UPDATE',false),
    ('public.team_activity_id_seq','service_role','UPDATE',false)
),
expected_schema_privileges(schema_name, role_name, expected_usage) as (
  values
    ('workspace_private','public',false),
    ('workspace_private','anon',false),
    ('workspace_private','authenticated',true),
    ('workspace_private','service_role',false)
),
relation_inventory as (
  select
    'relation'::text as category,
    e.migration,
    e.schema_name || '.' || e.relation_name as object_name,
    case when c.oid is null and e.migration = '20261213000000' then 'EXPECTED_MISSING'
         when c.oid is null then 'MISSING'
         when c.relkind <> e.expected_kind then 'MISMATCH'
         else 'PRESENT' end as status,
    'kind=' || e.expected_kind as expected,
    coalesce(c.relkind::text, 'absent') as actual,
    jsonb_build_object(
      'owner', pg_get_userbyid(c.relowner),
      'rls', c.relrowsecurity,
      'force_rls', c.relforcerowsecurity,
      'acl', c.relacl
    ) as details
  from expected_relations e
  left join pg_namespace n on n.nspname = e.schema_name
  left join pg_class c on c.relnamespace = n.oid and c.relname = e.relation_name
),
column_inventory as (
  select
    'column'::text as category,
    e.migration,
    e.schema_name || '.' || e.table_name || '.' || e.column_name as object_name,
    case
      when c.column_name is null and e.migration = '20261213000000' then 'EXPECTED_MISSING'
      when c.column_name is null then 'MISSING'
      when c.udt_name <> e.expected_udt
        or (e.expected_not_null and c.is_nullable <> 'NO')
        or (e.expected_identity and c.is_identity <> 'YES') then 'MISMATCH'
      else 'PRESENT'
    end as status,
    'udt=' || e.expected_udt ||
      ', not_null=' || e.expected_not_null::text ||
      ', identity=' || e.expected_identity::text as expected,
    coalesce('udt=' || c.udt_name ||
      ', nullable=' || c.is_nullable ||
      ', identity=' || c.is_identity ||
      ', default=' || coalesce(c.column_default, '<none>'), 'absent') as actual,
    jsonb_build_object(
      'data_type', c.data_type,
      'udt_name', c.udt_name,
      'is_nullable', c.is_nullable,
      'column_default', c.column_default,
      'is_identity', c.is_identity,
      'identity_generation', c.identity_generation
    ) as details
  from expected_columns e
  left join information_schema.columns c
    on c.table_schema = e.schema_name
   and c.table_name = e.table_name
   and c.column_name = e.column_name
),
index_inventory as (
  select
    'index'::text as category,
    e.migration,
    e.schema_name || '.' || e.table_name || '.' || e.index_name as object_name,
    case when i.indexname is null and e.migration = '20261213000000' then 'EXPECTED_MISSING'
         when i.indexname is null then 'MISSING' else 'PRESENT' end as status,
    'index exists' as expected,
    coalesce(i.indexdef, 'absent') as actual,
    jsonb_build_object('schema', i.schemaname, 'table', i.tablename) as details
  from expected_indexes e
  left join pg_indexes i
    on i.schemaname = e.schema_name
   and i.tablename = e.table_name
   and i.indexname = e.index_name
),
constraint_inventory as (
  select
    'constraint_inventory'::text as category,
    'baseline/workspace'::text as migration,
    conrelid::regclass::text || '.' || conname as object_name,
    'INVENTORY'::text as status,
    'compare with migration definitions' as expected,
    pg_get_constraintdef(oid) as actual,
    jsonb_build_object('type', contype, 'validated', convalidated) as details
  from pg_constraint
  where conrelid in (
    select to_regclass(schema_name || '.' || relation_name)
    from expected_relations
  )
),
expected_constraint_inventory as (
  select
    'constraint'::text as category,
    e.migration,
    e.qualified_relation || '.' || e.constraint_name as object_name,
    case when c.oid is null and e.migration = '20261213000000' then 'EXPECTED_MISSING'
         when c.oid is null then 'MISSING' else 'PRESENT' end as status,
    'constraint exists' as expected,
    coalesce(pg_get_constraintdef(c.oid), 'absent') as actual,
    jsonb_build_object('validated', c.convalidated, 'type', c.contype) as details
  from expected_constraints e
  left join pg_constraint c
    on c.conrelid = to_regclass(e.qualified_relation)
   and c.conname = e.constraint_name
),
function_inventory as (
  select
    'function'::text as category,
    e.migration,
    e.signature as object_name,
    case when p.oid is null and e.migration = '20261213000000' then 'EXPECTED_MISSING'
         when p.oid is null then 'MISSING' else 'PRESENT_REVIEW_DEFINITION' end as status,
    'function exists; compare returned definition with repository' as expected,
    coalesce(p.oid::regprocedure::text, 'absent') as actual,
    jsonb_build_object(
      'owner', pg_get_userbyid(p.proowner),
      'security_definer', p.prosecdef,
      'volatility', p.provolatile,
      'config', p.proconfig,
      'acl', p.proacl,
      'definition_hash', md5(pg_get_functiondef(p.oid)),
      'definition', pg_get_functiondef(p.oid)
    ) as details
  from expected_functions e
  left join pg_namespace n on n.nspname = e.schema_name
  left join pg_proc p
    on p.pronamespace = n.oid
   and p.proname = e.function_name
   and p.pronargs = e.expected_arg_count
),
trigger_inventory as (
  select
    'trigger'::text as category,
    e.migration,
    e.schema_name || '.' || e.table_name || '.' || e.trigger_name as object_name,
    case when t.oid is null and e.migration = '20261213000000' then 'EXPECTED_MISSING'
         when t.oid is null then 'MISSING' else 'PRESENT_REVIEW_DEFINITION' end as status,
    'trigger exists; compare returned definition with repository' as expected,
    coalesce(pg_get_triggerdef(t.oid), 'absent') as actual,
    jsonb_build_object('enabled', t.tgenabled) as details
  from expected_triggers e
  left join pg_namespace n on n.nspname = e.schema_name
  left join pg_class r on r.relnamespace = n.oid and r.relname = e.table_name
  left join pg_trigger t on t.tgrelid = r.oid and t.tgname = e.trigger_name and not t.tgisinternal
),
rls_inventory as (
  select
    'rls'::text as category,
    e.migration,
    e.schema_name || '.' || e.table_name as object_name,
    case when c.oid is null and e.migration = '20261213000000' then 'EXPECTED_MISSING'
         when c.oid is null then 'MISSING_RELATION'
         when c.relrowsecurity = e.expected_rls then 'PASS'
         else 'MISMATCH' end as status,
    'rls=' || e.expected_rls::text as expected,
    coalesce('rls=' || c.relrowsecurity::text, 'absent') as actual,
    jsonb_build_object('force_rls', c.relforcerowsecurity, 'owner', pg_get_userbyid(c.relowner)) as details
  from expected_rls e
  left join pg_namespace n on n.nspname = e.schema_name
  left join pg_class c on c.relnamespace = n.oid and c.relname = e.table_name
),
policy_inventory as (
  select
    'policy_inventory'::text as category,
    'baseline/workspace'::text as migration,
    p.schemaname || '.' || p.tablename || '.' || p.policyname as object_name,
    'INVENTORY'::text as status,
    'review policy against migration and least-privilege intent' as expected,
    p.cmd || ' ' || p.permissive as actual,
    jsonb_build_object(
      'roles', p.roles,
      'qual', p.qual,
      'with_check', p.with_check
    ) as details
  from pg_policies p
  where p.schemaname in ('public','workspace_private','realtime')
),
expected_policy_inventory as (
  select
    'policy'::text as category,
    '20261213000000'::text as migration,
    'realtime.messages.' || e.policy_name as object_name,
    case when p.policyname is null then 'EXPECTED_MISSING' else 'PRESENT_REVIEW_DEFINITION' end as status,
    e.policy_mode || ' ' || e.command_name as expected,
    coalesce(p.permissive || ' ' || p.cmd, 'absent') as actual,
    jsonb_build_object(
      'roles', p.roles,
      'qual', p.qual,
      'with_check', p.with_check
    ) as details
  from expected_realtime_policies e
  left join pg_policies p
    on p.schemaname = 'realtime'
   and p.tablename = 'messages'
   and p.policyname = e.policy_name
),
table_privilege_inventory as (
  select
    'table_privilege'::text as category,
    'baseline/workspace'::text as migration,
    e.qualified_name || ':' || e.role_name || ':' || e.privilege_name as object_name,
    case
      when r.oid is null then 'MISSING_ROLE'
      when c.oid is null and e.qualified_name in ('public.team_messages', 'public.team_activity', 'workspace_private.realtime_config') then 'EXPECTED_MISSING'
      when c.oid is null then 'MISSING_RELATION'
      when has_table_privilege(r.oid, c.oid, e.privilege_name) = e.expected_granted then 'PASS'
      else 'MISMATCH'
    end as status,
    e.expected_granted::text as expected,
    case when r.oid is null or c.oid is null then 'unavailable'
         else has_table_privilege(r.oid, c.oid, e.privilege_name)::text end as actual,
    '{}'::jsonb as details
  from expected_table_privileges e
  left join pg_roles r on r.rolname = e.role_name
  left join pg_class c on c.oid = to_regclass(e.qualified_name)
),
sequence_privilege_inventory as (
  select
    'sequence_privilege'::text as category,
    '20261213000000'::text as migration,
    e.sequence_name || ':' || e.role_name || ':' || e.privilege_name as object_name,
    case
      when r.oid is null then 'MISSING_ROLE'
      when s.oid is null then 'EXPECTED_MISSING'
      when has_sequence_privilege(r.oid, s.oid, e.privilege_name) = e.expected_granted then 'PASS'
      else 'MISMATCH'
    end as status,
    e.expected_granted::text as expected,
    case when r.oid is null or s.oid is null then 'unavailable'
         else has_sequence_privilege(r.oid, s.oid, e.privilege_name)::text end as actual,
    '{}'::jsonb as details
  from expected_sequence_privileges e
  left join pg_roles r on r.rolname = e.role_name
  left join pg_class s on s.oid = to_regclass(e.sequence_name)
),
schema_privilege_inventory as (
  select
    'schema_privilege'::text as category,
    '20261213000000'::text as migration,
    e.schema_name || ':' || e.role_name || ':USAGE' as object_name,
    case
      when n.oid is null then 'EXPECTED_MISSING'
      when e.role_name <> 'public' and r.oid is null then 'MISSING_ROLE'
      when (case when e.role_name = 'public'
                 then has_schema_privilege('public', n.oid, 'USAGE')
                 else has_schema_privilege(r.oid, n.oid, 'USAGE')
            end) = e.expected_usage then 'PASS'
      else 'MISMATCH'
    end as status,
    e.expected_usage::text as expected,
    case when n.oid is null or (e.role_name <> 'public' and r.oid is null) then 'unavailable'
         when e.role_name = 'public' then has_schema_privilege('public', n.oid, 'USAGE')::text
         else has_schema_privilege(r.oid, n.oid, 'USAGE')::text end as actual,
    '{}'::jsonb as details
  from expected_schema_privileges e
  left join pg_roles r on r.rolname = e.role_name
  left join pg_namespace n on n.nspname = e.schema_name
),
function_privilege_inventory as (
  select
    'function_privilege'::text as category,
    'baseline/workspace'::text as migration,
    p.oid::regprocedure::text || ':' || r.rolname as object_name,
    'INVENTORY'::text as status,
    'review against service-only/browser-deny expectations' as expected,
    has_function_privilege(r.oid, p.oid, 'EXECUTE')::text as actual,
    jsonb_build_object('owner', pg_get_userbyid(p.proowner), 'acl', p.proacl) as details
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  cross join pg_roles r
  where n.nspname in ('public','workspace_private')
    and r.rolname in ('anon','authenticated','service_role')
    and (
      p.proname like 'workspace_%'
      or p.proname in (
        'allowed_topic',
        'remove_team_member',
        'create_team_with_project',
        'accept_team_join_request',
        'decide_team_join_request',
        'transfer_team_leadership',
        'create_team_join_request',
        'update_team_with_project',
        'acquire_hackathon_sync_lock',
        'release_hackathon_sync_lock',
        'archive_expired_hackathons'
      )
    )
),
integrity_inventory as (
  select
    'integrity'::text as category,
    '20261213000000'::text as migration,
    'leaders_without_membership'::text as object_name,
    case when count(*) = 0 then 'PASS' else 'BLOCKING_MISMATCH' end as status,
    '0' as expected,
    count(*)::text as actual,
    '{}'::jsonb as details
  from public.teams t
  where not exists (
    select 1 from public.team_members m
    where m.team_id = t.id and m.user_uid = t.leader_uid
  )
  union all
  select
    'integrity', '20261112000000', 'team_member_count_mismatches',
    case when count(*) = 0 then 'PASS' else 'BLOCKING_MISMATCH' end,
    '0', count(*)::text,
    coalesce(jsonb_agg(jsonb_build_object(
      'team_id', x.id,
      'stored_member_count', x.member_count,
      'actual_member_count', x.actual_member_count
    )), '[]'::jsonb)
  from (
    select t.id, t.member_count, count(m.id) as actual_member_count
    from public.teams t
    left join public.team_members m on m.team_id = t.id
    group by t.id, t.member_count
    having t.member_count <> count(m.id)
  ) x
  union all
  select
    'integrity', '20261116000000', 'orphaned_team_tasks',
    case when count(*) = 0 then 'PASS' else 'BLOCKING_MISMATCH' end,
    '0', count(*)::text,
    coalesce(jsonb_agg(jsonb_build_object('task_id', task.id, 'team_id', task.team_id)), '[]'::jsonb)
  from public.team_tasks task
  where not exists (select 1 from public.teams t where t.id = task.team_id)
),
workspace_column_integrity as (
  select
    'integrity'::text as category,
    '20261213000000'::text as migration,
    e.schema_name || '.' || e.table_name || '.' || e.column_name || '_definition' as object_name,
    case
      when a.attrelid is null then 'EXPECTED_MISSING'
      when a.attnotnull then 'PASS'
      else 'BLOCKING_MISMATCH'
    end as status,
    'column exists with not_null=true' as expected,
    case
      when a.attrelid is null then 'absent'
      else 'not_null=' || a.attnotnull::text || ', type=' || format_type(a.atttypid, a.atttypmod)
    end as actual,
    jsonb_build_object(
      'type', format_type(a.atttypid, a.atttypmod),
      'not_null', a.attnotnull,
      'default', pg_get_expr(d.adbin, d.adrelid)
    ) as details
  from (values
    ('public'::text, 'teams'::text, 'workspace_epoch'::text),
    ('public'::text, 'team_members'::text, 'last_read_message'::text)
  ) as e(schema_name, table_name, column_name)
  left join pg_class c on c.oid = to_regclass(e.schema_name || '.' || e.table_name)
  left join pg_attribute a
    on a.attrelid = c.oid
   and a.attname = e.column_name
   and a.attnum > 0
   and not a.attisdropped
  left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
),
realtime_inventory as (
  select
    'realtime_prerequisite'::text as category,
    '20261213000000'::text as migration,
    'realtime.messages'::text as object_name,
    case when c.oid is null then 'MISSING'
         when c.relrowsecurity then 'PASS_REVIEW_POLICIES'
         else 'BLOCKING_RLS_DISABLED' end as status,
    'managed table, RLS enabled, no structural alteration' as expected,
    coalesce('owner=' || pg_get_userbyid(c.relowner) || ', rls=' || c.relrowsecurity::text, 'absent') as actual,
    jsonb_build_object(
      'acl', c.relacl,
      'topic_function', to_regprocedure('realtime.topic()'),
      'send_function', to_regprocedure('realtime.send(jsonb,text,text,boolean)'),
      'policy_grants', current_setting('supautils.policy_grants', true)
    ) as details
  from (select to_regclass('realtime.messages') as oid) x
  left join pg_class c on c.oid = x.oid
  union all
  select
    'realtime_prerequisite', '20261213000000', 'workspace_private.realtime_config_rows',
    case when c.oid is null then 'EXPECTED_MISSING' else 'FOLLOW_UP_REQUIRED' end,
    'relation exists; inspect rows separately and expect zero before activation',
    case when c.oid is null then 'absent' else 'relation present' end,
    '{}'::jsonb
  from (select to_regclass('workspace_private.realtime_config') as oid) x
  left join pg_class c on c.oid = x.oid
  union all
  select
    'realtime_prerequisite', '20261213000000', 'workspace_topic_publication',
    'INVENTORY',
    'workspace uses database Broadcast/Presence; no Postgres Changes publication required',
    coalesce(string_agg(pubname || ':' || schemaname || '.' || tablename, ', ' order by pubname, tablename), '<none>'),
    '{}'::jsonb
  from pg_publication_tables
  where schemaname = 'public'
    and tablename in ('team_messages','team_activity','team_tasks')
)
select category, migration, object_name, status, expected, actual, details
from relation_inventory
union all select category, migration, object_name, status, expected, actual, details from column_inventory
union all select category, migration, object_name, status, expected, actual, details from index_inventory
union all select category, migration, object_name, status, expected, actual, details from constraint_inventory
union all select category, migration, object_name, status, expected, actual, details from expected_constraint_inventory
union all select category, migration, object_name, status, expected, actual, details from function_inventory
union all select category, migration, object_name, status, expected, actual, details from trigger_inventory
union all select category, migration, object_name, status, expected, actual, details from rls_inventory
union all select category, migration, object_name, status, expected, actual, details from policy_inventory
union all select category, migration, object_name, status, expected, actual, details from expected_policy_inventory
union all select category, migration, object_name, status, expected, actual, details from table_privilege_inventory
union all select category, migration, object_name, status, expected, actual, details from sequence_privilege_inventory
union all select category, migration, object_name, status, expected, actual, details from schema_privilege_inventory
union all select category, migration, object_name, status, expected, actual, details from function_privilege_inventory
union all select category, migration, object_name, status, expected, actual, details from integrity_inventory
union all select category, migration, object_name, status, expected, actual, details from workspace_column_integrity
union all select category, migration, object_name, status, expected, actual, details from realtime_inventory
order by category, migration, object_name;

-- Follow-up only after the consolidated result reports
-- workspace_private.realtime_config_rows as FOLLOW_UP_REQUIRED:
-- select singleton, firebase_project_id
-- from workspace_private.realtime_config;
