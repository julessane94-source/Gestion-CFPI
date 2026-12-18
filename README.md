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
2. Désactivez les inscriptions publiques dans les paramètres d'authentification. Créez le compte du chef des travaux dans Authentication > Users, puis utilisez la requête de mise à niveau du profil commentée à la fin du fichier SQL pour le rôle `chef_travaux`.
3. Créez les comptes des formateurs dans Authentication > Users. Pour chaque formateur, réglez `profiles.full_name` sur le même nom que dans l'emploi du temps (par exemple `Mme Fatou Ndiaye`) ; le rôle par défaut est `formateur`.
4. Copiez [`config.example.js`](config.example.js) sous le nom `config.js` et renseignez l'URL du projet et sa clé publishable (ou l'ancienne clé `anon`). N'utilisez jamais la clé `secret` / `service_role` dans le navigateur.
5. Déployez `index.html`, `style.css`, `app.js`, `cloud.js`, `config.js` et `modele-planning.csv` dans le dossier racine du sous-domaine OVH. Conservez le fichier [`supabase/schema.sql`](supabase/schema.sql) pour l'administration, mais il n'est pas nécessaire de le placer sur le site public.
6. Connectez-vous en chef des travaux, puis importez l'emploi du temps. Les formateurs pourront consulter leurs propres cours après connexion ; seuls les comptes `chef_travaux` peuvent ajouter des cours ou importer des plannings.

### Gestion des comptes formateurs depuis l’application

Le bouton « Gestion des utilisateurs » apparaît uniquement pour le chef des travaux. Il permet de créer des comptes formateurs et de consulter les comptes existants. La création passe par une fonction Supabase protégée ; la clé `service_role` ne doit jamais être placée dans `config.js`.

Déployez la fonction une fois avec la CLI Supabase :

```sh
supabase login
supabase link --project-ref nbzyhxrplaayeoxdaqml
supabase secrets set SUPABASE_SERVICE_ROLE_KEY=VOTRE_CLE_SERVICE_ROLE
supabase functions deploy manage-teachers
```

La clé `service_role` se trouve dans les paramètres API du projet Supabase. Gardez-la secrète. La fonction vérifie à chaque requête que l’utilisateur connecté a le rôle `chef_travaux`.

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
