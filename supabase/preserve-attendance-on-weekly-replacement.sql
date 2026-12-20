-- Empêcher un remplacement hebdomadaire d'effacer des confirmations de présence.
-- La fonction est transactionnelle : si une semaine importée possède un historique,
-- toute l'opération est annulée sans supprimer ni insérer de cours.
CREATE OR REPLACE FUNCTION public.persist_planning_courses(
  p_courses jsonb,
  p_replace boolean DEFAULT false
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_role text;
  v_week date;
  v_file_name text;
  v_upload_id uuid;
  v_inserted integer;
  v_total integer := 0;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE insufficient_privilege USING MESSAGE = 'Connexion requise.';
  END IF;

  SELECT p.role INTO v_role
  FROM public.profiles AS p
  WHERE p.id = v_user_id;

  IF v_role IS DISTINCT FROM 'chef_travaux' THEN
    RAISE insufficient_privilege USING MESSAGE = 'Seul le chef des travaux peut enregistrer un planning.';
  END IF;

  IF p_courses IS NULL OR pg_catalog.jsonb_typeof(p_courses) <> 'array'
     OR pg_catalog.jsonb_array_length(p_courses) = 0 THEN
    RAISE invalid_parameter_value USING MESSAGE = 'Aucun cours valide à enregistrer.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_catalog.jsonb_to_recordset(p_courses) AS x(
      jour text, debut text, fin text, salle text, cours text,
      formateur text, course_date date, teacher_id uuid,
      filiere text, type text, upload_file_name text
    )
    WHERE x.jour NOT IN ('Lundi','Mardi','Mercredi','Jeudi','Vendredi','Samedi','Dimanche')
       OR x.debut !~ '^([01]?[0-9]|2[0-3]):[0-5][0-9]$'
       OR x.fin !~ '^([01]?[0-9]|2[0-3]):[0-5][0-9]$'
       OR x.fin::time <= x.debut::time
       OR x.course_date IS NULL
       OR NULLIF(pg_catalog.btrim(x.salle), '') IS NULL
       OR NULLIF(pg_catalog.btrim(x.cours), '') IS NULL
       OR NULLIF(pg_catalog.btrim(x.formateur), '') IS NULL
       OR x.teacher_id IS NULL
  ) THEN
    RAISE check_violation USING MESSAGE = 'Un cours contient une date, un horaire, une salle, un intitulé ou un formateur invalide.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_catalog.jsonb_to_recordset(p_courses) AS x(
      jour text, debut text, fin text, salle text, cours text,
      formateur text, course_date date, teacher_id uuid,
      filiere text, type text, upload_file_name text
    )
    LEFT JOIN public.teachers AS t ON t.id = x.teacher_id
    WHERE t.id IS NULL
  ) THEN
    RAISE foreign_key_violation USING MESSAGE = 'Un formateur sélectionné ne figure plus dans le répertoire.';
  END IF;

  IF p_replace THEN
    FOR v_week IN
      SELECT DISTINCT pg_catalog.date_trunc('week', x.course_date::timestamp)::date
      FROM pg_catalog.jsonb_to_recordset(p_courses) AS x(course_date date)
    LOOP
      IF EXISTS (
        SELECT 1
        FROM public.courses AS existing
        JOIN public.presence_confirmations AS attendance
          ON attendance.course_id = existing.id
        WHERE existing.course_date BETWEEN v_week AND (v_week + 6)
      ) THEN
        RAISE foreign_key_violation
          USING MESSAGE = 'Remplacement refusé : cette semaine contient des confirmations de présence. Préservez ou archivez cet historique avant de remplacer le planning.';
      END IF;

      DELETE FROM public.courses AS c
      WHERE c.course_date BETWEEN v_week AND (v_week + 6);
    END LOOP;
  END IF;

  FOR v_file_name IN
    SELECT DISTINCT COALESCE(NULLIF(pg_catalog.btrim(e.value->>'upload_file_name'), ''), '')
    FROM pg_catalog.jsonb_array_elements(p_courses) AS e(value)
    ORDER BY 1
  LOOP
    v_upload_id := NULL;
    IF v_file_name <> '' THEN
      INSERT INTO public.schedule_uploads(file_name, imported_by, course_count, status)
      VALUES (v_file_name, v_user_id, 0, 'active')
      RETURNING id INTO v_upload_id;
    END IF;

    INSERT INTO public.courses(
      jour, debut, fin, salle, cours, formateur, course_date,
      teacher_id, filiere, type, upload_id
    )
    SELECT candidate.jour, candidate.debut, candidate.fin, candidate.salle,
           candidate.cours, candidate.formateur, candidate.course_date,
           candidate.teacher_id, COALESCE(candidate.filiere, ''),
           COALESCE(candidate.type, 'Cours'), v_upload_id
    FROM (
      SELECT DISTINCT ON (
        x.course_date, x.jour, x.debut, x.fin,
        public.room_identity(x.salle),
        pg_catalog.lower(pg_catalog.btrim(x.formateur)),
        pg_catalog.lower(pg_catalog.btrim(x.cours)),
        pg_catalog.lower(pg_catalog.btrim(COALESCE(x.filiere, ''))),
        COALESCE(x.type, 'Cours')
      )
        x.jour, x.debut, x.fin, x.salle, x.cours, x.formateur,
        x.course_date, x.teacher_id, x.filiere, x.type
      FROM pg_catalog.jsonb_to_recordset(p_courses) AS x(
        jour text, debut text, fin text, salle text, cours text,
        formateur text, course_date date, teacher_id uuid,
        filiere text, type text, upload_file_name text
      )
      WHERE COALESCE(NULLIF(pg_catalog.btrim(x.upload_file_name), ''), '') = v_file_name
      ORDER BY
        x.course_date, x.jour, x.debut, x.fin,
        public.room_identity(x.salle),
        pg_catalog.lower(pg_catalog.btrim(x.formateur)),
        pg_catalog.lower(pg_catalog.btrim(x.cours)),
        pg_catalog.lower(pg_catalog.btrim(COALESCE(x.filiere, ''))),
        COALESCE(x.type, 'Cours')
    ) AS candidate
    WHERE NOT EXISTS (
      SELECT 1
      FROM public.courses AS existing
      WHERE existing.course_date = candidate.course_date
        AND existing.jour = candidate.jour
        AND existing.debut = candidate.debut
        AND existing.fin = candidate.fin
        AND public.room_identity(existing.salle) = public.room_identity(candidate.salle)
        AND pg_catalog.lower(pg_catalog.btrim(existing.formateur)) = pg_catalog.lower(pg_catalog.btrim(candidate.formateur))
        AND pg_catalog.lower(pg_catalog.btrim(existing.cours)) = pg_catalog.lower(pg_catalog.btrim(candidate.cours))
        AND pg_catalog.lower(pg_catalog.btrim(existing.filiere)) = pg_catalog.lower(pg_catalog.btrim(COALESCE(candidate.filiere, '')))
        AND existing.type = COALESCE(candidate.type, 'Cours')
    );

    GET DIAGNOSTICS v_inserted = ROW_COUNT;
    v_total := v_total + v_inserted;

    IF v_upload_id IS NOT NULL THEN
      IF v_inserted = 0 THEN
        DELETE FROM public.schedule_uploads WHERE id = v_upload_id;
      ELSE
        UPDATE public.schedule_uploads
        SET course_count = v_inserted
        WHERE id = v_upload_id;
      END IF;
    END IF;
  END LOOP;

  RETURN v_total;
END;
$function$;

REVOKE ALL ON FUNCTION public.persist_planning_courses(jsonb, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.persist_planning_courses(jsonb, boolean) TO authenticated;
