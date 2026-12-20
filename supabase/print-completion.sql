-- Confirmation d'impression : seul le chef des travaux peut renseigner printed_at.
-- Migration additive : à exécuter après uploads-and-print-drop.sql.
alter table public.print_submissions
  add column if not exists printed_at timestamptz;

drop policy if exists "manager marks print submissions completed" on public.print_submissions;
create policy "manager marks print submissions completed"
  on public.print_submissions
  for update to authenticated
  using ((select public.is_chef_travaux()))
  with check ((select public.is_chef_travaux()));

-- Limite les colonnes modifiables par les comptes authentifiés.
revoke update on public.print_submissions from authenticated;
grant update (printed_at) on public.print_submissions to authenticated;
