/**
 * Serveur Postgres local pour la démonstration et le test de fumée : une base PGlite servie
 * sur 127.0.0.1 par `@electric-sql/pglite-socket`, avec une file de requêtes CORRIGÉE.
 *
 * PGlite n'a qu'une seule session Postgres, partagée par toutes les connexions. La file de la
 * bibliothèque (0.2.x) exécute les messages du protocole un par un, toutes connexions
 * confondues : l'instruction préparée « sans nom » d'une connexion peut être remplacée par
 * celle d'une autre entre « Parse » et « Bind » (« unnamed prepared statement does not
 * exist »). Next.js ouvre plusieurs connexions : l'erreur survient.
 *
 * `GroupedQueryQueue` :
 * 1. renomme l'instruction sans nom de chaque connexion (`s<numéro de connexion>`) : deux
 *    connexions ne se marchent plus dessus, même entrelacées ;
 * 2. garde ensemble « Bind … Execute … Sync/Flush » d'une connexion (le portail sans nom) —
 *    un client n'attend jamais une autre connexion au milieu de cette séquence ;
 * 3. pendant une transaction, donne la priorité à la connexion qui l'a ouverte ; si elle reste
 *    muette (elle attend autre chose, par exemple le chargement des types par une autre
 *    connexion du pilote `postgres`), les autres passent après un court délai, pour ne jamais
 *    bloquer. Acceptable pour une démonstration, jamais pour la production.
 *
 * Réservé à la démonstration : l'application en production parle à un vrai Postgres.
 */
import type { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";

/** Base exécutant le protocole Postgres brut (sous-ensemble de PGlite, injectable en test). */
export type ProtocolDb = Pick<PGlite, "isInTransaction" | "runExclusive" | "execProtocolRawStream">;

type Item = {
  handlerId: number;
  message: Uint8Array;
  onData: (data: Uint8Array) => void;
  resolve: (bytes: number) => void;
  reject: (err: unknown) => void;
};

const code = (c: string) => c.charCodeAt(0);
const T = { parse: code("P"), bind: code("B"), describe: code("D"), close: code("C"), execute: code("E"), sync: code("S"), flush: code("H"), query: code("Q"), terminate: code("X") };

/** Délai au-delà duquel une transaction muette laisse passer les autres connexions. */
export const TRANSACTION_YIELD_MS = 250;

// ---------------------------------------------------------------------------
// Réécriture des messages
// ---------------------------------------------------------------------------

function readCString(buf: Buffer, offset: number): [string, number] {
  const end = buf.indexOf(0, offset);
  return [buf.toString("utf8", offset, end), end + 1];
}

function frame(type: number, body: Buffer): Uint8Array {
  const out = Buffer.alloc(1 + 4 + body.length);
  out[0] = type;
  out.writeInt32BE(4 + body.length, 1);
  body.copy(out, 5);
  return new Uint8Array(out);
}

const cstr = (s: string) => Buffer.from(`${s}\0`, "utf8");

/** Nom donné à l'instruction « sans nom » d'une connexion. */
export function statementNameFor(handlerId: number): string {
  return `s${handlerId}`;
}

/**
 * Remplace l'instruction sans nom par celle de la connexion dans Parse, Bind, Describe et
 * Close ; tout autre message est rendu tel quel.
 */
export function renameUnnamedStatement(message: Uint8Array, handlerId: number): Uint8Array {
  const buf = Buffer.from(message);
  const type = buf[0];
  const name = statementNameFor(handlerId);
  if (type === T.parse) {
    const [stmt, next] = readCString(buf, 5);
    if (stmt !== "") return message;
    return frame(type, Buffer.concat([cstr(name), buf.subarray(next)]));
  }
  if (type === T.bind) {
    const [portal, afterPortal] = readCString(buf, 5);
    const [stmt, afterStmt] = readCString(buf, afterPortal);
    if (stmt !== "") return message;
    return frame(type, Buffer.concat([cstr(portal), cstr(name), buf.subarray(afterStmt)]));
  }
  if (type === T.describe || type === T.close) {
    const kind = buf[5];
    const [target] = readCString(buf, 6);
    if (kind !== code("S") || target !== "") return message;
    return frame(type, Buffer.concat([Buffer.from([kind]), cstr(name)]));
  }
  return message;
}

/** Message « Close » d'une instruction nommée (préalable à sa redéfinition). */
export function closeStatement(name: string): Uint8Array {
  return frame(T.close, Buffer.concat([Buffer.from([code("S")]), cstr(name)]));
}

/** Après ce message, le portail sans nom de la connexion est en cours : elle garde la main. */
function opensPortalSequence(type: number): boolean {
  return type === T.bind || type === T.execute;
}

/** Fin d'une séquence (Sync, Flush, requête simple, fin de connexion, démarrage de session). */
export function endsRequest(message: Uint8Array): boolean {
  const type = message[0];
  return type === T.sync || type === T.flush || type === T.query || type === T.terminate || type === 0x00;
}

// ---------------------------------------------------------------------------
// File
// ---------------------------------------------------------------------------

/** File de requêtes de la démonstration (voir l'en-tête du fichier). */
export class GroupedQueryQueue {
  private queue: Item[] = [];
  private processing = false;
  /** Connexion prioritaire : séquence Bind/Execute en cours, ou transaction ouverte. */
  private owner: number | null = null;
  private ownerReason: "portail" | "transaction" | null = null;
  private yieldTimer: NodeJS.Timeout | null = null;
  private yielding = false;

  constructor(
    private readonly db: ProtocolDb,
    private readonly log: (line: string) => void = () => {},
  ) {}

  enqueue(handlerId: number, message: Uint8Array, onData: (data: Uint8Array) => void): Promise<number> {
    return new Promise((resolve, reject) => {
      this.queue.push({ handlerId, message, onData, resolve, reject });
      void this.processQueue();
    });
  }

  private next(): Item | undefined {
    if (this.owner === null || this.yielding) return this.queue.shift();
    const index = this.queue.findIndex((item) => item.handlerId === this.owner);
    if (index !== -1) return this.queue.splice(index, 1)[0];
    // Transaction muette pendant que d'autres attendent : relais après un court délai.
    if (this.ownerReason === "transaction" && this.queue.length > 0 && !this.yieldTimer) {
      this.yieldTimer = setTimeout(() => {
        this.yieldTimer = null;
        this.yielding = true;
        this.log(`relais : #${this.owner} reste muet en transaction`);
        void this.processQueue();
      }, TRANSACTION_YIELD_MS);
      this.yieldTimer.unref?.();
    }
    return undefined;
  }

  private async exec(message: Uint8Array, onData: (data: Uint8Array) => void): Promise<number> {
    let bytes = 0;
    await this.db.runExclusive(() =>
      this.db.execProtocolRawStream(message, {
        onRawData: (data: Uint8Array) => {
          bytes += data.length;
          onData(data);
        },
      }),
    );
    return bytes;
  }

  private async processQueue(): Promise<void> {
    if (this.processing) return;
    this.processing = true;
    try {
      for (let item = this.next(); item; item = this.next()) {
        const type = item.message[0];
        let bytes = 0;
        try {
          const message = renameUnnamedStatement(item.message, item.handlerId);
          if (type === T.parse && message !== item.message) {
            // Redéfinition : l'ancienne instruction de la connexion est fermée (réponse ignorée).
            await this.exec(closeStatement(statementNameFor(item.handlerId)), () => {});
          }
          bytes = await this.exec(message, item.onData);
        } catch (err) {
          item.reject(err);
          this.release();
          continue;
        }
        this.updateOwner(item.handlerId, type, item.message);
        this.log(`#${item.handlerId} ${String.fromCharCode(type || 48)} ${bytes} o → priorité ${this.owner ?? "-"}`);
        item.resolve(bytes);
      }
    } finally {
      this.processing = false;
    }
  }

  private updateOwner(handlerId: number, type: number, message: Uint8Array): void {
    if (this.yielding && handlerId !== this.owner) {
      // Pendant un relais, une autre connexion a passé un message ; la priorité reste acquise.
      if (!this.db.isInTransaction()) this.release();
      return;
    }
    if (opensPortalSequence(type) && !endsRequest(message)) {
      this.setOwner(handlerId, "portail");
    } else if (this.db.isInTransaction()) {
      this.setOwner(handlerId, "transaction");
    } else {
      this.release();
    }
  }

  private setOwner(handlerId: number, reason: "portail" | "transaction"): void {
    if (this.owner !== handlerId) this.yielding = false;
    this.owner = handlerId;
    this.ownerReason = reason;
    if (this.yieldTimer) {
      clearTimeout(this.yieldTimer);
      this.yieldTimer = null;
    }
  }

  private release(): void {
    this.owner = null;
    this.ownerReason = null;
    this.yielding = false;
    if (this.yieldTimer) {
      clearTimeout(this.yieldTimer);
      this.yieldTimer = null;
    }
  }

  getQueueLength(): number {
    return this.queue.length;
  }

  /** Connexion fermée : ses messages en attente sont abandonnés. */
  clearQueueForHandler(handlerId: number): void {
    this.queue = this.queue.filter((item) => {
      if (item.handlerId !== handlerId) return true;
      item.reject(new Error("Connexion fermée"));
      return false;
    });
  }

  /** Connexion fermée pendant sa transaction : annulation, puis la file reprend. */
  async clearTransactionIfNeeded(handlerId: number): Promise<void> {
    await this.exec(closeStatement(statementNameFor(handlerId)), () => {}).catch(() => 0);
    if (this.owner !== handlerId) return;
    if (this.db.isInTransaction()) await this.exec(simpleQuery("ROLLBACK"), () => {}).catch(() => 0);
    this.release();
    void this.processQueue();
  }
}

/** Message « requête simple » du protocole Postgres. */
function simpleQuery(sql: string): Uint8Array {
  return frame(T.query, cstr(sql));
}

export type PgliteServer = { url: string; port: number; stop: () => Promise<void> };

/**
 * Sert la base sur 127.0.0.1 (jamais sur le réseau). `port: 0` choisit un port libre.
 * L'URL renvoyée s'utilise comme DATABASE_URL. `DEMO_DB_DEBUG=1` affiche la file.
 */
export async function startPgliteServer(client: PGlite, opts: { port?: number } = {}): Promise<PgliteServer> {
  const server = new PGLiteSocketServer({ db: client, host: "127.0.0.1", port: opts.port ?? 0, maxConnections: 50 });
  const debug = process.env.DEMO_DB_DEBUG === "1" ? (line: string) => console.log(`[base] ${line}`) : undefined;
  // La file d'origine est remplacée avant toute connexion (chaque connexion reçoit la file du serveur).
  (server as unknown as { queryQueue: GroupedQueryQueue }).queryQueue = new GroupedQueryQueue(client, debug);
  await server.start();
  const port = Number(server.getServerConn().split(":").pop());
  return {
    url: `postgres://postgres:postgres@127.0.0.1:${port}/postgres`,
    port,
    stop: () => server.stop(),
  };
}
