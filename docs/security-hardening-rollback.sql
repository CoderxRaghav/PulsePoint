-- Restores this target's recorded ACLs, grant options, policies and defaults.
-- This intentionally REOPENS the audited legacy access. Keep Realtime disabled
-- during a production rollback and review the evidence before execution.
-- Retains archive_team(text,uuid), its safe service-only grant, and the private
-- snapshot table so the updated application and operator evidence remain valid.
begin;
set local lock_timeout='5s';
set local statement_timeout='30s';
do $$
declare command text;
begin
  if current_user<>'postgres' then raise exception 'Rollback requires postgres'; end if;
  if not exists (select from workspace_private.security_hardening_20261217 where singleton and applied) then
    raise exception 'No applied hardening snapshot on this target';
  end if;
  perform from workspace_private.security_hardening_20261217 where singleton for update;
  for command in select jsonb_array_elements_text(rollback_commands)
      from workspace_private.security_hardening_20261217 where singleton loop
    execute command;
  end loop;
  update workspace_private.security_hardening_20261217 set applied=false where singleton;
end $$;
notify pgrst,'reload schema';
commit;
