-- Quiz app, cloud version. Paste this whole file into Supabase: SQL Editor -> New query -> Run.
-- It is safe to run again (everything uses "if not exists").

create table if not exists templates (
  name        text primary key,            -- the quiz title (compared without capital letters in the Worker)
  data        jsonb not null,
  modified_at timestamptz not null default now()
);

create table if not exists sessions (        -- one row per open session
  code         text primary key,
  session_name text not null,
  template     jsonb not null,             -- copy of the quiz when the session was opened
  seed         text not null,
  state        jsonb not null,             -- phase, question number, timestamps
  rev          text not null,              -- changes whenever players should refresh
  created_at   timestamptz not null default now()
);

create table if not exists players (
  id        text primary key,
  code      text not null,
  token     text not null unique,
  name      text not null,
  name_key  text not null,
  avatar    jsonb not null default '{}'::jsonb,
  joined_at bigint not null,
  seen_at   bigint not null,
  left_quiz boolean not null default false
);
create index if not exists players_code_idx on players (code);
create unique index if not exists players_name_idx on players (code, name_key) where not left_quiz;  -- one name per quiz
create index if not exists players_seen_idx on players (code, seen_at);

create table if not exists answers (
  code      text   not null,
  player_id text   not null,
  qidx      int    not null,
  value     jsonb,
  at        bigint not null,
  ms        int    not null,
  primary key (code, player_id, qidx)
);

create table if not exists results (          -- finished sessions (the old "<Quiz>_<Date>.txt" files)
  name         text primary key,
  quiz_title   text not null,
  started_at   timestamptz,
  ended_at     timestamptz,
  player_count int not null default 0,
  data         jsonb not null
);
create index if not exists results_started_idx on results (started_at desc);

create table if not exists feedback (
  id           bigint generated always as identity primary key,
  created_at   timestamptz not null default now(),
  player_name  text not null,
  session_name text not null,
  message      text not null
);

create table if not exists error_log (
  id         bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  source     text,
  message    text not null,
  details    text,
  stack      text
);

-- Pictures and videos: a public bucket.
insert into storage.buckets (id, name, public) values ('backgrounds', 'backgrounds', true)
on conflict (id) do nothing;

-- The Worker uses the service_role key, which bypasses row level security.
-- Nobody else should read these tables, so switch RLS on (with no policies = closed to the anon key).
alter table templates  enable row level security;
alter table sessions   enable row level security;
alter table players    enable row level security;
alter table answers    enable row level security;
alter table results    enable row level security;
alter table feedback   enable row level security;
alter table error_log  enable row level security;

-- The Worker uses the secret key (role service_role): give it access to the tables.
grant usage on schema public to service_role;
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
alter default privileges in schema public grant all on tables to service_role;
alter default privileges in schema public grant all on sequences to service_role;
