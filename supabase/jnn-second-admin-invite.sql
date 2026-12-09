-- Invitación de un solo uso: sólo se activa después de verificar el correo.
create table if not exists private.jnn_super_admin_invites (
  email text primary key,
  invited_by uuid not null references auth.users(id),
  expires_at timestamptz not null,
  claimed_at timestamptz
);
revoke all on private.jnn_super_admin_invites from public, anon, authenticated;

insert into private.jnn_super_admin_invites(email, invited_by, expires_at)
select 'juampy9977@gmail.com', id, now() + interval '30 days'
from auth.users
where lower(email) = 'marianojaviersolis@gmail.com'
  and email_confirmed_at is not null
on conflict(email) do nothing;

create or replace function private.jnn_claim_super_admin_invite()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.email_confirmed_at is null then return new; end if;
  if tg_op = 'UPDATE' and old.email_confirmed_at is not null then return new; end if;

  update public.profiles p
  set role = 'super_admin',
      active = true,
      approval_status = 'approved',
      approved_at = now()
  where p.id = new.id
    and lower(new.email) = 'juampy9977@gmail.com'
    and exists (
      select 1 from private.jnn_super_admin_invites i
      where i.email = lower(new.email)
        and i.claimed_at is null
        and i.expires_at > now()
    );

  if found then
    update private.jnn_super_admin_invites
    set claimed_at = now()
    where email = lower(new.email) and claimed_at is null;
  end if;
  return new;
end
$$;
revoke all on function private.jnn_claim_super_admin_invite() from public, anon, authenticated;

create trigger jnn_claim_super_admin_on_confirmation
after update of email_confirmed_at on auth.users
for each row execute function private.jnn_claim_super_admin_invite();
