-- RUNI reminders: schema. Every table belongs to a user and is protected by RLS.

create table public.sources (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  kind text not null check (kind in ('moodle', 'yedion', 'other')),
  label text not null,
  url text not null check (url ~* '^https://'),
  enabled boolean not null default true,
  last_synced_at timestamptz,
  last_error text,
  created_at timestamptz not null default now()
);

create table public.items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  source_id uuid references public.sources on delete cascade, -- null = added by hand
  uid text not null,
  kind text not null check (kind in ('deadline', 'exam', 'class', 'event')),
  title text not null,
  course text,
  location text,
  description text,
  url text,
  starts_at timestamptz not null,
  ends_at timestamptz,
  all_day boolean not null default false,
  done boolean not null default false,
  snoozed_until timestamptz,
  deleted_at timestamptz,
  updated_at timestamptz not null default now(),
  unique (user_id, uid)
);
create index items_user_start on public.items (user_id, starts_at) where deleted_at is null;

create table public.changes (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users on delete cascade,
  item_uid text not null,
  type text not null check (type in ('added', 'time_changed', 'location_changed', 'removed')),
  kind text not null,
  title text not null,
  course text,
  before jsonb,
  after jsonb,
  created_at timestamptz not null default now(),
  notified_at timestamptz
);
create index changes_pending on public.changes (user_id) where notified_at is null;

create table public.settings (
  user_id uuid primary key default auth.uid() references auth.users on delete cascade,
  deadline_leads int[] not null default '{4320,1440,180}',
  exam_leads int[] not null default '{10080,1440}',
  class_leads int[] not null default '{}',
  digest_time text default '08:00' check (digest_time is null or digest_time ~ '^\d{1,2}:\d{2}$'),
  timezone text not null default 'Asia/Jerusalem',
  notify_changes boolean not null default true,
  updated_at timestamptz not null default now()
);

create table public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  device_label text,
  created_at timestamptz not null default now()
);

create table public.sent_notifications (
  user_id uuid not null references auth.users on delete cascade,
  key text not null,
  sent_at timestamptz not null default now(),
  primary key (user_id, key)
);

create table public.calendar_feeds (
  user_id uuid primary key default auth.uid() references auth.users on delete cascade,
  token text not null unique default encode(extensions.gen_random_bytes(24), 'hex'),
  created_at timestamptz not null default now()
);

-- Row level security: users see and change only their own rows.
alter table public.sources enable row level security;
alter table public.items enable row level security;
alter table public.changes enable row level security;
alter table public.settings enable row level security;
alter table public.push_subscriptions enable row level security;
alter table public.sent_notifications enable row level security; -- service role only
alter table public.calendar_feeds enable row level security;

create policy own_sources on public.sources for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy own_items on public.items for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy own_changes on public.changes for select to authenticated
  using (user_id = (select auth.uid()));
create policy own_settings on public.settings for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy own_push on public.push_subscriptions for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy own_feed on public.calendar_feeds for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- Clean-up of old bookkeeping, called from the tick function.
create or replace function public.prune_history() returns void
language sql security definer set search_path = public as $$
  delete from public.sent_notifications where sent_at < now() - interval '30 days';
  delete from public.changes where created_at < now() - interval '30 days';
  delete from public.items where deleted_at < now() - interval '30 days'
    or (starts_at < now() - interval '120 days');
$$;
revoke execute on function public.prune_history() from public, anon, authenticated;
