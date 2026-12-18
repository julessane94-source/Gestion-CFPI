import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

Deno.serve(async request => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: cors });
  const respond = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
    status, headers: { ...cors, 'Content-Type': 'application/json' },
  });
  if (request.method !== 'POST') return respond({ error: 'Méthode non autorisée.' }, 405);

  const url = Deno.env.get('SUPABASE_URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const authorization = request.headers.get('Authorization');
  if (!url || !anonKey || !serviceKey || !authorization) return respond({ error: 'Configuration Supabase incomplète.' }, 500);

  const caller = createClient(url, anonKey, { global: { headers: { Authorization: authorization } } });
  const { data: authData, error: authError } = await caller.auth.getUser();
  if (authError || !authData.user) return respond({ error: 'Connexion expirée. Reconnectez-vous.' }, 401);
  const { data: profile, error: profileError } = await caller.from('profiles').select('role').eq('id', authData.user.id).single();
  if (profileError || profile?.role !== 'chef_travaux') return respond({ error: 'Accès réservé au chef des travaux.' }, 403);

  const admin = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
  try {
    const body = await request.json();
    if (body.action === 'create') {
      const fullName = String(body.full_name || '').trim().replace(/\s+/g, ' ');
      const email = String(body.email || '').trim().toLowerCase();
      const password = String(body.password || '');
      if (fullName.length < 2 || fullName.length > 120) return respond({ error: 'Saisissez un nom complet valide.' }, 400);
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return respond({ error: 'Saisissez une adresse e-mail valide.' }, 400);
      if (password.length < 8) return respond({ error: 'Le mot de passe provisoire doit contenir au moins 8 caractères.' }, 400);
      const { data, error } = await admin.auth.admin.createUser({
        email, password, email_confirm: true, user_metadata: { full_name: fullName },
      });
      if (error) return respond({ error: error.message.includes('already been registered') ? 'Cette adresse e-mail possède déjà un compte.' : 'Supabase n’a pas pu créer ce compte. Vérifiez les règles de mot de passe.' }, 400);
      return respond({ user: { id: data.user.id, full_name: fullName, email } }, 201);
    }
    if (body.action === 'list') {
      const { data: profiles, error: listError } = await caller.from('profiles').select('id,full_name').eq('role', 'formateur').order('full_name');
      if (listError) return respond({ error: 'Impossible de lire les profils formateurs.' }, 500);
      const users = [];
      for (let page = 1; page <= 100; page++) {
        const { data: batch, error } = await admin.auth.admin.listUsers({ page, perPage: 1000 });
        if (error) return respond({ error: 'Impossible de lire les comptes formateurs.' }, 500);
        users.push(...batch.users);
        if (batch.users.length < 1000) break;
      }
      const emailById = new Map(users.map(user => [user.id, user.email || '']));
      return respond({ users: (profiles || []).map(item => ({ ...item, email: emailById.get(item.id) || '' })) });
    }
    return respond({ error: 'Action inconnue.' }, 400);
  } catch {
    return respond({ error: 'Requête invalide.' }, 400);
  }
});
