-- Rôle Direction : visibilité complète, sans droits de modification.
alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check
  check (role in ('chef_travaux', 'formateur', 'direction'));

create or replace function public.is_direction()
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (select 1 from public.profiles where id = (select auth.uid()) and role = 'direction');
$$;

drop policy if exists "profiles read self or manager" on public.profiles;
create policy "profiles read self or manager" on public.profiles for select to authenticated
using (id = (select auth.uid()) or (select public.is_chef_travaux()) or (select public.is_direction()));

drop policy if exists "manager reads all courses, teachers read theirs" on public.courses;
create policy "manager reads all courses, teachers read theirs" on public.courses for select to authenticated
using ((select public.is_chef_travaux()) or (select public.is_direction()) or teacher_id = (select p.teacher_id from public.profiles p where p.id = (select auth.uid())));

drop policy if exists "manager and assigned teacher read attendance" on public.presence_confirmations;
create policy "manager and assigned teacher read attendance" on public.presence_confirmations for select to authenticated
using ((select public.is_chef_travaux()) or (select public.is_direction()) or teacher_id = (select p.teacher_id from public.profiles p where p.id = (select auth.uid())));

drop policy if exists "manager reads schedule uploads" on public.schedule_uploads;
create policy "manager reads schedule uploads" on public.schedule_uploads for select to authenticated
using ((select public.is_chef_travaux()) or (select public.is_direction()));

drop policy if exists "users read own print submissions managers read all" on public.print_submissions;
create policy "users read own print submissions managers read all" on public.print_submissions for select to authenticated
using (user_id = (select auth.uid()) or (select public.is_chef_travaux()) or (select public.is_direction()));

drop policy if exists "teachers upload own current week print files" on public.print_submissions;
create policy "teachers upload own current week print files" on public.print_submissions for insert to authenticated
with check (
  user_id = (select auth.uid())
  and week_start = (date_trunc('week', now() at time zone 'Africa/Dakar'))::date
  and exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'formateur')
);

drop policy if exists "users delete own print files managers delete all" on public.print_submissions;
create policy "users delete own print files managers delete all" on public.print_submissions for delete to authenticated
using (
  (user_id = (select auth.uid()) and exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'formateur'))
  or (select public.is_chef_travaux())
);

drop policy if exists "print files private read" on storage.objects;
create policy "print files private read" on storage.objects for select to authenticated
using (bucket_id = 'print-submissions' and ((storage.foldername(name))[1] = (select auth.uid())::text or (select public.is_chef_travaux()) or (select public.is_direction())));

drop policy if exists "users upload own print files" on storage.objects;
create policy "users upload own print files" on storage.objects for insert to authenticated
with check (
  bucket_id = 'print-submissions'
  and (storage.foldername(name))[1] = (select auth.uid())::text
  and exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'formateur')
);

drop policy if exists "users delete own print files managers delete all objects" on storage.objects;
create policy "users delete own print files managers delete all objects" on storage.objects for delete to authenticated
using (
  bucket_id = 'print-submissions'
  and ((select public.is_chef_travaux()) or ((storage.foldername(name))[1] = (select auth.uid())::text and exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'formateur')))
);

-- Les insertions, modifications et révocations restent réservées au chef des travaux.
