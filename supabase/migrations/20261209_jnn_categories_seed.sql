-- Only for the separate Junín database. Preserve the existing Master category.
with keeper as (
  select admin_id from public.categories
  where name = 'MASTER' and gender = 'female'
  limit 1
), desired(name) as (
  values
    ('Sub 12 A'), ('Sub 14 A'), ('Sub 16 A'), ('Sub 18 A'),
    ('Sub 12 B'), ('Sub 14 B'), ('Sub 16 B'), ('Sub 18 B')
)
insert into public.categories (admin_id, name, gender, active)
select keeper.admin_id, desired.name, 'female', true
from keeper cross join desired
where not exists (
  select 1 from public.categories c
  where lower(c.name) = lower(desired.name) and c.gender = 'female'
);
