/* Intégration Supabase pour le planning partagé CFPI.
   Le navigateur ne reçoit que la clé publishable ; les accès sont filtrés par RLS. */
(() => {
  if (!remoteMode) return;

  const shell = document.querySelector('.app-shell');
  shell.style.display = 'none';
  const gate = document.createElement('main');
  gate.className = 'cloud-gate';
  gate.innerHTML = `
    <section class="cloud-login-card">
      <a class="brand cloud-brand" href="#"><img class="brand-logo" src="public/logo-cfpi.png" alt="CFPI Sédhiou"><span><strong>CFPI</strong><small>GESTION</small></span></a>
      <div class="eyebrow"><span class="live-dot"></span> ESPACE PÉDAGOGIQUE</div>
      <h1>Connexion à votre planning</h1>
      <p class="subtitle">Connectez-vous avec le compte fourni par le chef des travaux.</p>
      <form id="cloudLoginForm" class="cloud-login-form">
        <label>Adresse e-mail<input name="email" type="email" autocomplete="username" required></label>
        <label>Mot de passe<input name="password" type="password" autocomplete="current-password" required></label>
        <div id="cloudLoginError" class="error-list" hidden></div>
        <button class="button button-primary" type="submit">Se connecter</button>
      </form>
      <p class="cloud-login-note">Votre compte doit être créé par l’administrateur du planning.</p>
    </section>`;
  document.body.prepend(gate);
  if (!supabaseClient) {
    $('#cloudLoginError').textContent = 'Le service de connexion est indisponible. Vérifiez la connexion Internet ou le chargement de Supabase.';
    $('#cloudLoginError').hidden = false;
    $('#cloudLoginForm button[type="submit"]').disabled = true;
    return;
  }
  $('#cloudLoginForm').addEventListener('submit', async event => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const submit = event.currentTarget.querySelector('button[type="submit"]');
    const errorBox = $('#cloudLoginError');
    submit.disabled = true;
    submit.textContent = 'Connexion…';
    errorBox.hidden = true;
    const { error } = await supabaseClient.auth.signInWithPassword({ email: form.get('email'), password: form.get('password') });
    if (error) {
      errorBox.textContent = 'Connexion impossible. Vérifiez votre adresse e-mail et votre mot de passe.';
      errorBox.hidden = false;
      submit.disabled = false;
      submit.textContent = 'Se connecter';
    }
  });

  const logout = document.createElement('button');
  logout.id = 'cloudLogout';
  logout.className = 'button button-light cloud-logout';
  logout.textContent = 'Déconnexion';
  logout.hidden = true;
  document.querySelector('.top-actions').append(logout);
  logout.addEventListener('click', async () => { await supabaseClient.auth.signOut(); });

  function showLogin(message = '') {
    shell.style.display = 'none';
    logout.hidden = true;
    gate.style.display = 'grid';
    $('#cloudLoginError').textContent = message;
    $('#cloudLoginError').hidden = !message;
  }

  function setRoleView() {
    const isManager = currentProfile.role === 'chef_travaux';
    $('#sampleBtn').hidden = !isManager;
    $('#importBtn').hidden = !isManager;
    $('#sideImport').hidden = !isManager;
    $('#manageUsers').hidden = !isManager;
    $('#manageScheduleUploads').hidden = !isManager;
    $('#printInbox').hidden = !isManager;
    $('#myPrintSpace').hidden = isManager;
    logout.hidden = false;
    const name = document.querySelector('.user-profile strong');
    const role = document.querySelector('.user-profile small');
    name.textContent = currentProfile.full_name;
    role.textContent = isManager ? 'Chef des travaux' : 'Formateur';
    if (!isManager) {
      $('#viewMode').value = 'teachers';
      $('#viewMode').disabled = true;
      $('#search').value = currentProfile.full_name;
      searchQuery = currentProfile.full_name;
      $('.stats').children[0].hidden = true;
    } else {
      $('#viewMode').disabled = false;
      $('.stats').children[0].hidden = false;
    }
  }

  async function manageUsers() {
    openModal(`<div class="modal-head"><div><h3>Gestion des utilisateurs</h3><p class="modal-sub">Créez les comptes des formateurs et consultez les accès existants.</p></div><button class="close-modal" id="closeModal">×</button></div><form id="teacherAccountForm"><div class="form-grid"><div class="field"><label>Nom complet</label><input name="full_name" autocomplete="name" required maxlength="120" placeholder="Ex. Aïssatou Diop"></div><div class="field"><label>Adresse e-mail</label><input name="email" type="email" autocomplete="email" required placeholder="formateur@cfpisedhiou.sn"></div><div class="field full"><label>Mot de passe provisoire</label><input name="password" type="password" autocomplete="new-password" minlength="8" required placeholder="Au moins 8 caractères"></div></div><div class="modal-actions"><button class="button button-primary" type="submit">Créer le compte formateur</button></div></form><div id="userAdminResult" class="user-admin-result"><p class="modal-sub">Chargement des comptes…</p></div>`);
    $('#closeModal').onclick = closeModal;
    const result = $('#userAdminResult');
    const renderUsers = users => {
      result.innerHTML = `<h4>Comptes formateurs <span>${users.length}</span></h4>${users.length ? `<div class="user-admin-list">${users.map(user => `<div class="user-admin-row"><span class="avatar">${escapeHtml(user.full_name.split(/\s+/).map(part => part[0] || '').join('').slice(0, 2).toUpperCase())}</span><span><strong>${escapeHtml(user.full_name)}</strong><small>${escapeHtml(user.email)}</small></span></div>`).join('')}</div>` : '<p class="modal-sub">Aucun compte formateur pour le moment.</p>'}`;
    };
    const run = async (action, payload = {}) => {
      const { data, error } = await supabaseClient.functions.invoke('manage-teachers', { body: { action, ...payload } });
      if (error) throw new Error(data?.error || error.message || 'La gestion des comptes est indisponible.');
      if (data?.error) throw new Error(data.error);
      return data;
    };
    try { renderUsers((await run('list')).users || []); }
    catch (error) { result.innerHTML = `<div class="error-list">${escapeHtml(error.message)}<br>Vérifiez que la fonction sécurisée manage-teachers est déployée dans Supabase.</div>`; }
    $('#teacherAccountForm').onsubmit = async event => {
      event.preventDefault();
      const form = event.currentTarget;
      const submit = form.querySelector('button[type="submit"]');
      submit.disabled = true;
      submit.textContent = 'Création…';
      try {
        const values = Object.fromEntries(new FormData(form));
        await run('create', values);
        form.reset();
        toast('Compte formateur créé');
        renderUsers((await run('list')).users || []);
      } catch (error) {
        result.insertAdjacentHTML('afterbegin', `<div class="error-list" style="margin-bottom:10px">${escapeHtml(error.message || 'Création impossible.')}</div>`);
      } finally { submit.disabled = false; submit.textContent = 'Créer le compte formateur'; }
    };
  }
  function startOfCurrentWeek() {
    const date = new Date();
    date.setHours(0, 0, 0, 0);
    date.setDate(date.getDate() - ((date.getDay() + 6) % 7));
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  }

  async function cleanupExpiredPrintFiles() {
    const query = supabaseClient.from('print_submissions').select('id,storage_path').lt('week_start', startOfCurrentWeek());
    const { data: expired, error } = currentProfile.role === 'chef_travaux' ? await query : await query.eq('user_id', currentProfile.id);
    if (error || !expired?.length) return;
    const { error: storageError } = await supabaseClient.storage.from('print-submissions').remove(expired.map(file => file.storage_path));
    if (storageError) throw storageError;
    const { error: deleteError } = await supabaseClient.from('print_submissions').delete().in('id', expired.map(file => file.id));
    if (deleteError) throw deleteError;
  }

  async function renderPrintFiles(list, container, manager) {
    const userIds = [...new Set(list.map(file => file.user_id))];
    let names = new Map();
    if (manager && userIds.length) {
      const { data } = await supabaseClient.from('profiles').select('id,full_name').in('id', userIds);
      names = new Map((data || []).map(profile => [profile.id, profile.full_name]));
    }
    container.innerHTML = list.length ? `<div class="user-admin-list">${list.map(file => `<div class="user-admin-row"><span class="avatar">▣</span><span><strong>${escapeHtml(file.file_name)}</strong><small>${manager ? `${escapeHtml(names.get(file.user_id) || 'Formateur')} · ` : ''}${new Date(file.uploaded_at).toLocaleString('fr-FR')} · ${(file.size_bytes / 1024 / 1024).toFixed(1)} Mo</small></span><button class="button button-light" data-print-download="${file.id}">Télécharger</button><button class="button button-light" data-print-delete="${file.id}">Supprimer</button></div>`).join('')}</div>` : '<p class="modal-sub">Aucun fichier à imprimer déposé cette semaine.</p>';
    container.querySelectorAll('[data-print-download]').forEach(button => button.onclick = async () => {
      const file = list.find(item => item.id === button.dataset.printDownload);
      const { data, error } = await supabaseClient.storage.from('print-submissions').createSignedUrl(file.storage_path, 90);
      if (error) return toast('Téléchargement impossible pour le moment');
      window.open(data.signedUrl, '_blank', 'noopener');
    });
    container.querySelectorAll('[data-print-delete]').forEach(button => button.onclick = async () => {
      const file = list.find(item => item.id === button.dataset.printDelete);
      if (!window.confirm(`Supprimer « ${file.file_name} » ?`)) return;
      const { error: storageError } = await supabaseClient.storage.from('print-submissions').remove([file.storage_path]);
      if (storageError) return toast('Suppression impossible. Réessayez.');
      const { error } = await supabaseClient.from('print_submissions').delete().eq('id', file.id);
      if (error) return toast('Impossible de retirer le fichier de la liste.');
      toast('Fichier supprimé');
      manager ? openPrintInbox() : openMyPrintSpace();
    });
  }

  async function loadPrintFiles(container, manager) {
    const query = supabaseClient.from('print_submissions')
      .select('id,user_id,file_name,storage_path,size_bytes,uploaded_at,week_start')
      .eq('week_start', startOfCurrentWeek()).order('uploaded_at', { ascending: false });
    const { data, error } = manager ? await query : await query.eq('user_id', currentProfile.id);
    if (error) {
      container.innerHTML = '<div class="error-list">Impossible de charger le dépôt. Appliquez le script SQL uploads-and-print-drop.sql dans Supabase.</div>';
      return;
    }
    await renderPrintFiles(data || [], container, manager);
  }

  async function openMyPrintSpace() {
    await cleanupExpiredPrintFiles().catch(error => console.warn('Nettoyage dépôt différé', error));
    openModal(`<div class="modal-head"><div><h3>Mon dépôt d’impression</h3><p class="modal-sub">Déposez vos documents à imprimer. Ils sont privés et conservés pour la semaine en cours.</p></div><button class="close-modal" id="closeModal">×</button></div><label class="print-drop"><span>⇧</span><strong>Choisir un ou plusieurs fichiers</strong><small>PDF, Word, Excel ou images · 20 Mo maximum par fichier</small><input id="printFileInput" type="file" multiple accept=".pdf,.doc,.docx,.xls,.xlsx,.jpg,.jpeg,.png"></label><div id="printUploadStatus"></div><div class="modal-note">Les fichiers de la semaine précédente sont supprimés automatiquement lors de la première ouverture cette semaine.</div><h4>Mes fichiers de cette semaine</h4><div id="printFileList"><p class="modal-sub">Chargement…</p></div>`);
    $('#closeModal').onclick = closeModal;
    const list = $('#printFileList'), input = $('#printFileInput');
    loadPrintFiles(list, false);
    input.onchange = async () => {
      const files = Array.from(input.files || []);
      if (!files.length) return;
      const status = $('#printUploadStatus');
      status.innerHTML = `<p class="modal-sub">Envoi de ${files.length} fichier(s)…</p>`;
      for (const file of files) {
        if (file.size > 20 * 1024 * 1024) { status.insertAdjacentHTML('beforeend', `<div class="error-list">${escapeHtml(file.name)} dépasse 20 Mo.</div>`); continue; }
        const safeName = file.name.normalize('NFKD').replace(/[^a-zA-Z0-9._-]+/g, '_').slice(-100);
        const path = `${currentProfile.id}/${startOfCurrentWeek()}/${crypto.randomUUID()}-${safeName}`;
        const { error: uploadError } = await supabaseClient.storage.from('print-submissions').upload(path, file, { contentType: file.type || 'application/octet-stream', upsert: false });
        if (uploadError) { status.insertAdjacentHTML('beforeend', `<div class="error-list">Échec pour ${escapeHtml(file.name)}.</div>`); continue; }
        const { error } = await supabaseClient.from('print_submissions').insert({ user_id: currentProfile.id, file_name: file.name, storage_path: path, mime_type: file.type || 'application/octet-stream', size_bytes: file.size, week_start: startOfCurrentWeek() });
        if (error) { await supabaseClient.storage.from('print-submissions').remove([path]); status.insertAdjacentHTML('beforeend', `<div class="error-list">Impossible d’enregistrer ${escapeHtml(file.name)} dans le dépôt.</div>`); }
      }
      input.value = '';
      status.insertAdjacentHTML('beforeend', '<p class="pill-ok">Envoi terminé.</p>');
      await loadPrintFiles(list, false);
    };
  }

  async function openPrintInbox() {
    await cleanupExpiredPrintFiles().catch(error => console.warn('Nettoyage dépôt différé', error));
    openModal(`<div class="modal-head"><div><h3>Fichiers à imprimer</h3><p class="modal-sub">Documents déposés par les formateurs cette semaine.</p></div><button class="close-modal" id="closeModal">×</button></div><div id="printFileList"><p class="modal-sub">Chargement…</p></div>`);
    $('#closeModal').onclick = closeModal;
    await loadPrintFiles($('#printFileList'), true);
  }

  async function openScheduleUploads() {
    openModal(`<div class="modal-head"><div><h3>Imports de planning</h3><p class="modal-sub">Révoquer un fichier retire du planning les cours issus de cet import.</p></div><button class="close-modal" id="closeModal">×</button></div><div id="scheduleUploadList"><p class="modal-sub">Chargement…</p></div>`);
    $('#closeModal').onclick = closeModal;
    const box = $('#scheduleUploadList');
    const { data, error } = await supabaseClient.from('schedule_uploads').select('id,file_name,course_count,created_at').eq('status', 'active').order('created_at', { ascending: false });
    if (error) { box.innerHTML = '<div class="error-list">Impossible de charger les imports. Appliquez le script SQL uploads-and-print-drop.sql dans Supabase.</div>'; return; }
    const show = rows => {
      box.innerHTML = rows.length ? `<div class="user-admin-list">${rows.map(file => `<div class="user-admin-row"><span><strong>${escapeHtml(file.file_name)}</strong><small>${file.course_count} cours · ${new Date(file.created_at).toLocaleString('fr-FR')}</small></span><button class="button button-light" data-revoke-upload="${file.id}">Révoquer</button></div>`).join('')}</div>` : '<p class="modal-sub">Aucun import actif.</p>';
      box.querySelectorAll('[data-revoke-upload]').forEach(button => button.onclick = async () => {
        const file = rows.find(item => item.id === button.dataset.revokeUpload);
        if (!window.confirm(`Révoquer « ${file.file_name} » et retirer ses cours du planning ?`)) return;
        const { error: removeError } = await supabaseClient.from('courses').delete().eq('upload_id', file.id);
        if (removeError) return toast('Impossible de retirer les cours de cet import.');
        const { error: revokeError } = await supabaseClient.from('schedule_uploads').update({ status: 'revoked' }).eq('id', file.id);
        if (revokeError) return toast('Cours retirés, mais statut de l’import non actualisé.');
        courses = courses.filter(course => course.upload_id !== file.id);
        render(); toast('Import révoqué'); await openScheduleUploads();
      });
    };
    show(data || []);
  }

  $('#manageScheduleUploads').addEventListener('click', openScheduleUploads);
  $('#printInbox').addEventListener('click', openPrintInbox);
  $('#myPrintSpace').addEventListener('click', openMyPrintSpace);
  $('#manageUsers').addEventListener('click', manageUsers);

  async function loadSharedPlanning(session) {
    if (!session) return showLogin();
    if (cloudLoading) return;
    cloudLoading = true;
    const { data: profile, error: profileError } = await supabaseClient.from('profiles').select('id,full_name,role').eq('id', session.user.id).single();
    if (profileError || !profile) {
      cloudLoading = false;
      await supabaseClient.auth.signOut();
      return showLogin('Ce compte n’est pas encore associé au planning. Contactez le chef des travaux.');
    }
    const [courseResult, roomResult] = await Promise.all([
      supabaseClient.from('courses').select('id,jour,debut,fin,salle,cours,formateur,filiere,type,upload_id'),
      supabaseClient.from('rooms').select('id,name,type,capacity').order('name')
    ]);
    cloudLoading = false;
    if (courseResult.error || roomResult.error) return showLogin('Impossible de charger le planning. Vérifiez la configuration de la base Supabase.');
    currentProfile = profile;
    courses = courseResult.data || [];
    rooms = roomResult.data || [];
    await cleanupExpiredPrintFiles().catch(error => console.warn('Nettoyage hebdomadaire différé', error));
    setRoleView();
    gate.style.display = 'none';
    shell.style.display = '';
    render();
  }

  supabaseClient.auth.onAuthStateChange((_event, session) => {
    queueMicrotask(() => loadSharedPlanning(session));
  });

  async function persistSharedCourses(items, { replace = false } = {}) {
    const newRooms = [...new Set(items.map(item => item.salle))]
      .filter(name => !rooms.some(room => room.name === name))
      .map(name => ({ name, type: items.find(item => item.salle === name)?.type === 'Pratique' ? 'Atelier pratique' : 'Salle de cours', capacity: 'À préciser' }));
    if (newRooms.length) {
      const { error } = await supabaseClient.from('rooms').upsert(newRooms, { onConflict: 'name' });
      if (error) throw error;
    }
    const previous = courses.map(({ jour, debut, fin, salle, cours, formateur, filiere = '', type = 'Cours' }) => ({ jour, debut, fin, salle, cours, formateur, filiere, type }));
    if (replace) {
      const { error: deleteError } = await supabaseClient.from('courses').delete().not('id', 'is', null);
      if (deleteError) throw deleteError;
      await supabaseClient.from('schedule_uploads').update({ status: 'revoked' }).eq('status', 'active');
    }
    const groups = new Map();
    for (const item of items) {
      const fileName = item.upload_file_name || '';
      if (!groups.has(fileName)) groups.set(fileName, []);
      groups.get(fileName).push(item);
    }
    const saved = [];
    for (const [fileName, group] of groups) {
      let uploadId = null;
      if (fileName) {
        const { data: batch, error: batchError } = await supabaseClient.from('schedule_uploads')
          .insert({ file_name: fileName, imported_by: currentProfile.id, course_count: group.length }).select('id').single();
        if (batchError) throw batchError;
        uploadId = batch.id;
      }
      const rows = group.map(({ jour, debut, fin, salle, cours, formateur, filiere = '', type = 'Cours' }) => ({ jour, debut, fin, salle, cours, formateur, filiere, type, upload_id: uploadId }));
      const { data, error } = await supabaseClient.from('courses').insert(rows)
        .select('id,jour,debut,fin,salle,cours,formateur,filiere,type,upload_id');
      if (error) {
        if (uploadId) await supabaseClient.from('schedule_uploads').update({ status: 'revoked' }).eq('id', uploadId);
        throw error;
      }
      saved.push(...(data || []));
    }
    courses = replace ? saved : [...courses, ...saved];
    if (newRooms.length) rooms = [...rooms, ...newRooms];
    render();
  }

  const localPreview = renderPreview;
  renderPreview = list => {
    localPreview(list);
    const button = $('#confirmImport');
    button.onclick = async () => {
      if (button.disabled) return;
      button.disabled = true;
      button.textContent = 'Enregistrement…';
      try {
        const replace = $('#importMode').value === 'replace';
        if (replace && !window.confirm('Remplacer tout le planning actuel par le fichier importé ? Cette opération mettra à jour le planning de tous les formateurs et de toutes les salles.')) { button.disabled = false; button.textContent = 'Enregistrer le planning'; return; }
        await persistSharedCourses(list, { replace });
        closeModal();
        toast(replace ? `Planning remplacé par ${list.length} cours` : `${list.length} cours ajoutés au planning`);
      } catch (error) {
        button.disabled = false;
        button.textContent = 'Réessayer l’enregistrement';
        const box = $('#importResult');
        box.insertAdjacentHTML('afterbegin', `<div class="error-list">${escapeHtml(error.message || 'Enregistrement refusé. Vérifiez le rôle du compte.')}</div>`);
      }
    };
  };

  const localAddCourse = addCourse;
  addCourse = () => {
    localAddCourse();
    $('#courseForm').onsubmit = async event => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      const course = { jour: form.get('jour'), debut: form.get('debut'), fin: form.get('fin'), salle: form.get('salle'), formateur: String(form.get('formateur')).trim(), filiere: String(form.get('filiere')).trim(), cours: String(form.get('cours')).trim(), type: 'Cours' };
      if (toMin(course.debut) < DAY_MIN || toMin(course.fin) > DAY_MAX || toMin(course.fin) <= toMin(course.debut)) {
        $('#courseError').innerHTML = '<div class="error-list">Vérifiez les horaires : de 08:00 à 18:00, avec une fin postérieure au début.</div>';
        return;
      }
      const collisions = conflicts([...courses, course]).filter(item => item.a === course || item.b === course);
      if (collisions.length) {
        $('#courseError').innerHTML = '<div class="error-list">Ce créneau chevauche un cours déjà planifié pour cette salle ou ce formateur.</div>';
        return;
      }
      try {
        await persistSharedCourses([course]);
        closeModal();
        toast('Cours ajouté au planning partagé');
      } catch (error) {
        $('#courseError').innerHTML = `<div class="error-list">${escapeHtml(error.message || 'Enregistrement refusé. Vérifiez le rôle du compte.')}</div>`;
      }
    };
  };

  supabaseClient.auth.getSession().then(({ data }) => loadSharedPlanning(data.session));
})();
