# Registre des activités de traitement (projet)

Article 30 du RGPD. **Projet à compléter et à faire relire par un professionnel** (avocat ou délégué à la protection des données). Version du 9 novembre 2026.

## Responsable du traitement

| Champ | Valeur |
| --- | --- |
| Nom commercial, raison sociale, SIRET, adresse | Réglage `societe` de l'application (*Réglages* > Identité) — **à renseigner** |
| Représentant | Le dirigeant (à nommer) |
| Contact pour les données personnelles | Email du réglage `societe.email` |
| Délégué à la protection des données | Non désigné (à confirmer : désignation non obligatoire a priori pour cette activité, à valider) |

Mesures de sécurité communes à tous les traitements ci-dessous (sauf mention contraire) :

- base Postgres hébergée dans l'UE (Supabase), Row Level Security sur toutes les tables, accès uniquement par le serveur de l'application ;
- comptes nominatifs, rôles (propriétaire / employé), double facteur (TOTP) obligatoire pour le propriétaire ; l'employé ne voit que les demandes qui lui sont assignées ;
- secrets uniquement dans les variables d'environnement ; liens envoyés aux clients signés et à durée limitée ;
- emails, téléphones et secrets masqués dans les journaux et dans Sentry ; données minimales transmises à l'IA ;
- sauvegardes quotidiennes et test de restauration trimestriel (docs/deploiement.md) ;
- environnement de test sans données réelles.

Les sous-traitants cités sont détaillés dans [sous-traitants.md](sous-traitants.md).

---

## 1. Gestion des demandes de prestation (CRM)

| Champ | Contenu |
| --- | --- |
| Finalités | Recevoir et qualifier les demandes de nettoyage (Meta Lead Ads, formulaire du site), vérifier la zone d'intervention, compléter les informations, préparer le devis, suivre la demande jusqu'à signature ou perte |
| Base légale | Mesures précontractuelles (art. 6.1.b) ; consentement au recontact recueilli dans le formulaire (art. 6.1.a) |
| Personnes concernées | Prospects et clients particuliers ; contacts de clients professionnels |
| Données | Identité (prénom, nom, raison sociale, SIRET), coordonnées (email, téléphone), lieu d'intervention (adresse, code postal, commune, coordonnées géographiques, distance au dépôt), détails de la demande (service, surface, salissure, date, étage, photos, message), consentement (date, texte exact, canal), historique et statuts, identifiants de campagne Meta |
| Données exclues | Pièces d'identité, données bancaires, données sensibles (art. 9) |
| Source | La personne elle-même (formulaire du site, formulaire instantané Meta) |
| Destinataires internes | Dirigeant ; employé assigné à la demande |
| Sous-traitants | Supabase, Vercel, Inngest (identifiants seulement), Anthropic (extraction, sans email ni téléphone complets), Meta (formulaire), Telegram (prénom, service, montant, lien) |
| Transferts hors UE | Anthropic, Inngest, Telegram, Vercel (société américaine) : garanties à vérifier (DPF / clauses contractuelles types) |
| Durée | Prospect : 3 ans après le dernier contact puis suppression (purge automatique le 1er de chaque mois, `src/lib/rgpd/purge.ts`) ; client : durée de la relation + 3 ans, puis anonymisation (numéro et montants des devis gardés, plus rien d'identifiant) ; candidatures d'emploi et spams : supprimés un mois après le rejet |
| Décision automatisée | Tri automatique (hors zone, hors service, candidature, spam) avec possibilité de réexamen humain ; aucune décision contractuelle sans humain |

## 2. Messages automatiques liés à la demande

| Champ | Contenu |
| --- | --- |
| Finalités | Accusé de réception, demande d'informations complémentaires (une relance maximum), refus poli hors zone, relances de devis (phase 3) |
| Base légale | Consentement au recontact (art. 6.1.a) ; mesures précontractuelles (art. 6.1.b) |
| Personnes concernées | Demandeurs |
| Données | Prénom, email ou téléphone, service, lien signé vers le mini-formulaire |
| Garde-fous | Aucun échange avec une IA, texte écrit par l'IA toujours relu avant envoi (AI Act art. 50 ; mention « Assistant automatique » retirée le 13 décembre 2026) ; modèles pré-approuvés ; contrôle de la liste d'opposition ; SMS limités à une plage horaire ; désinscription dans chaque message |
| Sous-traitants | Resend (emails), Brevo (SMS) |
| Durée | Contenu des messages conservé avec la demande (même durée que le traitement 1) |

## 3. Devis et interventions

| Champ | Contenu |
| --- | --- |
| Finalités | Établir, valider et transmettre les devis ; planifier et réaliser les interventions ; photos avant/après ; réutilisation de photos avec accord |
| Base légale | Mesures précontractuelles et exécution du contrat (art. 6.1.b) ; obligation légale pour les pièces comptables (art. 6.1.c) ; accord exprès pour la réutilisation des photos (art. 6.1.a) |
| Données | Données de la demande, lignes et montants du devis, planning, check-list, photos (bucket privé), accord de réutilisation |
| Destinataires | Dirigeant, employés intervenants ; logiciel de facturation externe (devis acceptés) |
| Durée | Devis acceptés et pièces comptables : 10 ans (dans le logiciel de facturation) ; photos : durée du suivi, ou jusqu'au retrait de l'accord |
| État | Phases 2 et 3 |

## 4. Demandes d'avis

| Champ | Contenu |
| --- | --- |
| Finalité | Demander un avis Google après chaque mission terminée, au même titre pour tous les clients, sans contrepartie |
| Base légale | Intérêt légitime (art. 6.1.f) ; opposition possible à tout moment |
| Données | Prénom, email ou téléphone, lien d'avis |
| Durée | Un envoi et une relance au maximum ; suivi conservé avec la demande |
| État | Phase 3 |

## 5. Prospection de professionnels (veille B2B)

| Champ | Contenu |
| --- | --- |
| Finalités | Identifier des prospects professionnels dans la zone à partir de sources publiques officielles ; proposer un email validé par un humain |
| Base légale | Intérêt légitime (art. 6.1.f) ; message en rapport avec la profession du destinataire |
| Personnes concernées | Entreprises et leurs représentants (données professionnelles) ; aucune source de particuliers |
| Sources | BODACC, BOAMP, registre national des copropriétés, permis de construire (Sitadel), API Recherche d'entreprises (dont les commerces et cabinets déjà installés autour du dépôt, répertoire Sirene) ; adresse email publiée par l'entreprise sur son propre site : trouvée par l'agent 5 (recherche web, puis lecture des pages contact et mentions légales, après vérification du SIREN ou du nom et du code postal) ou saisie par une personne de l'équipe |
| Garde-fous | Aucun envoi sans validation humaine (même modèle approuvé) ; jamais un marché public, une entreprise opposée à la prospection commerciale ou non diffusible, ni un entrepreneur individuel (personne physique) ; désinscription en un clic et information RGPD art. 14 (source, finalité, durée, droits) dans chaque email ; contrôle de la liste d'opposition à la préparation et à l'envoi ; un premier email et deux relances au plus par prospect, chacun validé ; plafond quotidien (Réglages > Veille B2B) ; réponses du prospect recopiées sur sa fiche par lecture IMAP de la boîte de la société (lecture seule, aucune IA), ce qui arrête les relances |
| Destinataire | IONOS (boîte email de la société : envoi SMTP et réponses) ; jamais Resend, dont la politique interdit la prospection. Anthropic (recherche web du site officiel : nom, commune, code postal, activité et SIREN de l'entreprise ; jamais d'email ni de personne) |
| Durée | 3 ans après le dernier contact |
| État | Phase 5 : emails en place depuis le 13 décembre 2026 (5b-2) ; relances, recherche automatique des emails, commerces du secteur et lecture des réponses codés le 13 décembre 2026 |

## 6. Mesure de l'efficacité publicitaire

| Champ | Contenu |
| --- | --- |
| Finalités | Rapprocher les résultats des publicités Meta des demandes et devis signés ; renvoyer à Meta l'étape atteinte par un lead (API Conversions « Conversion Leads ») |
| Base légale | Intérêt légitime (art. 6.1.f) ; sur le site, consentement préalable pour tout traceur publicitaire |
| Données | Identifiant Meta du lead, identifiants de campagne/ensemble/publicité, étape atteinte, date ; statistiques agrégées quotidiennes |
| Destinataire | Meta Platforms Ireland |
| Durée | Durée de la demande associée ; statistiques agrégées sans limite (non personnelles) |
| État | Phase 4 |

## 7. Comptes de l'équipe

| Champ | Contenu |
| --- | --- |
| Finalités | Authentifier l'équipe, gérer les rôles, notifier par Telegram |
| Base légale | Exécution du contrat de travail / intérêt légitime à sécuriser l'accès (art. 6.1.b et f) |
| Données | Email, nom, rôle, téléphone, identifiant Telegram, facteurs TOTP (gérés par Supabase Auth) |
| Sous-traitants | Supabase (Auth), Telegram |
| Durée | Durée d'activité du compte, puis désactivation et suppression |

## 8. Journalisation et suivi des erreurs

| Champ | Contenu |
| --- | --- |
| Finalités | Tracer chaque appel IA (entrée, sortie, modèle, coût) et chaque erreur pour la fiabilité et le contrôle des coûts |
| Base légale | Intérêt légitime (art. 6.1.f) |
| Données | `agent_runs` : entrées et sorties des agents (minimisées) ; Sentry : messages d'erreur avec emails, téléphones et secrets masqués, sans corps de requête, sans IP |
| Sous-traitants | Supabase ; Sentry (région UE) |
| Durée | 12 mois |

## 9. Liste d'opposition

| Champ | Contenu |
| --- | --- |
| Finalité | Garantir qu'aucun message n'est envoyé à une personne qui s'y est opposée |
| Base légale | Obligation légale de respecter l'opposition (art. 6.1.c, art. 21) |
| Données | Email ou téléphone **haché** (avec poivre secret), date, source |
| Durée | Au moins 3 ans, et tant que nécessaire pour respecter l'opposition |

---

## À compléter avant la mise en production

- [ ] Identité complète du responsable du traitement (réglage `societe`).
- [ ] Validation des durées de conservation et des bases légales par un professionnel.
- [ ] Accords de traitement (DPA) signés ou acceptés pour chaque sous-traitant, et garanties de transfert vérifiées (sous-traitants.md).
- [ ] Analyse d'impact (AIPD) : à évaluer (tri automatisé par IA, géolocalisation de l'adresse) — a priori non obligatoire, à confirmer.
- [ ] Procédure interne de réponse aux demandes d'exercice des droits (délai d'un mois).
- [ ] Procédure de notification des violations de données (72 heures à la CNIL).
