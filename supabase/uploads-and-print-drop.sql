-- Imports de planning révocables et dépôts d'impression privés CFPI.
create extension if not exists pgcrypto;

create table if not exists public.schedule_uploads (
  id uuid primary key default gen_random_uuid(),
  file_name text not null,
  imported_by uuid not null references public.profiles(id) on delete cascade,
  course_count integer not null default 0 check (course_count >= 0),
  status text not null default 'active' check (status in ('active', 'revoked')),
  created_at timestamptz not null default now()
);

alter table public.courses add column if not exists upload_id uuid
  references public.schedule_uploads(id) on delete set null;
alter table public.schedule_uploads enable row level security;
drop policy if exists "manager reads schedule uploads" on public.schedule_uploads;
create policy "manager reads schedule uploads" on public.schedule_uploads
  for select to authenticated using ((select public.is_chef_travaux()));
drop policy if exists "manager creates schedule uploads" on public.schedule_uploads;
create policy "manager creates schedule uploads" on public.schedule_uploads
  for insert to authenticated with check (
    imported_by = (select auth.uid()) and (select public.is_chef_travaux())
  );
drop policy if exists "manager updates schedule uploads" on public.schedule_uploads;
create policy "manager updates schedule uploads" on public.schedule_uploads
  for update to authenticated using ((select public.is_chef_travaux()))
  with check ((select public.is_chef_travaux()));
grant select, insert, update on public.schedule_uploads to authenticated;

create table if not exists public.print_submissions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  file_name text not null,
  storage_path text not null unique,
  mime_type text not null default 'application/octet-stream',
  size_bytes bigint not null default 0 check (size_bytes >= 0),
  week_start date not null,
  uploaded_at timestamptz not null default now()
);
alter table public.print_submissions
  add column if not exists copies integer not null default 1 check (copies between 1 and 500);
create index if not exists print_submissions_week_idx on public.print_submissions(week_start);
create index if not exists print_submissions_user_idx on public.print_submissions(user_id, week_start);
alter table public.print_submissions enable row level security;
drop policy if exists "users read own print submissions managers read all" on public.print_submissions;
create policy "users read own print submissions managers read all" on public.print_submissions
  for select to authenticated using (
    user_id = (select auth.uid()) or (select public.is_chef_travaux())
  );
drop policy if exists "teachers upload own current week print files" on public.print_submissions;
create policy "teachers upload own current week print files" on public.print_submissions
  for insert to authenticated with check (
    user_id = (select auth.uid()) and week_start =
    (date_trunc('week', now() at time zone 'Africa/Dakar'))::date
  );
drop policy if exists "users delete own print files managers delete all" on public.print_submissions;
create policy "users delete own print files managers delete all" on public.print_submissions
  for delete to authenticated using (
    user_id = (select auth.uid()) or (select public.is_chef_travaux())
  );
grant select, insert, delete on public.print_submissions to authenticated;

insert into storage.buckets (id, name, public, file_size_limit)
values ('print-submissions', 'print-submissions', false, 20971520)
on conflict (id) do update set public = false, file_size_limit = 20971520;

drop policy if exists "print files private read" on storage.objects;
create policy "print files private read" on storage.objects
  for select to authenticated using (
    bucket_id = 'print-submissions' and
    ((storage.foldername(name))[1] = (select auth.uid())::text
      or (select public.is_chef_travaux()))
  );
drop policy if exists "users upload own print files" on storage.objects;
create policy "users upload own print files" on storage.objects
  for insert to authenticated with check (
    bucket_id = 'print-submissions' and
    (storage.foldername(name))[1] = (select auth.uid())::text
  );
drop policy if exists "users delete own print files managers delete all objects" on storage.objects;
create policy "users delete own print files managers delete all objects" on storage.objects
  for delete to authenticated using (
    bucket_id = 'print-submissions' and
    ((storage.foldername(name))[1] = (select auth.uid())::text
      or (select public.is_chef_travaux()))
  );
