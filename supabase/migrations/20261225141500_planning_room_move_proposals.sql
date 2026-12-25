create table if not exists public.planning_room_move_proposals (
  id uuid primary key default gen_random_uuid(),
  course_id bigint not null references public.courses(id) on delete cascade,
  target_room text not null,
  note text not null default '',
  status text not null default 'pending' check (status in ('pending','approved','rejected','stale')),
  proposed_by uuid not null references auth.users(id),
  reviewed_by uuid references auth.users(id),
  reviewed_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists planning_room_move_proposals_status_idx on public.planning_room_move_proposals(status,created_at desc);
alter table public.planning_room_move_proposals enable row level security;
drop policy if exists "planning move proposals managers read" on public.planning_room_move_proposals;
create policy "planning move proposals managers read" on public.planning_room_move_proposals for select to authenticated
using (exists(select 1 from public.profiles p where p.id=auth.uid() and p.role in ('chef_travaux','direction')));
drop policy if exists "planning move proposals managers insert" on public.planning_room_move_proposals;
create policy "planning move proposals managers insert" on public.planning_room_move_proposals for insert to authenticated
with check (proposed_by=auth.uid() and exists(select 1 from public.profiles p where p.id=auth.uid() and p.role='chef_travaux'));
drop policy if exists "planning move proposals managers update" on public.planning_room_move_proposals;
create policy "planning move proposals managers update" on public.planning_room_move_proposals for update to authenticated
using (exists(select 1 from public.profiles p where p.id=auth.uid() and p.role='chef_travaux'))
with check (exists(select 1 from public.profiles p where p.id=auth.uid() and p.role='chef_travaux'));
create or replace function public.approve_planning_room_move(p_proposal_id uuid)
returns jsonb language plpgsql security definer set search_path=public as $$
declare p public.planning_room_move_proposals%rowtype; c public.courses%rowtype; conflict_id bigint;
begin
 if not exists(select 1 from public.profiles where id=auth.uid() and role='chef_travaux') then
   raise exception 'Action réservée au chef des travaux.';
 end if;
 select * into p from public.planning_room_move_proposals where id=p_proposal_id for update;
 if not found then raise exception 'Proposition introuvable.'; end if;
 if p.status <> 'pending' then raise exception 'Cette proposition a déjà été traitée.'; end if;
 select * into c from public.courses where id=p.course_id for update;
 if not found or c.active is distinct from true then raise exception 'Le cours n’est plus actif.'; end if;
 if c.salle = p.target_room then raise exception 'Le cours est déjà dans cette salle.'; end if;
 select x.id into conflict_id from public.courses x
 where x.active=true and x.id<>c.id and x.course_date=c.course_date
 and x.salle=p.target_room and x.debut<c.fin and c.debut<x.fin limit 1;
 if conflict_id is not null then raise exception 'Salle déjà attribuée à un autre cours sur ce créneau. Choisissez une autre proposition.'; end if;
 update public.courses set salle=p.target_room where id=c.id;
 update public.planning_room_move_proposals set status='approved',reviewed_by=auth.uid(),reviewed_at=now() where id=p.id;
 update public.planning_room_move_proposals q set status='stale',reviewed_by=auth.uid(),reviewed_at=now()
 where q.status='pending' and q.id<>p.id and q.target_room=p.target_room
 and exists(select 1 from public.courses other where other.id=q.course_id and other.course_date=c.course_date and other.debut<c.fin and c.debut<other.fin);
 return jsonb_build_object('proposal_id',p.id,'course_id',c.id,'room',p.target_room,'status','approved');
end $$;
revoke all on function public.approve_planning_room_move(uuid) from public;
grant execute on function public.approve_planning_room_move(uuid) to authenticated;
grant select,insert,update on public.planning_room_move_proposals to authenticated;
