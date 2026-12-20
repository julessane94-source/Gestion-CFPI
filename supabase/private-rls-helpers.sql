-- Déplacer les fonctions d'aide RLS hors du schéma exposé par l'API.
CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC, anon;
GRANT USAGE ON SCHEMA private TO authenticated;

CREATE OR REPLACE FUNCTION private.is_chef_travaux()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles AS p
    WHERE p.id = (SELECT auth.uid()) AND p.role = 'chef_travaux'
  );
$function$;

CREATE OR REPLACE FUNCTION private.is_direction()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles AS p
    WHERE p.id = (SELECT auth.uid()) AND p.role = 'direction'
  );
$function$;

REVOKE ALL ON FUNCTION private.is_chef_travaux() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION private.is_direction() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.is_chef_travaux() TO authenticated;
GRANT EXECUTE ON FUNCTION private.is_direction() TO authenticated;

-- Recréer à l'identique les politiques qui utilisent les fonctions d'aide,
-- en remplaçant uniquement leur référence par la version du schéma privé.
DO $block$
DECLARE
  policy_row record;
  role_list text;
  statement text;
  using_expression text;
  check_expression text;
BEGIN
  FOR policy_row IN
    SELECT *
    FROM pg_catalog.pg_policies
    WHERE (
      COALESCE(qual, '') ILIKE '%is_chef_travaux()%'
      OR COALESCE(qual, '') ILIKE '%is_direction()%'
      OR COALESCE(with_check, '') ILIKE '%is_chef_travaux()%'
      OR COALESCE(with_check, '') ILIKE '%is_direction()%'
    )
  LOOP
    SELECT pg_catalog.string_agg(pg_catalog.quote_ident(role_name), ', ')
    INTO role_list
    FROM pg_catalog.unnest(policy_row.roles) AS roles(role_name);

    using_expression := policy_row.qual;
    check_expression := policy_row.with_check;

    IF using_expression IS NOT NULL THEN
      using_expression := pg_catalog.replace(using_expression, 'public.is_chef_travaux()', 'private.is_chef_travaux()');
      using_expression := pg_catalog.replace(using_expression, 'public.is_direction()', 'private.is_direction()');
      using_expression := pg_catalog.replace(using_expression, 'is_chef_travaux()', 'private.is_chef_travaux()');
      using_expression := pg_catalog.replace(using_expression, 'is_direction()', 'private.is_direction()');
    END IF;

    IF check_expression IS NOT NULL THEN
      check_expression := pg_catalog.replace(check_expression, 'public.is_chef_travaux()', 'private.is_chef_travaux()');
      check_expression := pg_catalog.replace(check_expression, 'public.is_direction()', 'private.is_direction()');
      check_expression := pg_catalog.replace(check_expression, 'is_chef_travaux()', 'private.is_chef_travaux()');
      check_expression := pg_catalog.replace(check_expression, 'is_direction()', 'private.is_direction()');
    END IF;

    EXECUTE pg_catalog.format(
      'DROP POLICY %I ON %I.%I',
      policy_row.policyname, policy_row.schemaname, policy_row.tablename
    );

    statement := pg_catalog.format(
      'CREATE POLICY %I ON %I.%I AS %s FOR %s TO %s',
      policy_row.policyname,
      policy_row.schemaname,
      policy_row.tablename,
      policy_row.permissive,
      policy_row.cmd,
      role_list
    );

    IF using_expression IS NOT NULL THEN
      statement := statement || ' USING (' || using_expression || ')';
    END IF;
    IF check_expression IS NOT NULL THEN
      statement := statement || ' WITH CHECK (' || check_expression || ')';
    END IF;

    EXECUTE statement;
  END LOOP;
END;
$block$;

REVOKE ALL ON FUNCTION public.is_chef_travaux() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.is_direction() FROM PUBLIC, anon, authenticated;
