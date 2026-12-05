# Agent 4 — publicité Meta : mise en service

L'agent 4 **lit** les résultats publicitaires (phase 4a). Il ne crée, n'active et ne dépense rien.
Documentation Meta vérifiée le 5 décembre 2026 (API Marketing v27.0, 4 novembre 2026) :
`/act_{id}/insights` au niveau `ad`, un jour par ligne, leads des formulaires instantanés
(`leadgen_grouped`), statut des pubs (`effective_status` : `DISAPPROVED`, `WITH_ISSUES`).

## Ce que fait l'agent, chaque heure (minute 15)

1. Copie les résultats par pub et par jour (3 derniers jours + aujourd'hui) dans `ad_snapshots`.
2. Alertes Telegram, une seule fois chacune :
   - dépense du jour au-dessus du seuil (Réglages > Publicité) ;
   - coût par lead du jour au moins deux fois la moyenne des 7 jours précédents (si 3 leads au moins sur ces 7 jours) ;
   - pub refusée ou en difficulté chez Meta.
3. À partir de l'heure du rapport (7 h par défaut), une fois par jour : rapport de la veille en 5 lignes —
   dépense, leads, qualifiés, signés, coût par signé sur 30 jours.

Écran **Publicité** (menu) : 30 derniers jours par pub, croisés avec le CRM (leads reçus, qualifiés,
devis validés, signés ; coût par devis et par signé). **Indicateurs** : dépense pub et coût par signé
par mois.

## À faire par le dirigeant

1. **Business Manager** (business.facebook.com) > Paramètres > Utilisateurs > **Utilisateurs système** :
   créer un utilisateur système, lui donner accès au **compte publicitaire** (lecture suffit pour l'instant)
   et à l'application Meta.
2. Générer un **jeton** pour cet utilisateur système avec la permission **`ads_read`**
   (`ads_management` seulement plus tard, pour la création de pubs en pause).
3. Vercel > Settings > Environment Variables : `META_ADS_ACCESS_TOKEN` = ce jeton (Production), puis redéployer.
4. Tableau de bord > **Réglages > Publicité** : identifiant du compte publicitaire (chiffres ; « act_ » accepté),
   plafond par jour, seuil d'alerte de dépense, heure du rapport.
5. Vérifier que le **fuseau du compte publicitaire** est celui des Réglages > Horaires (Europe/Paris) :
   les dates de Meta sont celles du compte.
6. Le compte doit être **en euros** (sinon l'agent s'arrête avec un message clair).
7. **Agents** : allumer l'agent 4. En simulation, il lit et envoie les messages Telegram préfixés « [SIMULATION] ».
8. Dans Meta, régler aussi un **plafond de dépenses du compte** (protection ultime, SPEC).

## Pas encore fait (suite de la phase 4)

- 4b : API Conversions pour le CRM (renvoyer « qualifié », « devis validé », « signé » à Meta).
- 4c : propositions hebdomadaires dans « À valider » (couper une pub trop chère, variantes de texte).
- 4d : création des pubs en pause après validation, activation par un clic.
- 4e : bandeau cookies et pixel Meta chargé seulement après accord.
