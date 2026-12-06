/**
 * Le site peut-il promettre un message automatique après une demande ?
 *
 * Oui seulement si un message part vraiment : simulation générale coupée, agent de collecte
 * allumé et hors simulation, et au moins un canal d'envoi configuré (email : Resend + expéditeur ;
 * SMS : Brevo + nom d'expéditeur). Sinon le site annonce un rappel par l'équipe (décision du
 * dirigeant du 6 décembre 2026 : pas d'email ni de SMS au démarrage, il rappelle lui-même).
 */
import type { SettingValue } from "@/lib/settings";

export type SendingConfig = {
  resendApiKey?: string;
  emailFrom?: string;
  brevoApiKey?: string;
  smsSender?: string;
};

const filled = (v: string | undefined) => Boolean(v && v.trim());

export function clientAutoReplyActive(agents: SettingValue<"agents">, sending: SendingConfig): boolean {
  if (agents.simulationGlobale) return false;
  const collecte = agents.agents.collecte;
  if (!collecte.actif || collecte.simulation) return false;
  const email = filled(sending.resendApiKey) && filled(sending.emailFrom);
  const sms = filled(sending.brevoApiKey) && filled(sending.smsSender);
  return email || sms;
}
