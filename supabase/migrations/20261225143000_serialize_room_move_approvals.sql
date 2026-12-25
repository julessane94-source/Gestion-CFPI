create or replace function public.approve_planning_room_move(p_proposal_id uuid)
returns jsonb language plpgsql security definer set search_path=public as $$
declare p public.planning_room_move_proposals%rowtype; c public.courses%rowtype; conflict_id bigint;
begin
 if not exists(select 1 from public.profiles where id=auth.uid() and role='chef_travaux') then raise exception 'Action réservée au chef des travaux.'; end if;
 select * into p from public.planning_room_move_proposals where id=p_proposal_id for update;
 if not found then raise exception 'Proposition introuvable.'; end if;
 if p.status <> 'pending' then raise exception 'Cette proposition a déjà été traitée.'; end if;
 select * into c from public.courses where id=p.course_id for update;
 if not found or c.active is distinct from true then raise exception 'Le cours n’est plus actif.'; end if;
 if c.salle = p.target_room then raise exception 'Le cours est déjà dans cette salle.'; end if;
 perform pg_advisory_xact_lock(hashtextextended(coalesce(c.course_date::text,'') || '|' || lower(trim(p.target_room)),0));
 select x.id into conflict_id from public.courses x where x.active=true and x.id<>c.id and x.course_date=c.course_date and x.salle=p.target_room and x.debut<c.fin and c.debut<x.fin limit 1;
 if conflict_id is not null then raise exception 'Salle déjà attribuée à un autre cours sur ce créneau. Choisissez une autre proposition.'; end if;
 update public.courses set salle=p.target_room where id=c.id;
 update public.planning_room_move_proposals set status='approved',reviewed_by=auth.uid(),reviewed_at=now() where id=p.id;
 update public.planning_room_move_proposals q set status='stale',reviewed_by=auth.uid(),reviewed_at=now()
 where q.status='pending' and q.id<>p.id and q.target_room=p.target_room
 and exists(select 1 from public.courses other where other.id=q.course_id and other.course_date=c.course_date and other.debut<c.fin and c.debut<other.fin);
 return jsonb_build_object('proposal_id',p.id,'course_id',c.id,'room',p.target_room,'status','approved');
end $$;