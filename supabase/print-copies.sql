-- Quantité de copies demandée pour chaque fichier remis à l'impression.
alter table public.print_submissions
  add column if not exists copies integer not null default 1;

alter table public.print_submissions
  drop constraint if exists print_submissions_copies_check;

alter table public.print_submissions
  add constraint print_submissions_copies_check check (copies between 1 and 500);
