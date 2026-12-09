create table if not exists public.payment_destination (
 id integer primary key default 1 check (id = 1),
 alias text not null check (alias ~ '^[a-z0-9][a-z0-9.-]{4,38}[a-z0-9]$'),
 updated_at timestamptz not null default now(),
 updated_by uuid references auth.users(id)
);
alter table public.payment_destination enable row level security;
create policy "authenticated can read destination" on public.payment_destination for select to authenticated using (true);
create policy "approved super admin can set destination" on public.payment_destination for insert to authenticated with check (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'super_admin' and p.active is true and p.approval_status = 'approved'));
create policy "approved super admin can change destination" on public.payment_destination for update to authenticated using (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'super_admin' and p.active is true and p.approval_status = 'approved')) with check (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'super_admin' and p.active is true and p.approval_status = 'approved'));
grant select,insert,update on public.payment_destination to authenticated;
