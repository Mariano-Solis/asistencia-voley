-- Horarios compartidos de Junín; únicamente administradores generales editan.
create table if not exists public.schedule_days (
  day text primary key check (day in ('Lunes','Martes','Miércoles','Jueves','Viernes','Sábado','Domingo'))
);
create table if not exists public.schedule_slots (
  id uuid primary key default gen_random_uuid(),
  day text not null references public.schedule_days(day) on delete cascade,
  start_time time not null,
  end_time time not null,
  constraint valid_schedule_hours check (end_time > start_time)
);
create index if not exists schedule_slots_day_time_idx on public.schedule_slots(day,start_time);
insert into public.schedule_days(day) values ('Martes'),('Jueves') on conflict do nothing;

alter table public.schedule_days enable row level security;
alter table public.schedule_slots enable row level security;
grant select on public.schedule_days, public.schedule_slots to anon, authenticated;
grant insert, update, delete on public.schedule_days, public.schedule_slots to authenticated;
create policy "schedule days read" on public.schedule_days for select to anon, authenticated using (true);
create policy "schedule slots read" on public.schedule_slots for select to anon, authenticated using (true);
create policy "schedule days insert" on public.schedule_days for insert to authenticated with check (exists(select 1 from public.profiles where id=auth.uid() and role='super_admin' and active));
create policy "schedule days delete" on public.schedule_days for delete to authenticated using (exists(select 1 from public.profiles where id=auth.uid() and role='super_admin' and active));
create policy "schedule slots insert" on public.schedule_slots for insert to authenticated with check (exists(select 1 from public.profiles where id=auth.uid() and role='super_admin' and active));
create policy "schedule slots update" on public.schedule_slots for update to authenticated using (exists(select 1 from public.profiles where id=auth.uid() and role='super_admin' and active)) with check (exists(select 1 from public.profiles where id=auth.uid() and role='super_admin' and active));
create policy "schedule slots delete" on public.schedule_slots for delete to authenticated using (exists(select 1 from public.profiles where id=auth.uid() and role='super_admin' and active));

-- El piloto JNN empieza vacío; la rama institucional es exclusivamente femenina.
alter table public.categories add constraint jnn_categories_female_only check (gender = 'female');
alter table public.players add constraint jnn_players_female_only check (sex = 'female');
