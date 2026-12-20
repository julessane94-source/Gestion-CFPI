# CFPI · Gestion des emplois du temps

Première version d’un outil web pour consulter l’occupation des salles et les emplois du temps des formateurs.

## Démarrer

Ouvrir `index.html` dans un navigateur récent. Les données sont stockées dans le stockage local du navigateur utilisé. Le planning d’exemple est affiché lors de la première ouverture.

## Domaine cible

L’adresse prévue pour la mise en ligne est **https://admin.cfpisedhiou.sn**. C’est un sous-domaine de `cfpisedhiou.sn` : il ne nécessite pas l’achat d’un second nom de domaine. Il faudra le créer dans le panneau de l’hébergeur et, si nécessaire, ajouter l’entrée DNS correspondante chez le gestionnaire de la zone `cfpisedhiou.sn`. Cette version est une application statique : elle peut être publiée dans le répertoire associé au sous-domaine avec `index.html`, `style.css`, `app.js` et `modele-planning.csv`. Il faut activer HTTPS et autoriser le chargement des bibliothèques de lecture de fichiers utilisées depuis les CDN.

L'application est préparée pour utiliser Supabase comme base de données partagée et service de connexion, tout en servant ses fichiers depuis le sous-domaine OVH. Le stockage navigateur reste disponible uniquement en mode démonstration quand la configuration Supabase est vide.

## Fonctions disponibles

- Planning par jour et par salle, ou par formateur, avec les créneaux libres et occupés de 08 h à 18 h.
- Recherche, navigation entre les jours, annuaire des salles et des formateurs.
- Ajout manuel d’un cours avec vérification des conflits.
- Import PDF, Word `.docx`, Excel `.xlsx` / `.xls`, OpenDocument `.ods`, CSV, TSV, TXT et HTML, après aperçu et contrôle des chevauchements de salle et de formateur. Les classeurs sont analysés feuille par feuille ; les tableaux classiques et les grilles hebdomadaires sont reconnus.
- Export du fichier modèle CSV pour préparer l’import.
- En mode démonstration uniquement, conservation des données dans le navigateur sur cet appareil.

## Activer le planning partagé

1. Créez un projet Supabase sur le plan gratuit, puis exécutez [`supabase/schema.sql`](supabase/schema.sql) dans son SQL Editor.
2. Exécutez aussi les migrations [`supabase/directory-presence.sql`](supabase/directory-presence.sql) et [`supabase/uploads-and-print-drop.sql`](supabase/uploads-and-print-drop.sql) pour activer les répertoires, confirmations et dépôts.
   Exécutez [`supabase/course-dates.sql`](supabase/course-dates.sql) pour conserver les dates réelles des cours.
   Pour une base déjà installée, exécutez aussi [`supabase/print-copies.sql`](supabase/print-copies.sql) afin d'enregistrer le nombre de copies demandé pour chaque document.
   Exécutez également [`supabase/planning-presence-fixes.sql`](supabase/planning-presence-fixes.sql) pour activer les boutons de révocation des imports et d’envoi des confirmations de présence.
   Pour activer le rôle de la directrice, exécutez [`supabase/direction-role.sql`](supabase/direction-role.sql) **après toutes les autres migrations**, car il ajuste les règles de consultation.
   Exécutez ensuite [`supabase/course-teacher-assignment.sql`](supabase/course-teacher-assignment.sql) pour rattacher les anciens cours aux identifiants des formateurs et corriger leur visibilité dans les tableaux de bord.
   Exécutez ensuite [`supabase/print-completion.sql`](supabase/print-completion.sql) pour autoriser uniquement le chef des travaux à marquer un document comme imprimé. Cette migration doit être appliquée dans Supabase ; une mise à jour du code seule ne modifie pas les droits de la base.
   Exécutez ensuite [`supabase/audit-hardening.sql`](supabase/audit-hardening.sql), puis [`supabase/private-rls-helpers.sql`](supabase/private-rls-helpers.sql), et enfin [`supabase/preserve-attendance-on-weekly-replacement.sql`](supabase/preserve-attendance-on-weekly-replacement.sql). Ces migrations sécurisent les RPC, déplacent les fonctions d'aide RLS dans le schéma privé, optimisent les index, rendent les imports/remplacements/suppressions atomiques et bloquent le remplacement d'une semaine ayant déjà des confirmations de présence. Elles ont été appliquées au projet `cfpi-planning`. Dans Supabase, ouvrez également Authentication > Settings > Password Security et activez la protection contre les mots de passe compromis si cette option est disponible sur votre offre.
3. Désactivez les inscriptions publiques dans les paramètres d'authentification. Créez le compte du chef des travaux dans Authentication > Users, puis utilisez la requête de mise à niveau du profil commentée à la fin du fichier SQL pour le rôle `chef_travaux`.
4. Le chef des travaux ajoute chaque formateur au répertoire depuis l’application, puis lui affecte un compte. Ne créez pas les comptes des formateurs manuellement si vous souhaitez conserver l’association unique.
5. Copiez [`config.example.js`](config.example.js) sous le nom `config.js` et renseignez l'URL du projet et sa clé publishable (ou l'ancienne clé `anon`). N'utilisez jamais la clé `secret` / `service_role` dans le navigateur.
6. Déployez `index.html`, `style.css`, `app.js`, `cloud.js`, `config.js` et `modele-planning.csv` dans le dossier racine du sous-domaine OVH. Conservez les fichiers SQL pour l'administration.
7. Connectez-vous en chef des travaux, puis importez l'emploi du temps. Les formateurs voient uniquement les cours associés à leur compte ; les comptes `direction` peuvent consulter l’ensemble de l’activité. Les modifications du planning et des ressources restent réservées au rôle `chef_travaux`.

### Dates des plannings

À l’import, la semaine est recherchée dans le nom et le contenu du fichier. Vérifiez la date proposée dans l’aperçu. Si elle manque ou reste ambiguë, choisissez la semaine avant l’enregistrement. Les tableaux comportant une date par ligne conservent ces dates. Les vues et PDF affichent uniquement la semaine sélectionnée.

Les anciens cours sans date restent conservés dans Supabase. Le chef des travaux peut les dater avec le bouton « Dater les anciens cours », import par import. Le remplacement d’un planning concerne les semaines importées.

### Gestion du répertoire et des présences

Le bouton « Gestion des utilisateurs » apparaît pour le chef des travaux; il peut créer le compte de la directrice depuis ce panneau. La directrice dispose d’un accès de supervision en lecture aux plannings, répertoires, présences, imports et dépôts de fichiers. Un compte formateur est lié à un formateur précis, et un identifiant unique empêche d’affecter un second compte à la même personne. Retirer un formateur désactive son compte ; les cours historiques restent conservés. Le chef peut aussi ajouter et retirer des salles.

Le répertoire des formateurs et des classes est conservé séparément des cours : remplacer un planning ne l’efface pas. Les classes/filières sont recensées à partir des emplois du temps importés.

Les demandes de présence du jour sont créées lorsque le chef des travaux ouvre sa session. Les formateurs connectés voient une alerte dans l’application et peuvent confirmer leur présence ou signaler une absence. Le chef consulte les réponses dans « Confirmations de présence ». L’application doit être ouverte et le formateur connecté pour recevoir l’alerte en direct ; la demande reste consultable à sa prochaine connexion.

Le bouton « Télécharger ma semaine » génère un planning hebdomadaire PDF pour le formateur connecté. Le chef des travaux et la directrice peuvent choisir un formateur ou une classe depuis « Télécharger un planning ». Les imports actifs restent visibles dans « Imports de planning » et sont révoqués de façon atomique par le chef des travaux.

Les formateurs peuvent déposer plusieurs documents et saisir le nombre de copies pour chacun. Le chef des travaux les voit du plus ancien au plus récent. Le bouton « Imprimer » prépare les PDF, images, DOCX et tableurs puis ouvre la boîte d’impression du navigateur ; il faut y sélectionner l’imprimante et confirmer le nombre de copies.

Déployez la fonction une fois avec la CLI Supabase :

```sh
supabase login
supabase link --project-ref nbzyhxrplaayeoxdaqml
supabase secrets set SUPABASE_SERVICE_ROLE_KEY=VOTRE_CLE_SERVICE_ROLE
supabase functions deploy manage-teachers
```

La clé `service_role` se trouve dans les paramètres API du projet Supabase. Gardez-la secrète. La fonction vérifie à chaque requête le rôle : la direction peut uniquement lire les annuaires; les actions de création, modification et retrait sont réservées au chef des travaux. Après chaque modification de `supabase/functions/manage-teachers/index.ts`, redéployez la fonction pour publier ces changements.

L'offre OVH gratuite de 100 Mo peut héberger les fichiers statiques de l'interface, mais n'inclut pas de base de données. Le plan gratuit Supabase fournit une base PostgreSQL et l'authentification, avec des quotas et une mise en pause possible des projets inactifs. Les conditions et quotas peuvent évoluer : consultez la page officielle [Supabase Pricing](https://supabase.com/pricing). Pour un usage essentiel, prévoyez des sauvegardes ou exportez régulièrement les données.

## Colonnes d’import

Les imports tabulaires reconnaissent les variantes courantes des intitulés en français et en anglais. Les colonnes minimales sont le jour, les horaires, la salle, le cours et le formateur ; un créneau unique peut combiner début et fin. Les grilles par jour et par heure sont aussi reconnues. Les fichiers PDF doivent contenir du texte sélectionnable ; un PDF scanné doit d’abord passer par une reconnaissance optique de caractères (OCR). Les anciens fichiers Word `.doc` doivent être convertis en `.docx`. Les horaires doivent être compris entre 08:00 et 18:00.

Sans configuration Supabase, l'application fonctionne uniquement en démonstration locale : les utilisateurs ne partagent pas leurs données. Le projet Supabase `cfpi-planning` a été créé, son schéma SQL exécuté et ses paramètres de connexion ajoutés à `config.js`. Il reste à créer les comptes du chef des travaux et des formateurs, puis à publier les fichiers configurés sur l'hébergement du sous-domaine.

## Imports multiples et dépôt d'impression

Après le schéma principal, exécutez une fois [`supabase/uploads-and-print-drop.sql`](supabase/uploads-and-print-drop.sql) dans le SQL Editor Supabase. Cette migration crée le suivi des imports révocables, le dépôt privé des documents à imprimer et les règles d'accès par compte.

- Le chef des travaux peut sélectionner plusieurs fichiers de planning dans un même import. Chaque fichier reste identifié séparément dans « Imports de planning » ; le révoquer retire du planning les cours qu'il a apportés.
- Chaque formateur possède son dépôt privé. Il peut téléverser plusieurs documents PDF, Word, Excel ou image ; le chef des travaux consulte et télécharge les dépôts dans « Fichiers à imprimer ».
- Le dépôt affiche les fichiers de la semaine en cours. Les fichiers des semaines précédentes sont supprimés lors de la première ouverture du dépôt ou connexion de la semaine. En l'absence de toute visite de l'application, le nettoyage se déclenche à la prochaine ouverture.
- Taille maximale par fichier : 20 Mo. Les documents sont stockés dans un bucket Supabase privé et les accès sont filtrés par compte.
