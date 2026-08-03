create table public.account_settings (
  user_id uuid primary key references auth.users(id) on delete cascade,
  bpm smallint not null default 180 check (bpm between 80 and 240),
  duration_ms integer check (duration_ms is null or duration_ms > 0),
  rhythm_pattern text not null default 'salsa-three-two'
    check (rhythm_pattern in ('salsa-three-two', 'salsa-two-three', 'metronome')),
  updated_at timestamptz not null default now()
);

create table public.user_figures (
  user_id uuid not null references auth.users(id) on delete cascade,
  id text not null,
  name text not null check (length(trim(name)) between 1 and 80),
  duration_eight_counts smallint not null check (duration_eight_counts between 1 and 16),
  selected boolean not null default true,
  frequency text not null default 'normal' check (frequency in ('rare', 'normal', 'frequent')),
  sort_order integer not null check (sort_order >= 0),
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);

alter table public.account_settings enable row level security;
alter table public.user_figures enable row level security;

create policy "Users read their settings"
  on public.account_settings for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "Users insert their settings"
  on public.account_settings for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy "Users update their settings"
  on public.account_settings for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
create policy "Users delete their settings"
  on public.account_settings for delete to authenticated
  using ((select auth.uid()) = user_id);

create policy "Users read their figures"
  on public.user_figures for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "Users insert their figures"
  on public.user_figures for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy "Users update their figures"
  on public.user_figures for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
create policy "Users delete their figures"
  on public.user_figures for delete to authenticated
  using ((select auth.uid()) = user_id);

grant select, insert, update, delete on public.account_settings to authenticated;
grant select, insert, update, delete on public.user_figures to authenticated;
revoke all on public.account_settings from anon;
revoke all on public.user_figures from anon;

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create trigger account_settings_updated_at
before update on public.account_settings
for each row execute function public.set_updated_at();

create trigger user_figures_updated_at
before update on public.user_figures
for each row execute function public.set_updated_at();

create or replace function public.replace_user_figures(p_figures jsonb)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  current_user_id uuid := auth.uid();
begin
  if current_user_id is null then
    raise exception 'Authentication required';
  end if;

  if jsonb_typeof(p_figures) <> 'array' then
    raise exception 'Figures must be a JSON array';
  end if;

  delete from public.user_figures where user_id = current_user_id;

  insert into public.user_figures (
    user_id, id, name, duration_eight_counts, selected, frequency, sort_order
  )
  select
    current_user_id,
    item->>'id',
    trim(item->>'name'),
    (item->>'duration_eight_counts')::smallint,
    (item->>'selected')::boolean,
    coalesce(item->>'frequency', 'normal'),
    (item->>'sort_order')::integer
  from jsonb_array_elements(p_figures) as item;
end;
$$;

revoke all on function public.replace_user_figures(jsonb) from public;
revoke all on function public.replace_user_figures(jsonb) from anon;
grant execute on function public.replace_user_figures(jsonb) to authenticated;
