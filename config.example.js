// Copiez ce fichier en config.js sur l'hébergement OVH.
// Utilisez la clé publishable/anon publique du projet Supabase, jamais une clé secret/service_role.
// Les politiques RLS de supabase/schema.sql doivent être appliquées avant la mise en ligne.
window.CFPI_CONFIG = {
  supabaseUrl: "https://VOTRE-PROJET.supabase.co",
  supabasePublishableKey: "VOTRE-CLE-PUBLISHABLE"
};
