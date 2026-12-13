import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { loadPublicCompany } from "./company";
import { describeController } from "./identity";
import {
  DATA_CATEGORIES,
  DATA_SOURCES,
  POLICY_DRAFT_NOTICE,
  POLICY_UPDATED_AT,
  PURPOSES,
  RETENTION,
  RIGHTS,
  SUBPROCESSORS,
} from "./policy";

export const metadata: Metadata = {
  title: "Politique de confidentialité",
  description: "Comment nous utilisons et protégeons les données transmises avec votre demande.",
  // Page publique : indexable, contrairement au reste de l'application.
  robots: { index: true, follow: true },
};

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-titre`} className="space-y-3">
      <h2 id={`${id}-titre`} className="text-lg font-semibold">
        {title}
      </h2>
      {children}
    </section>
  );
}

function Missing({ children }: { children: ReactNode }) {
  return <span className="rounded bg-warning-soft px-1 text-warning">{children}</span>;
}

export default async function ConfidentialitePage() {
  const { societe } = await loadPublicCompany();
  const c = describeController(societe);
  const contactEmail = c.email ? (
    <a className="font-medium text-brand underline" href={`mailto:${c.email}`}>
      {c.email}
    </a>
  ) : (
    <Missing>[à compléter : email de contact]</Missing>
  );

  return (
    <article className="space-y-8 text-[15px] leading-relaxed">
      <header className="space-y-3">
        <p role="note" className="rounded-card border border-warning bg-warning-soft px-4 py-3 text-sm text-warning">
          <strong>{POLICY_DRAFT_NOTICE}</strong>
          {c.missing.length > 0 ? <> Informations encore à renseigner dans les réglages : {c.missing.join(", ")}.</> : null}
        </p>
        <h1 className="text-2xl font-semibold">Politique de confidentialité</h1>
        <p className="text-sm text-muted-foreground">Dernière mise à jour : {POLICY_UPDATED_AT}</p>
        <p>
          Cette page explique quelles données {c.name} recueille lorsque vous demandez une prestation de
          nettoyage, pourquoi, combien de temps elles sont conservées, avec qui elles sont partagées et comment
          exercer vos droits (règlement européen 2016/679, dit « RGPD », et loi Informatique et Libertés).
        </p>
      </header>

      <Section id="responsable" title="1. Responsable du traitement">
        <ul className="list-disc space-y-1 pl-5">
          <li>
            Nom commercial : <strong>{c.name}</strong>
          </li>
          <li>Raison sociale : {c.legalName ?? <Missing>[à compléter]</Missing>}</li>
          <li>SIRET : {c.siret ?? <Missing>[à compléter]</Missing>}</li>
          <li>
            Adresse : {c.address ? <>indiquée dans les <Link href="/mentions-legales">mentions légales</Link></> : <Missing>[à compléter]</Missing>}
          </li>
          <li>Contact pour vos données personnelles : {contactEmail}</li>
          {c.phone ? <li>Téléphone : {c.phone}</li> : null}
          {c.website ? <li>Site : {c.website}</li> : null}
        </ul>
      </Section>

      <Section id="donnees" title="2. Données recueillies et provenance">
        <ul className="list-disc space-y-1 pl-5">
          {DATA_CATEGORIES.map((d) => (
            <li key={d.label}>
              <strong>{d.label}</strong> : {d.detail}
            </li>
          ))}
        </ul>
        <p>Nous ne demandons jamais de pièce d&apos;identité ni de coordonnées bancaires. Ces données proviennent :</p>
        <ul className="list-disc space-y-1 pl-5">
          {DATA_SOURCES.map((s) => (
            <li key={s}>{s}</li>
          ))}
        </ul>
      </Section>

      <Section id="finalites" title="3. Finalités et bases légales">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-border">
                <th scope="col" className="py-2 pr-4 font-semibold">
                  Pourquoi
                </th>
                <th scope="col" className="py-2 font-semibold">
                  Sur quelle base
                </th>
              </tr>
            </thead>
            <tbody>
              {PURPOSES.map((p) => (
                <tr key={p.purpose} className="border-b border-border align-top">
                  <td className="py-2 pr-4">{p.purpose}</td>
                  <td className="py-2">{p.legalBasis}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <Section id="assistant" title="4. Messages automatiques et intelligence artificielle">
        <p>
          Les premiers messages (accusé de réception, demande de précisions, relance) partent
          automatiquement, à partir de textes rédigés par notre équipe. Vous n&apos;échangez jamais avec une
          intelligence artificielle : aucun texte qu&apos;elle aide à rédiger ne vous est envoyé sans avoir été
          relu et validé par une personne.
        </p>
        <p>
          Un modèle d&apos;intelligence artificielle aide à lire votre demande pour en extraire les informations
          utiles au devis (service, surface, date…). Il ne reçoit que le contenu nécessaire, sans votre email ni
          votre téléphone complets, et ne fixe jamais un prix : les montants sont calculés à partir de notre
          grille tarifaire, puis vérifiés et validés par une personne avant tout envoi.
        </p>
        <p>
          Aucun devis ni aucune décision commerciale ne vous est adressé sans validation humaine. Si votre demande
          est déclinée automatiquement (par exemple, adresse hors de notre zone d&apos;intervention), vous pouvez
          demander qu&apos;une personne la réexamine. Le texte que vous écrivez est traité comme une simple
          donnée : il ne peut pas modifier le fonctionnement de nos outils.
        </p>
      </Section>

      <Section id="conservation" title="5. Durées de conservation">
        <ul className="list-disc space-y-1 pl-5">
          {RETENTION.map((r) => (
            <li key={r.category}>
              <strong>{r.category}</strong> : {r.duration}
            </li>
          ))}
        </ul>
      </Section>

      <Section id="destinataires" title="6. Destinataires et sous-traitants">
        <p>
          Vos données sont accessibles au dirigeant et, pour les demandes qui leur sont confiées, aux employés
          chargés de vous rappeler ou d&apos;intervenir. Elles ne sont jamais vendues. Nous faisons appel aux
          prestataires techniques suivants, qui agissent sur nos instructions :
        </p>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-border">
                <th scope="col" className="py-2 pr-4 font-semibold">
                  Prestataire
                </th>
                <th scope="col" className="py-2 pr-4 font-semibold">
                  Rôle
                </th>
                <th scope="col" className="py-2 pr-4 font-semibold">
                  Données concernées
                </th>
                <th scope="col" className="py-2 font-semibold">
                  Localisation
                </th>
              </tr>
            </thead>
            <tbody>
              {SUBPROCESSORS.map((s) => (
                <tr key={s.name} className="border-b border-border align-top">
                  <td className="py-2 pr-4 font-medium">{s.name}</td>
                  <td className="py-2 pr-4">{s.role}</td>
                  <td className="py-2 pr-4">{s.data}</td>
                  <td className="py-2">{s.location}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <Section id="transferts" title="7. Transferts hors de l'Union européenne">
        <p>
          Nous privilégions un hébergement dans l&apos;Union européenne. Certains prestataires sont toutefois
          établis hors de l&apos;Union, notamment aux États-Unis. Ces transferts sont encadrés par la décision
          d&apos;adéquation de la Commission européenne relative au « EU-U.S. Data Privacy Framework » pour les
          sociétés certifiées, ou à défaut par les clauses contractuelles types de la Commission européenne
          (garanties à vérifier pour chaque prestataire). Vous pouvez en obtenir une copie en nous écrivant.
        </p>
      </Section>

      <Section id="droits" title="8. Vos droits et comment les exercer">
        <ul className="list-disc space-y-1 pl-5">
          {RIGHTS.map((r) => (
            <li key={r.right}>
              <strong>{r.right}</strong> : {r.detail}
            </li>
          ))}
        </ul>
        <p>
          Pour exercer ces droits, écrivez-nous à {contactEmail}. Pour ne plus recevoir nos
          messages, utilisez aussi le lien de désinscription présent dans chacun de nos emails et SMS. Nous
          répondons dans un délai d&apos;un mois ; une pièce justificative ne vous sera demandée qu&apos;en cas
          de doute raisonnable sur votre identité.
        </p>
        <p>
          Si vous estimez que vos droits ne sont pas respectés, vous pouvez adresser une réclamation à la CNIL
          (www.cnil.fr, 3 place de Fontenoy, TSA 80715, 75334 Paris Cedex 07).
        </p>
        <p>
          Vous pouvez également vous inscrire gratuitement sur la liste d&apos;opposition au démarchage
          téléphonique Bloctel (www.bloctel.gouv.fr). Nous n&apos;appelons que les personnes qui nous ont
          elles-mêmes adressé une demande.
        </p>
      </Section>

      <Section id="cookies" title="9. Cookies et traceurs">
        <p>
          Ce site utilise des cookies strictement nécessaires à son fonctionnement (par exemple la session de
          connexion de l&apos;équipe, ou le cookie qui mémorise votre choix ci-dessous), qui ne requièrent pas de
          consentement.
        </p>
        <p>
          Mesure de nos publicités : si nous utilisons le pixel de Meta (Facebook, Instagram), un bandeau vous le
          demande d&apos;abord. Tant que vous n&apos;avez pas accepté, le pixel n&apos;est pas chargé du tout ; le refus
          est aussi simple que l&apos;accord. Si vous acceptez, Meta reçoit les pages vues et l&apos;envoi d&apos;une demande
          de devis, et dépose ses propres cookies (durée fixée par Meta, voir sa politique). Votre choix est gardé
          6 mois, puis redemandé. Le lien « Cookies » en bas de chaque page permet de changer d&apos;avis : retirer
          votre accord efface les cookies de Meta de ce site.
        </p>
      </Section>

      <Section id="securite" title="10. Sécurité">
        <p>
          Hébergement de la base de données dans l&apos;Union européenne, connexions chiffrées (HTTPS), accès
          réservé à l&apos;équipe selon son rôle, double authentification pour le dirigeant, sauvegardes
          régulières et journaux d&apos;erreurs sans email ni téléphone en clair.
        </p>
      </Section>

      <Section id="modifications" title="11. Modifications">
        <p>
          Cette politique peut évoluer, notamment lorsque nous ajoutons un service ou un prestataire. La date de
          dernière mise à jour figure en haut de la page.
        </p>
      </Section>
    </article>
  );
}
