-- Décisions du chef des travaux pour chaque paire de cours en conflit.
alter table public.courses
  add column if not exists conflict_reviews jsonb not null default '{}'::jsonb;
