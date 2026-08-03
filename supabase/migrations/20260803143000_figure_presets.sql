alter table public.account_settings
  add column active_preset_id text;

create table public.user_figure_presets (
  user_id uuid not null references auth.users(id) on delete cascade,
  id text not null,
  name text not null check (length(trim(name)) between 1 and 80),
  figure_ids text[] not null check (cardinality(figure_ids) > 0),
  sort_order integer not null check (sort_order >= 0),
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);

create unique index user_figure_presets_unique_name
  on public.user_figure_presets (user_id, lower(trim(name)));

alter table public.user_figure_presets enable row level security;

create policy "Users read their presets"
  on public.user_figure_presets for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "Users insert their presets"
  on public.user_figure_presets for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy "Users update their presets"
  on public.user_figure_presets for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
create policy "Users delete their presets"
  on public.user_figure_presets for delete to authenticated
  using ((select auth.uid()) = user_id);

grant select, insert, update, delete on public.user_figure_presets to authenticated;
revoke all on public.user_figure_presets from anon;

create trigger user_figure_presets_updated_at
before update on public.user_figure_presets
for each row execute function public.set_updated_at();

insert into public.user_figure_presets (user_id, id, name, figure_ids, sort_order)
select
  user_id,
  'starter-all-figures-preset',
  'All figures',
  array_agg(id order by sort_order),
  0
from public.user_figures
group by user_id
having count(*) > 0
on conflict do nothing;

create or replace function public.replace_user_practice_data(
  p_figures jsonb,
  p_presets jsonb,
  p_active_preset_id text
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

  if jsonb_typeof(p_figures) <> 'array' then
    raise exception 'Figures must be a JSON array';
  end if;
  if jsonb_typeof(p_presets) <> 'array' then
    raise exception 'Presets must be a JSON array';
  end if;
  if exists (
    select 1
    from jsonb_array_elements(p_presets) as preset
    where jsonb_typeof(preset->'figure_ids') <> 'array'
      or jsonb_array_length(preset->'figure_ids') = 0
  ) then
    raise exception 'Every preset must contain at least one figure';
  end if;
  if exists (
    select 1
    from jsonb_array_elements(p_presets) as preset
    where jsonb_array_length(preset->'figure_ids') <>
      (select count(distinct requested.figure_id)
       from jsonb_array_elements_text(preset->'figure_ids') as requested(figure_id))
  ) then
    raise exception 'Preset figure IDs must be unique';
  end if;

  delete from public.user_figure_presets where user_id = current_user_id;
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

  if exists (
    select 1
    from jsonb_array_elements(p_presets) as preset
    cross join lateral jsonb_array_elements_text(preset->'figure_ids') as requested(figure_id)
    left join public.user_figures figure
      on figure.user_id = current_user_id and figure.id = requested.figure_id
    where figure.id is null
  ) then
    raise exception 'Preset contains an unknown figure';
  end if;

  insert into public.user_figure_presets (user_id, id, name, figure_ids, sort_order)
  select
    current_user_id,
    item->>'id',
    trim(item->>'name'),
    array(select jsonb_array_elements_text(item->'figure_ids')),
    (item->>'sort_order')::integer
  from jsonb_array_elements(p_presets) as item;

  if p_active_preset_id is not null then
    select figure_ids into active_figure_ids
    from public.user_figure_presets
    where user_id = current_user_id and id = p_active_preset_id;

    if active_figure_ids is null then
      raise exception 'Active preset does not exist';
    end if;

    select coalesce(array_agg(id order by id), array[]::text[])
      into selected_figure_ids
    from public.user_figures
    where user_id = current_user_id and selected;

    select coalesce(array_agg(member.figure_id order by member.figure_id), array[]::text[])
      into active_figure_ids
    from unnest(active_figure_ids) as member(figure_id);

    if selected_figure_ids <> active_figure_ids then
      raise exception 'Active preset must match the selected figures';
    end if;
  end if;

  insert into public.account_settings (user_id, active_preset_id)
  values (current_user_id, p_active_preset_id)
  on conflict (user_id) do update
    set active_preset_id = excluded.active_preset_id;
end;
$$;

revoke all on function public.replace_user_practice_data(jsonb, jsonb, text) from public;
revoke all on function public.replace_user_practice_data(jsonb, jsonb, text) from anon;
grant execute on function public.replace_user_practice_data(jsonb, jsonb, text) to authenticated;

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

  update public.user_figure_presets preset
  set figure_ids = array(
    select member.figure_id
    from unnest(preset.figure_ids) as member(figure_id)
    where exists (
      select 1 from public.user_figures figure
      where figure.user_id = current_user_id and figure.id = member.figure_id
    )
  )
  where preset.user_id = current_user_id;

  delete from public.user_figure_presets
  where user_id = current_user_id and cardinality(figure_ids) = 0;

  update public.account_settings
  set active_preset_id = null
  where user_id = current_user_id;
end;
$$;
