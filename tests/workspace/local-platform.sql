-- Minimal Supabase interfaces for local PostgreSQL regression tests.
-- Use a fresh local database. This fixture has no WebSocket or JWT verifier.
do $$ begin
  if current_user <> 'workspace_test' or inet_server_addr() is null or
    inet_server_addr() not in ('127.0.0.1'::inet,'::1'::inet) then raise exception 'Local test cluster required'; end if;
  if not exists(select from pg_roles where rolname='anon') then create role anon; end if;
  if not exists(select from pg_roles where rolname='authenticated') then create role authenticated; end if;
  if not exists(select from pg_roles where rolname='service_role') then create role service_role bypassrls; end if;
end $$;
create schema auth;
create schema storage;
create schema realtime;
create function auth.jwt() returns jsonb language sql stable as
$$ select nullif(current_setting('request.jwt.claims',true),'')::jsonb $$;
create function realtime.topic() returns text language sql stable as
$$ select nullif(current_setting('realtime.topic',true),'') $$;
create table realtime.messages(topic text, extension text, event text, payload jsonb, private boolean);
alter table realtime.messages enable row level security;
grant usage on schema auth,realtime to authenticated,anon;
grant select,insert on realtime.messages to authenticated,anon;
create function realtime.send(jsonb,text,text,boolean) returns void language sql as
$$ insert into realtime.messages values($3,'broadcast',$2,$1,$4) $$;
create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
