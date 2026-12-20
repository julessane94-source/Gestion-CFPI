-- Confirmation d'impression du dépôt CFPI.
-- À exécuter après uploads-and-print-drop.sql et direction-role.sql (si installé).
-- L'écriture passe par une fonction SECURITY DEFINER qui vérifie explicitement
-- le rôle chef_travaux. Aucun droit UPDATE direct n'est accordé au navigateur.

alter table public.print_submissions
  add column if not exists printed_at timestamptz;

drop policy if exists "manager marks print submissions completed" on public.print_submissions;
revoke update on public.print_submissions from authenticated;

create or replace function public.mark_print_submission_completed(p_submission_id uuid)
returns table(id uuid, printed_at timestamptz)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_id uuid;
  v_printed_at timestamptz;
begin
  if auth.uid() is null or not exists (
    select 1
    from public.profiles p
    where p.id = auth.uid()
      and p.role = 'chef_travaux'
  ) then
    raise insufficient_privilege
      using message = 'Seul le chef des travaux peut confirmer une impression.';
  end if;

  update public.print_submissions ps
  set printed_at = now()
  where ps.id = p_submission_id
  returning ps.id, ps.printed_at into v_id, v_printed_at;

  if not found then
    raise no_data_found using message = 'Document introuvable dans le dépôt.';
  end if;

  return query select v_id, v_printed_at;
end;
$$;

revoke all on function public.mark_print_submission_completed(uuid) from public;
grant execute on function public.mark_print_submission_completed(uuid) to authenticated;
