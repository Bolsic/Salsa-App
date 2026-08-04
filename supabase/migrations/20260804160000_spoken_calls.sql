alter table public.account_settings
  add column if not exists spoken_calls_enabled boolean not null default true;

create table if not exists public.user_figure_speech (
  user_id uuid not null references auth.users(id) on delete cascade,
  practice_mode text not null check (practice_mode in ('rueda', 'solo')),
  figure_id text not null check (length(trim(figure_id)) > 0),
  spoken_text text check (spoken_text is null or length(trim(spoken_text)) between 1 and 80),
  speech_locale text not null check (speech_locale in ('en-US', 'es-ES', 'sr-Latn-RS', 'sr-RS')),
  updated_at timestamptz not null default now(),
  primary key (user_id, practice_mode, figure_id)
);

alter table public.user_figure_speech enable row level security;

grant select, insert, update, delete on public.user_figure_speech to authenticated;
revoke all on public.user_figure_speech from anon;

drop policy if exists "Users can read their figure speech" on public.user_figure_speech;
create policy "Users can read their figure speech"
on public.user_figure_speech for select
to authenticated
using ((select auth.uid()) = user_id);

drop policy if exists "Users can insert their figure speech" on public.user_figure_speech;
create policy "Users can insert their figure speech"
on public.user_figure_speech for insert
to authenticated
with check ((select auth.uid()) = user_id);

drop policy if exists "Users can update their figure speech" on public.user_figure_speech;
create policy "Users can update their figure speech"
on public.user_figure_speech for update
to authenticated
using ((select auth.uid()) = user_id)
with check ((select auth.uid()) = user_id);

drop policy if exists "Users can delete their figure speech" on public.user_figure_speech;
create policy "Users can delete their figure speech"
on public.user_figure_speech for delete
to authenticated
using ((select auth.uid()) = user_id);

create trigger user_figure_speech_updated_at
before update on public.user_figure_speech
for each row execute function public.set_updated_at();

create or replace function public.replace_user_practice_modes_v2(
  p_rueda_figures jsonb,
  p_rueda_presets jsonb,
  p_rueda_active_preset_id text,
  p_solo_figures jsonb,
  p_solo_presets jsonb,
  p_solo_active_preset_id text,
  p_speech jsonb
)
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
  if jsonb_typeof(p_speech) <> 'array' then
    raise exception 'Speech metadata must be a JSON array';
  end if;
  if exists (
    select 1
    from jsonb_array_elements(p_speech) item
    where jsonb_typeof(item) <> 'object'
      or jsonb_typeof(item->'practice_mode') <> 'string'
      or jsonb_typeof(item->'figure_id') <> 'string'
      or jsonb_typeof(item->'speech_locale') <> 'string'
      or coalesce(jsonb_typeof(item->'spoken_text'), 'null') not in ('string', 'null')
      or item->>'practice_mode' not in ('rueda', 'solo')
      or nullif(trim(item->>'figure_id'), '') is null
      or item->>'speech_locale' not in ('en-US', 'es-ES', 'sr-Latn-RS', 'sr-RS')
      or length(trim(coalesce(item->>'spoken_text', ''))) > 80
  ) then
    raise exception 'Invalid speech metadata';
  end if;

  perform public.replace_user_practice_modes(
    p_rueda_figures,
    p_rueda_presets,
    p_rueda_active_preset_id,
    p_solo_figures,
    p_solo_presets,
    p_solo_active_preset_id
  );

  if exists (
    select 1
    from jsonb_array_elements(p_speech) item
    left join public.user_figures rueda
      on item->>'practice_mode' = 'rueda'
      and rueda.user_id = current_user_id
      and rueda.id = item->>'figure_id'
    left join public.user_solo_figures solo
      on item->>'practice_mode' = 'solo'
      and solo.user_id = current_user_id
      and solo.id = item->>'figure_id'
    where rueda.id is null and solo.id is null
  ) then
    raise exception 'Speech metadata contains an unknown figure';
  end if;

  delete from public.user_figure_speech where user_id = current_user_id;
  insert into public.user_figure_speech (
    user_id,
    practice_mode,
    figure_id,
    spoken_text,
    speech_locale,
    updated_at
  )
  select
    current_user_id,
    item->>'practice_mode',
    trim(item->>'figure_id'),
    nullif(trim(item->>'spoken_text'), ''),
    item->>'speech_locale',
    now()
  from jsonb_array_elements(p_speech) item;
end;
$$;

revoke all on function public.replace_user_practice_modes_v2(jsonb, jsonb, text, jsonb, jsonb, text, jsonb) from public;
revoke all on function public.replace_user_practice_modes_v2(jsonb, jsonb, text, jsonb, jsonb, text, jsonb) from anon;
grant execute on function public.replace_user_practice_modes_v2(jsonb, jsonb, text, jsonb, jsonb, text, jsonb) to authenticated;

create table if not exists public.speech_generation_quota (
  user_id uuid primary key references auth.users(id) on delete cascade,
  minute_started_at timestamptz not null,
  minute_request_count smallint not null check (minute_request_count >= 0),
  day_started_at date not null,
  day_character_count integer not null check (day_character_count >= 0)
);

alter table public.speech_generation_quota enable row level security;

revoke all on public.speech_generation_quota from anon;
revoke all on public.speech_generation_quota from authenticated;

create table if not exists public.speech_service_quota (
  singleton_id smallint primary key check (singleton_id = 1),
  minute_started_at timestamptz not null,
  minute_request_count smallint not null check (minute_request_count >= 0),
  month_started_at date not null,
  month_character_count integer not null check (month_character_count >= 0)
);

alter table public.speech_service_quota enable row level security;

revoke all on public.speech_service_quota from anon;
revoke all on public.speech_service_quota from authenticated;

insert into public.speech_service_quota (
  singleton_id,
  minute_started_at,
  minute_request_count,
  month_started_at,
  month_character_count
)
values (1, now(), 0, date_trunc('month', now())::date, 0)
on conflict (singleton_id) do nothing;

create or replace function public.consume_speech_generation_quota(
  p_user_id uuid,
  p_character_count integer
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  user_minute_count integer;
  user_day_characters integer;
  service_minute_count integer;
  service_month_characters integer;
begin
  if p_character_count is null or p_character_count < 1 or p_character_count > 80 then
    return false;
  end if;

  -- Signed-in custom calls receive a per-account allowance in addition to the
  -- shared service budget. Exact guest starter misses consume only the latter.
  if p_user_id is not null then
    insert into public.speech_generation_quota (
      user_id,
      minute_started_at,
      minute_request_count,
      day_started_at,
      day_character_count
    )
    values (p_user_id, now(), 0, current_date, 0)
    on conflict (user_id) do nothing;

    select
      case when minute_started_at <= now() - interval '60 seconds' then 0 else minute_request_count end,
      case when day_started_at < current_date then 0 else day_character_count end
    into user_minute_count, user_day_characters
    from public.speech_generation_quota
    where user_id = p_user_id
    for update;

    if user_minute_count >= 5 or user_day_characters + p_character_count > 5000 then
      return false;
    end if;
  end if;

  insert into public.speech_service_quota (
    singleton_id,
    minute_started_at,
    minute_request_count,
    month_started_at,
    month_character_count
  )
  values (1, now(), 0, date_trunc('month', now())::date, 0)
  on conflict (singleton_id) do nothing;

  select
    case when minute_started_at <= now() - interval '60 seconds' then 0 else minute_request_count end,
    case when month_started_at < date_trunc('month', now())::date then 0 else month_character_count end
  into service_minute_count, service_month_characters
  from public.speech_service_quota
  where singleton_id = 1
  for update;

  -- Keep headroom below the Azure free-tier request rate and character budget.
  if service_minute_count >= 15 or service_month_characters + p_character_count > 450000 then
    return false;
  end if;

  update public.speech_service_quota
  set
    minute_started_at = case when minute_started_at <= now() - interval '60 seconds' then now() else minute_started_at end,
    minute_request_count = service_minute_count + 1,
    month_started_at = case when month_started_at < date_trunc('month', now())::date then date_trunc('month', now())::date else month_started_at end,
    month_character_count = service_month_characters + p_character_count
  where singleton_id = 1;

  if p_user_id is not null then
    update public.speech_generation_quota
    set
      minute_started_at = case when minute_started_at <= now() - interval '60 seconds' then now() else minute_started_at end,
      minute_request_count = user_minute_count + 1,
      day_started_at = case when day_started_at < current_date then current_date else day_started_at end,
      day_character_count = user_day_characters + p_character_count
    where user_id = p_user_id;
  end if;

  return true;
end;
$$;

revoke all on function public.consume_speech_generation_quota(uuid, integer) from public;
revoke all on function public.consume_speech_generation_quota(uuid, integer) from anon;
revoke all on function public.consume_speech_generation_quota(uuid, integer) from authenticated;
grant execute on function public.consume_speech_generation_quota(uuid, integer) to service_role;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('speech-audio-cache', 'speech-audio-cache', false, 1500000, array['audio/mpeg'])
on conflict (id) do update
set public = false,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;
