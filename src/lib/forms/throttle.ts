import "server-only";
import { clientIp } from "@/lib/auth/throttle";
import { createRateLimiter } from "@/lib/auth/rate-limit";

/**
 * Limite du formulaire public `/demande` : 5 nouvelles demandes par adresse IP et par heure.
 * Mémoire propre à chaque instance du serveur (protection « au mieux », comme la connexion) :
 * elle freine un robot isolé ; contre un réseau de robots, le plafond IA mensuel reste le
 * dernier frein (voir docs/securite.md, « Avant la mise en ligne »).
 */
const ONE_HOUR = 60 * 60 * 1000;
const demandeIpLimiter = createRateLimiter({ limit: 5, windowMs: ONE_HOUR });

/** À passer à `submitDemande` (`throttle`) : l'IP est lue maintenant, la place consommée plus tard. */
export async function demandeThrottle(): Promise<() => boolean> {
  const ip = await clientIp();
  return () => demandeIpLimiter.consume([`ip:${ip}`]);
}
