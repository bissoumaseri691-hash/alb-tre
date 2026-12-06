import type { Metadata } from "next";
import Link from "next/link";
import { loadSiteContext } from "@/lib/site/load";

export const metadata: Metadata = {
  title: "Demande envoyée",
  robots: { index: false, follow: false },
};

type PageProps = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default async function DemandeMerciPage({ searchParams }: PageProps) {
  const [{ identity, autoReply }, params] = await Promise.all([loadSiteContext(), searchParams]);
  const photosSkipped = params.photos === "0";

  return (
    <section className="site-section">
      <div className="site-container max-w-2xl space-y-6">
        <div role="status" className="space-y-4">
          <p className="site-eyebrow">Demande envoyée</p>
          <h1 className="site-h2">Merci, votre demande est bien enregistrée.</h1>
          <span className="site-vein" aria-hidden="true" />
          <p className="text-lg leading-relaxed text-[#3C4956]">
            {autoReply
              ? `Vous allez recevoir un message de l'assistant automatique de ${identity.name}, par SMS ou par email. S'il manque une information pour préparer votre devis, il vous enverra un lien pour la compléter.`
              : "Un membre de l'équipe vous rappelle rapidement pour confirmer votre demande et préciser, si besoin, les informations manquantes."}
          </p>
        </div>
        {photosSkipped ? (
          <p className="rounded-xl border border-[#C9A46B] bg-[#FBF9F5] px-4 py-3">
            Vos photos n&apos;ont pas pu être enregistrées. Votre demande est bien prise en compte : vous pourrez nous les
            transmettre lorsque nous vous recontacterons.
          </p>
        ) : null}
        {autoReply ? <p className="text-[#3C4956]">Un membre de l&apos;équipe prend ensuite le relais pour établir votre devis.</p> : null}
        <div className="flex flex-wrap gap-3">
          <Link href="/" className="site-btn site-btn-primary">
            Retour à l&apos;accueil
          </Link>
          <Link href="/demande" className="site-btn site-btn-ghost">
            Faire une autre demande
          </Link>
          {identity.phoneHref ? (
            <a href={identity.phoneHref} className="site-btn site-btn-ghost">
              Nous appeler : {identity.phone}
            </a>
          ) : null}
        </div>
      </div>
    </section>
  );
}
