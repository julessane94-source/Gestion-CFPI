/* Intégration Supabase pour le planning partagé CFPI.
   Le navigateur ne reçoit que la clé publishable ; les accès sont filtrés par RLS. */
(() => {
  if (!remoteMode) return;
  // cloud.js doit rester autonome : ne pas dépendre du chargement de planning-review.js.
  const isPlanningSubjectLabel = value => {
    const text = String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
    return /^(?:tp|td|cm|eps)(?:\b|[.:])/i.test(text) || /^(?:m[.\s]+)?m?etres?\b/i.test(text);
  };

  // Résolution locale : le chargement du compte ne doit pas planter si
  // planning-review.js est absent, ancien ou servi depuis le cache.
  const planningCourseDisplay = (course, directory) => {
    if (typeof window.planningCourseDisplay === 'function') {
      return window.planningCourseDisplay(course, directory);
    }
    const teacher = (directory || []).find(item => String(item.id) === String(course.teacher_id));
    return {
      ...course,
      formateur: teacher?.full_name || course.formateur || '',
      salle: typeof window.roomName === 'function' ? window.roomName(course.salle) : (course.salle || '')
    };
  };
  let presenceTimer = null;
  let printAlertTimer = null;
  let roomPresenceTimer = null;
  let roomPresenceLoading = false;
  let loadSharedPromise = null;
  let presenceNeedsAssignment = 0;
  let presenceSummary = {total:0,eligible:0,missing:0};
  const announcedPresence = new Set();
  let presenceReadError = '';
  let printAudio = null;
  let printSoundEnabled = false;
  let printAlertLoading = false;
  const visualPrintAlerts = new Set();
  const shell = document.querySelector('.app-shell');
  shell.style.display = 'none';
  const gate = document.createElement('main');
  gate.className = 'cloud-gate';
  gate.innerHTML = `
    <section class="cloud-login-card">
      <a class="brand cloud-brand" href="#"><img class="brand-logo" src="/logo-cfpi.png" alt="CFPI Sédhiou"><span><strong>CFPI</strong><small>GESTION</small></span></a>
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
    try {
      const { data, error } = await withTimeout(supabaseClient.auth.signInWithPassword({ email: form.get('email'), password: form.get('password') }), 'Connexion à Supabase');
      if (!error) {
        await loadSharedPlanning(data.session);
        return;
      }
      const message = String(error.message || '').toLowerCase();
      errorBox.textContent = message.includes('invalid login credentials')
        ? 'Supabase a refusé ces identifiants. Vérifiez l’adresse et le mot de passe du compte.'
        : message.includes('email not confirmed')
          ? 'Cette adresse n’est pas confirmée dans Supabase. Le chef des travaux doit confirmer le compte.'
          : `Connexion refusée : ${error.message || 'erreur Supabase inconnue.'}`;
      errorBox.hidden = false;
      submit.disabled = false;
      submit.textContent = 'Se connecter';
    } catch (error) {
      errorBox.textContent = error.message || 'Connexion à Supabase impossible. Vérifiez votre connexion Internet puis réessayez.';
      errorBox.hidden = false;
    } finally {
      submit.disabled = false;
      submit.textContent = 'Se connecter';
    }
  });

  const changePassword = document.createElement('button');
  changePassword.id = 'changePassword';
  changePassword.className = 'button button-light cloud-logout cloud-password';
  changePassword.textContent = 'Mon mot de passe';
  changePassword.hidden = true;
  document.querySelector('.top-actions').append(changePassword);
  changePassword.addEventListener('click', openPasswordChange);

  function openPasswordChange() {
    openModal(`<div class="modal-head"><div><h3>Modifier mon mot de passe</h3><p class="modal-sub">Choisissez un nouveau mot de passe d’au moins 8 caractères.</p></div><button class="close-modal" id="closeModal">×</button></div><form id="passwordChangeForm" class="form-grid"><div class="field full"><label>Nouveau mot de passe</label><input name="password" type="password" autocomplete="new-password" minlength="8" required></div><div class="field full"><label>Confirmer le nouveau mot de passe</label><input name="confirm" type="password" autocomplete="new-password" minlength="8" required></div><div id="passwordChangeError" class="field full"></div><div class="modal-actions field full"><button class="button button-primary" type="submit">Enregistrer le mot de passe</button></div></form>`);
    $('#closeModal').onclick = closeModal;
    $('#passwordChangeForm').onsubmit = async event => {
      event.preventDefault();
      const form = event.currentTarget, values = Object.fromEntries(new FormData(form)), button = form.querySelector('button[type="submit"]'), errorBox = $('#passwordChangeError');
      errorBox.innerHTML = '';
      if (values.password !== values.confirm) { errorBox.innerHTML = '<div class="error-list">Les deux mots de passe ne correspondent pas.</div>'; return; }
      button.disabled = true; button.textContent = 'Enregistrement…';
      try {
        const { error } = await supabaseClient.auth.updateUser({ password: values.password });
        if (error) throw error;
        form.reset(); closeModal(); toast('Mot de passe modifié avec succès');
      } catch (error) {
        errorBox.innerHTML = `<div class="error-list">${escapeHtml(error.message || 'Modification impossible. Reconnectez-vous puis réessayez.')}</div>`;
      } finally { button.disabled = false; button.textContent = 'Enregistrer le mot de passe'; }
    };
  }

  const logout = document.createElement('button');
  logout.id = 'cloudLogout';
  logout.className = 'button button-light cloud-logout';
  logout.textContent = 'Déconnexion';
  logout.hidden = true;
  document.querySelector('.top-actions').append(logout);
  logout.addEventListener('click', async () => { await supabaseClient.auth.signOut(); });

  function showLogin(message = '', retrySession = null) {
    if (presenceTimer) clearInterval(presenceTimer);
    if (printAlertTimer) clearInterval(printAlertTimer);
    if (roomPresenceTimer) clearInterval(roomPresenceTimer);
    coursePresenceStatuses.clear();
    currentProfile = null;
    shell.style.display = 'none';
    logout.hidden = true;
    changePassword.hidden = true;
    gate.style.display = 'grid';
    const submit = $('#cloudLoginForm button[type="submit"]');
    if (submit) { submit.disabled = false; submit.textContent = 'Se connecter'; }
    const errorBox = $('#cloudLoginError');
    errorBox.textContent = message;
    if (message && retrySession) {
      const retry = document.createElement('button');
      retry.type = 'button';
      retry.className = 'button button-light';
      retry.textContent = 'Réessayer sans se déconnecter';
      retry.addEventListener('click', () => loadSharedPlanning(retrySession));
      errorBox.append(document.createElement('br'), retry);
    }
    errorBox.hidden = !message;
  }

  function withTimeout(promise, label, milliseconds = 15000) {
    let timer;
    return Promise.race([
      promise,
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`${label} : délai dépassé. Vérifiez la connexion à Supabase puis réessayez.`)), milliseconds); }),
    ]).finally(() => clearTimeout(timer));
  }

  function setRoleView() {
    const isManager = currentProfile.role === 'chef_travaux';
    const isDirector = currentProfile.role === 'direction';
    const canOversee = isManager || isDirector;
    $('#sampleBtn').hidden = !isManager;\n    if (roomMoveButton) roomMoveButton.hidden = !canOversee;
    const downloadButton = $('#downloadWeek');
    if (downloadButton) downloadButton.textContent = canOversee ? '↓ Télécharger un planning' : '↓ Télécharger ma semaine';
    $('#importBtn').hidden = !isManager;
    $('#sideImport').hidden = !isManager;
    $('#manageUsers').hidden = !canOversee;
    if (isDirector) $('#manageUsers').lastChild.textContent = 'Répertoire des formateurs';
    $('#manageResources').hidden = !isManager;
    $('#resetPlatform').hidden = !isManager;
    $('#presenceRequests').hidden = !canOversee;
    $('#myPresence').hidden = canOversee;
    $('#manageScheduleUploads').hidden = !canOversee;
    if (hoursReviewButton) hoursReviewButton.hidden = !isManager;
    dateLegacyButton.hidden=!isManager;
    $('#printInbox').hidden = !canOversee;
    $('#teachingArchives').hidden = !isManager;
    printDashboardButton.hidden=!isManager;
    printSoundButton.hidden=currentProfile.role!=='formateur';
    if (isDirector) { $('#manageScheduleUploads').lastChild.textContent = 'Historique des imports'; $('#printInbox').lastChild.textContent = 'Dépôts des formateurs'; }
    $('#myPrintSpace').hidden = canOversee;
    logout.hidden = false;
    changePassword.hidden = false;
    const name = document.querySelector('.user-profile strong');
    const role = document.querySelector('.user-profile small');
    if (name) name.textContent = currentProfile.full_name || 'Utilisateur';
    if (role) role.textContent = isManager ? 'Chef des travaux' : isDirector ? 'Direction' : 'Formateur';
    if (currentProfile.role === 'formateur') {
      const viewMode = $('#viewMode'), search = $('#search');
      if (viewMode) { viewMode.value = 'teachers'; viewMode.disabled = true; }
      if (search) { search.value = currentProfile.full_name || ''; search.disabled = true; }
      searchQuery = currentProfile.full_name;
      const stats = $('.stats');
      if (stats?.children[0]) stats.children[0].hidden = true;
    } else {
      const viewMode = $('#viewMode'), search = $('#search'), stats = $('.stats');
      if (viewMode) viewMode.disabled = false;
      if (search) search.disabled = false;
      if (stats?.children[0]) stats.children[0].hidden = false;
      if (isManager) $('#manageUsers').lastChild.textContent = 'Gestion des utilisateurs';
    }
  }


  // Registre partagé des disponibilités et engagements des formateurs.
  const availabilityButton=document.createElement('button');
  availabilityButton.id='teacherAvailabilityButton';
  availabilityButton.className='button button-light';
  availabilityButton.textContent='▦ Disponibilités et engagements';
  $('.heading-actions').append(availabilityButton);
  let availabilityCache=[];
  const availabilityKinds={absence:'Absence',conge:'Congé',mission:'Mission extérieure',reunion:'Réunion',formation:'Formation',indisponibilite:'Indisponibilité',autre:'Autre'};
  const availabilityDate=value=>{const d=new Date(value);return new Intl.DateTimeFormat('fr-FR',{dateStyle:'medium',timeStyle:'short',timeZone:'Africa/Dakar'}).format(d)};
  const availabilityLocalInput=value=>{const d=new Date(value);return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16)};
  async function openTeacherAvailability(){
    const manager=['chef_travaux','direction'].includes(currentProfile?.role);
    const {data,error}=await supabaseClient.from('teacher_availability').select('id,teacher_id,kind,title,reason,notes,starts_at,ends_at,all_day,created_by,updated_at').order('starts_at',{ascending:false}).limit(500);
    if(error){toast('Chargement des disponibilités impossible : '+error.message);return;}
    availabilityCache=data||[];
    const teacherNames=new Map(teachers.map(t=>[t.id,t.full_name]));
    const history=manager?await supabaseClient.from('teacher_availability_audit').select('id,availability_id,action,changed_at,old_data,new_data').order('changed_at',{ascending:false}).limit(100):{data:[]};
    const overlay=document.createElement('div');overlay.className='modal-backdrop open';overlay.id='availabilityBackdrop';
    overlay.innerHTML='<section class="modal availability-modal"><div class="modal-head"><div><h3>Disponibilités et engagements</h3><p class="modal-sub">Congés, absences, missions, réunions, formations et indisponibilités. Ces périodes sont prises en compte par le contrôle des nouveaux cours et des reports.</p></div><button class="close-modal" type="button" data-av-close>×</button></div><div class="availability-form-wrap"><form id="availabilityForm" class="availability-form"><input type="hidden" name="id"><label>Formateur'+(manager?'<select name="teacher_id" required>'+teachers.filter(t=>t.active!==false).map(t=>'<option value="'+escapeHtml(t.id)+'">'+escapeHtml(t.full_name)+(t.specialty?' — '+escapeHtml(t.specialty):'')+'</option>').join('')+'</select>':'<input value="'+escapeHtml(teachers.find(t=>t.id===currentProfile.teacher_id)?.full_name||currentProfile.full_name)+'" disabled><input type="hidden" name="teacher_id" value="'+escapeHtml(currentProfile.teacher_id||'')+'">')+'</label><label>Type<select name="kind">'+Object.entries(availabilityKinds).map(([k,v])=>'<option value="'+k+'">'+v+'</option>').join('')+'</select></label><label>Intitulé<input name="title" maxlength="160" placeholder="Ex. Mission à Ziguinchor" required></label><div class="availability-grid"><label>Début<input name="starts_at" type="datetime-local" required></label><label>Fin<input name="ends_at" type="datetime-local" required></label></div><label>Motif<input name="reason" maxlength="500" placeholder="Motif (facultatif)"></label><label>Observations<textarea name="notes" rows="2" placeholder="Précisions utiles"></textarea></label><label class="availability-all-day"><input name="all_day" type="checkbox"> Journée entière / période complète</label><div class="availability-actions"><button class="button button-primary" type="submit">Enregistrer</button><button class="button button-light" type="button" data-av-reset>Effacer</button></div><p id="availabilityMessage" class="modal-sub" aria-live="polite"></p></form></div><div class="availability-list-head"><h4>Registre</h4><input id="availabilitySearch" type="search" placeholder="Rechercher un formateur, un type, un motif…"></div><div id="availabilityRows"></div>'+(manager?'<details class="availability-history"><summary>Historique des modifications</summary><div>'+((history.data||[]).map(x=>'<p><strong>'+escapeHtml(x.action)+'</strong> · '+availabilityDate(x.changed_at)+' · '+escapeHtml(teacherNames.get((x.new_data||x.old_data||{}).teacher_id)||'Formateur')+'</p>').join('')||'<p>Aucune modification enregistrée.</p>')+'</div></details>':'')+'</section>';
    document.body.append(overlay);document.body.style.overflow='hidden';
    const form=overlay.querySelector('#availabilityForm'),rows=overlay.querySelector('#availabilityRows');
    const close=()=>{overlay.remove();document.body.style.overflow=''};
    overlay.querySelectorAll('[data-av-close]').forEach(b=>b.onclick=close);overlay.onclick=e=>{if(e.target===overlay)close()};
    const reset=()=>{form.reset();form.elements.id.value='';form.querySelector('[type=submit]').textContent='Enregistrer';};
    overlay.querySelector('[data-av-reset]').onclick=reset;
    const renderRows=()=>{
      const q=(overlay.querySelector('#availabilitySearch').value||'').toLocaleLowerCase('fr');
      const filtered=availabilityCache.filter(x=>([teacherNames.get(x.teacher_id),availabilityKinds[x.kind],x.title,x.reason,x.notes].join(' ')).toLocaleLowerCase('fr').includes(q));
      rows.innerHTML=filtered.length?'<div class="availability-cards">'+filtered.map(x=>'<article class="availability-card"><div><span class="availability-kind">'+escapeHtml(availabilityKinds[x.kind]||x.kind)+'</span><h4>'+escapeHtml(x.title)+'</h4><p><strong>'+escapeHtml(teacherNames.get(x.teacher_id)||'Formateur')+'</strong> · '+escapeHtml(availabilityDate(x.starts_at))+' → '+escapeHtml(availabilityDate(x.ends_at))+'</p><p>'+escapeHtml(x.reason||'')+' '+escapeHtml(x.notes||'')+'</p></div>'+(manager||x.teacher_id===currentProfile.teacher_id?'<div class="availability-card-actions"><button class="button button-light" data-av-edit="'+x.id+'">Modifier</button>'+(manager?'<button class="button button-light" data-av-delete="'+x.id+'">Supprimer</button>':'')+'</div>':'')+'</article>').join('')+'</div>':'<p class="modal-sub">Aucune indisponibilité ou aucun engagement trouvé.</p>';
      rows.querySelectorAll('[data-av-edit]').forEach(b=>b.onclick=()=>{const x=availabilityCache.find(v=>v.id===b.dataset.avEdit);if(!x)return;form.elements.id.value=x.id;form.elements.teacher_id.value=x.teacher_id;form.elements.kind.value=x.kind;form.elements.title.value=x.title;form.elements.starts_at.value=availabilityLocalInput(x.starts_at);form.elements.ends_at.value=availabilityLocalInput(x.ends_at);form.elements.reason.value=x.reason||'';form.elements.notes.value=x.notes||'';form.elements.all_day.checked=!!x.all_day;form.querySelector('[type=submit]').textContent='Enregistrer les modifications';form.scrollIntoView({behavior:'smooth',block:'start'});});
      rows.querySelectorAll('[data-av-delete]').forEach(b=>b.onclick=async()=>{if(!confirm('Supprimer cet engagement ? Cette action sera inscrite dans l’historique.'))return;const {error}=await supabaseClient.from('teacher_availability').delete().eq('id',b.dataset.avDelete);if(error){toast('Suppression refusée : '+error.message);return;}availabilityCache=availabilityCache.filter(x=>x.id!==b.dataset.avDelete);renderRows();toast('Engagement supprimé.');});
    };
    overlay.querySelector('#availabilitySearch').oninput=renderRows;renderRows();
    form.onsubmit=async e=>{e.preventDefault();const fd=new FormData(form),id=fd.get('id'),teacherId=fd.get('teacher_id'),allDay=fd.get('all_day')==='on';let start=new Date(fd.get('starts_at')),end=new Date(fd.get('ends_at'));if(allDay&&fd.get('starts_at')&&fd.get('ends_at')){const startDate=String(fd.get('starts_at')).slice(0,10),endDate=String(fd.get('ends_at')).slice(0,10);start=new Date(startDate+'T00:00:00');end=new Date(endDate+'T23:59:00');}if(!teacherId||!Number.isFinite(start.getTime())||!Number.isFinite(end.getTime())||end<=start){overlay.querySelector('#availabilityMessage').textContent='Vérifiez le formateur et les dates : la fin doit suivre le début.';return;}const payload={teacher_id:teacherId,kind:fd.get('kind'),title:String(fd.get('title')).trim(),reason:String(fd.get('reason')||'').trim(),notes:String(fd.get('notes')||'').trim(),starts_at:start.toISOString(),ends_at:end.toISOString(),all_day:allDay};const result=id?await supabaseClient.from('teacher_availability').update(payload).eq('id',id).select().single():await supabaseClient.from('teacher_availability').insert(payload).select().single();if(result.error){overlay.querySelector('#availabilityMessage').textContent='Enregistrement impossible : '+result.error.message;return;}if(id)availabilityCache=availabilityCache.map(x=>x.id===id?result.data:x);else availabilityCache.unshift(result.data);reset();renderRows();overlay.querySelector('#availabilityMessage').textContent='Enregistrement effectué. Le planning tiendra compte de cette période.';};
  }
  availabilityButton.onclick=openTeacherAvailability;

  const hoursReviewButton=document.createElement('button');
  hoursReviewButton.id='reviewScheduleHours';
  hoursReviewButton.className='button button-light';
  hoursReviewButton.hidden=true;
  hoursReviewButton.innerHTML='<span>◷</span> Vérifier les créneaux';
  $('.heading-actions').append(hoursReviewButton);
  hoursReviewButton.onclick=openHoursReview;
  const dateLegacyButton=document.createElement('button');
  dateLegacyButton.className='button button-light';
  dateLegacyButton.hidden=true;
  dateLegacyButton.textContent='Dater les anciens cours';
  $('.heading-actions').append(dateLegacyButton);
  dateLegacyButton.onclick=openUndatedCourses;
  const printDashboardButton=document.createElement('button');
  printDashboardButton.id='printDashboardButton';
  printDashboardButton.className='button button-primary';
  printDashboardButton.hidden=true;
  printDashboardButton.textContent='▣ Imprimer les documents';
  $('.heading-actions').append(printDashboardButton);
  printDashboardButton.onclick=openPrintInbox;
  const printSoundButton=document.createElement('button');
  printSoundButton.className='button button-light';
  printSoundButton.hidden=true;
  printSoundButton.textContent='♫ Activer les alertes sonores';
  $('.heading-actions').append(printSoundButton);
  printSoundButton.onclick=async()=>{
    try{
      const AudioContextCtor=window.AudioContext||window.webkitAudioContext;
      if(!AudioContextCtor)throw Error('Le son n’est pas pris en charge par ce navigateur.');
      printAudio=printAudio||new AudioContextCtor();
      await printAudio.resume();
      if(printAudio.state!=='running')throw Error('Le navigateur bloque le son. Autorisez le son de ce site puis réessayez.');
      printSoundEnabled=true;
      if('Notification' in window && Notification.permission==='default'){
        try{await Notification.requestPermission()}catch{}
      }
      printSoundButton.textContent='♫ Alertes sonores activées';
      printSoundButton.title='Les alertes sonores sont actives tant que cette page reste ouverte.';
      playPrintSound();
      toast('Son activé. Les nouveaux documents imprimés seront signalés automatiquement.');
      void refreshPrintCompletionAlerts();
    }catch(error){toast(error.message||'Impossible d’activer le son.');}
  };
  function playPrintSound(message){
    if(!printSoundEnabled||!printAudio)return;
    try{
      const now=printAudio.currentTime;
      [740,980].forEach((frequency,index)=>{
        const oscillator=printAudio.createOscillator(),gain=printAudio.createGain(),start=now+index*0.18;
        oscillator.type='sine';oscillator.frequency.value=frequency;
        gain.gain.setValueAtTime(0.0001,start);
        gain.gain.exponentialRampToValueAtTime(0.16,start+0.025);
        gain.gain.exponentialRampToValueAtTime(0.0001,start+0.32);
        oscillator.connect(gain);gain.connect(printAudio.destination);
        oscillator.start(start);oscillator.stop(start+0.34);
      });
      if(message&&window.speechSynthesis&&window.SpeechSynthesisUtterance){
        const speech=new SpeechSynthesisUtterance(message);speech.lang='fr-FR';speech.rate=1;
        window.speechSynthesis.cancel();window.speechSynthesis.speak(speech);
      }
    }catch(error){console.warn('Alerte sonore indisponible',error)}
  }
  async function refreshPrintCompletionAlerts(){
    if(currentProfile?.role!=='formateur'||printAlertLoading)return;
    printAlertLoading=true;
    try{
      const {data,error}=await supabaseClient.from('print_submissions')
        .select('id,file_name,printed_at').eq('user_id',currentProfile.id)
        .eq('week_start',startOfCurrentWeek()).order('printed_at',{ascending:true});
      if(error)return;
      const key='cfpi-print-seen-'+currentProfile.id;
      let seen=[];try{seen=JSON.parse(localStorage.getItem(key)||'[]')}catch{}
      const fresh=(data||[]).filter(file=>file.printed_at&&!seen.includes(file.id));
      fresh.forEach(file=>{
        const message='Votre document '+file.file_name+' est imprimé. Passez le récupérer.';
        if(!visualPrintAlerts.has(file.id)){toast(message);visualPrintAlerts.add(file.id);}
        if(printSoundEnabled){
          playPrintSound(message);
          if('Notification' in window&&Notification.permission==='granted'){
            try{new Notification('CFPI · Document imprimé',{body:message,tag:'cfpi-print-'+file.id})}catch(error){console.warn('Notification système indisponible',error)}
          }
          seen.push(file.id);
        }
      });
      if(printSoundEnabled&&fresh.length){try{localStorage.setItem(key,JSON.stringify(seen))}catch{}}
    }finally{printAlertLoading=false}
  }

  async function openUndatedCourses(){
    if(currentProfile?.role!=='chef_travaux')return;
    if(!window.courseDatesAvailable){
      openModal('<div class="modal-head"><h3>Dates des cours</h3><button class="close-modal" id="closeModal">×</button></div><p>La migration course-dates.sql doit être appliquée dans Supabase.</p>');
      return;
    }
    const groups=new Map();
    for(const course of courses.filter(c=>!c.course_date)){
      const id=course.upload_id||'manual:'+course.id;
      if(!groups.has(id))groups.set(id,[]);
      groups.get(id).push(course);
    }
    const {data,error}=await supabaseClient.from('schedule_uploads').select('id,file_name');
    const names=new Map((data||[]).map(file=>[file.id,file.file_name]));
    const entries=[...groups.entries()];
    openModal('<div class="modal-head"><div><h3>Dater les anciens cours</h3><p class="modal-sub">Choisissez la semaine réelle de chaque import. Les cours déjà datés restent inchangés.</p></div><button class="close-modal" id="closeModal">×</button></div>'+
      (error?'<p class="error-list">'+escapeHtml(error.message)+'</p>':'')+
      (entries.length?entries.map(([id,items],i)=>{
        const label=names.get(id)||(id.startsWith('manual:')?'Cours ajouté : '+items[0].cours:'Import '+id);
        const suggestion=planningWeekFromText(label)||'';
        return '<div class="modal-note"><strong>'+escapeHtml(label)+'</strong> · '+items.length+' cours<br><label>Semaine <input type="date" data-legacy-date="'+i+'" value="'+suggestion+'"></label> <button class="button button-primary" data-date-legacy="'+i+'">Enregistrer les dates</button><div data-legacy-status="'+i+'"></div></div>';
      }).join(''):'<p class="modal-note">Tous les cours enregistrés ont une date.</p>'));
    document.querySelectorAll('[data-date-legacy]').forEach(button=>button.onclick=async()=>{
      const i=Number(button.dataset.dateLegacy),input=$('[data-legacy-date="'+i+'"]'),status=$('[data-legacy-status="'+i+'"]');
      if(!input.value){status.textContent='Choisissez la semaine du planning.';return}
      const monday=planningMonday(input.value),items=entries[i][1];
      if(!window.confirm('Attribuer la semaine du '+monday+' à ces '+items.length+' cours ?'))return;
      button.disabled=true;
      try{
        for(const day of weekdays){
          const ids=items.filter(c=>c.jour===day).map(c=>c.id);
          for(let n=0;n<ids.length;n+=100){
            const {error}=await supabaseClient.from('courses').update({course_date:planningDateForDay(monday,day)}).in('id',ids.slice(n,n+100)).is('course_date',null);
            if(error)throw error;
          }
        }
        await window.refreshPlanningForConflicts();render();toast('Dates enregistrées');await openUndatedCourses();
      }catch(error){
        status.textContent='Enregistrement interrompu : '+(error.message||'erreur inconnue')+'. Rouvrez la liste pour vérifier les cours restants.';
        button.disabled=false;
      }
    });
  }

  function openHoursReview(){
    if(currentProfile?.role!=='chef_travaux')return;
    const slots=[['08:00','10:00'],['10:30','12:30'],['12:30','14:30'],['14:30','16:30'],
      ['08:00','12:30'],['10:30','14:30'],['12:30','16:30']];
    const standard=new Set(slots.map(slot=>slot.join('|')));
    const entries=courses.filter(c=>c.id!=null&&!standard.has([normalizeTime(c.debut),normalizeTime(c.fin)].join('|')));
    const choices=new Map();
    const draw=()=>{
      const teacher=$('#hoursTeacherFilter')?.value||'all';
      const day=$('#hoursDayFilter')?.value||'all';
      const names=[...new Set(entries.map(c=>c.formateur).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'fr'));
      const filtered=entries.filter(c=>(teacher==='all'||c.formateur===teacher)&&(day==='all'||c.jour===day));
      openModal('<div class="modal-head"><div><h3>Vérifier les créneaux</h3><p class="modal-sub">'+entries.length+
        ' cours hors des créneaux habituels de 2h ou 4h. Choisissez le bon horaire d’après le planning source. Les lignes sans choix restent inchangées.</p></div><button class="close-modal" id="closeModal">×</button></div>'+
        '<div class="schedule-actions"><label class="filter-wrap">Formateur <select id="hoursTeacherFilter"><option value="all">Tous</option>'+
        names.map(n=>'<option value="'+escapeHtml(n)+'" '+(teacher===n?'selected':'')+'>'+escapeHtml(n)+'</option>').join('')+'</select></label>'+
        '<label class="filter-wrap">Jour <select id="hoursDayFilter"><option value="all">Tous</option>'+
        weekdays.map(d=>'<option '+(day===d?'selected':'')+'>'+d+'</option>').join('')+'</select></label></div>'+
        '<div id="hoursReviewList" class="user-admin-list">'+filtered.map(c=>'<div class="user-admin-row"><span><strong>'+
          escapeHtml(c.jour+' · '+c.debut+'–'+c.fin)+'</strong><small>'+escapeHtml([c.formateur||'Sans formateur',c.filiere,c.cours,c.salle].filter(Boolean).join(' · '))+
          '</small></span><select aria-label="Nouveau créneau" data-hours-id="'+c.id+'"><option value="">Conserver</option>'+
          slots.map(s=>'<option value="'+s.join('|')+'" '+(choices.get(String(c.id))===s.join('|')?'selected':'')+'>'+s.join('–')+'</option>').join('')+
          '</select></div>').join('')+'</div><div id="hoursReviewMessage" aria-live="polite"></div>'+
        '<div class="modal-actions"><button class="button button-light" id="cancelHoursReview">Fermer</button><button class="button button-primary" id="saveHoursReview">Enregistrer les choix</button></div>');
      $('#closeModal').onclick=closeModal;$('#cancelHoursReview').onclick=closeModal;
      $('#hoursTeacherFilter').onchange=draw;$('#hoursDayFilter').onchange=draw;
      document.querySelectorAll('[data-hours-id]').forEach(select=>select.onchange=()=>{
        if(select.value)choices.set(select.dataset.hoursId,select.value);else choices.delete(select.dataset.hoursId);
      });
      $('#saveHoursReview').onclick=async()=>{
        if(!choices.size){$('#hoursReviewMessage').textContent='Aucun changement sélectionné.';return}
        const button=$('#saveHoursReview');button.disabled=true;
        let saved=0,failed=0;
        for(const [id,slot] of [...choices]){
          const course=entries.find(c=>String(c.id)===id);
          if(!course){failed++;continue}
          const [debut,fin]=slot.split('|');
          try{
            const {data,error}=await supabaseClient.from('courses').update({debut,fin})
              .eq('id',id).eq('debut',course.debut).eq('fin',course.fin).select('id').maybeSingle();
            if(error||!data){failed++;continue}
            course.debut=debut;course.fin=fin;choices.delete(id);saved++;
            entries.splice(entries.indexOf(course),1);
          }catch(error){failed++}
        }
        render();button.disabled=false;
        if(!failed){closeModal();toast(saved+' créneau(x) corrigé(s).');return}
        $('#hoursReviewMessage').textContent=saved+' enregistré(s), '+failed+' non enregistré(s). Actualisez le planning avant de réessayer.';
      };
    };
    draw();
  }

  async function manageUsers() {
    if (currentProfile?.role === 'direction') return openTeacherOversight();
    openModal(`<div class="modal-head"><div><h3>Formateurs et comptes</h3><p class="modal-sub">Chaque formateur actif peut recevoir un seul compte, qui reste lié à son identité même lorsque le planning change.</p></div><button class="close-modal" id="closeModal">×</button></div><form id="addTeacherForm" class="form-grid"><div class="field"><label>Ajouter un formateur au répertoire</label><input name="full_name" required maxlength="120" placeholder="Nom du formateur"></div><div class="field" style="align-self:end"><button class="button button-light">Ajouter au répertoire</button></div></form><form id="teacherAccountForm"><div class="form-grid"><div class="field"><label>Formateur sans compte</label><select name="teacher_id" id="teacherChoice" required></select></div><div class="field"><label>Adresse e-mail</label><input name="email" type="email" required placeholder="formateur@cfpisedhiou.sn"></div><div class="field full"><label>Mot de passe provisoire</label><input name="password" type="password" minlength="8" required placeholder="Au moins 8 caractères"></div></div><div class="modal-actions"><button class="button button-primary" type="submit">Créer et affecter le compte</button></div></form><details class="director-account-create"><summary>Créer le compte de la directrice</summary><p class="modal-sub">Accès complet de supervision au planning, aux présences et aux dépôts.</p><form id="directorAccountForm" class="form-grid"><div class="field"><label>Nom complet</label><input name="full_name" required minlength="2" maxlength="120"></div><div class="field"><label>Adresse e-mail</label><input name="email" type="email" required></div><div class="field full"><label>Mot de passe provisoire</label><input name="password" type="password" minlength="8" required></div><div class="field full"><button class="button button-light" type="submit">Créer un compte Direction</button></div></form></details><div id="userAdminResult" class="user-admin-result"><p class="modal-sub">Chargement du répertoire…</p></div>`);
    $('#closeModal').onclick = closeModal;
    const result = $('#userAdminResult');
    const renderUsers = (users, directors = []) => {
      teachers = users;
      const available = users.filter(user => user.active && !user.user_id);
      const activeUsers = users.filter(user => user.active);
      const retiredUsers = users.filter(user => !user.active);
      $('#teacherChoice').innerHTML = available.map(user => `<option value="${user.id}">${escapeHtml(user.full_name)}</option>`).join('') || '<option value="">Ajoutez d’abord un formateur sans compte</option>';
      $('#teacherAccountForm button[type="submit"]').disabled = !available.length;
      const teacherRows = list => list.map(user => `<div class="user-admin-row"><span class="avatar">${escapeHtml(user.full_name.split(/\s+/).map(part => part[0] || '').join('').slice(0, 2).toUpperCase())}</span><span><strong>${escapeHtml(user.full_name)}</strong><small>${user.email ? `Compte : ${escapeHtml(user.email)}` : 'Aucun compte affecté'}</small></span>${user.active ? `<button class="button button-light" data-edit-teacher="${user.id}">Modifier</button><button class="button button-light" data-remove-teacher="${user.id}">Retirer</button>` : `<button class="button button-light" data-reactivate-teacher="${user.id}">Réactiver</button>`}<button class="button button-light" data-delete-teacher="${user.id}">Supprimer</button></div>`).join('');
      result.innerHTML = `<h4>Formateurs actifs <span>${activeUsers.length}</span></h4>${activeUsers.length ? `<div class="user-admin-list">${teacherRows(activeUsers)}</div>` : '<p class="modal-sub">Aucun formateur actif pour le moment.</p>'}${retiredUsers.length ? `<details class="retired-teachers"><summary>Formateurs retirés (${retiredUsers.length})</summary><p class="modal-sub">Ils sont archivés et ne figurent plus dans la liste active.</p><div class="user-admin-list">${teacherRows(retiredUsers)}</div></details>` : ''}`;
      const directorRows=directors.map(person=>'<div class="user-admin-row"><span><strong>'+escapeHtml(person.full_name)+'</strong><small>'+escapeHtml(person.email||'Compte Direction')+'</small></span></div>').join('');
      if(directorRows)result.insertAdjacentHTML('beforeend','<h4>Comptes de direction ('+directors.length+')</h4><div class="user-admin-list">'+directorRows+'</div>');
      result.querySelectorAll('[data-edit-teacher]').forEach(button=>button.onclick=()=>{const user=users.find(item=>item.id===button.dataset.editTeacher);openModal(`<div class="modal-head"><div><h3>Modifier le formateur</h3><p class="modal-sub">La modification sera appliquée à son compte et à ses cours enregistrés.</p></div><button class="close-modal" id="closeModal">×</button></div><form id="editTeacherForm"><div class="field"><label>Nom complet</label><input name="full_name" required maxlength="120" minlength="2" value="${escapeHtml(user.full_name)}"></div><div id="editTeacherError" style="margin-top:10px"></div><div class="modal-actions"><button class="button button-light" type="button" id="cancelTeacherEdit">Annuler</button><button class="button button-primary" type="submit">Enregistrer</button></div></form>`);$('#closeModal').onclick=closeModal;$('#cancelTeacherEdit').onclick=closeModal;$('#editTeacherForm').onsubmit=async event=>{event.preventDefault();const form=event.currentTarget,submit=form.querySelector('button[type="submit"]'),full_name=new FormData(form).get('full_name').trim();submit.disabled=true;try{await run('edit_teacher',{teacher_id:user.id,full_name});closeModal();await refresh();toast('Formateur modifié')}catch(error){$('#editTeacherError').innerHTML=`<div class="error-list">${escapeHtml(error.message)}</div>`}finally{submit.disabled=false}}});
      result.querySelectorAll('[data-remove-teacher]').forEach(button=>button.onclick=async()=>{const user=users.find(item=>item.id===button.dataset.removeTeacher);if(!confirm(`Retirer ${user.full_name} du répertoire ? Son planning historique reste conservé.`))return;try{await run('remove_teacher',{teacher_id:user.id});await refresh()}catch(error){toast(error.message)}});
      result.querySelectorAll('[data-reactivate-teacher]').forEach(button=>button.onclick=async()=>{const user=users.find(item=>item.id===button.dataset.reactivateTeacher);if(!confirm(`Réactiver ${user.full_name} et le remettre dans la liste active ?`))return;try{await run('reactivate_teacher',{teacher_id:user.id});await refresh();toast('Formateur réactivé')}catch(error){toast(error.message)}});
      result.querySelectorAll('[data-delete-teacher]').forEach(button=>button.onclick=async()=>{const user=users.find(item=>item.id===button.dataset.deleteTeacher);if(!user||!confirm(`Supprimer définitivement ${user.full_name} ? Son compte et ses confirmations de présence seront supprimés. Ses cours historiques resteront au planning, sans compte lié. Cette action est irréversible.`))return;button.disabled=true;try{await run('delete_teacher',{teacher_id:user.id});await refresh();toast('Formateur supprimé définitivement')}catch(error){button.disabled=false;toast(error.message)}});
    };
    const run = async (action, payload = {}) => {
      const invoke = () => supabaseClient.functions.invoke('manage-teachers', { body: { action, ...payload } });
      const failureDetails = async error => { try { return await error.context?.json(); } catch { return null; } };
      let result = await invoke();
      if (result.error) {
        let details = await failureDetails(result.error);
        const unauthorized = result.error.context?.status === 401 || /connexion expirée|jeton de connexion/i.test(details?.error || '');
        if (unauthorized) {
          const { data: refreshed, error: refreshError } = await supabaseClient.auth.refreshSession();
          if (refreshError || !refreshed.session) throw new Error('Votre session a expiré. Reconnectez-vous puis réessayez.');
          result = await invoke();
          if (result.error) details = await failureDetails(result.error);
        }
        if (result.error) throw new Error(details?.error || result.data?.error || result.error.message || 'La gestion des comptes est indisponible.');
      }
      if (result.data?.error) throw new Error(result.data.error);
      return result.data;
    };
    const refresh=async()=>{const data=await run('list');renderUsers(data.users||[],data.directors||[])};
    try { await refresh(); }
    catch (error) { result.innerHTML = `<div class="error-list">${escapeHtml(error.message)}<br>Si le problème persiste après reconnexion, redéployez la fonction sécurisée manage-teachers dans Supabase.</div>`; }
    $('#teacherAccountForm').onsubmit = async event => {
      event.preventDefault();
      const form = event.currentTarget;
      const submit = form.querySelector('button[type="submit"]');
      submit.disabled = true;
      submit.textContent = 'Création…';
      try {
        const values = Object.fromEntries(new FormData(form));
        values.full_name = teachers.find(teacher=>teacher.id===values.teacher_id)?.full_name || '';
        await run('create', values);
        form.reset();
        toast('Compte formateur créé');
        await refresh();
      } catch (error) {
        result.insertAdjacentHTML('afterbegin', `<div class="error-list" style="margin-bottom:10px">${escapeHtml(error.message || 'Création impossible.')}</div>`);
      } finally { submit.disabled = false; submit.textContent = 'Créer le compte formateur'; }
    };
    $('#directorAccountForm').onsubmit=async event=>{event.preventDefault();const form=event.currentTarget,button=form.querySelector('button[type="submit"]'),values=Object.fromEntries(new FormData(form));button.disabled=true;button.textContent='Création…';try{await run('create_director',values);form.reset();toast('Compte Direction créé');await refresh()}catch(error){const message=document.createElement('div');message.className='error-list';message.textContent=error.message||'Création impossible.';result.prepend(message)}finally{button.disabled=false;button.textContent='Créer un compte Direction'}};
    $('#addTeacherForm').onsubmit=async event=>{event.preventDefault();const full_name=new FormData(event.currentTarget).get('full_name');try{await run('add_teacher',{full_name});event.currentTarget.reset();await refresh();toast('Formateur ajouté au répertoire')}catch(error){result.insertAdjacentHTML('afterbegin',`<div class="error-list">${escapeHtml(error.message)}</div>`)}};
  }

  async function openTeacherOversight() {
    openModal(`<div class="modal-head"><div><h3>Répertoire des formateurs</h3><p class="modal-sub">Vue de supervision · les modifications sont réservées au chef des travaux.</p></div><button class="close-modal" id="closeModal">×</button></div><div id="directorTeacherList">Chargement…</div>`);
    $('#closeModal').onclick = closeModal;
    const box = $('#directorTeacherList'), { data, error } = await supabaseClient.functions.invoke('manage-teachers', { body: { action: 'list' } });
    if (error || data?.error) { box.innerHTML = `<div class="error-list">Lecture du répertoire impossible : ${escapeHtml(data?.error || error.message)}</div>`; return; }
    teachers = data.users || [];
    box.innerHTML = `${teachers.length ? `<h4>Formateurs (${teachers.filter(teacher=>teacher.active).length})</h4><div class="user-admin-list">${teachers.map(teacher=>`<div class="user-admin-row"><span class="avatar">${escapeHtml(teacher.full_name.split(/\s+/).map(part=>part[0]||'').join('').slice(0,2).toUpperCase())}</span><span><strong>${escapeHtml(teacher.full_name)}</strong><small>${teacher.active?'Actif':'Retiré'} · ${escapeHtml(teacher.email || 'Aucun compte lié')}</small></span></div>`).join('')}</div>`:'<p class="modal-sub">Aucun formateur au répertoire.</p>'}${data.directors?.length?`<h4>Comptes de direction (${data.directors.length})</h4><div class="user-admin-list">${data.directors.map(person=>`<div class="user-admin-row"><span><strong>${escapeHtml(person.full_name)}</strong><small>${escapeHtml(person.email)}</small></span></div>`).join('')}</div>`:''}`;
  }
  async function manageResources() {
    openModal(`<div class="modal-head"><div><h3>Salles et classes</h3><p class="modal-sub">Le répertoire est conservé indépendamment des emplois du temps. Ajoutez ici une classe qui ne figure pas encore dans un planning.</p></div><button class="close-modal" id="closeModal">×</button></div><form id="addRoomForm" class="form-grid"><div class="field"><label>Nouvelle salle ou atelier</label><input name="name" required maxlength="100"></div><div class="field"><label>Type</label><input name="type" value="Salle de cours" required></div><div class="field"><label>Capacité (facultatif)</label><input name="capacity" placeholder="Ex. 24 places"></div><div class="field" style="align-self:end"><button class="button button-primary">Ajouter la salle</button></div></form><form id="addClassForm" class="form-grid" style="margin-top:14px"><div class="field"><label>Ajouter une classe / filière</label><input name="name" required maxlength="120" placeholder="Ex. CAP2 ELEC, BT1 Génie civil"></div><div class="field" style="align-self:end"><button class="button button-light">Ajouter la classe</button></div></form><div id="resourceList">Chargement…</div>`);
    $('#closeModal').onclick=closeModal;
    const refresh=async()=>{
      const list=$('#resourceList');list.innerHTML='<p class="modal-sub">Chargement des salles et des classes…</p>';
      const [roomResult,classResult]=await Promise.all([
        supabaseClient.from('rooms').select('id,name,type,capacity').order('name'),
        supabaseClient.from('classes').select('id,name,active').order('name')
      ]);
      const errors=[roomResult.error,classResult.error].filter(Boolean);
      if(errors.length){list.innerHTML='<div class="error-list">Impossible de charger le répertoire : '+escapeHtml(errors.map(e=>e.message||'Erreur Supabase').join(' · '))+'</div><button type="button" class="button button-light" id="retryResources">Réessayer</button>';$('#retryResources').onclick=refresh;return}
      rooms=uniqueRooms(roomResult.data||[]);
      classes=uniquePlanningClasses(classResult.data||[]).sort((a,b)=>a.name.localeCompare(b.name,'fr'));
      list.innerHTML=`<div class="resource-section"><h4>Salles et ateliers <span class="resource-count">${rooms.length}</span></h4><div class="user-admin-list">${rooms.map(room=>`<div class="user-admin-row"><span><strong>${escapeHtml(room.name)}</strong><small>${escapeHtml(room.type||'Type non précisé')}${room.capacity?' · '+escapeHtml(room.capacity)+' places':''}</small></span><button type="button" class="button button-light" data-remove-room="${room.id}" aria-label="Supprimer ${escapeHtml(room.name)}">Supprimer</button></div>`).join('')||'<p class="modal-sub">Aucune salle enregistrée.</p>'}</div></div><div class="resource-section"><h4>Classes / filières <span class="resource-count">${classes.length}</span></h4><div class="user-admin-list">${classes.map(item=>`<div class="user-admin-row"><strong>${escapeHtml(item.name)}</strong></div>`).join('')||'<p class="modal-sub">Aucune classe enregistrée pour le moment.</p>'}</div></div>`;
      list.querySelectorAll('[data-remove-room]').forEach(button=>button.onclick=async()=>{
        const room=rooms.find(item=>String(item.id)===button.dataset.removeRoom);if(!room)return;
        if(!confirm(`Confirmer la suppression de la salle « ${room.name} » ? Cette action retire la salle du répertoire, sans supprimer les cours historiques.`))return;
        button.disabled=true;button.textContent='Suppression…';
        const {error}=await supabaseClient.from('rooms').delete().eq('id',room.id);
        if(error){button.disabled=false;button.textContent='Supprimer';return toast('Suppression refusée : '+(error.message||'vérifiez les autorisations du Chef des travaux.'))}
        await refresh();render();toast('Salle supprimée du répertoire.');
      });
    };
    $('#addRoomForm').onsubmit=async event=>{event.preventDefault();const values=Object.fromEntries(new FormData(event.currentTarget));if(rooms.some(room=>roomKey(room.name)===roomKey(values.name)))return toast('Cette salle existe déjà.');values.name=roomName(values.name);const {error}=await supabaseClient.from('rooms').insert(values);if(error)return toast(error.code==='23505'?'Cette salle existe déjà.':'Ajout impossible.');event.currentTarget.reset();await refresh();render();toast('Salle ajoutée')};
    $('#addClassForm').onsubmit=async event=>{
      event.preventDefault();
      const form=event.currentTarget,name=canonicalPlanningClassName(new FormData(form).get('name'));
      if(!name)return;
      if(classes.some(item=>planningClassKey(item.name)===planningClassKey(name)))return toast('Cette classe existe déjà.');
      const {data,error}=await supabaseClient.from('classes').insert({name,active:true}).select('id,name,active').single();
      if(error)return toast(error.code==='23505'?'Cette classe existe déjà.':'Ajout de la classe impossible : '+(error.message||'erreur Supabase'));
      classes=uniquePlanningClasses([...classes,data]).sort((a,b)=>a.name.localeCompare(b.name,'fr'));
      form.reset();await refresh();render();toast('Classe '+name+' ajoutée');
    };
    await refresh();
  }
  function todayLocalDate(){const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Dakar',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date()),part=type=>parts.find(item=>item.type===type)?.value;return `${part('year')}-${part('month')}-${part('day')}`}
  async function refreshRoomPresence(){
    if(!currentProfile||roomPresenceLoading)return;
    roomPresenceLoading=true;
    try{
      const next=new Map();
      for(let offset=0;;offset+=500){
        const {data,error}=await supabaseClient.from('presence_confirmations')
          .select('id,course_id,session_date,status').eq('status','absent')
          .order('id').range(offset,offset+499);
        if(error)throw error;
        for(const row of data||[])next.set(coursePresenceKey(row.course_id,row.session_date),'absent');
        if(!data||data.length<500)break;
      }
      const changed=next.size!==coursePresenceStatuses.size||[...next.keys()].some(id=>!coursePresenceStatuses.has(id));
      coursePresenceStatuses=next;
      if(changed)render();
    }finally{roomPresenceLoading=false}
  }
  async function requestUpcomingPresence(date=todayLocalDate()){
    if(currentProfile?.role!=='chef_travaux')throw new Error('Action réservée au chef des travaux.');
    const requests=presenceRequestsForDate(date);
    if(!requests.length)return 0;
    const result=await supabaseClient.from('presence_confirmations').upsert(requests,{onConflict:'course_id,session_date',ignoreDuplicates:true}).select('id');
    if(result.error)throw new Error(`Envoi impossible : ${result.error.message||'Supabase a refusé les demandes.'}`);
    return result.data?.length||0;
  }
  function presenceRequestsForDate(date){
    const today=courses.filter(course=>course.course_date===date);
    const requests=today.filter(course=>course.id!=null).map(course=>({
      course_id:course.id,session_date:date,
      teacher_id:course.teacher_id||matchingPlanningTeacher(course.formateur,teachers)?.id
    })).filter(request=>request.teacher_id);
    presenceNeedsAssignment=today.length-requests.length;
    presenceSummary={total:today.length,eligible:requests.length,missing:presenceNeedsAssignment};
    return requests;
  }
  function presenceSummaryText(date){
    const undated=courses.filter(course=>!course.course_date).length;
    if(!presenceSummary.total)return 'Aucun cours daté du '+date+'.'+(undated?' '+undated+' ancien(s) cours sans date : utilisez « Dater les anciens cours » si nécessaire.':'');
    return presenceSummary.total+' cours le '+date+' · '+presenceSummary.eligible+' avec formateur associé.'+
      (presenceSummary.missing?' '+presenceSummary.missing+' cours sans formateur associé.':'');
  }
  async function refreshPresenceAlerts(){
    if(!currentProfile)return;
    if(currentProfile.role==='chef_travaux'){await requestUpcomingPresence().catch(error=>console.warn('Demandes de présence indisponibles',error));return}
    if(currentProfile.role==='direction')return;
    if(!currentProfile.teacher_id)return;
    const {data,error}=await supabaseClient.from('presence_confirmations').select('id,session_date,courses(cours,salle,debut)').eq('teacher_id',currentProfile.teacher_id).gte('session_date',todayLocalDate()).eq('status','pending');
    if(error){const message=error.message||'Erreur de lecture Supabase';if(message!==presenceReadError){presenceReadError=message;toast(`Demandes de présence non chargées : ${message}`)}return}
    presenceReadError='';
    const pending=data||[];$('#myPresence').textContent=`✓ Confirmer ma présence${pending.length?` (${pending.length})`:''}`;
    const fresh=pending.filter(item=>!announcedPresence.has(item.id));
    fresh.forEach(item=>announcedPresence.add(item.id));
    if(fresh.length)toast(`Nouvelle demande : confirmez votre présence pour ${fresh[0].courses?.cours||'votre cours'} en ${fresh[0].courses?.salle||'salle'}.`);
  }
  async function openPresence(manager,selectedDay=todayLocalDate()){
    manager=currentProfile?.role!=='formateur';const canManage=currentProfile?.role==='chef_travaux';
    const date=manager?selectedDay:todayLocalDate();openModal(`<div class="modal-head"><div><h3>${manager?'Suivi des présences':'Confirmer ma présence'}</h3><p class="modal-sub">${manager?'Suivi des réponses des formateurs par séance.':'Répondez à la demande pour chaque séance prévue aujourd’hui.'}</p></div><button class="close-modal" id="closeModal">×</button></div>${canManage?'<label>Journée du planning <input id="presenceDate" type="date"></label><button class=\"button button-primary\" id=\"sendPresenceRequests\" type=\"button\">Envoyer / actualiser les demandes de présence</button>':''}<div id=\"presenceSendStatus\"></div><div id=\"presenceList\">Chargement…</div>`);$('#closeModal').onclick=closeModal;
    if(canManage){
      const dateInput=$('#presenceDate');dateInput.value=date;
      dateInput.onchange=()=>{if(dateInput.value)void openPresence(true,dateInput.value)};
      presenceRequestsForDate(date);
      const status=$('#presenceSendStatus');
      status.innerHTML='<p class="modal-sub">'+escapeHtml(presenceSummaryText(date))+'</p>';
      $('#sendPresenceRequests').onclick=async()=>{
        const button=$('#sendPresenceRequests');button.disabled=true;button.textContent='Envoi…';
        try{
          const count=await requestUpcomingPresence(date);
          await openPresence(true,date);
          const updated=$('#presenceSendStatus');
          if(updated)updated.insertAdjacentHTML('beforeend','<p class="pill-ok">'+(count?count+' nouvelle(s) demande(s) créée(s).':'Aucune nouvelle demande nécessaire ou possible. Les demandes existantes figurent ci-dessous.')+'</p>');
        }catch(err){
          status.innerHTML='<div class="error-list">'+escapeHtml(err.message||'Envoi impossible.')+'</div>';
        }finally{if(document.body.contains(button)){button.disabled=false;button.textContent='Envoyer / actualiser les demandes de présence'}}
      };
    }
    let presenceQuery=supabaseClient.from('presence_confirmations').select('id,course_id,teacher_id,status,session_date,courses(jour,debut,fin,salle,cours,formateur,filiere)');
    presenceQuery=manager?presenceQuery.eq('session_date',date):presenceQuery.gte('session_date',date).eq('teacher_id',currentProfile.teacher_id);
    const {data,error}=await presenceQuery.order('session_date').order('id');
    if(error){$('#presenceList').innerHTML='<div class="error-list">Impossible de charger les confirmations : '+escapeHtml(error.message||'erreur Supabase')+'.</div>';return}
    const list=data||[],ids=[...new Set(list.map(item=>item.teacher_id))];let names=new Map();if(manager&&ids.length){const {data:rows}=await supabaseClient.from('teachers').select('id,full_name').in('id',ids);names=new Map((rows||[]).map(item=>[item.id,item.full_name]))}
    list.sort((a,b)=>String(a.session_date).localeCompare(String(b.session_date))||String(a.courses?.debut||'').localeCompare(String(b.courses?.debut||'')));
    const counts={pending:0,present:0,absent:0};for(const item of list)if(item.status in counts)counts[item.status]++;
    const labels={pending:'En attente',present:'Présence confirmée',absent:'Absent(e)'};
    const summary='<div class="presence-summary"><span class="presence-pending">'+counts.pending+' en attente</span><span class="presence-present">'+counts.present+' présent(s)</span><span class="presence-absent">'+counts.absent+' absent(s)</span></div>';
    const cards=list.map(item=>{
      const course=item.courses||{},name=names.get(item.teacher_id)||course.formateur||'Formateur',status=labels[item.status]||'Statut inconnu';
      return '<article class="presence-card"><div class="presence-card-head"><strong>'+escapeHtml(name)+'</strong><span class="presence-'+(['pending','present','absent'].includes(item.status)?item.status:'pending')+'">'+escapeHtml(status)+'</span></div>'+
        '<div class="presence-details">'+escapeHtml(item.session_date||'')+' · '+escapeHtml(course.debut||'')+'–'+escapeHtml(course.fin||'')+'<br>'+
        escapeHtml(course.cours||'Cours à préciser')+' · '+escapeHtml(course.filiere||'Classe à préciser')+'<br>Salle : '+escapeHtml(course.salle||'À préciser')+'</div>'+
        (item.status==='absent'?'<p class="presence-note">Salle libérée pour cette séance.</p>':'')+
        (!manager?'<div class="presence-actions"><button class="button button-primary" data-presence="present" data-id="'+item.id+'" '+(item.status==='present'?'disabled':'')+'>Je serai présent(e)</button><button class="button button-light" data-presence="absent" data-id="'+item.id+'" '+(item.status==='absent'?'disabled':'')+'>Absent(e)</button></div>':'')+'</article>';
    }).join('');
    $('#presenceList').innerHTML=list.length?summary+'<div class="presence-cards">'+cards+'</div>':'<p class="modal-sub">Aucune demande pour cette journée.</p>';
    if(!manager)$('#presenceList').querySelectorAll('[data-presence]').forEach(button=>button.onclick=async()=>{
      const id=button.dataset.id,status=button.dataset.presence;button.disabled=true;
      try{
        const {data,error}=await supabaseClient.from('presence_confirmations').update({status,answered_at:new Date().toISOString()}).eq('id',id).select('id,course_id,session_date,status');
        if(error)throw error;if(!data?.length)throw Error('Réponse non enregistrée.');
        const saved=data[0],key=coursePresenceKey(saved.course_id,saved.session_date);
        if(status==='absent')coursePresenceStatuses.set(key,'absent');else coursePresenceStatuses.delete(key);
        render();await openPresence(false);toast('Votre réponse a été transmise au chef des travaux.');
        void refreshRoomPresence().catch(error=>console.warn('État des salles non actualisé',error));
      }catch(error){button.disabled=false;toast(error.message||'Réponse non enregistrée. Réessayez.');}
    });
  }
  $('#manageResources').addEventListener('click',manageResources);
  $('#presenceRequests').addEventListener('click',()=>openPresence(true));
  $('#myPresence').addEventListener('click',()=>openPresence(false));
  $('.icon-button').addEventListener('click',()=>openPresence(currentProfile?.role==='chef_travaux'));

  function startOfCurrentWeek() {
    const date = new Date();
    date.setHours(0, 0, 0, 0);
    date.setDate(date.getDate() - ((date.getDay() + 6) % 7));
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  }

  async function cleanupExpiredPrintFiles() {
    if (currentProfile?.role !== 'chef_travaux') return;
    // Les dépôts de semaines précédentes sont archivés automatiquement, jamais supprimés.
    const {error}=await supabaseClient.from('print_submissions').update({archived_at:new Date().toISOString()})
      .is('archived_at',null).lt('week_start',startOfCurrentWeek());
    if(error)throw error;
  }

  async function renderPrintFiles(list, container, manager) {
    const userIds = [...new Set(list.map(file => file.user_id))];
    let names = new Map();
    if (manager && userIds.length) {
      const { data } = await supabaseClient.from('profiles').select('id,full_name').in('id', userIds);
      names = new Map((data || []).map(profile => [profile.id, profile.full_name]));
    }
    container.innerHTML = list.length ? `<div class="user-admin-list">${list.map(file => `<div class="user-admin-row"><span class="avatar">▣</span><span><strong>${escapeHtml(file.file_name)}</strong><small>${escapeHtml(file.subject||'Matière non précisée')} · ${({support_cours:'Support de cours',devoir:'Devoir',evaluation:'Évaluation',composition:'Composition',autre:'Autres'}[file.document_type]||'Type non précisé')} · ${manager ? `${escapeHtml(names.get(file.user_id) || 'Formateur')} · ` : ''}${new Date(file.uploaded_at).toLocaleString('fr-FR')} · ${file.copies||1} copie(s) · ${(file.size_bytes / 1024 / 1024).toFixed(1)} Mo</small></span>${manager ? `<button class="button button-primary" data-print-now="${file.id}">Imprimer (${file.copies||1})</button><button class="button button-light" data-print-complete="${file.id}" ${file.printed_at?'disabled':''}>${file.printed_at?'Imprimé ✓':'Marquer comme imprimé'}</button>` : (file.printed_at?'<small>Imprimé ✓ · À récupérer</small>':'')}<button class="button button-light" data-print-download="${file.id}">Télécharger</button><button class="button button-light" data-print-delete="${file.id}">Supprimer</button></div>`).join('')}</div>` : '<p class="modal-sub">Aucun fichier à imprimer déposé cette semaine.</p>';
    if (currentProfile?.role === 'direction') container.querySelectorAll('[data-print-delete]').forEach(button => button.remove());
    container.querySelectorAll('[data-print-complete]').forEach(button=>button.onclick=async()=>{
      if(currentProfile?.role!=='chef_travaux')return;
      const id=button.dataset.printComplete,file=list.find(item=>String(item.id)===String(id));
      const row=button.closest('.user-admin-row');
      let message=row.querySelector('[data-print-result]');
      if(!message){message=document.createElement('small');message.dataset.printResult='';row.append(message);}
      button.disabled=true;button.textContent='Enregistrement…';message.textContent='';
      try{
        const {data,error}=await supabaseClient.rpc('mark_print_submission_completed',{p_submission_id:id});
        if(error)throw error;
        const saved=Array.isArray(data)?data[0]:data;
        if(!saved?.printed_at||!saved?.archived_at)throw Error('La confirmation ou l’archivage automatique n’a pas été enregistré.');
        if(file){file.printed_at=saved.printed_at;file.archived_at=saved.archived_at;}
        toast('Document imprimé et classé automatiquement dans les archives.');
        manager ? openPrintInbox() : openMyPrintSpace();
      }catch(error){
        button.disabled=false;button.textContent='Marquer comme imprimé';
        message.textContent='Confirmation impossible : '+(error.message||'réessayez.');
      }
    });
    container.querySelectorAll('[data-print-now]').forEach(button => button.onclick = async () => {
      const file=list.find(item=>item.id===button.dataset.printNow),printWindow=window.open('about:blank','_blank');
      if(!printWindow)return toast('Autorisez les fenêtres surgissantes pour imprimer.');
      const {data,error}=await supabaseClient.storage.from('print-submissions').createSignedUrl(file.storage_path,90);
      if(error){printWindow.close();return toast('Document inaccessible pour impression.')}
      try{
        const response=await fetch(data.signedUrl);if(!response.ok)throw Error('download');
        const blob=await response.blob(),objectUrl=URL.createObjectURL(blob),lower=file.file_name.toLowerCase();
        let content;
        if(lower.endsWith('.docx')&&window.mammoth)content=(await mammoth.convertToHtml({arrayBuffer:await blob.arrayBuffer()})).value;
        else if(/\.(xlsx|xls)$/.test(lower)&&window.XLSX){
          const book=XLSX.read(await blob.arrayBuffer(),{type:'array'});
          content=book.SheetNames.map(sheet=>'<h2>'+escapeHtml(sheet)+'</h2>'+XLSX.utils.sheet_to_html(book.Sheets[sheet])).join('<hr>');
        }else if(/\.(pdf|png|jpe?g)$/.test(lower)){
          content='<iframe title="Document à imprimer" src="'+objectUrl+'" style="width:100vw;height:90vh;border:0"></iframe>';
        }else{
          printWindow.document.write('<!doctype html><html lang="fr"><meta charset="utf-8"><title>Impression CFPI</title><body><p>Ce format nécessite une application de lecture. Téléchargez le fichier, puis ouvrez-le pour l’imprimer.</p><a href="'+objectUrl+'" download="'+escapeHtml(file.file_name)+'">Télécharger le document</a></body></html>');
          printWindow.document.close();return;
        }
        printWindow.document.write('<!doctype html><html lang="fr"><meta charset="utf-8"><title>Impression CFPI</title><style>body{font:14px Arial;margin:20px}table{border-collapse:collapse}td,th{border:1px solid #888;padding:5px}</style><body><p>Copies demandées : '+(file.copies||1)+'. Vérifiez ce nombre dans la boîte de dialogue d’impression.</p>'+content+'<script>window.addEventListener("load",()=>setTimeout(()=>window.print(),800))</scr'+'ipt></body></html>');
        printWindow.document.close();printWindow.onafterprint=()=>URL.revokeObjectURL(objectUrl);
      }catch{printWindow.close();toast('Impression impossible. Téléchargez le document puis imprimez-le.')}
    });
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
    const makeQuery=withCompletion=>{
      let query=supabaseClient.from('print_submissions')
        .select('id,user_id,file_name,storage_path,size_bytes,copies,mime_type,uploaded_at,week_start,subject,document_type'+(withCompletion?',printed_at':''))
        .is('archived_at',null).eq('week_start',startOfCurrentWeek()).order('uploaded_at',{ascending:true});
      return manager?query:query.eq('user_id',currentProfile.id);
    };
    let {data,error}=await makeQuery(true),completionAvailable=true;
    if(error&&(error.code==='42703'||error.code==='PGRST204'||String(error.message).includes('printed_at'))){
      completionAvailable=false;
      ({data,error}=await makeQuery(false));
    }
    if (error) {
      container.innerHTML = '<div class="error-list">Impossible de charger le dépôt. Appliquez le script SQL uploads-and-print-drop.sql dans Supabase.</div>';
      return;
    }
    await renderPrintFiles(data || [], container, manager);
    if(!completionAvailable){
      container.querySelectorAll('[data-print-complete]').forEach(button=>button.remove());
      if(manager)container.insertAdjacentHTML('afterbegin','<p class="modal-sub">La confirmation d’impression nécessite la migration print-completion.sql.</p>');
    }
  }

  async function openMyPrintSpace() {
    await cleanupExpiredPrintFiles().catch(error => console.warn('Nettoyage dépôt différé', error));
    openModal(`<div class="modal-head"><div><h3>Mon dépôt d’impression</h3><p class="modal-sub">Déposez vos documents à imprimer. Ils sont privés et conservés pour la semaine en cours.</p></div><button class="close-modal" id="closeModal">×</button></div><label class="print-drop"><span>⇧</span><strong>Choisir un ou plusieurs fichiers</strong><small>PDF, Word, Excel ou images · 20 Mo maximum par fichier</small><input id="printFileInput" type="file" multiple accept=".pdf,.doc,.docx,.xls,.xlsx,.jpg,.jpeg,.png"></label><div class="form-grid" style="margin-top:12px"><div class="field"><label for="printSubject">Matière</label><input id="printSubject" required placeholder="Ex. Électricité"></div><div class="field"><label for="printDocumentType">Type de document</label><select id="printDocumentType" required><option value="support_cours">Support de cours</option><option value="devoir">Devoir</option><option value="evaluation">Évaluation</option><option value="composition">Composition</option><option value="autre">Autres</option></select></div></div><div id="printFileQueue"></div><button class="button button-primary" id="sendPrintFiles" type="button" hidden>Envoyer les fichiers sélectionnés</button><div id="printUploadStatus"></div><div class="modal-note">Les fichiers de la semaine précédente sont supprimés automatiquement lors de la première ouverture cette semaine.</div><h4>Mes fichiers de cette semaine</h4><div id="printFileList"><p class="modal-sub">Chargement…</p></div>`);
    $('#closeModal').onclick = closeModal;
    const list = $('#printFileList'), input = $('#printFileInput');
    loadPrintFiles(list, false);
    let selectedPrintFiles=[];
    input.onchange = () => {
      selectedPrintFiles=Array.from(input.files||[]);
      const queue=$('#printFileQueue');
      queue.innerHTML=selectedPrintFiles.map((file,index)=>`<div class="print-queue-row"><strong>${escapeHtml(file.name)}</strong><label>Nombre de copies<input type="number" min="1" max="500" value="1" data-print-copies="${index}"></label></div>`).join('');
      $('#sendPrintFiles').hidden=!selectedPrintFiles.length;
      $('#printUploadStatus').innerHTML='';
    };
    $('#sendPrintFiles').onclick=async()=>{
      const button=$('#sendPrintFiles'),status=$('#printUploadStatus'),queue=$('#printFileQueue');let sent=0,failed=0;button.disabled=true;button.textContent='Envoi en cours…';status.innerHTML='';
      for(let index=0;index<selectedPrintFiles.length;index++){
        const file=selectedPrintFiles[index],copies=Number(queue.querySelector(`[data-print-copies="${index}"]`).value),subject=$('#printSubject').value.trim(),documentType=$('#printDocumentType').value;
        if(!subject){failed++;status.insertAdjacentHTML('beforeend','<div class="error-list">Précisez la matière avant l’envoi.</div>');continue}
        if(!Number.isInteger(copies)||copies<1||copies>500){failed++;status.insertAdjacentHTML('beforeend',`<div class="error-list">Indiquez entre 1 et 500 copies pour ${escapeHtml(file.name)}.</div>`);continue}
        if(file.size>20*1024*1024){failed++;status.insertAdjacentHTML('beforeend',`<div class="error-list">${escapeHtml(file.name)} dépasse 20 Mo.</div>`);continue}
        const safeName=file.name.normalize('NFKD').replace(/[^a-zA-Z0-9._-]+/g,'_').slice(-100),path=`${currentProfile.id}/${startOfCurrentWeek()}/${crypto.randomUUID()}-${safeName}`;
        try {
          const {error:uploadError}=await supabaseClient.storage.from('print-submissions').upload(path,file,{contentType:file.type||'application/octet-stream',upsert:false});
          if(uploadError)throw uploadError;
          const {error:insertError}=await supabaseClient.from('print_submissions').insert({user_id:currentProfile.id,file_name:file.name,storage_path:path,mime_type:file.type||'application/octet-stream',size_bytes:file.size,week_start:startOfCurrentWeek(),copies,subject,document_type:documentType});
          if(insertError){await supabaseClient.storage.from('print-submissions').remove([path]);throw insertError}
          sent++;
        } catch(error) { failed++;console.warn('Échec du dépôt d’impression',file.name,error);status.insertAdjacentHTML('beforeend',`<div class="error-list">Échec pour ${escapeHtml(file.name)} : ${escapeHtml(error.message||'erreur réseau ou stockage')}.</div>`); }
      }
      input.value='';selectedPrintFiles=[];queue.innerHTML='';button.hidden=true;button.disabled=false;button.textContent='Envoyer les fichiers sélectionnés';
      if(sent)status.insertAdjacentHTML('afterbegin',`<p class="pill-ok">${sent} fichier(s) envoyé(s). Les dépôts sont classés du plus ancien au plus récent.${failed?` ${failed} échec(s) : sélectionnez à nouveau les fichiers concernés.`:''}</p>`);
      else if(failed)status.insertAdjacentHTML('afterbegin',`<div class="error-list">Aucun fichier n’a été envoyé. Corrigez les erreurs, puis sélectionnez à nouveau les fichiers.</div>`);
      await loadPrintFiles(list,false);
    };
  }

  async function openPrintInbox() {
    await cleanupExpiredPrintFiles().catch(error => console.warn('Nettoyage dépôt différé', error));
    openModal(`<div class="modal-head"><div><h3>Fichiers à imprimer</h3><p class="modal-sub">Documents déposés par les formateurs cette semaine.</p></div><button class="close-modal" id="closeModal">×</button></div><div id="printFileList"><p class="modal-sub">Chargement…</p></div>`);
    $('#closeModal').onclick = closeModal;
    await loadPrintFiles($('#printFileList'), true);
  }

  async function openScheduleUploads() {
    openModal(`<div class="modal-head"><div><h3>Imports de planning</h3><p class="modal-sub">${currentProfile?.role==='chef_travaux'?'Supprimer un import efface sa fiche et retire du planning les cours associés.':'Imports actuellement actifs dans le planning.'}</p></div><button class="close-modal" id="closeModal">×</button></div><div id="scheduleUploadList"><p class="modal-sub">Chargement…</p></div>`);
    $('#closeModal').onclick = closeModal;
    if(currentProfile?.role==='chef_travaux'){
      $('#scheduleUploadList').insertAdjacentHTML('beforebegin','<div class="modal-actions"><button class="button button-light" id="reviewImportHours">Vérifier les créneaux</button></div>');
      $('#reviewImportHours').onclick=openHoursReview;
    }
    const box = $('#scheduleUploadList');
    const { data, error } = await supabaseClient.from('schedule_uploads').select('id,file_name,course_count,status,created_at').eq('status','active').order('created_at', { ascending: false });
    if (error) { box.innerHTML = '<div class="error-list">Impossible de charger les fiches de planning : '+escapeHtml(error.message||'erreur Supabase')+'. Vérifiez la migration uploads-and-print-drop.sql et les droits chef_travaux.</div>'; return; }
    const show = rows => {
      box.innerHTML = rows.length ? `<div class="user-admin-list">${rows.map(file => `<div class="user-admin-row"><span><strong>${escapeHtml(file.file_name)}</strong><small>${file.course_count} cours · ${new Date(file.created_at).toLocaleString('fr-FR')}</small></span><button class="button button-light" data-revoke-upload="${file.id}">Supprimer</button></div>`).join('')}</div>` : '<p class="modal-sub">Aucun import actif.</p>';
      if (currentProfile?.role === 'direction') box.querySelectorAll('[data-revoke-upload]').forEach(button => button.remove());
      box.querySelectorAll('[data-revoke-upload]').forEach(button => button.onclick = async () => {
        const file=rows.find(item=>item.id===button.dataset.revokeUpload);
        if(!file||!window.confirm('Supprimer définitivement « '+file.file_name+' » et tous ses cours du planning ?'))return;
        button.disabled=true;button.textContent='Suppression…';
        let removed,errorMessage;const {data:rpcCount,error:rpcError}=await supabaseClient.rpc('revoke_schedule_upload',{p_upload_id:file.id});
        if(!rpcError)removed=rpcCount;else errorMessage='Suppression atomique indisponible : '+rpcError.message+'. Aucun cours n’a été supprimé.';
        if(errorMessage){button.disabled=false;button.textContent='Supprimer';box.insertAdjacentHTML('afterbegin','<div class="error-list">Suppression impossible : '+escapeHtml(errorMessage)+'.</div>');return}
        courses=courses.filter(course=>course.upload_id!==file.id);render();toast('Import supprimé · '+Number(removed||0)+' cours effacé(s) du planning');await openScheduleUploads();
      });
    };
    show(data || []);
  }

  function downloadTeacherWeek(name,rows,monday,Pdf){
    const doc=new Pdf({orientation:'portrait',unit:'mm',format:'a4'});
    const left=12,widths=[34,66,46,40],bottom=281;
    const logo=document.querySelector('.brand-logo');
    let logoData=null;
    if(logo?.complete&&logo.naturalWidth)try{
      const canvas=document.createElement('canvas');canvas.width=logo.naturalWidth;canvas.height=logo.naturalHeight;
      canvas.getContext('2d').drawImage(logo,0,0);logoData=canvas.toDataURL('image/png');
    }catch(error){console.warn('Logo CFPI non ajouté au PDF',error)}
    const header=()=>{
      let x=left;
      if(logoData)try{const w=Math.min(15,20*logo.naturalWidth/logo.naturalHeight);doc.addImage(logoData,'PNG',left,6,w,20);x+=w+4}catch(error){console.warn(error)}
      doc.setTextColor(29,41,39);doc.setFont('helvetica','bold');doc.setFontSize(14);
      doc.text('Emploi du temps du formateur',x,13);
      doc.setFont('helvetica','normal');doc.setFontSize(10);
      doc.text(name,x,20);doc.text('Semaine du '+fmtDate(monday)+' · '+weeklyTeachingHours+' h planifiées',x,26);
    };
    const unique=new Map();
    for(const c of rows){
      const item={...c,jour:canonicalDay(String(c.jour||''))||c.jour,
        debut:normalizeTime(c.debut)||c.debut,fin:normalizeTime(c.fin)||c.fin};
      const signature=JSON.stringify([item.jour,item.debut,item.fin,item.cours,item.filiere,item.salle]);
      if(!unique.has(signature))unique.set(signature,item);
    }
    const weeklyTeachingHours=[...unique.values()].reduce((total,c)=>total+planningTeachingMinutes(c.debut,c.fin),0)/60;
    const grouped=new Map(),unverified=[];
    for(const c of unique.values()){
      if(!weekdays.includes(c.jour)||!/^\d{2}:\d{2}$/.test(c.debut||'')||!/^\d{2}:\d{2}$/.test(c.fin||'')||toMin(c.fin)<=toMin(c.debut)){
        unverified.push(c);continue;
      }
      if(!grouped.has(c.jour))grouped.set(c.jour,[]);
      grouped.get(c.jour).push(c);
    }
    let y=34,currentDayLabel='';header();
    const nextPage=()=>{doc.addPage();header();y=34};
    const dayHeader=(label)=>{
      if(y+23>bottom)nextPage();
      doc.setFillColor(220,239,229);doc.rect(left,y,186,8,'F');
      doc.setFont('helvetica','bold');doc.setFontSize(10);doc.setTextColor(20,74,53);
      doc.text(label,left+2,y+5.5);y+=8;
      tableHeader();
    };
    const tableHeader=()=>{
      doc.setFillColor(239,244,241);doc.rect(left,y,186,7,'F');
      doc.setFont('helvetica','bold');doc.setFontSize(8);doc.setTextColor(37,48,43);
      let x=left;['Horaire','Cours','Classe','Salle'].forEach((label,i)=>{doc.text(label,x+2,y+4.8);x+=widths[i]});
      y+=7;doc.setFont('helvetica','normal');doc.setFontSize(9);
    };
    const drawCourse=(c,label)=>{
      doc.setFont('helvetica','normal');doc.setFontSize(9);
      const values=[label,c.cours||'À préciser',c.filiere||'À préciser',c.salle||'À préciser'];
      const lines=values.map((value,i)=>doc.splitTextToSize(String(value),widths[i]-4));
      const count=Math.max(...lines.map(part=>part.length));
      for(let offset=0;offset<count;offset+=35){
        const length=Math.min(35,count-offset),height=Math.max(9,length*4+3);
        if(y+height>bottom){nextPage();dayHeader(currentDayLabel+' (suite)')}
        doc.setFont('helvetica','normal');doc.setFontSize(9);doc.setTextColor(29,41,39);doc.setDrawColor(205,216,209);
        let x=left;
        lines.forEach((part,i)=>{
          doc.rect(x,y,widths[i],height);
          const section=part.slice(offset,offset+length);
          if(section.length)doc.text(section,x+2,y+4.5,{lineHeightFactor:1.2});
          x+=widths[i];
        });
        y+=height;
      }
    };
    weekdays.forEach((day,i)=>{
      const lessons=grouped.get(day);if(!lessons?.length)return;
      const date=new Date(monday);date.setDate(monday.getDate()+i);
      currentDayLabel=day+' '+date.toLocaleDateString('fr-FR',{day:'numeric',month:'long'});
      dayHeader(currentDayLabel);
      lessons.sort((a,b)=>toMin(a.debut)-toMin(b.debut)||toMin(a.fin)-toMin(b.fin));
      const clock=minutes=>String(Math.floor(minutes/60)).padStart(2,'0')+':'+String(minutes%60).padStart(2,'0');
      for(const c of lessons){
        const ranges=planningTeachingIntervals(c.debut,c.fin);
        drawCourse(c,ranges.length>1?ranges.map(([a,b])=>clock(a)+'–'+clock(b)).join(' / '):c.debut+'–'+c.fin);
      }
      y+=5;
    });
    if(unverified.length){
      currentDayLabel='Horaires à vérifier';dayHeader(currentDayLabel);
      for(const c of unverified)drawCourse(c,[c.jour,c.debut,c.fin].filter(Boolean).join(' '));
    }
    const safeName=name.normalize('NFKD').replace(/[^a-zA-Z0-9-]+/g,'-').replace(/^-|-$/g,'');
    doc.save('emploi-formateur-'+safeName+'-'+key(monday)+'.pdf');
  }

  function downloadWeeklyCourses(kind,name,selectedTeacherId=null){
    const monday=new Date(selectedDate);monday.setDate(monday.getDate()-((monday.getDay()+6)%7));
    const teacherId=kind==='teacher'?(currentProfile?.role==='formateur'?currentProfile.teacher_id:selectedTeacherId||teachers.find(t=>t.full_name===name)?.id):null;
    const teacherName=(teacherId!=null?teachers.find(t=>String(t.id)===String(teacherId))?.full_name:null)||name;
    const matchesTeacher=c=>{
      if(c.teacher_id!=null&&teacherId!=null)return String(c.teacher_id)===String(teacherId);
      if(c.teacher_id!=null)return false;
      const match=matchingPlanningTeacher(c.formateur,teachers);
      if(teacherId!=null&&match)return String(match.id)===String(teacherId);
      return !!planningTeacherKey(c.formateur)&&planningTeacherKey(c.formateur)===planningTeacherKey(teacherName)&&compatiblePlanningTeachers(c.formateur,teacherName);
    };
    const rows=planningCoursesForWeek(courses,monday).filter(c=>kind==='teacher'?matchesTeacher(c):
      planningClassKey(c.filiere)===planningClassKey(name))
      .map(c=>({...c,jour:canonicalDay(String(c.jour||''))||c.jour,
        debut:normalizeTime(c.debut)||c.debut,fin:normalizeTime(c.fin)||c.fin}));
    if(!rows.length){toast('Aucun cours planifié pour ce choix.');return}
    const Pdf=window.jspdf?.jsPDF;if(!Pdf){toast('Le module PDF ne s’est pas chargé. Rechargez la page.');return}
    if(kind==='teacher'){downloadTeacherWeek(teacherName,rows,monday,Pdf);return}
    const doc=new Pdf({orientation:'landscape',unit:'mm',format:'a4'});
    const normal=[['08:00','10:00'],['10:30','12:30'],['12:30','14:30'],['14:30','16:30']];
    const slots=normal.map(([start,end])=>({start,end}));
    const slotFor=c=>{
      let slot=slots.find(s=>s.start===c.debut&&s.end===c.fin);
      if(!slot){slot={start:c.debut,end:c.fin};slots.push(slot)}
      return slot;
    };
    const cells=new Map();
    for(const c of rows){
      if(!weekdays.includes(c.jour))continue;
      const slot=slotFor(c),id=slot.start+'|'+slot.end+'|'+c.jour;
      if(!cells.has(id))cells.set(id,[]);
      cells.get(id).push(c);
    }
    slots.sort((a,b)=>a.start.localeCompare(b.start)||a.end.localeCompare(b.end));
    const days=weekdays.slice(0,rows.some(c=>c.jour==='Dimanche')?7:6);
    const left=10,first=29,width=(277-first)/days.length,top=39,bottom=198;
    const logo=document.querySelector('.brand-logo');
    let logoData=null;
    if(logo?.complete&&logo.naturalWidth)try{
      const canvas=document.createElement('canvas');canvas.width=logo.naturalWidth;canvas.height=logo.naturalHeight;
      canvas.getContext('2d').drawImage(logo,0,0);logoData=canvas.toDataURL('image/png');
    }catch(error){console.warn('Logo CFPI non ajouté au PDF',error)}
    const header=()=>{
      let titleX=left;
      if(logoData)try{const w=Math.min(19,23*logo.naturalWidth/logo.naturalHeight);doc.addImage(logoData,'PNG',left,5,w,23);titleX+=w+4}catch(error){console.warn(error)}
      doc.setTextColor(29,41,39);doc.setFont('helvetica','bold');doc.setFontSize(15);
      doc.text('Emploi du temps hebdomadaire',titleX,13);
      doc.setFont('helvetica','normal');doc.setFontSize(10);
      doc.text((kind==='teacher'?'Formateur : ':'Classe : ')+name,titleX,20);
      doc.text('Semaine du '+fmtDate(monday),titleX,26);
      let x=left;doc.setFillColor(220,239,229);doc.setTextColor(20,74,53);doc.setFont('helvetica','bold');doc.setFontSize(9);
      // Dessiner le fond complet avant le texte, car jsPDF partage la couleur de remplissage.
      doc.rect(left,top,first+width*days.length,9,'F');
      doc.text('Horaire',x+2,top+6);x+=first;
      days.forEach((day,i)=>{
        const date=new Date(monday);date.setDate(monday.getDate()+i);
        doc.text(day.toUpperCase()+' '+date.toLocaleDateString('fr-FR',{day:'2-digit',month:'2-digit'}),x+2,top+6);x+=width;
      });
      doc.setFont('helvetica','normal');doc.setTextColor(37,48,43);
    };
    header();let y=top+9;
    for(const slot of slots){
      const columns=days.map(day=>{
        const list=cells.get(slot.start+'|'+slot.end+'|'+day)||[],lines=[];
        for(const c of list){
          const details=[c.cours,kind==='teacher'?c.filiere:c.formateur,c.salle,
            c.debut!==slot.start||c.fin!==slot.end?c.debut+'–'+c.fin:''].filter(Boolean);
          for(const detail of details)lines.push(...doc.splitTextToSize(String(detail),width-4));
          lines.push('');
        }
        if(lines.at(-1)==='')lines.pop();
        return lines;
      });
      const count=Math.max(1,...columns.map(lines=>lines.length));
      for(let offset=0;offset<count;offset+=23){
        const length=Math.min(23,count-offset),height=Math.max(13,length*3.5+5);
        if(y+height>bottom){doc.addPage();header();y=top+9}
        doc.setDrawColor(205,216,209);doc.setFontSize(8);doc.rect(left,y,first,height);
        doc.text([slot.start,slot.end],left+2,y+4,{lineHeightFactor:1.15});
        let x=left+first;
        columns.forEach(lines=>{
          doc.rect(x,y,width,height);
          const part=lines.slice(offset,offset+length);
          if(part.length)doc.text(part,x+2,y+4,{lineHeightFactor:1.22});
          x+=width;
        });
        y+=height;
      }
    }
    const safeName=name.normalize('NFKD').replace(/[^a-zA-Z0-9-]+/g,'-').replace(/^-|-$/g,'');
    doc.save('emploi-'+(kind==='teacher'?'formateur':'classe')+'-'+safeName+'-'+key(monday)+'.pdf');
  }

  function openWeeklyDownload(){
    if(currentProfile?.role==='formateur'){downloadWeeklyCourses('teacher',currentProfile.full_name);return}
    const teacherOptions=teachers.filter(t=>t.active).map(t=>'<option value="teacher-id:'+escapeHtml(t.id)+'">Formateur · '+escapeHtml(t.full_name)+(t.specialty?' — '+escapeHtml(t.specialty):'')+'</option>').join(''),classOptions=[...new Set([...classes.map(c=>c.name),...courses.map(c=>c.filiere)].filter(Boolean))].sort((a,b)=>a.localeCompare(b,'fr')).map(name=>'<option value="class:'+escapeHtml(name)+'">Classe · '+escapeHtml(name)+'</option>').join('');
    openModal('<div class="modal-head"><div><h3>Télécharger un planning hebdomadaire</h3><p class="modal-sub">Choisissez un formateur ou une classe. Le fichier PDF s’ouvre et s’imprime sur téléphone et ordinateur.</p></div><button class="close-modal" id="closeModal">×</button></div><label class="field"><span>Planning à télécharger</span><select id="weeklyDownloadChoice" class="field-select"><option value="">Choisir…</option>'+teacherOptions+classOptions+'</select></label><div class="modal-actions"><button class="button button-light" id="cancelWeeklyDownload">Annuler</button><button class="button button-primary" id="confirmWeeklyDownload">Télécharger le planning</button></div>');
    $('#closeModal').onclick=closeModal;$('#cancelWeeklyDownload').onclick=closeModal;$('#confirmWeeklyDownload').onclick=()=>{const [kind,...parts]=$('#weeklyDownloadChoice').value.split(':');const value=parts.join(':');if(!kind||!value)return toast('Choisissez un formateur ou une classe.');if(kind==='teacher-id'){const teacher=teachers.find(t=>String(t.id)===value);if(!teacher)return toast('Formateur introuvable.');downloadWeeklyCourses('teacher',teacher.full_name,teacher.id)}else downloadWeeklyCourses(kind,value);closeModal()}
  }
  $('#downloadWeek')?.addEventListener('click',openWeeklyDownload);
  function openPlatformReset() {
    if (currentProfile?.role !== 'chef_travaux') return;
    openModal('<div class="modal-head"><div><h3>Réinitialiser les données</h3><p class="modal-sub">Cette opération efface les cours, salles, classes et fichiers du dépôt d’impression. Les comptes et le répertoire des formateurs restent en place. Les anciens imports sont marqués comme révoqués.</p></div><button class="close-modal" id="closeModal">×</button></div><div class="error-list">Les données supprimées ne pourront pas être récupérées depuis la plateforme.</div><label class="field"><span>Saisissez RÉINITIALISER pour confirmer</span><input id="resetConfirmation" autocomplete="off"></label><div id="resetResult" aria-live="polite"></div><div class="modal-actions"><button class="button button-light" id="cancelReset">Annuler</button><button class="button button-primary" id="confirmReset" disabled>Réinitialiser les données</button></div>');
    $('#closeModal').onclick=closeModal;
    $('#cancelReset').onclick=closeModal;
    const confirmButton=$('#confirmReset'), input=$('#resetConfirmation'), result=$('#resetResult');
    input.oninput=()=>{confirmButton.disabled=input.value.trim()!=='RÉINITIALISER'};
    confirmButton.onclick=async()=>{
      if(currentProfile?.role!=='chef_travaux'||input.value.trim()!=='RÉINITIALISER')return;
      confirmButton.disabled=true;
      input.disabled=true;
      $('#cancelReset').disabled=true;
      $('#closeModal').disabled=true;
      let step='dépôt d’impression';
      const check=async operation=>{const response=await operation;if(response.error)throw response.error;return response.data};
      try {
        result.textContent='Réinitialisation en cours…';
        while(true){
          const files=await check(supabaseClient.from('print_submissions').select('id,storage_path').limit(100));
          if(!files?.length)break;
          await check(supabaseClient.storage.from('print-submissions').remove(files.map(file=>file.storage_path)));
          await check(supabaseClient.from('print_submissions').delete().in('id',files.map(file=>file.id)));
          const remaining=await check(supabaseClient.from('print_submissions').select('id').in('id',files.map(file=>file.id)).limit(1));
          if(remaining?.length)throw Error('Des fiches du dépôt restent présentes.');
        }
        for(const [label,table] of [['cours','courses'],['salles','rooms'],['classes','classes']]){
          step=label;
          await check(supabaseClient.from(table).delete().not('id','is',null));
          const remaining=await check(supabaseClient.from(table).select('id').limit(1));
          if(remaining?.length)throw Error('Des données restent présentes.');
        }
        step='imports';
        await check(supabaseClient.from('schedule_uploads').update({status:'revoked'}).eq('status','active'));
        const active=await check(supabaseClient.from('schedule_uploads').select('id').eq('status','active').limit(1));
        if(active?.length)throw Error('Des imports restent actifs.');
        courses=[];rooms=[];classes=[];
        closeModal();render();toast('Données réinitialisées. Les comptes sont conservés.');
      }catch(error){
        result.innerHTML='<div class="error-list">Réinitialisation incomplète à l’étape '+escapeHtml(step)+' · '+escapeHtml(error.message||'Erreur inconnue')+'. Certaines données ont pu être supprimées.</div>';
        input.disabled=false;$('#cancelReset').disabled=false;$('#closeModal').disabled=false;
        confirmButton.disabled=input.value.trim()!=='RÉINITIALISER';
      }
    };
  }

  // Archives pédagogiques : seules les opérations du chef des travaux sont autorisées.
  async function openTeachingArchives(){
    if(currentProfile?.role!=='chef_travaux')return;
    openModal(`<div class="modal-head"><div><h3>Archives pédagogiques</h3><p class="modal-sub">Conservez les fiches, les emplois du temps et les ressources pédagogiques sans les supprimer.</p></div><button class="close-modal" id="closeModal">×</button></div>
      <div class="archive-tabs"><button class="button button-primary" data-archive-tab="prints">Fiches d’impression</button><button class="button button-light" data-archive-tab="schedules">Emplois passés</button><button class="button button-light" data-archive-tab="materials">Archives matière</button></div><div id="archiveContent"><p class="modal-sub">Chargement…</p></div>`);
    $('#closeModal').onclick=closeModal;
    document.querySelectorAll('[data-archive-tab]').forEach(button=>button.onclick=()=>{document.querySelectorAll('[data-archive-tab]').forEach(b=>b.className='button button-light');button.className='button button-primary';loadArchiveSection(button.dataset.archiveTab)});
    await loadArchiveSection('prints');
  }
  async function loadArchiveSection(section){
    const box=$('#archiveContent');if(!box)return;box.innerHTML='<p class="modal-sub">Chargement…</p>';
    try{
      if(section==='prints'){
        const {data,error}=await supabaseClient.from('print_submissions').select('id,user_id,file_name,storage_path,size_bytes,copies,uploaded_at,printed_at,archived_at,subject,document_type').order('uploaded_at',{ascending:false}).limit(500);
        if(error)throw error;
        const ids=[...new Set((data||[]).map(x=>x.user_id))];let names=new Map();
        if(ids.length){const r=await supabaseClient.from('profiles').select('id,full_name').in('id',ids);if(r.error)throw r.error;names=new Map((r.data||[]).map(x=>[x.id,x.full_name]));}
        const labels={support_cours:'Support de cours',devoir:'Devoir',evaluation:'Évaluation',composition:'Composition',autre:'Autres'};
        box.innerHTML='<div class="form-grid archive-search-tools"><div class="field"><label for="printArchiveSearch">Rechercher une fiche</label><input id="printArchiveSearch" type="search" placeholder="Nom du fichier, formateur, matière…"></div><div class="field"><label for="printArchiveType">Type de document</label><select id="printArchiveType"><option value="">Tous les types</option><option value="support_cours">Support de cours</option><option value="devoir">Devoir</option><option value="evaluation">Évaluation</option><option value="composition">Composition</option><option value="autre">Autres</option></select></div><div class="field"><label for="printArchiveStatus">État</label><select id="printArchiveStatus"><option value="">Tous</option><option value="archived">Archivées</option><option value="pending">En attente d’archivage</option></select></div></div><div id="printArchiveResults" aria-live="polite"></div>';
        const results=$('#printArchiveResults'),search=$('#printArchiveSearch'),typeFilter=$('#printArchiveType'),statusFilter=$('#printArchiveStatus');
        const render=()=>{
          const term=search.value.trim().toLocaleLowerCase('fr');
          const filtered=(data||[]).filter(f=>{
            const haystack=[f.file_name,f.subject,names.get(f.user_id),labels[f.document_type]||f.document_type].join(' ').toLocaleLowerCase('fr');
            return (!term||haystack.includes(term))&&(!typeFilter.value||f.document_type===typeFilter.value)&&(!statusFilter.value||(statusFilter.value==='archived'?!!f.archived_at:!f.archived_at));
          });
          const groups=new Map();
          filtered.forEach(f=>{const key=(f.archived_at||f.uploaded_at||'').slice(0,10)||'Sans date';if(!groups.has(key))groups.set(key,[]);groups.get(key).push(f)});
          results.innerHTML=filtered.length?[...groups.entries()].map(([date,files])=>'<section class="archive-date-group"><h4>'+escapeHtml(date==='Sans date'?date:new Date(date+'T12:00:00').toLocaleDateString('fr-FR',{weekday:'long',day:'numeric',month:'long',year:'numeric'}))+' <small>('+files.length+')</small></h4><div class="user-admin-list">'+files.map(f=>'<div class="user-admin-row"><span><strong>'+escapeHtml(f.file_name)+'</strong><small><span class="archive-type-tag">'+escapeHtml(labels[f.document_type]||'Autres')+'</span> · '+escapeHtml(names.get(f.user_id)||'Formateur')+' · '+escapeHtml(f.subject||'Matière non précisée')+' · Déposé '+new Date(f.uploaded_at).toLocaleDateString('fr-FR')+(f.printed_at?' · Imprimé':'')+(f.archived_at?' · Archivé '+new Date(f.archived_at).toLocaleDateString('fr-FR'):' · En attente d’archivage')+'</small></span><button class="button button-light" data-archive-download="'+f.id+'">Consulter / télécharger</button>'+(f.archived_at?'<button class="button button-light" data-archive-restore-print="'+f.id+'">Restaurer</button>':'<button class="button button-primary" data-archive-print="'+f.id+'">Archiver</button>')+'</div>').join('')+'</div></section>').join(''):'<p class="modal-sub">Aucune fiche ne correspond à votre recherche.</p>';
          results.querySelectorAll('[data-archive-download]').forEach(b=>b.onclick=async()=>{const f=data.find(x=>x.id===b.dataset.archiveDownload);const r=await supabaseClient.storage.from('print-submissions').createSignedUrl(f.storage_path,90);if(r.error)return toast('Document inaccessible');window.open(r.data.signedUrl,'_blank','noopener')});
          results.querySelectorAll('[data-archive-print]').forEach(b=>b.onclick=async()=>{const {error}=await supabaseClient.from('print_submissions').update({archived_at:new Date().toISOString()}).eq('id',b.dataset.archivePrint);if(error)return toast('Archivage impossible : '+error.message);const f=data.find(x=>x.id===b.dataset.archivePrint);if(f)f.archived_at=new Date().toISOString();toast('Fiche d’impression archivée');render()});
          results.querySelectorAll('[data-archive-restore-print]').forEach(b=>b.onclick=async()=>{const {error}=await supabaseClient.from('print_submissions').update({archived_at:null}).eq('id',b.dataset.archiveRestorePrint);if(error)return toast('Restauration impossible : '+error.message);const f=data.find(x=>x.id===b.dataset.archiveRestorePrint);if(f)f.archived_at=null;toast('Fiche restaurée');render()});
        };
        search.oninput=render;typeFilter.onchange=render;statusFilter.onchange=render;render();
      }else if(section==='schedules'){
        const today=new Date().toLocaleDateString('en-CA',{timeZone:'Africa/Dakar'});
        const {data:targets,error:readError}=await supabaseClient.from('courses').select('id,upload_id').lt('course_date',today).eq('active',true);
        if(readError)throw readError;
        const ids=(targets||[]).map(x=>x.id),uploadIds=[...new Set((targets||[]).map(x=>x.upload_id).filter(Boolean))];
        if(ids.length){
          const {error}=await supabaseClient.from('courses').update({active:false}).in('id',ids);
          if(error)throw error;
          for(const uploadId of uploadIds){
            const remaining=await supabaseClient.from('courses').select('id').eq('upload_id',uploadId).eq('active',true).limit(1);
            if(remaining.error)throw remaining.error;
            if(!(remaining.data||[]).length){const {error:uploadError}=await supabaseClient.from('schedule_uploads').update({status:'archived'}).eq('id',uploadId);if(uploadError)throw uploadError;}
          }
          await window.refreshPlanningForConflicts();
        }
        const {data:past,error:pastError}=await supabaseClient.from('courses').select('*').eq('active',false).not('course_date','is',null).order('course_date',{ascending:false}).limit(500);
        if(pastError)throw pastError;
        const grouped=new Map();
        (past||[]).forEach(course=>{const date=course.course_date||'Sans date';if(!grouped.has(date))grouped.set(date,[]);grouped.get(date).push(course)});
        const dateLabel=date=>date==='Sans date'?date:new Date(date+'T12:00:00').toLocaleDateString('fr-FR',{weekday:'long',day:'numeric',month:'long',year:'numeric'});
        box.innerHTML='<div class="modal-note archive-intro"><strong>Archives des cours</strong><p>Les cours dont la date est passée sont archivés automatiquement. Ils restent consultables et ne sont jamais supprimés.</p><div class="archive-summary"><strong>'+((past||[]).length)+' cours archivés</strong><span>'+grouped.size+' dates</span></div></div><div class="archive-date-groups">'+(grouped.size?[...grouped.entries()].map(([date,courses],index)=>'<section class="archive-date-group"><h4>'+escapeHtml(dateLabel(date))+' <small>'+courses.length+' cours</small></h4><div class="user-admin-list">'+courses.map((c,i)=>'<details class="archive-course-detail"><summary><span><strong>'+escapeHtml(c.cours||c.module||'Cours sans intitulé')+'</strong><small>'+escapeHtml(c.filiere||c.classe||'Classe non précisée')+' · '+escapeHtml(c.debut||'')+(c.fin?' – '+escapeHtml(c.fin):'')+' · '+escapeHtml(c.salle||'Salle non précisée')+'</small></span><span class="archive-open-label">Consulter</span></summary><div class="archive-course-body"><dl><dt>Formateur</dt><dd>'+escapeHtml(c.formateur||'Non renseigné')+'</dd><dt>Matière / Module</dt><dd>'+escapeHtml(c.module||c.cours||'Non renseigné')+'</dd><dt>Classe / Filière</dt><dd>'+escapeHtml(c.filiere||c.classe||'Non renseignée')+'</dd><dt>Salle</dt><dd>'+escapeHtml(c.salle||'Non renseignée')+'</dd><dt>Horaire</dt><dd>'+escapeHtml(c.debut||'')+(c.fin?' – '+escapeHtml(c.fin):'')+'</dd><dt>Date</dt><dd>'+escapeHtml(c.course_date||'')+'</dd></dl></div></details>').join('')+'</div></section>').join(''):'<p class="modal-sub">Aucun cours archivé pour le moment.</p>')+'</div>';
      }else{
        box.innerHTML='<div class="modal-note"><strong>Classer les ressources par matière</strong><p>Ajoutez des supports de cours, des évaluations ou des compositions. Chaque document sera classé par matière, classe et année de formation.</p></div><form id="archiveMaterialForm" class="form-grid"><div class="field"><label>Type de document</label><select name="category" required><option value="support_cours">Support de cours</option><option value="devoir">Devoir</option><option value="evaluation">Évaluation</option><option value="composition">Composition</option><option value="autre">Autres</option></select></div><div class="field"><label>Matière</label><input name="subject" required placeholder="Ex. Électricité"></div><div class="field"><label>Classe / Filière</label><input name="class_name" placeholder="Ex. BEP2 Électricité"></div><div class="field"><label>Année de formation</label><input name="school_year" placeholder="2026-2027"></div><div class="field full"><label>Intitulé du document</label><input name="title" required placeholder="Chapitre, devoir, composition…"></div><div class="field full"><label>Fichier (PDF, Word, Excel ou image · 20 Mo max.)</label><input name="file" type="file" required accept=".pdf,.doc,.docx,.xls,.xlsx,.jpg,.jpeg,.png"></div><div class="field full"><button class="button button-primary" type="submit">Enregistrer dans les archives</button><span id="archiveMaterialStatus"></span></div></form><h4>Documents classés</h4><div id="archiveMaterialsList"><p class="modal-sub">Chargement…</p></div>';
        const {data,error}=await supabaseClient.from('teaching_material_archives').select('*').order('created_at',{ascending:false}).limit(250);if(error)throw error;
        const list=$('#archiveMaterialsList');list.innerHTML=(data||[]).length?'<div class="user-admin-list">'+data.map(f=>'<div class="user-admin-row"><span><strong>'+escapeHtml(f.title)+'</strong><small>'+({support_cours:'Support de cours',devoir:'Devoir',evaluation:'Évaluation',composition:'Composition',autre:'Autres'}[f.category]||f.category)+' · '+escapeHtml(f.subject)+' · '+escapeHtml(f.class_name||'Toutes classes')+' · '+escapeHtml(f.school_year||'Année non précisée')+'</small></span><button class="button button-light" data-material-download="'+f.id+'">Télécharger</button></div>').join('')+'</div>':'<p class="modal-sub">Aucun document classé pour le moment.</p>';
        list.querySelectorAll('[data-material-download]').forEach(b=>b.onclick=async()=>{const f=data.find(x=>String(x.id)===b.dataset.materialDownload);const r=await supabaseClient.storage.from('cfpi-archives').createSignedUrl(f.storage_path,90);if(r.error)return toast('Document inaccessible');window.open(r.data.signedUrl,'_blank','noopener')});
        $('#archiveMaterialForm').onsubmit=async event=>{event.preventDefault();const form=event.currentTarget,values=new FormData(form),file=values.get('file'),button=form.querySelector('button[type=submit]'),status=$('#archiveMaterialStatus');if(!file||file.size>20*1024*1024){status.textContent='Fichier obligatoire, 20 Mo maximum.';return}button.disabled=true;button.textContent='Enregistrement…';try{const safe=file.name.normalize('NFKD').replace(/[^a-zA-Z0-9._-]+/g,'_').slice(-100),path=currentProfile.id+'/'+crypto.randomUUID()+'-'+safe;const up=await supabaseClient.storage.from('cfpi-archives').upload(path,file,{contentType:file.type||'application/octet-stream',upsert:false});if(up.error)throw up.error;const saved=await supabaseClient.from('teaching_material_archives').insert({created_by:currentProfile.id,category:values.get('category'),subject:String(values.get('subject')).trim(),class_name:String(values.get('class_name')).trim(),school_year:String(values.get('school_year')).trim(),title:String(values.get('title')).trim(),file_name:file.name,storage_path:path,mime_type:file.type||'application/octet-stream',size_bytes:file.size});if(saved.error){await supabaseClient.storage.from('cfpi-archives').remove([path]);throw saved.error}toast('Document classé dans les archives matière');loadArchiveSection('materials')}catch(error){status.textContent='Enregistrement impossible : '+error.message}finally{button.disabled=false;button.textContent='Enregistrer dans les archives'}};
      }
    }catch(error){box.innerHTML='<div class="error-list">Impossible de charger les archives : '+escapeHtml(error.message||'Erreur inconnue')+'. Vérifiez que la migration des archives est appliquée.</div>'}
  }
  
  $('#resetPlatform')?.addEventListener('click',openPlatformReset);
  $('#manageScheduleUploads')?.addEventListener('click', openScheduleUploads);
  $('#printInbox')?.addEventListener('click', openPrintInbox);
  $('#teachingArchives')?.addEventListener('click', openTeachingArchives);
  $('#myPrintSpace')?.addEventListener('click', openMyPrintSpace);
  $('#manageUsers')?.addEventListener('click', manageUsers);

  async function loadAllPlanningCourses(includeReviews=true,includeDates=true) {
    const data=[];
    window.conflictReviewsAvailable=includeReviews;
    window.courseDatesAvailable=includeDates;
    for(let offset=0;;offset+=500){
      const page=await supabaseClient.from('courses')
        .select('id,jour,debut,fin,salle,cours,formateur,filiere,type,upload_id,teacher_id,active'+(includeDates?',course_date':'')+(includeReviews?',conflict_reviews':''))
        .order('id').range(offset,offset+499);
      if(page.error&&['42703','PGRST204'].includes(page.error.code)){
        if(includeDates&&String(page.error.message).includes('course_date'))return loadAllPlanningCourses(includeReviews,false);
        if(includeReviews&&String(page.error.message).includes('conflict_reviews'))return loadAllPlanningCourses(false,includeDates);
      }
      if(page.error)return {data:null,error:page.error};
      data.push(...(page.data||[]).map(course=>{
        if(!/^\d{4}-\d{2}-\d{2}$/.test(course.course_date||''))return course;
        const actual=new Intl.DateTimeFormat('fr-FR',{weekday:'long'}).format(new Date(course.course_date+'T12:00:00'));
        return {...course,jour:actual.charAt(0).toLocaleUpperCase('fr')+actual.slice(1)};
      }));
      if(!page.data||page.data.length<500)return {data,error:null};
    }
  }
  window.refreshPlanningForConflicts=async()=>{
    const result=await loadAllPlanningCourses();
    if(result.error)throw result.error;
    courses=(result.data||[]).map(course=>planningCourseDisplay(course,teachers));
  };
  window.savePlanningConflictDecision=async(ownerId,otherId,decision)=>{
    if(!window.conflictReviewsAvailable)throw Error('La migration conflict-reviews.sql doit être appliquée dans Supabase.');
    const {data:row,error:readError}=await supabaseClient.from('courses').select('conflict_reviews').eq('id',ownerId).single();
    if(readError)throw readError;
    const reviews={...(row.conflict_reviews||{})};
    if(decision==='pending')delete reviews[String(otherId)];else reviews[String(otherId)]=decision;
    const {data,error}=await supabaseClient.from('courses').update({conflict_reviews:reviews}).eq('id',ownerId).select('id,conflict_reviews').single();
    if(error)throw error;
    const local=courses.find(course=>String(course.id)===String(data.id));
    if(local)local.conflict_reviews=data.conflict_reviews;
  };

  window.applyPlanningConflictMove=async(courseId,slot,otherId)=>{
    if(currentProfile?.role!=='chef_travaux')throw Error('Action réservée au chef des travaux.');
    if(!courseId||!slot||!/^\d{4}-\d{2}-\d{2}$/.test(slot.course_date||'')||!slot.debut||!slot.fin||!slot.salle)throw Error('Proposition incomplète.');
    const date=new Date(slot.course_date+'T12:00:00'),weekday=date.getDay();
    if(weekday===0)throw Error('Aucun cours ne peut être programmé le dimanche.');
    const start=Number(slot.debut.slice(0,2))*60+Number(slot.debut.slice(3,5)),end=Number(slot.fin.slice(0,2))*60+Number(slot.fin.slice(3,5));
    if(!Number.isFinite(start)||!Number.isFinite(end)||start<480||end<=start||end>(weekday===5||weekday===6?750:1080))throw Error(weekday===5||weekday===6?'Le vendredi et le samedi, les cours doivent se terminer au plus tard à 12 h 30.':'Créneau invalide : les cours doivent se terminer au plus tard à 18 h.');
    const {data:course,error:readError}=await supabaseClient.from('courses').select('id,cours,formateur,filiere,course_date,debut,fin,salle,jour,teacher_id,active').eq('id',courseId).single();
    if(readError)throw readError;
    const isEps=/\beps\b/i.test(String(course.cours||'').normalize('NFD').replace(/[\u0300-\u036f]/g,''));
    if(isEps&&roomKey(slot.salle)!=='terrain')throw Error('Un cours d’EPS doit obligatoirement se dérouler sur le terrain.');
    if(!isEps&&roomKey(slot.salle)==='terrain')throw Error('Le terrain est réservé exclusivement aux cours d’EPS.');
    const {data:all,error:allError}=await supabaseClient.from('courses').select('id,cours,formateur,filiere,course_date,debut,fin,salle,teacher_id,active').eq('active',true).neq('id',courseId);
    if(allError)throw allError;
    const teacherKey=value=>String(value||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLocaleLowerCase('fr').replace(/^(?:madame|monsieur|mme|mlle|melle|mr|m)\.?\s*/,'').replace(/[.\s]+/g,' ').trim();
    const classKey=value=>String(value||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLocaleLowerCase('fr').replace(/[^\p{L}\p{N}]+/gu,' ').trim();
    const teacher=teacherKey(course.formateur),group=classKey(course.filiere);
    const blocked=(all||[]).find(other=>{
      if(other.course_date!==slot.course_date)return false;
      const os=Number(String(other.debut||'').slice(0,2))*60+Number(String(other.debut||'').slice(3,5)),oe=Number(String(other.fin||'').slice(0,2))*60+Number(String(other.fin||'').slice(3,5));
      if(!(start<oe&&os<end))return false;
      const sameTeacher=teacher&&teacher===teacherKey(other.formateur),sameClass=group&&group===classKey(other.filiere),sameRoom=roomKey(other.salle)===roomKey(slot.salle);
      const mutualized=sameTeacher&&classKey(course.cours)===classKey(other.cours)&&String(course.debut)===String(other.debut)&&String(course.fin)===String(other.fin);
      return sameRoom||sameClass||sameTeacher&&!mutualized;
    });
    if(blocked)throw Error('Créneau refusé : le formateur, la classe ou la salle est déjà occupé(e) par « '+(blocked.cours||'une autre activité')+' » le '+slot.course_date+'.');
    const actualDay=new Intl.DateTimeFormat('fr-FR',{weekday:'long'}).format(date);
    const jour=actualDay.charAt(0).toLocaleUpperCase('fr')+actualDay.slice(1);
    const {error:updateError}=await supabaseClient.from('courses').update({course_date:slot.course_date,jour,debut:slot.debut,fin:slot.fin,salle:slot.salle}).eq('id',courseId);
    if(updateError)throw updateError;
    if(otherId!=null)await window.savePlanningConflictDecision(courseId,otherId,'moved');
    const local=courses.find(item=>String(item.id)===String(courseId));
    if(local)Object.assign(local,{course_date:slot.course_date,jour,debut:slot.debut,fin:slot.fin,salle:slot.salle});
    toast('Séance reportée au '+jour+' '+slot.course_date+' · '+slot.debut+'–'+slot.fin+'.');
  };


  // Propositions de déplacement de salle : aucune modification du planning
  // avant validation explicite du chef des travaux.
  const roomMoveButton=document.createElement('button');
  roomMoveButton.id='roomMoveProposalsButton';
  roomMoveButton.className='button button-light';
  roomMoveButton.textContent='⇄ Propositions de salles';
  roomMoveButton.hidden=true;
  $('.heading-actions').append(roomMoveButton);
  roomMoveButton.addEventListener('click',openRoomMoveProposals);

  function roomMoveOverlaps(a,b){
    const mins=v=>Number(String(v||'').slice(0,2))*60+Number(String(v||'').slice(3,5));
    return a.course_date===b.course_date&&mins(a.debut)<mins(b.fin)&&mins(b.debut)<mins(a.fin);
  }
  async function openRoomMoveProposals(){
    if(!['chef_travaux','direction'].includes(currentProfile?.role))return;
    const manager=currentProfile.role==='chef_travaux';
    const {data:proposals,error}=await supabaseClient.from('planning_room_move_proposals')
      .select('id,course_id,target_room,note,status,created_at,proposed_by,reviewed_at')
      .order('created_at',{ascending:false}).limit(200);
    if(error){toast('Propositions indisponibles : '+error.message+' · Appliquez la migration planning_room_move_proposals.');return;}
    const overlay=document.createElement('div');overlay.className='modal-backdrop open';overlay.id='roomMoveBackdrop';
    const active=courses.filter(x=>x.active!==false&&x.course_date);
    const courseLabel=x=>[x.course_date,x.debut+'–'+x.fin,x.cours,x.filiere,x.formateur,'Salle actuelle : '+x.salle].filter(Boolean).join(' · ');
    const roomNames=[...new Set(rooms.map(x=>x.name).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'fr'));
    overlay.innerHTML='<section class="modal" style="max-width:900px;width:min(94vw,900px);max-height:88vh;overflow:auto"><div class="modal-head"><div><h3>Propositions de déplacement</h3><p class="modal-sub">Les salles proposées ne sont jamais attribuées automatiquement. Le chef des travaux valide chaque déplacement.</p></div><button class="close-modal" type="button" data-close>×</button></div>'+
      (manager?'<form id="roomMoveForm" class="form-grid"><div class="field full"><label>Cours à déplacer</label><select name="course_id" required><option value="">Choisir un cours actif…</option>'+active.map(x=>'<option value="'+x.id+'">'+escapeHtml(courseLabel(x))+'</option>').join('')+'</select></div><div class="field"><label>Salle proposée</label><select name="target_room" required><option value="">Choisir une salle…</option>'+roomNames.map(x=>'<option>'+escapeHtml(x)+'</option>').join('')+'</select></div><div class="field"><label>Motif / précision</label><input name="note" maxlength="300" placeholder="Ex. conflit de salle"></div><div class="field full"><p id="roomMoveAvailability" class="modal-sub">Sélectionnez un cours et une salle pour vérifier le créneau.</p><button class="button button-primary" type="submit">Enregistrer la proposition</button></div></form>':'')+
      '<div class="availability-list-head"><h4>Suivi des propositions</h4></div><div id="roomMoveRows"></div></section>';
    document.body.append(overlay);document.body.style.overflow='hidden';
    const close=()=>{overlay.remove();document.body.style.overflow=''};overlay.querySelector('[data-close]').onclick=close;overlay.onclick=e=>{if(e.target===overlay)close()};
    const form=overlay.querySelector('#roomMoveForm'),availability=overlay.querySelector('#roomMoveAvailability');
    const checkChoice=()=>{
      if(!form)return;const course=active.find(x=>String(x.id)===form.elements.course_id.value),room=form.elements.target_room.value;
      if(!course||!room){availability.textContent='Sélectionnez un cours et une salle.';return;}
      const collision=active.find(x=>String(x.id)!==String(course.id)&&roomKey(x.salle)===roomKey(room)&&roomMoveOverlaps(course,x));
      availability.textContent=collision?'Salle indisponible : '+courseLabel(collision):'Aucun cours n’occupe cette salle sur ce créneau. La disponibilité sera revérifiée à la validation.';
      availability.style.color=collision?'#b45309':'';
    };
    form?.elements.course_id.addEventListener('change',checkChoice);form?.elements.target_room.addEventListener('change',checkChoice);
    form?.addEventListener('submit',async e=>{
      e.preventDefault();const button=form.querySelector('[type=submit]');button.disabled=true;
      try{
        const course=active.find(x=>String(x.id)===form.elements.course_id.value),target=form.elements.target_room.value;
        if(!course||!target)throw Error('Choisissez un cours et une salle.');
        if(roomKey(course.salle)===roomKey(target))throw Error('Choisissez une salle différente de la salle actuelle.');
        const collision=active.find(x=>String(x.id)!==String(course.id)&&roomKey(x.salle)===roomKey(target)&&roomMoveOverlaps(course,x));
        if(collision)throw Error('Cette salle est déjà occupée par '+courseLabel(collision));
        const {error}=await supabaseClient.from('planning_room_move_proposals').insert({course_id:course.id,target_room:target,note:String(form.elements.note.value||'').trim(),proposed_by:currentProfile.id});
        if(error)throw error;toast('Proposition enregistrée. Le planning reste inchangé.');close();openRoomMoveProposals();
      }catch(err){toast('Proposition non enregistrée : '+err.message)}finally{button.disabled=false}
    });
    const rows=overlay.querySelector('#roomMoveRows');
    const statusLabel={pending:'En attente',approved:'Validée',rejected:'Refusée',stale:'Indisponible / périmée'};
    rows.innerHTML=proposals?.length?'<div class="availability-cards">'+proposals.map(p=>{
      const course=active.find(x=>String(x.id)===String(p.course_id));
      return '<article class="availability-card"><div><span class="availability-kind">'+escapeHtml(statusLabel[p.status]||p.status)+'</span><h4>'+(course?escapeHtml(course.cours+' · '+course.filiere):'Cours #'+p.course_id)+'</h4><p>'+escapeHtml(course?course.date||course.course_date+' · '+course.debut+'–'+course.fin+' · '+course.salle+' → '+p.target_room:'Cours indisponible')+'</p><p>'+escapeHtml(p.note||'')+'</p></div><div class="availability-card-actions">'+(manager&&p.status==='pending'?'<button class="button button-primary" data-approve="'+p.id+'">Valider la salle</button><button class="button button-light" data-reject="'+p.id+'">Refuser</button>':'')+'</div></article>';
    }).join('')+'</div>':'<p class="modal-sub">Aucune proposition enregistrée.</p>';
    rows.querySelectorAll('[data-approve]').forEach(b=>b.onclick=async()=>{
      b.disabled=true;try{const {data,error}=await supabaseClient.rpc('approve_planning_room_move',{p_proposal_id:b.dataset.approve});if(error)throw error;await window.refreshPlanningForConflicts();render();toast('Salle attribuée après validation. Les propositions concurrentes de cette salle sont retirées.');close();openRoomMoveProposals()}catch(err){toast('Validation refusée : '+err.message);b.disabled=false}
    });
    rows.querySelectorAll('[data-reject]').forEach(b=>b.onclick=async()=>{
      b.disabled=true;const {error}=await supabaseClient.from('planning_room_move_proposals').update({status:'rejected',reviewed_by:currentProfile.id,reviewed_at:new Date().toISOString()}).eq('id',b.dataset.reject).eq('status','pending');
      if(error){toast('Refus impossible : '+error.message);b.disabled=false;return}toast('Proposition refusée.');close();openRoomMoveProposals();
    });
  }

  async function loadSharedPlanning(session) {
    if (!session) { cloudLoading = false; return showLogin(); }
    if (loadSharedPromise) return loadSharedPromise;
    cloudLoading = true;
    loadSharedPromise = (async () => { try {
      const { data: profile, error: profileError } = await withTimeout(supabaseClient.from('profiles').select('id,full_name,role,teacher_id').eq('id', session.user.id).single(), 'Lecture du profil');
      if (profileError || !profile) {
        showLogin(`Connexion établie, mais le profil du compte est introuvable${profileError?.message ? ` : ${profileError.message}` : '.'}`, session);
        return;
      }
      const [courseResult, roomResult, teacherResult, classResult] = await withTimeout(Promise.all([
        loadAllPlanningCourses(),
        supabaseClient.from('rooms').select('id,name,type,capacity').order('name'),
        supabaseClient.from('teachers').select('id,full_name,specialty,user_id,active').order('full_name'),
        supabaseClient.from('classes').select('id,name,active')
      ]), 'Chargement du planning');
      const failed = [courseResult, roomResult, teacherResult, classResult].find(result => result.error);
      if (failed) return showLogin(`Connexion établie, mais le planning n’a pas pu être chargé : ${failed.error.message}`, session);
      currentProfile = profile;
      courses = courseResult.data || [];
      rooms = uniqueRooms(roomResult.data || []);
      courses = courses.map(course => ({ ...course, salle: roomName(course.salle) }));
      teachers = (teacherResult.data || []).filter(teacher=>!isPlanningSubjectLabel(teacher.full_name));
      courses = courses.map(course=>planningCourseDisplay(course,teachers));
      classes = uniquePlanningClasses(classResult.data || []);
      setRoleView();
      gate.style.display = 'none';
      shell.style.display = '';
      render();
      void refreshRoomPresence().catch(error=>console.warn('État des salles non actualisé',error));
      if(roomPresenceTimer)clearInterval(roomPresenceTimer);
      roomPresenceTimer=setInterval(()=>void refreshRoomPresence().catch(error=>console.warn('État des salles non actualisé',error)),15000);
      void withTimeout(cleanupExpiredPrintFiles(), 'Nettoyage du dépôt', 10000).catch(error => console.warn('Nettoyage hebdomadaire différé', error));
      if(presenceTimer)clearInterval(presenceTimer);
      if(printAlertTimer)clearInterval(printAlertTimer);
      void withTimeout(refreshPresenceAlerts(), 'Actualisation des présences', 10000).catch(error => console.warn(error));
      presenceTimer=setInterval(()=>withTimeout(refreshPresenceAlerts(), 'Actualisation des présences', 10000).catch(error => console.warn(error)),60000);
      if(currentProfile.role==='formateur'){
        void refreshPrintCompletionAlerts().catch(error=>console.warn('Suivi des impressions indisponible',error));
        printAlertTimer=setInterval(()=>void refreshPrintCompletionAlerts().catch(error=>console.warn('Suivi des impressions indisponible',error)),15000);
      }
    } catch (error) {
      const location = error.stack?.split('\n').slice(1, 3).join(' ').trim();
      showLogin(`Connexion établie, mais le chargement du compte a échoué : ${error.message || 'erreur réseau inconnue.'}${location ? ` (${location})` : ''}`, session);
    } finally {
      cloudLoading = false;
      loadSharedPromise = null;
    } })();
    return loadSharedPromise;
  }

  supabaseClient.auth.onAuthStateChange((_event, session) => {
    queueMicrotask(() => loadSharedPlanning(session));
  });

  async function persistSharedCourses(items, { replace = false } = {}) {
    if(!window.courseDatesAvailable)throw Error('Appliquez la migration supabase/course-dates.sql avant d’enregistrer un planning daté.');
    items=items.map(item=>{
      const start=normalizeTime(item.debut),end=normalizeTime(item.fin);
      if(start==='10:00'&&end==='12:00')return {...item,debut:'10:30',fin:'12:30'};
      if(start==='14:30'&&end==='16:00')return {...item,debut:'14:30',fin:'16:30'};
      return item;
    });
    if(items.some(item=>!(/^\d{4}-\d{2}-\d{2}$/.test(item.course_date||''))))throw Error('Indiquez la date de chaque cours avant l’enregistrement.');
    if(items.some(item=>!String(item.formateur||'').trim()))throw Error('Import bloqué : chaque cours doit être associé à un formateur. Complétez toutes les cases Formateur dans l’aperçu.');
    items=resolvePlanningTeacherNames(items.map(item=>({...applyEpsPlanningDetails(item),filiere:canonicalPlanningClassName(item.filiere)})),teachers);
    const dayNameForDate=value=>{const d=new Date(value+'T12:00:00');return new Intl.DateTimeFormat('fr-FR',{weekday:'long'}).format(d).replace(/^./,c=>c.toLocaleUpperCase('fr'));};
    const planningKey=value=>String(value||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLocaleLowerCase('fr').replace(/[^\p{L}\p{N}]+/gu,' ').trim();
    const overlaps=(a,b)=>toMin(a.debut)<toMin(b.fin)&&toMin(b.debut)<toMin(a.fin);
    items=items.map(item=>({...item,jour:dayNameForDate(item.course_date)}));
    for(const item of items){
      const d=new Date(item.course_date+'T12:00:00'),weekday=d.getDay(),limit=(weekday===5||weekday===6)?750:1080;
      if(weekday===0)throw Error('Import refusé : aucun cours ne peut être programmé le dimanche ('+item.course_date+').');
      if(toMin(item.debut)<480||toMin(item.fin)<=toMin(item.debut)||toMin(item.fin)>limit)throw Error((weekday===5||weekday===6?'Vendredi et samedi : chaque cours doit se terminer au plus tard à 12 h 30.':'Les cours doivent être compris entre 08 h et 18 h.')+' Vérifiez '+item.cours+' du '+item.course_date+'.');
    }
    const occupiedAgainst=replace?[]:courses.filter(item=>item.active!==false);
    const checked=[];
    for(const item of items){
      const candidates=[...occupiedAgainst,...checked].filter(other=>other.active!==false&&other.course_date===item.course_date&&overlaps(item,other));
      const conflict=candidates.find(other=>{
        const sameTeacher=planningKey(item.formateur)===planningKey(other.formateur)&&planningKey(item.formateur)!=='';
        const sameClass=planningKey(item.filiere)===planningKey(other.filiere)&&planningKey(item.filiere)!=='';
        const sameRoom=roomKey(item.salle)===roomKey(other.salle)&&roomKey(item.salle)!==roomKey('À préciser');
        const mutualized=sameTeacher&&planningKey(item.cours)===planningKey(other.cours)&&normalizeTime(item.debut)===normalizeTime(other.debut)&&normalizeTime(item.fin)===normalizeTime(other.fin);
        return sameRoom||sameClass||sameTeacher&&!mutualized;
      });
      if(conflict)throw Error('Import refusé : '+item.course_date+' '+item.debut+'–'+item.fin+' entre en conflit avec « '+(conflict.cours||'une autre activité')+' ». Vérifiez le formateur, la classe et la salle.');
      checked.push(item);
    }
    const knownRooms = [...rooms];
    items = items.map(item => {
      const salle = roomName(item.salle, knownRooms);
      if (roomKey(salle) !== roomKey('À préciser') && !knownRooms.some(room => roomKey(room.name) === roomKey(salle))) knownRooms.push({ name: salle });
      return { ...item, salle };
    });
    const deduplicated=planningDeduplicateCourses(items,replace?[]:courses);
    items=deduplicated.items;
    window.lastSkippedDuplicateCount=Number(planningImportDuplicateCount||0)+deduplicated.skipped;
    if(!items.length){window.lastPersistedCourseCount=0;return;}
    const knownTeachers=[...teachers];
    const teacherNames=[];
    for(const item of items){
      const name=String(item.formateur||'').trim(),key=planningTeacherKey(name);
      if(!shouldRegisterPlanningTeacher(name,knownTeachers))continue;
      knownTeachers.push({full_name:name,active:true});teacherNames.push(name);
    }
    const classNames=uniquePlanningClasses(items.filter(item=>item.filiere).map(item=>({name:item.filiere,active:true})))
      .map(item=>item.name).filter(name=>!classes.some(item=>planningClassKey(item.name)===planningClassKey(name)));
    // Planning imports may mention retired teachers; only insert unknown names.
    // Never set active=true on a conflict, or an archived teacher reappears.
    if(teacherNames.length){const {error}=await supabaseClient.from('teachers').upsert(teacherNames.map(full_name=>({full_name,active:true})),{onConflict:'full_name',ignoreDuplicates:true});if(error)throw error;const {data}=await supabaseClient.from('teachers').select('id,full_name,user_id,active').order('full_name');teachers=(data||[]).filter(teacher=>!isPlanningSubjectLabel(teacher.full_name))}
    const unassigned=items.filter(item=>!matchingPlanningTeacher(item.formateur,teachers)?.id);
    if(unassigned.length)throw Error(unassigned.length+' cours ont un formateur non associé au répertoire. Vérifiez les noms ou ajoutez les formateurs avant l’import.');
    if(classNames.length){const {error}=await supabaseClient.from('classes').upsert(classNames.map(name=>({name,active:true})),{onConflict:'name',ignoreDuplicates:true});if(error)throw error;const {data}=await supabaseClient.from('classes').select('id,name,active').order('name');classes=uniquePlanningClasses(data||[])}
    const newRooms = [...new Set(items.map(item => item.salle))]
      .filter(name => roomKey(name)!==roomKey('À préciser')&&!rooms.some(room => roomKey(room.name) === roomKey(name)))
      .map(name => ({ name, type: items.find(item => item.salle === name)?.type === 'Pratique' ? 'Atelier pratique' : 'Salle de cours', capacity: 'À préciser' }));
    if (newRooms.length) {
      const { error } = await supabaseClient.from('rooms').upsert(newRooms, { onConflict: 'name' });
      if (error) throw error;
    }
    const payload=items.map(item=>({
      jour:item.jour,debut:item.debut,fin:item.fin,salle:item.salle,cours:item.cours,
      formateur:item.formateur,course_date:item.course_date,
      teacher_id:matchingPlanningTeacher(item.formateur,teachers)?.id||null,
      filiere:item.filiere||'',type:item.type||'Cours',
      upload_file_name:item.upload_file_name||''
    }));
    const requestedCount=items.length;
    const {data:insertedCount,error:persistError}=await supabaseClient.rpc('persist_planning_courses',{
      p_courses:payload,p_replace:replace
    });
    if(persistError)throw persistError;
    window.lastPersistedCourseCount=Number(insertedCount||0);
    window.lastSkippedDuplicateCount=Number(window.lastSkippedDuplicateCount||0)+Math.max(0,requestedCount-Number(insertedCount||0));
    await window.refreshPlanningForConflicts();
    if(newRooms.length)rooms=[...rooms,...newRooms];
    render();
  }

  const localPreview = renderPreview;
  renderPreview = list => {
    localPreview(list);
    const button = $('#confirmImport');
    const replacingPreview=$('#importMode')?.value==='replace';
    const normalizedPreview=resolvePlanningTeacherNames(list.map(item=>({...applyEpsPlanningDetails(item),filiere:canonicalPlanningClassName(item.filiere)})),teachers);
    const duplicatePreview=planningDeduplicateCourses(normalizedPreview,replacingPreview?[]:courses);
    if(duplicatePreview.skipped){
      $('#importResult').insertAdjacentHTML('afterbegin',`<div class="modal-note"><strong>${duplicatePreview.skipped} doublon(s) déjà présents ou répétés entre fichiers.</strong> Ils seront ignorés à l’enregistrement. Aucun cours déjà présent ni aucune confirmation de présence ne sera supprimé.</div>`);
    }
    button.onclick = async () => {
      if (button.disabled) return;
      button.disabled = true;
      button.textContent = 'Enregistrement…';
      try {
        const replace = $('#importMode').value === 'replace';
        window.lastPersistedCourseCount=null;window.lastSkippedDuplicateCount=0;
        if (replace && !window.confirm('Activer ce nouveau planning et archiver les anciens cours ? Leur historique et les confirmations de présence seront conservés.')) { button.disabled = false; button.textContent = 'Enregistrer le planning'; return; }
        await persistSharedCourses(list, { replace });
        const savedCount=Number.isFinite(window.lastPersistedCourseCount)?window.lastPersistedCourseCount:list.length;
        const firstDate=list.map(c=>c.course_date).filter(Boolean).sort()[0];
        if(firstDate){selectedDate=new Date(firstDate+'T12:00:00');activeDate=selectedDate;render()}
        closeModal();
        const skipped=Number(window.lastSkippedDuplicateCount||0);toast((replace ? `Planning remplacé · ${savedCount} cours enregistrés` : `${savedCount} cours ajoutés au planning`)+(skipped?` · ${skipped} doublon(s) ignoré(s)`:''));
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
      course.course_date=planningDateForDay(planningMonday(selectedDate),course.jour);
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
