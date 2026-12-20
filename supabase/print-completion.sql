-- Date de confirmation de l’impression physique par le chef des travaux.
alter table public.print_submissions add column if not exists printed_at timestamptz;
