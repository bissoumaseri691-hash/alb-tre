import type { Metadata } from "next";
import { getDb } from "@/db";
import { PipelineBoard } from "@/components/pipeline/board";
import { ButtonLink } from "@/components/ui/button";
import { Alert } from "@/components/ui/feedback";
import { IconColumns, IconPlus, IconSearch } from "@/components/ui/icons";
import { EmptyState, PageHeader } from "@/components/ui/page";
import { getDashboardContext } from "@/lib/dashboard/context";
import { LEAD_SOURCE_LABELS, SEGMENT_LABELS } from "@/lib/dashboard/format";
import { loadPipeline } from "@/lib/dashboard/pipeline";
import { parsePipelineSearch, type PipelineSearch } from "@/lib/dashboard/pipeline-model";
import { PIPELINE_LIMIT } from "@/lib/crm";
import { LEAD_SOURCES, SEGMENTS } from "@/lib/domain";
import { moveLeadAction } from "./actions";

export const metadata: Metadata = { title: "Pipeline" };

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default async function PipelinePage({ searchParams }: Props) {
  const ctx = await getDashboardContext();
  const params = await searchParams;
  const search = parsePipelineSearch(params);
  const deletion = params.suppression === "ok" || params.suppression === "partielle" ? params.suppression : null;
  const data = await loadPipeline(getDb(), ctx.user, search, new Date());
  const filtered = Object.keys(search).length > 0;
  const seesAll = ctx.permissions.includes("leads:view_all");

  return (
    <div className="page-container" data-size="full">
      <PageHeader
        title="Pipeline"
        description={
          seesAll
            ? "Toutes les demandes, par statut. Glissez une carte ou utilisez son menu pour changer le statut."
            : "Les demandes qui vous sont assignées, par statut."
        }
        actions={
          ctx.permissions.includes("leads:create") ? (
            <ButtonLink href="/leads/nouvelle" variant="primary">
              <IconPlus />
              Nouvelle demande
            </ButtonLink>
          ) : null
        }
      />

      {deletion ? (
        <Alert tone={deletion === "ok" ? "success" : "warning"} className="mb-4" title="Données du contact supprimées">
          {deletion === "ok"
            ? "Le contact, ses demandes, messages et photos ont été effacés."
            : "Le contact et ses demandes ont été effacés, mais des photos n'ont pas pu être retirées du stockage : l'anomalie est signalée pour un nettoyage manuel."}
        </Alert>
      ) : null}

      <Filters search={search} assignees={data.assignees} />

      {data.truncated ? (
        <Alert tone="warning" className="mb-4">
          Seules les {PIPELINE_LIMIT} demandes les plus récentes sont affichées : affinez avec les filtres.
        </Alert>
      ) : null}

      {data.cards.length === 0 ? (
        <EmptyState
          icon={<IconColumns />}
          title={filtered ? "Aucune demande ne correspond à ces filtres" : "Aucune demande pour l'instant"}
          description={
            filtered
              ? "Modifiez ou effacez les filtres."
              : seesAll
                ? "Les demandes reçues par la publicité Meta et le formulaire du site apparaîtront ici."
                : "Aucune demande ne vous est assignée."
          }
          action={filtered ? <ButtonLink href="/pipeline">Effacer les filtres</ButtonLink> : undefined}
        />
      ) : (
        <PipelineBoard cards={data.cards} moveAction={moveLeadAction} />
      )}
    </div>
  );
}

function Filters({ search, assignees }: { search: PipelineSearch; assignees: Array<{ id: string; name: string }> }) {
  return (
    <form method="get" className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-[minmax(14rem,2fr)_1fr_1fr_1fr_auto]" role="search">
      <div className="col-span-2 lg:col-span-1">
        <label htmlFor="filtre-q" className="label">
          Rechercher
        </label>
        <input
          id="filtre-q"
          name="q"
          type="search"
          className="control"
          defaultValue={search.q ?? ""}
          placeholder="Prénom, ville, téléphone…"
          maxLength={100}
        />
      </div>
      <div>
        <label htmlFor="filtre-source" className="label">
          Source
        </label>
        <select id="filtre-source" name="source" className="control" defaultValue={search.source ?? ""}>
          <option value="">Toutes</option>
          {LEAD_SOURCES.map((s) => (
            <option key={s} value={s}>
              {LEAD_SOURCE_LABELS[s]}
            </option>
          ))}
        </select>
      </div>
      <div>
        <label htmlFor="filtre-segment" className="label">
          Segment
        </label>
        <select id="filtre-segment" name="segment" className="control" defaultValue={search.segment ?? ""}>
          <option value="">Tous</option>
          {SEGMENTS.map((s) => (
            <option key={s} value={s}>
              {SEGMENT_LABELS[s]}
            </option>
          ))}
        </select>
      </div>
      {assignees.length > 0 ? (
        <div>
          <label htmlFor="filtre-assignee" className="label">
            Assignée à
          </label>
          <select id="filtre-assignee" name="assignee" className="control" defaultValue={search.assignee ?? ""}>
            <option value="">Tout le monde</option>
            {assignees.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </div>
      ) : (
        <div className="hidden lg:block" />
      )}
      <div className={`flex items-end gap-2 ${assignees.length > 0 ? "" : "col-span-2 lg:col-span-1"}`}>
        <button type="submit" className="btn btn-secondary">
          <IconSearch />
          Filtrer
        </button>
        {Object.keys(search).length > 0 ? (
          <ButtonLink href="/pipeline" variant="ghost">
            Effacer
          </ButtonLink>
        ) : null}
      </div>
    </form>
  );
}
