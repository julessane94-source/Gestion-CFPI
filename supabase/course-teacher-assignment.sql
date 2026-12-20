-- Répare les associations de cours historiques et garantit la lecture par le formateur lié.
-- Les cours sans nom de formateur restent volontairement non attribués :
-- le chef des travaux doit les compléter lors de l'import ou dans le planning.

begin;

update public.courses c
set teacher_id = t.id
from public.teachers t
where c.teacher_id is null
  and nullif(trim(c.formateur), '') is not null
  and lower(trim(c.formateur)) = lower(trim(t.full_name));

drop policy if exists "manager reads all courses, teachers read theirs" on public.courses;
create policy "manager reads all courses, teachers read theirs"
on public.courses
for select
to authenticated
using (
  (select public.is_chef_travaux())
  or (select public.is_direction())
  or teacher_id = (
    select p.teacher_id
    from public.profiles p
    where p.id = (select auth.uid())
  )
  or formateur = (
    select p.full_name
    from public.profiles p
    where p.id = (select auth.uid())
  )
);

commit;
