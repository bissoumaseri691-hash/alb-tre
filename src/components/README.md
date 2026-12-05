# Composants du tableau de bord

Aucune bibliothèque d'interface : Tailwind 4 et les classes de `src/app/globals.css` (`@layer components`). Les composants ci-dessous les enveloppent. Cibles tactiles de 44 px, focus visible, textes en français.

## `ui/` (partagés)

| Composant | Fichier | Usage |
| --- | --- | --- |
| `Button`, `ButtonLink`, `buttonClasses` | `button.tsx` | `variant` : primary, secondary, ghost, danger ; `size` : sm, md, lg ; `block`, `iconOnly` (avec `aria-label`). `Button` est `type="button"` par défaut. |
| `SubmitButton` (client) | `submit-button.tsx` | Bouton d'envoi désactivé et animé pendant l'envoi (`useFormStatus`). |
| `ActionForm` (client) | `action-form.tsx` | Formulaire relié à une action serveur `(prev, formData) => ActionResult` : résultat affiché, erreurs par champ listées, champs conservés en cas d'erreur, `resetOnSuccess` pour vider après succès. |
| `Badge`, `LeadStatusBadge` | `badge.tsx` | Étiquette (`tone` : neutral, info, success, warning, danger, brand) ; statut d'une demande avec sa couleur. |
| `Alert`, `ActionFeedback` | `feedback.tsx` | Message encadré ; résultat d'une action (`ActionState`). |
| `Field`, `describedBy` | `field.tsx` | Libellé, aide et erreur d'un champ (le champ porte `id`, `aria-describedby`, `aria-invalid`). |
| `PageHeader`, `Card`, `EmptyState` | `page.tsx` | En-tête de page (titre, retour, actions), carte avec titre, état vide. |
| `Modal` (client) | `modal.tsx` | Fenêtre sur `<dialog>` natif : focus piégé, Échap ferme, `open` / `onClose`. |
| Icônes, `Spinner` | `icons.tsx` | Icônes au trait, décoratives par défaut. |

Exemple :

```tsx
<ActionForm action={addNoteAction} submitLabel="Ajouter la note" resetOnSuccess>
  <input type="hidden" name="leadId" value={lead.id} />
  <textarea name="note" className="control" required />
</ActionForm>
```

## Coquille et écrans

- `dashboard/navigation.ts` : menu filtré par droits (`navigationFor`), entrée active, barre du bas (5 cases, « Plus » au-delà). `dashboard/shell-nav.tsx` : menu latéral et barre du bas. `dashboard/brand.ts` : couleur de la société validée et rendue lisible.
- `pipeline/board.tsx` : Kanban (glisser-déposer `@dnd-kit/core` à la souris et au doigt, menu de statut sur chaque carte pour le clavier, motif demandé pour « Perdu » / « Rejeté », affichage immédiat annulé si le serveur refuse).
- `lead/status-fields.tsx` : choix du statut avec motif conditionnel.
- `approvals/approval-actions.tsx` : Valider, Modifier (texte corrigé), Refuser (commentaire obligatoire).
- `admin/switch-form.tsx` : interrupteur relié à une action serveur (position immédiate, annulée si le serveur refuse ; `confirmOff` ouvre une fenêtre de confirmation avant de couper et ajoute `confirm=oui`, exigé par le serveur). Utilisé par l'écran Agents.

## Règles

- Un composant client n'importe jamais `@/lib/auth` (serveur) : passer les droits en propriétés, ou importer `@/lib/auth/roles`.
- **Chaque action serveur commence par une barrière d'accès** (`requireUser`, `requireOwner`, `requireLeadAccess`, `requirePermission` de `@/lib/dashboard/context`). `tests/dashboard/actions-auth.test.ts` échoue sinon. Le corps passe ensuite par `runAction` (`@/lib/dashboard/actions`) qui transforme une erreur technique en message lisible.
- Dates et nombres en français par `@/lib/dashboard/format`.
