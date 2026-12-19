-- Date réelle de chaque cours issu d’un planning hebdomadaire.
alter table public.courses add column if not exists course_date date;
create index if not exists courses_course_date_idx on public.courses(course_date);
