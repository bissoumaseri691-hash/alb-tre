import type { Metadata } from "next";
import Link from "next/link";
import { getDb } from "@/db";
import { ButtonLink } from "@/components/ui/button";
import { Badge, LeadStatusBadge } from "@/components/ui/badge";
import { Alert } from "@/components/ui/feedback";
import { IconSearch, IconUsers } from "@/components/ui/icons";
import { EmptyState, PageHeader } from "@/components/ui/page";
import { CONTACTS_LIMIT } from "@/lib/crm";
import { loadContacts, parseContactsSearch, type ContactRow, type ContactsSearch } from "@/lib/dashboard/contacts";
import { getDashboardContext } from "@/lib/dashboard/context";
import { CONTACT_TYPE_LABELS } from "@/lib/dashboard/format";
import { CONTACT_TYPES } from "@/lib/domain";

export const metadata: Metadata = { title: "Contacts" };

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

/**
 * Liste des contacts, en lecture seule. Le propriétaire voit tous les contacts ; un employé
 * seulement ceux de ses demandes (règle appliquée par `loadContacts`, pas par la page).
 */
export default async function ContactsPage({ searchParams }: Props) {
  const ctx = await getDashboardContext();
  const search = parseContactsSearch(await searchParams);
  const data = await loadContacts(getDb(), ctx.user, search, new Date());
  const filtered = Object.keys(search).length > 0;

  return (
    <div className="page-container">
      <PageHeader
        title="Contacts"
        description={
          data.seesAll
            ? "Les personnes et sociétés qui ont fait une demande, de la plus récente à la plus ancienne. Pour modifier un contact, ouvrez l'une de ses demandes."
            : "Les contacts de vos demandes. Pour modifier un contact, ouvrez sa demande."
        }
      />

      <Filters search={search} />

      {data.truncated ? (
        <Alert tone="warning" className="mb-4">
          {`Seuls les ${CONTACTS_LIMIT} contacts les plus récents sont affichés : affinez la recherche.`}
        </Alert>
      ) : null}

      {data.rows.length === 0 ? (
        <EmptyState
          icon={<IconUsers />}
          title={filtered ? "Aucun contact ne correspond à cette recherche" : "Aucun contact pour l'instant"}
          description={
            filtered
              ? "Vérifiez l'orthographe ou cherchez autrement : prénom, nom, société, ville, code postal, email ou téléphone."
              : data.seesAll
                ? "Chaque demande reçue crée ou complète la fiche de son contact."
                : "Aucune demande ne vous est assignée."
          }
          action={filtered ? <ButtonLink href="/contacts">Effacer la recherche</ButtonLink> : undefined}
        />
      ) : (
        <ContactsTable rows={data.rows} />
      )}
    </div>
  );
}

function Filters({ search }: { search: ContactsSearch }) {
  return (
    <form method="get" className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-[minmax(14rem,2fr)_1fr_auto]" role="search">
      <div className="col-span-2 lg:col-span-1">
        <label htmlFor="contacts-q" className="label">
          Rechercher
        </label>
        <input
          id="contacts-q"
          name="q"
          type="search"
          className="control"
          defaultValue={search.q ?? ""}
          placeholder="Nom, société, ville, email, téléphone…"
          maxLength={100}
        />
      </div>
      <div>
        <label htmlFor="contacts-type" className="label">
          Type
        </label>
        <select id="contacts-type" name="type" className="control" defaultValue={search.type ?? ""}>
          <option value="">Tous</option>
          {CONTACT_TYPES.map((t) => (
            <option key={t} value={t}>
              {CONTACT_TYPE_LABELS[t]}
            </option>
          ))}
        </select>
      </div>
      <div className="flex items-end gap-2">
        <button type="submit" className="btn btn-secondary">
          <IconSearch />
          Rechercher
        </button>
        {Object.keys(search).length > 0 ? (
          <ButtonLink href="/contacts" variant="ghost">
            Effacer
          </ButtonLink>
        ) : null}
      </div>
    </form>
  );
}

function ContactsTable({ rows }: { rows: ContactRow[] }) {
  return (
    <div className="data-table-wrap">
      <table className="data-table">
        <caption className="sr-only">{`${rows.length} contact${rows.length > 1 ? "s" : ""}`}</caption>
        <thead>
          <tr>
            <th scope="col">Contact</th>
            <th scope="col">Coordonnées</th>
            <th scope="col">Lieu</th>
            <th scope="col">Demandes</th>
            <th scope="col">Dernière demande</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id}>
              <td data-primary="true">
                {row.lastLead ? (
                  <Link href={`/leads/${row.lastLead.id}`} className="font-semibold">
                    {row.name}
                  </Link>
                ) : (
                  <span className="font-semibold">{row.name}</span>
                )}
                <span className="block text-xs font-normal text-muted-foreground">
                  {row.company ? `${row.typeLabel} · ${row.company}` : row.typeLabel}
                </span>
                {row.opposition ? (
                  <Badge tone="danger" className="mt-1">
                    Opposition : aucun message
                  </Badge>
                ) : !row.consent ? (
                  <Badge className="mt-1">Sans consentement</Badge>
                ) : null}
              </td>
              <td>
                <span className="data-table-label">Coordonnées</span>
                <span className="min-w-0 md:whitespace-nowrap">
                  {row.email ? <span className="block [overflow-wrap:anywhere]">{row.email}</span> : null}
                  <span className="block">{row.phone}</span>
                </span>
              </td>
              <td data-empty={!row.place || undefined}>
                <span className="data-table-label">Lieu</span>
                {row.place}
              </td>
              <td>
                <span className="data-table-label">Demandes</span>
                {row.openLeadCount > 0 && row.openLeadCount < row.leadCount
                  ? `${row.leadCount} (dont ${row.openLeadCount} en cours)`
                  : String(row.leadCount)}
              </td>
              <td data-empty={!row.lastLead || undefined}>
                <span className="data-table-label">Dernière demande</span>
                {row.lastLead ? (
                  <span className="flex flex-col items-end gap-1 md:items-start">
                    <span>{row.lastLead.service}</span>
                    <span className="flex flex-wrap items-center justify-end gap-2 md:justify-start">
                      <LeadStatusBadge status={row.lastLead.status} />
                      <span className="text-xs text-muted-foreground">{`${row.lastLead.source}, ${row.lastLead.age}`}</span>
                    </span>
                  </span>
                ) : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
