/**
 * File de requêtes de la base de démonstration (PGlite partagée par plusieurs connexions) :
 * instructions renommées par connexion, séquences Bind/Execute gardées ensemble, jamais
 * d'interblocage, et un vrai serveur sur socket qui tient la charge de plusieurs pools
 * `postgres` neufs (chargement des types d'énumération, transaction en premier).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import postgres from "postgres";
import { PGlite } from "@electric-sql/pglite";
import {
  GroupedQueryQueue,
  TRANSACTION_YIELD_MS,
  endsRequest,
  renameUnnamedStatement,
  startPgliteServer,
  type PgliteServer,
  type ProtocolDb,
} from "../../scripts/lib/pglite-server";

// --- Messages du protocole -------------------------------------------------------

const cstr = (s: string) => Buffer.from(`${s}\0`);
function frame(type: string, body: Buffer): Uint8Array {
  const out = Buffer.alloc(5 + body.length);
  out[0] = type.charCodeAt(0);
  out.writeInt32BE(4 + body.length, 1);
  body.copy(out, 5);
  return new Uint8Array(out);
}
const parse = (name: string, sql: string) => frame("P", Buffer.concat([cstr(name), cstr(sql), Buffer.from([0, 0])]));
const bind = (portal: string, stmt: string) => frame("B", Buffer.concat([cstr(portal), cstr(stmt), Buffer.from([0, 0, 0, 0, 0, 0])]));
const describeMsg = (kind: "S" | "P", name: string) => frame("D", Buffer.concat([Buffer.from(kind), cstr(name)]));
const execute = () => frame("E", Buffer.concat([cstr(""), Buffer.from([0, 0, 0, 0])]));
const sync = () => frame("S", Buffer.alloc(0));
const flush = () => frame("H", Buffer.alloc(0));
const query = (sql: string) => frame("Q", cstr(sql));

/** Nom d'instruction lu dans un message Parse / Bind / Describe. */
function statementOf(message: Uint8Array): string {
  const buf = Buffer.from(message);
  const at = (offset: number) => buf.toString("utf8", offset, buf.indexOf(0, offset));
  if (buf[0] === 0x50) return at(5);
  if (buf[0] === 0x42) return at(buf.indexOf(0, 5) + 1);
  if (buf[0] === 0x44 || buf[0] === 0x43) return at(6);
  return "";
}

function fakeDb(log: string[], inTransaction = () => false): ProtocolDb {
  return {
    isInTransaction: inTransaction,
    runExclusive: async (fn: () => Promise<unknown>) => fn(),
    execProtocolRawStream: async (message: Uint8Array) => {
      log.push(`${String.fromCharCode(message[0])}:${statementOf(message)}`);
      return undefined as never;
    },
  } as unknown as ProtocolDb;
}

const noop = () => {};

// --------------------------------------------------------------------------------

describe("réécriture des messages", () => {
  it("l'instruction sans nom devient celle de la connexion ; le reste est intact", () => {
    expect(statementOf(renameUnnamedStatement(parse("", "select 1"), 7))).toBe("s7");
    expect(statementOf(renameUnnamedStatement(bind("", ""), 7))).toBe("s7");
    expect(statementOf(renameUnnamedStatement(describeMsg("S", ""), 7))).toBe("s7");
    const portal = describeMsg("P", "");
    expect(renameUnnamedStatement(portal, 7)).toBe(portal);
    const named = parse("q1", "select 1");
    expect(renameUnnamedStatement(named, 7)).toBe(named);
    // La requête et la longueur sont recalculées correctement.
    const renamed = Buffer.from(renameUnnamedStatement(parse("", "select 42"), 12));
    expect(renamed.readInt32BE(1)).toBe(renamed.length - 1);
    expect(renamed.toString("utf8")).toContain("select 42");
  });

  it("fin de séquence : Sync, Flush, requête simple, démarrage", () => {
    for (const m of [sync(), flush(), query("select 1"), new Uint8Array([0, 0, 0, 8])]) expect(endsRequest(m)).toBe(true);
    for (const m of [parse("", "x"), bind("", ""), execute()]) expect(endsRequest(m)).toBe(false);
  });
});

describe("GroupedQueryQueue", () => {
  it("garde ensemble Bind/Execute/Sync d'une connexion (portail sans nom)", async () => {
    const log: string[] = [];
    const queue = new GroupedQueryQueue(fakeDb(log));
    await Promise.all([
      queue.enqueue(1, bind("", ""), noop),
      queue.enqueue(2, bind("", ""), noop),
      queue.enqueue(1, execute(), noop),
      queue.enqueue(2, execute(), noop),
      queue.enqueue(1, sync(), noop),
      queue.enqueue(2, sync(), noop),
    ]);
    expect(log).toEqual(["B:s1", "E:", "S:", "B:s2", "E:", "S:"]);
  });

  it("deux connexions entrelacées gardent chacune leur instruction", async () => {
    const log: string[] = [];
    const queue = new GroupedQueryQueue(fakeDb(log));
    await Promise.all([
      queue.enqueue(1, parse("", "select 1"), noop),
      queue.enqueue(2, parse("", "select 2"), noop),
      queue.enqueue(1, bind("", ""), noop),
      queue.enqueue(1, execute(), noop),
      queue.enqueue(1, sync(), noop),
    ]);
    // Chaque Parse ferme d'abord l'ancienne instruction de la connexion (C:s1, C:s2).
    expect(log).toEqual(["C:s1", "P:s1", "C:s2", "P:s2", "B:s1", "E:", "S:"]);
  });

  it("aucun interblocage : une connexion qui attend l'autre après un Flush ne bloque rien", async () => {
    const log: string[] = [];
    const queue = new GroupedQueryQueue(fakeDb(log));
    await queue.enqueue(1, parse("", "select role"), noop);
    await queue.enqueue(1, describeMsg("S", ""), noop);
    await queue.enqueue(1, flush(), noop);
    // La connexion 1 attend le chargement des types, fait par la connexion 2.
    const other = Promise.all([
      queue.enqueue(2, parse("", "select types"), noop),
      queue.enqueue(2, bind("", ""), noop),
      queue.enqueue(2, execute(), noop),
      queue.enqueue(2, sync(), noop),
    ]);
    await expect(Promise.race([other.then(() => "ok"), new Promise((r) => setTimeout(() => r("bloqué"), 1000))])).resolves.toBe("ok");
    await queue.enqueue(1, bind("", ""), noop);
    expect(log.at(-1)).toBe("B:s1");
  });

  it("transaction : priorité à sa connexion, puis relais si elle reste muette", async () => {
    const log: string[] = [];
    let inTx = false;
    const queue = new GroupedQueryQueue(fakeDb(log, () => inTx));
    inTx = true;
    await queue.enqueue(1, query("BEGIN"), noop);
    const started = Date.now();
    await queue.enqueue(2, query("select 1"), noop);
    expect(Date.now() - started).toBeGreaterThanOrEqual(TRANSACTION_YIELD_MS - 20);
    expect(log).toEqual(["Q:", "Q:"]);
  });
});

describe("base PGlite servie sur socket", () => {
  let client: PGlite;
  let server: PgliteServer;

  beforeAll(async () => {
    client = new PGlite();
    await client.exec(`
      create type role_demo as enum ('proprietaire', 'employe');
      create table personnes (id int primary key, role role_demo not null, nom text);
    `);
    server = await startPgliteServer(client);
  });

  afterAll(async () => {
    await server.stop();
    await client.close();
  });

  it("écoute uniquement sur 127.0.0.1", () => {
    expect(server.url).toMatch(/^postgres:\/\/postgres:postgres@127\.0\.0\.1:\d+\/postgres$/);
  });

  // Comme l'application en démonstration (DATABASE_FETCH_TYPES=0) : sinon le pilote charge les
  // types par une autre connexion, dans une transaction qu'il annule — ce qui, sur la session
  // unique de PGlite, annulerait aussi celle de l'application.
  it("plusieurs pools neufs, énumérations et transaction en premier : tout aboutit", async () => {
    const pools = [0, 1, 2].map(() => postgres(server.url, { prepare: false, max: 3, connect_timeout: 10, fetch_types: false }));
    try {
      // Une transaction comme toute première requête d'un pool neuf (comme Next au démarrage).
      await pools[0].begin(async (tx) => {
        await tx`insert into personnes (id, role, nom) values (0, 'proprietaire', 'zéro')`;
        await tx`select role from personnes where id = 0`;
      });
      await Promise.all(
        Array.from({ length: 30 }, (_, i) => pools[(i + 1) % 3]`insert into personnes (id, role, nom) values (${i + 1}, ${i % 2 ? "employe" : "proprietaire"}, ${`p${i + 1}`})`),
      );
      const rows = await Promise.all(
        Array.from({ length: 31 }, (_, i) => pools[i % 3]`select nom, role from personnes where id = ${i}`),
      );
      expect(rows.map((r) => r[0]?.nom)).toEqual(["zéro", ...Array.from({ length: 30 }, (_, i) => `p${i + 1}`)]);
    } finally {
      await Promise.all(pools.map((p) => p.end({ timeout: 1 })));
    }
  }, 30_000);
});
