-- Additional local-only Supabase interfaces/defaults for the hardening suite.
do $$ begin
  if current_user<>'workspace_test' or inet_server_addr()<>'127.0.0.1'::inet then
    raise exception 'Disposable localhost test cluster required';
  end if;
end $$;
do $$ begin
  if not exists(select from pg_roles where rolname='postgres') then create role postgres login superuser; end if;
end $$;
create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text,name text);
alter table storage.objects enable row level security;
grant usage on schema storage to anon,authenticated,service_role;
grant all on storage.objects to anon,authenticated,service_role;
alter default privileges for role postgres in schema public grant all on tables to anon,authenticated,service_role;
alter default privileges for role postgres in schema public grant all on sequences to anon,authenticated,service_role;
alter default privileges for role postgres in schema public grant all on functions to anon,authenticated,service_role;
