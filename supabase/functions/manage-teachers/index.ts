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
  const token = authorization.match(/^Bearer\s+(.+)$/i)?.[1]?.trim();
  if (!token) return respond({ error: 'Jeton de connexion manquant. Reconnectez-vous.' }, 401);

  const caller = createClient(url, anonKey, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { data: authData, error: authError } = await caller.auth.getUser(token);
  if (authError || !authData.user) {
    console.warn('manage-teachers: session validation failed', authError?.status, authError?.code);
    const expired = authError?.status === 401 || authError?.code === 'bad_jwt' || !authData?.user;
    return respond({ error: expired ? 'Connexion expirée. Reconnectez-vous.' : 'Impossible de vérifier votre session auprès de Supabase. Réessayez dans un instant.' }, expired ? 401 : 503);
  }
  const { data: profile, error: profileError } = await caller.from('profiles').select('role').eq('id', authData.user.id).single();
  if (profileError || !['chef_travaux', 'direction'].includes(profile?.role || '')) return respond({ error: 'Accès réservé à la direction et au chef des travaux.' }, 403);

  const admin = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
  try {
    const body = await request.json();
    if (profile.role === 'direction' && body.action !== 'list') return respond({ error: 'La direction dispose d’un accès de consultation uniquement.' }, 403);
    if (body.action === 'create_director') {
      const fullName = String(body.full_name || '').trim().replace(/\s+/g, ' ');
      const email = String(body.email || '').trim().toLowerCase();
      const password = String(body.password || '');
      const emailParts = email.split('@');
      if (fullName.length < 2 || fullName.length > 120) return respond({ error: 'Saisissez le nom complet de la directrice.' }, 400);
      if (emailParts.length !== 2 || !emailParts[0] || !emailParts[1].includes('.') || email.includes(' ')) return respond({ error: 'Saisissez une adresse e-mail valide.' }, 400);
      if (password.length < 8) return respond({ error: 'Le mot de passe provisoire doit contenir au moins 8 caractères.' }, 400);
      const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { full_name: fullName } });
      if (error) return respond({ error: error.message.includes('already been registered') ? 'Cette adresse e-mail possède déjà un compte.' : 'Supabase n’a pas pu créer ce compte. Vérifiez les règles de mot de passe.' }, 400);
      const { error: profileUpdateError } = await admin.from('profiles').update({ full_name: fullName, role: 'direction', teacher_id: null }).eq('id', data.user.id);
      if (profileUpdateError) {
        await admin.auth.admin.deleteUser(data.user.id);
        return respond({ error: 'Compte créé, mais le profil Direction n’a pas pu être enregistré. Appliquez d’abord la migration direction-role.sql dans Supabase.' }, 500);
      }
      return respond({ user: { id: data.user.id, full_name: fullName, email, role: 'direction' } }, 201);
    }
    if (body.action === 'create') {
      const fullName = String(body.full_name || '').trim();
      const email = String(body.email || '').trim().toLowerCase();
      const password = String(body.password || '');
      if (fullName.length < 2 || fullName.length > 120) return respond({ error: 'Saisissez un nom complet valide.' }, 400);
      const emailParts = email.split('@');
      if (emailParts.length !== 2 || !emailParts[0] || !emailParts[1].includes('.') || email.includes(' ')) return respond({ error: 'Saisissez une adresse e-mail valide.' }, 400);
      if (password.length < 8) return respond({ error: 'Le mot de passe provisoire doit contenir au moins 8 caractères.' }, 400);
      const teacherId = String(body.teacher_id || '');
      const { data: teacher, error: teacherError } = await admin.from('teachers').select('id,full_name,user_id,active').eq('id', teacherId).single();
      if (teacherError || !teacher || !teacher.active) return respond({ error: 'Sélectionnez un formateur actif dans le répertoire.' }, 400);
      if (teacher.user_id) return respond({ error: 'Ce formateur possède déjà un compte. Un seul compte est autorisé par formateur.' }, 409);
      if (teacher.full_name.toLocaleLowerCase('fr') !== fullName.toLocaleLowerCase('fr')) return respond({ error: 'Le nom du compte doit correspondre au formateur sélectionné.' }, 400);
      const { data, error } = await admin.auth.admin.createUser({
        email, password, email_confirm: true, user_metadata: { full_name: fullName },
      });
      if (error) return respond({ error: error.message.includes('already been registered') ? 'Cette adresse e-mail possède déjà un compte.' : 'Supabase n’a pas pu créer ce compte. Vérifiez les règles de mot de passe.' }, 400);
      const { data: bound, error: bindError } = await admin.from('teachers').update({ user_id: data.user.id }).eq('id', teacher.id).is('user_id', null).select('id').maybeSingle();
      if (bindError || !bound) { await admin.auth.admin.deleteUser(data.user.id); return respond({ error: 'Impossible d’affecter ce compte au formateur. Vérifiez qu’il ne possède pas déjà un compte.' }, 409); }
      const { error: profileBindError } = await admin.from('profiles').update({ full_name: teacher.full_name, teacher_id: teacher.id }).eq('id', data.user.id);
      if (profileBindError) { await admin.from('teachers').update({ user_id: null }).eq('id', teacher.id).eq('user_id', data.user.id); await admin.auth.admin.deleteUser(data.user.id); return respond({ error: 'Compte créé mais affectation impossible.' }, 500); }
      return respond({ user: { id: data.user.id, full_name: fullName, email } }, 201);
    }
    if (body.action === 'list') {
      const { data: profiles, error: listError } = await admin.from('teachers').select('id,full_name,user_id,active').order('full_name');
      if (listError) return respond({ error: `Lecture du répertoire impossible : ${listError.message}` });
      const users = [];
      for (let page = 1; page <= 100; page++) {
        const { data: batch, error } = await admin.auth.admin.listUsers({ page, perPage: 1000 });
        if (error) return respond({ error: `Lecture des comptes impossible : ${error.message}` });
        users.push(...batch.users);
        if (batch.users.length < 1000) break;
      }
      const emailById = new Map(users.map(user => [user.id, user.email || '']));
      const { data: directorProfiles, error: directorError } = await admin.from('profiles').select('id,full_name,role').eq('role', 'direction');
      if (directorError) return respond({ error: `Lecture des comptes Direction impossible : ${directorError.message}` }, 500);
      return respond({
        users: (profiles || []).map(item => ({ ...item, email: emailById.get(item.user_id) || '' })),
        directors: (directorProfiles || []).map(item => ({ ...item, email: emailById.get(item.id) || '' })),
      });
    }
    if (body.action === 'add_teacher') {
      const fullName = String(body.full_name || '').trim();
      if (fullName.length < 2 || fullName.length > 120) return respond({ error: 'Saisissez un nom complet valide.' }, 400);
      const { data, error } = await admin.from('teachers').insert({ full_name: fullName }).select('id,full_name,user_id,active').single();
      if (error) return respond({ error: error.code === '23505' ? 'Ce formateur existe déjà.' : 'Impossible d’ajouter ce formateur.' }, 400);
      return respond({ teacher: data }, 201);
    }
    if (body.action === 'edit_teacher') {
      const teacherId = String(body.teacher_id || '');
      const fullName = String(body.full_name || '').trim().replace(/\s+/g, ' ');
      if (!teacherId || fullName.length < 2 || fullName.length > 120) return respond({ error: 'Saisissez un nom complet valide.' }, 400);
      const { data: teacher, error: teacherReadError } = await admin.from('teachers').select('id,full_name,user_id,active').eq('id', teacherId).single();
      if (teacherReadError || !teacher || !teacher.active) return respond({ error: 'Formateur actif introuvable.' }, 404);
      const oldName = teacher.full_name;
      const { error: teacherUpdateError } = await admin.from('teachers').update({ full_name: fullName }).eq('id', teacherId);
      if (teacherUpdateError) return respond({ error: teacherUpdateError.code === '23505' ? 'Un formateur porte déjà ce nom.' : 'Impossible de modifier le formateur.' }, 400);
      const { data: changedCourses, error: coursesError } = await admin.from('courses').update({ formateur: fullName }).eq('formateur', oldName).select('id');
      if (coursesError) {
        await admin.from('teachers').update({ full_name: oldName }).eq('id', teacherId);
        return respond({ error: 'Le répertoire a refusé la mise à jour des cours. Aucun changement n’a été conservé.' }, 500);
      }
      if (teacher.user_id) {
        const { error: profileError } = await admin.from('profiles').update({ full_name: fullName }).eq('id', teacher.user_id);
        if (profileError) {
          if (changedCourses?.length) await admin.from('courses').update({ formateur: oldName }).in('id', changedCourses.map(course => course.id));
          await admin.from('teachers').update({ full_name: oldName }).eq('id', teacherId);
          return respond({ error: 'Impossible de synchroniser le nom avec le compte du formateur. La modification a été annulée.' }, 500);
        }
        const { error: authError } = await admin.auth.admin.updateUserById(teacher.user_id, { user_metadata: { full_name: fullName } });
        if (authError) {
          if (changedCourses?.length) await admin.from('courses').update({ formateur: oldName }).in('id', changedCourses.map(course => course.id));
          await admin.from('teachers').update({ full_name: oldName }).eq('id', teacherId);
          await admin.from('profiles').update({ full_name: oldName }).eq('id', teacher.user_id);
          return respond({ error: 'Impossible de synchroniser le nom avec le compte du formateur. La modification a été annulée.' }, 500);
        }
      }
      return respond({ teacher: { id: teacherId, full_name: fullName } });
    }
    if (body.action === 'remove_teacher') {
      const teacherId = String(body.teacher_id || '');
      const { data: teacher } = await admin.from('teachers').select('id,full_name,user_id,active').eq('id', teacherId).single();
      if (!teacher) return respond({ error: 'Formateur introuvable.' }, 404);
      if (!teacher.active) return respond({ error: 'Ce formateur est déjà retiré.' }, 409);
      if (teacher.user_id) {
        const { error: banError } = await admin.auth.admin.updateUserById(teacher.user_id, { ban_duration: '876000h' });
        if (banError) return respond({ error: 'Le compte du formateur n’a pas pu être désactivé.' }, 500);
        const { error: profileError } = await admin.from('profiles').update({ teacher_id: null, full_name: teacher.full_name }).eq('id', teacher.user_id);
        if (profileError) return respond({ error: 'Compte désactivé, mais son profil doit être mis à jour.' }, 500);
      }
      const { error } = await admin.from('teachers').update({ active: false }).eq('id', teacherId);
      if (error) return respond({ error: 'Impossible de retirer ce formateur.' }, 400);
      return respond({ ok: true });
    }
    if (body.action === 'delete_teacher') {
      const teacherId = String(body.teacher_id || '');
      const { data: teacher, error: teacherError } = await admin.from('teachers').select('id,full_name,user_id').eq('id', teacherId).single();
      if (teacherError || !teacher) return respond({ error: 'Formateur introuvable.' }, 404);
      if (teacher.user_id) {
        const { data: printFiles, error: printFilesError } = await admin.from('print_submissions').select('storage_path').eq('user_id', teacher.user_id);
        if (printFilesError) return respond({ error: 'Impossible de vérifier les fichiers déposés par ce formateur.' }, 500);
        const paths = (printFiles || []).map(file => file.storage_path).filter(Boolean);
        if (paths.length) {
          const { error: storageError } = await admin.storage.from('print-submissions').remove(paths);
          if (storageError) return respond({ error: 'Impossible de supprimer les fichiers d’impression du formateur.' }, 500);
        }
      }

      // Older installations may have created these relations without ON DELETE CASCADE/SET NULL.
      // Clear dependent references first so deleting a teacher cannot leave the auth account half-deleted.
      const { error: coursesError } = await admin.from('courses').update({ teacher_id: null }).eq('teacher_id', teacherId);
      if (coursesError) return respond({ error: `Impossible de détacher les cours du formateur : ${coursesError.message}` }, 500);
      const { error: attendanceError } = await admin.from('presence_confirmations').delete().eq('teacher_id', teacherId);
      if (attendanceError) return respond({ error: `Impossible de supprimer les confirmations de présence liées au formateur : ${attendanceError.message}` }, 500);
      if (teacher.user_id) {
        const { error: profileError } = await admin.from('profiles').update({ teacher_id: null }).eq('id', teacher.user_id);
        if (profileError) return respond({ error: `Impossible de détacher le profil du formateur : ${profileError.message}` }, 500);
      }
      const { error: deleteError } = await admin.from('teachers').delete().eq('id', teacherId);
      if (deleteError) return respond({ error: `Impossible de retirer le formateur du répertoire : ${deleteError.message}` }, 500);
      if (teacher.user_id) {
        const { error: accountError } = await admin.auth.admin.deleteUser(teacher.user_id);
        if (accountError) return respond({ error: 'Le formateur a été retiré du répertoire, mais son compte n’a pas pu être supprimé.' }, 500);
      }
      return respond({ ok: true, deleted_teacher: teacherId });
    }
    if (body.action === 'reactivate_teacher') {
      const teacherId = String(body.teacher_id || '');
      const { data: teacher, error: teacherError } = await admin.from('teachers').select('id,full_name,user_id,active').eq('id', teacherId).single();
      if (teacherError || !teacher) return respond({ error: 'Formateur introuvable.' }, 404);
      if (teacher.active) return respond({ error: 'Ce formateur est déjà actif.' }, 409);
      if (teacher.user_id) {
        const { error: profileError } = await admin.from('profiles').update({ teacher_id: teacher.id, full_name: teacher.full_name }).eq('id', teacher.user_id);
        if (profileError) return respond({ error: 'Impossible de rattacher le compte du formateur.' }, 500);
        const { error: unbanError } = await admin.auth.admin.updateUserById(teacher.user_id, { ban_duration: 'none', user_metadata: { full_name: teacher.full_name } });
        if (unbanError) {
          await admin.from('profiles').update({ teacher_id: null }).eq('id', teacher.user_id);
          return respond({ error: 'Impossible de réactiver le compte du formateur.' }, 500);
        }
      }
      const { error: activateError } = await admin.from('teachers').update({ active: true }).eq('id', teacherId);
      if (activateError) {
        if (teacher.user_id) {
          await admin.auth.admin.updateUserById(teacher.user_id, { ban_duration: '876000h' });
          await admin.from('profiles').update({ teacher_id: null }).eq('id', teacher.user_id);
        }
        return respond({ error: 'Impossible de remettre ce formateur dans le répertoire actif.' }, 500);
      }
      return respond({ ok: true, teacher: { id: teacher.id, full_name: teacher.full_name } });
    }
    return respond({ error: 'Action inconnue.' }, 400);
  } catch (error) {
    console.error('manage-teachers', error);
    return respond({ error: error instanceof Error ? error.message : 'Requête invalide.' }, 500);
  }
});
