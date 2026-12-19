-- Suppression définitive des imports de planning par le chef des travaux.
-- L'opération est atomique : cours et fiche d'import sont supprimés ensemble.
create or replace function public.revoke_schedule_upload(p_upload_id uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  removed_courses integer := 0;
  active_upload uuid;
begin
  if not public.is_chef_travaux() then
    raise exception 'Action réservée au chef des travaux';
  end if;

  select id into active_upload
  from public.schedule_uploads
  where id = p_upload_id and status = 'active'
  for update;

  if active_upload is null then
    raise exception 'Cet import est introuvable ou déjà supprimé';
  end if;

  delete from public.courses where upload_id = p_upload_id;
  get diagnostics removed_courses = row_count;

  delete from public.schedule_uploads where id = p_upload_id;
  return removed_courses;
end;
$$;

revoke all on function public.revoke_schedule_upload(uuid) from public;
grant execute on function public.revoke_schedule_upload(uuid) to authenticated;

drop policy if exists "manager deletes schedule uploads" on public.schedule_uploads;
create policy "manager deletes schedule uploads" on public.schedule_uploads
  for delete to authenticated using ((select public.is_chef_travaux()));
grant delete on public.schedule_uploads to authenticated;
