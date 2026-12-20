-- Confirmation d'impression du dépôt CFPI.
-- À exécuter après la migration qui crée public.print_submissions.
-- L'accès d'écriture est limité au RPC qui vérifie le rôle côté serveur.

begin;

alter table public.print_submissions
  add column if not exists printed_at timestamptz;

drop policy if exists "manager marks print submissions completed" on public.print_submissions;
revoke update on public.print_submissions from authenticated;

create or replace function public.mark_print_submission_completed(p_submission_id uuid)
returns table(id uuid, printed_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_id uuid;
  v_printed_at timestamptz;
begin
  if auth.uid() is null or not exists (
    select 1
    from public.profiles as p
    where p.id = auth.uid()
      and p.role = 'chef_travaux'
  ) then
    raise insufficient_privilege
      using message = 'Seul le chef des travaux peut confirmer une impression.';
  end if;

  update public.print_submissions as ps
  set printed_at = pg_catalog.now()
  where ps.id = p_submission_id
    and ps.printed_at is null
  returning ps.id, ps.printed_at into v_id, v_printed_at;

  if not found then
    raise no_data_found
      using message = 'Document introuvable ou déjà confirmé.';
  end if;

  return query select v_id, v_printed_at;
end;
$function$;

revoke all on function public.mark_print_submission_completed(uuid) from public;
revoke all on function public.mark_print_submission_completed(uuid) from anon;
grant execute on function public.mark_print_submission_completed(uuid) to authenticated;

commit;
