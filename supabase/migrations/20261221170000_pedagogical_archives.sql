-- Archives pédagogiques CFPI : archivage réversible, sans suppression des historiques.
alter table public.schedule_uploads drop constraint if exists schedule_uploads_status_check;
alter table public.schedule_uploads add constraint schedule_uploads_status_check check (status = any (array['active'::text,'revoked'::text,'archived'::text]));
alter table public.print_submissions add column if not exists archived_at timestamptz;
create index if not exists print_submissions_archived_at_idx on public.print_submissions(archived_at) where archived_at is not null;

create table if not exists public.teaching_material_archives (
  id uuid primary key default gen_random_uuid(),
  created_by uuid not null references public.profiles(id) on delete restrict,
  category text not null check (category in ('support','evaluation','composition')),
  subject text not null,
  class_name text not null default '',
  school_year text not null default '',
  title text not null,
  file_name text not null,
  storage_path text not null unique,
  mime_type text not null default 'application/octet-stream',
  size_bytes bigint not null default 0 check (size_bytes >= 0),
  created_at timestamptz not null default now()
);
alter table public.teaching_material_archives enable row level security;
drop policy if exists "chef travaux manages teaching material archives" on public.teaching_material_archives;
create policy "chef travaux manages teaching material archives" on public.teaching_material_archives
 for all to authenticated using ((select private.is_chef_travaux())) with check ((select private.is_chef_travaux()));

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('cfpi-archives','cfpi-archives',false,20971520,array['application/pdf','application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document','application/vnd.ms-excel','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','image/jpeg','image/png'])
on conflict (id) do update set public=false,file_size_limit=20971520;
drop policy if exists "chef travaux manages cfpi archive files" on storage.objects;
create policy "chef travaux manages cfpi archive files" on storage.objects
 for all to authenticated using (bucket_id='cfpi-archives' and (select private.is_chef_travaux()))
 with check (bucket_id='cfpi-archives' and (select private.is_chef_travaux()));

-- Les documents archivés échappent au nettoyage hebdomadaire automatique.
