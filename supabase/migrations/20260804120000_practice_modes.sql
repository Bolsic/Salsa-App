alter table public.account_settings
  add column active_practice_mode text not null default 'rueda'
    check (active_practice_mode in ('rueda', 'solo')),
  add column active_solo_preset_id text;

create table public.user_solo_figures (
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

create table public.user_solo_figure_presets (
  user_id uuid not null references auth.users(id) on delete cascade,
  id text not null,
  name text not null check (length(trim(name)) between 1 and 80),
  figure_ids text[] not null check (cardinality(figure_ids) > 0),
  sort_order integer not null check (sort_order >= 0),
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);

create unique index user_solo_figure_presets_unique_name
  on public.user_solo_figure_presets (user_id, lower(trim(name)));

alter table public.user_solo_figures enable row level security;
alter table public.user_solo_figure_presets enable row level security;

create policy "Users read their solo figures"
  on public.user_solo_figures for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "Users insert their solo figures"
  on public.user_solo_figures for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy "Users update their solo figures"
  on public.user_solo_figures for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
create policy "Users delete their solo figures"
  on public.user_solo_figures for delete to authenticated
  using ((select auth.uid()) = user_id);

create policy "Users read their solo presets"
  on public.user_solo_figure_presets for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "Users insert their solo presets"
  on public.user_solo_figure_presets for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy "Users update their solo presets"
  on public.user_solo_figure_presets for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
create policy "Users delete their solo presets"
  on public.user_solo_figure_presets for delete to authenticated
  using ((select auth.uid()) = user_id);

grant select, insert, update, delete on public.user_solo_figures to authenticated;
grant select, insert, update, delete on public.user_solo_figure_presets to authenticated;
revoke all on public.user_solo_figures from anon;
revoke all on public.user_solo_figure_presets from anon;

create trigger user_solo_figures_updated_at
before update on public.user_solo_figures
for each row execute function public.set_updated_at();

create trigger user_solo_figure_presets_updated_at
before update on public.user_solo_figure_presets
for each row execute function public.set_updated_at();

insert into public.user_solo_figures (
  user_id, id, name, duration_eight_counts, selected, frequency, sort_order
)
select
  settings.user_id,
  starter.id,
  starter.name,
  2,
  true,
  'normal',
  starter.sort_order
from public.account_settings settings
cross join (values
  ('starter-solo-echo', 'Echo', 0),
  ('starter-solo-son', 'Son', 1),
  ('starter-solo-cumbia', 'Cumbia', 2)
) as starter(id, name, sort_order)
on conflict do nothing;

insert into public.user_solo_figure_presets (user_id, id, name, figure_ids, sort_order)
select
  settings.user_id,
  'starter-all-solo-figures-preset',
  'All figures',
  array['starter-solo-echo', 'starter-solo-son', 'starter-solo-cumbia'],
  0
from public.account_settings settings
where exists (
  select 1 from public.user_solo_figures figure where figure.user_id = settings.user_id
)
on conflict do nothing;

create or replace function public.replace_user_practice_modes(
  p_rueda_figures jsonb,
  p_rueda_presets jsonb,
  p_rueda_active_preset_id text,
  p_solo_figures jsonb,
  p_solo_presets jsonb,
  p_solo_active_preset_id text
)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  current_user_id uuid := auth.uid();
  active_figure_ids text[];
  selected_figure_ids text[];
begin
  if current_user_id is null then
    raise exception 'Authentication required';
  end if;

  if jsonb_typeof(p_rueda_figures) <> 'array' or jsonb_typeof(p_solo_figures) <> 'array' then
    raise exception 'Figures must be JSON arrays';
  end if;
  if jsonb_typeof(p_rueda_presets) <> 'array' or jsonb_typeof(p_solo_presets) <> 'array' then
    raise exception 'Presets must be JSON arrays';
  end if;
  if exists (
    select 1 from (
      select preset from jsonb_array_elements(p_rueda_presets) as preset
      union all
      select preset from jsonb_array_elements(p_solo_presets) as preset
    ) all_presets
    where jsonb_typeof(preset->'figure_ids') <> 'array'
      or jsonb_array_length(preset->'figure_ids') = 0
  ) then
    raise exception 'Every preset must contain at least one figure';
  end if;
  if exists (
    select 1 from (
      select preset from jsonb_array_elements(p_rueda_presets) as preset
      union all
      select preset from jsonb_array_elements(p_solo_presets) as preset
    ) all_presets
    where jsonb_array_length(preset->'figure_ids') <>
      (select count(distinct requested.figure_id)
       from jsonb_array_elements_text(preset->'figure_ids') as requested(figure_id))
  ) then
    raise exception 'Preset figure IDs must be unique';
  end if;

  delete from public.user_figure_presets where user_id = current_user_id;
  delete from public.user_figures where user_id = current_user_id;
  delete from public.user_solo_figure_presets where user_id = current_user_id;
  delete from public.user_solo_figures where user_id = current_user_id;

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
  from jsonb_array_elements(p_rueda_figures) as item;

  insert into public.user_solo_figures (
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
  from jsonb_array_elements(p_solo_figures) as item;

  if exists (
    select 1
    from jsonb_array_elements(p_rueda_presets) preset
    cross join lateral jsonb_array_elements_text(preset->'figure_ids') requested(figure_id)
    left join public.user_figures figure
      on figure.user_id = current_user_id and figure.id = requested.figure_id
    where figure.id is null
  ) then
    raise exception 'Rueda preset contains an unknown figure';
  end if;

  if exists (
    select 1
    from jsonb_array_elements(p_solo_presets) preset
    cross join lateral jsonb_array_elements_text(preset->'figure_ids') requested(figure_id)
    left join public.user_solo_figures figure
      on figure.user_id = current_user_id and figure.id = requested.figure_id
    where figure.id is null
  ) then
    raise exception 'Solo preset contains an unknown figure';
  end if;

  insert into public.user_figure_presets (user_id, id, name, figure_ids, sort_order)
  select
    current_user_id,
    item->>'id',
    trim(item->>'name'),
    array(select jsonb_array_elements_text(item->'figure_ids')),
    (item->>'sort_order')::integer
  from jsonb_array_elements(p_rueda_presets) as item;

  insert into public.user_solo_figure_presets (user_id, id, name, figure_ids, sort_order)
  select
    current_user_id,
    item->>'id',
    trim(item->>'name'),
    array(select jsonb_array_elements_text(item->'figure_ids')),
    (item->>'sort_order')::integer
  from jsonb_array_elements(p_solo_presets) as item;

  if p_rueda_active_preset_id is not null then
    select figure_ids into active_figure_ids
    from public.user_figure_presets
    where user_id = current_user_id and id = p_rueda_active_preset_id;
    if active_figure_ids is null then raise exception 'Active Rueda preset does not exist'; end if;

    select coalesce(array_agg(id order by id), array[]::text[]) into selected_figure_ids
    from public.user_figures where user_id = current_user_id and selected;
    select coalesce(array_agg(member.figure_id order by member.figure_id), array[]::text[]) into active_figure_ids
    from unnest(active_figure_ids) as member(figure_id);
    if selected_figure_ids <> active_figure_ids then
      raise exception 'Active Rueda preset must match the selected figures';
    end if;
  end if;

  if p_solo_active_preset_id is not null then
    select figure_ids into active_figure_ids
    from public.user_solo_figure_presets
    where user_id = current_user_id and id = p_solo_active_preset_id;
    if active_figure_ids is null then raise exception 'Active Solo preset does not exist'; end if;

    select coalesce(array_agg(id order by id), array[]::text[]) into selected_figure_ids
    from public.user_solo_figures where user_id = current_user_id and selected;
    select coalesce(array_agg(member.figure_id order by member.figure_id), array[]::text[]) into active_figure_ids
    from unnest(active_figure_ids) as member(figure_id);
    if selected_figure_ids <> active_figure_ids then
      raise exception 'Active Solo preset must match the selected figures';
    end if;
  end if;

  insert into public.account_settings (user_id, active_preset_id, active_solo_preset_id)
  values (current_user_id, p_rueda_active_preset_id, p_solo_active_preset_id)
  on conflict (user_id) do update
    set active_preset_id = excluded.active_preset_id,
        active_solo_preset_id = excluded.active_solo_preset_id;
end;
$$;

revoke all on function public.replace_user_practice_modes(jsonb, jsonb, text, jsonb, jsonb, text) from public;
revoke all on function public.replace_user_practice_modes(jsonb, jsonb, text, jsonb, jsonb, text) from anon;
grant execute on function public.replace_user_practice_modes(jsonb, jsonb, text, jsonb, jsonb, text) to authenticated;
