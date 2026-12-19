-- Regrouper les variantes des noms de salles et empêcher leur réapparition.
-- À exécuter une fois dans SQL Editor après sauvegarde du projet.
begin;

create or replace function public.room_identity(value text)
returns text language sql immutable strict as $$
  with cleaned as (
    select regexp_replace(
      translate(lower(value), 'àáâãäåçèéêëìíîïòóôõöùúûüÿœ', 'aaaaaaceeeeiiiiooooouuuuyo'),
      '[[:space:]._\-]+', ' ', 'g'
    ) as value
  ), words as (
    select word, position from cleaned,
      regexp_split_to_table(trim(value), ' +') with ordinality as parts(word, position)
  )
  select string_agg(
    case
      when word in ('resource','resources','ressource','ressources') then 'ressource'
      when word = 'centres' then 'centre'
      when word = 'salles' then 'salle'
      when word = 'ateliers' then 'atelier'
      when word = 'labos' then 'labo'
      when word = 'laboratoires' then 'laboratoire'
      else regexp_replace(word, '^0+([0-9]+)$', '\1')
    end, ' ' order by position
  ) from words;
$$;

-- Conserver la première fiche de chaque salle et ses cours.
create temporary table room_merge on commit drop as
select r.id, r.name, first_value(r.id) over (
  partition by public.room_identity(r.name) order by r.id
) as keep_id from public.rooms r;

update public.courses c set salle = kept.name
from public.rooms kept
where kept.id in (select keep_id from room_merge)
  and public.room_identity(c.salle) = public.room_identity(kept.name)
  and c.salle is distinct from kept.name;

-- Récupérer une capacité renseignée si la fiche conservée est vide.
update public.rooms kept set capacity = source.capacity
from (
  select distinct on (m.keep_id) m.keep_id, r.capacity
  from room_merge m join public.rooms r on r.id = m.id
  where trim(coalesce(r.capacity, '')) <> '' and lower(trim(r.capacity)) <> 'à préciser'
  order by m.keep_id, r.id
) source
where kept.id = source.keep_id
  and (trim(coalesce(kept.capacity, '')) = '' or lower(trim(kept.capacity)) = 'à préciser');

delete from public.rooms r using room_merge m
where r.id = m.id and m.id <> m.keep_id;

create unique index if not exists rooms_identity_unique
  on public.rooms (public.room_identity(name));
commit;
