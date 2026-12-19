-- Envoi fiable des confirmations et révocation atomique d'un import de planning.
create or replace function public.request_daily_presence()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  d date := (now() at time zone 'Africa/Dakar')::date;
  day_name text;
  local_time time := (now() at time zone 'Africa/Dakar')::time;
  inserted_count integer := 0;
begin
  if not public.is_chef_travaux() then
    raise exception 'Action réservée au chef des travaux';
  end if;

  day_name := case extract(isodow from d)::integer
    when 1 then 'Lundi' when 2 then 'Mardi' when 3 then 'Mercredi'
    when 4 then 'Jeudi' when 5 then 'Vendredi' when 6 then 'Samedi'
    else 'Dimanche' end;

  insert into public.presence_confirmations(course_id, session_date, teacher_id)
  select c.id, d, coalesce(c.teacher_id, t.id)
  from public.courses c
  left join public.teachers t on lower(trim(t.full_name)) = lower(trim(c.formateur))
  where c.jour = day_name
    and coalesce(c.teacher_id, t.id) is not null
    and c.fin::time > local_time
  on conflict (course_id, session_date) do nothing;

  get diagnostics inserted_count = row_count;
  return inserted_count;
end;
$$;

create or replace function public.revoke_schedule_upload(p_upload_id uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  revoked_count integer := 0;
  deleted_count integer := 0;
begin
  if not public.is_chef_travaux() then
    raise exception 'Action réservée au chef des travaux';
  end if;

  update public.schedule_uploads
    set status = 'revoked'
    where id = p_upload_id and status = 'active';
  get diagnostics revoked_count = row_count;
  if revoked_count = 0 then
    raise exception 'Cet import est introuvable ou déjà révoqué';
  end if;

  delete from public.courses where upload_id = p_upload_id;
  get diagnostics deleted_count = row_count;
  return deleted_count;
end;
$$;

revoke all on function public.request_daily_presence() from public;
revoke all on function public.revoke_schedule_upload(uuid) from public;
grant execute on function public.request_daily_presence() to authenticated;
grant execute on function public.revoke_schedule_upload(uuid) to authenticated;
