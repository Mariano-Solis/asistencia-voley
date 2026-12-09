alter table public.payment_destination
  add column if not exists starts_on date,
  add column if not exists ends_on date;

alter table public.payment_destination
  add constraint payment_destination_full_months
  check (
    (starts_on is null and ends_on is null)
    or (
      starts_on is not null and ends_on is not null
      and starts_on <= ends_on
      and extract(day from starts_on) = 1
      and ends_on = (date_trunc('month', ends_on)::date + interval '1 month - 1 day')::date
    )
  );
