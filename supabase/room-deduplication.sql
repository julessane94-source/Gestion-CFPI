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
do $$
declare
  room_group record;
  saved_capacity text;
begin
  for room_group in
    select public.room_identity(name) as identity, min(id) as keep_id,
           (array_agg(name order by id))[1] as keep_name
    from public.rooms
    group by public.room_identity(name)
  loop
    update public.courses
    set salle = room_group.keep_name
    where public.room_identity(salle) = room_group.identity
      and salle is distinct from room_group.keep_name;

    select capacity into saved_capacity from public.rooms
    where public.room_identity(name) = room_group.identity
      and trim(coalesce(capacity, '')) <> ''
      and lower(trim(capacity)) <> 'à préciser'
    order by id limit 1;

    if saved_capacity is not null then
      update public.rooms set capacity = saved_capacity
      where id = room_group.keep_id
        and (trim(coalesce(capacity, '')) = '' or lower(trim(capacity)) = 'à préciser');
    end if;

    delete from public.rooms
    where public.room_identity(name) = room_group.identity and id <> room_group.keep_id;
  end loop;
end $$;

create unique index if not exists rooms_identity_unique
  on public.rooms (public.room_identity(name));
commit;
