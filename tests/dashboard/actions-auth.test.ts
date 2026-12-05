/**
 * Garde-fou : chaque action serveur du tableau de bord commence par une barrière d'accès
 * (`requireUser`, `requireOwner`, `requireLeadAccess` ou `requirePermission`). L'interface
 * n'est jamais la barrière : une action peut être appelée directement par n'importe qui.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const DASHBOARD_DIR = path.resolve(import.meta.dirname, "../../src/app/(dashboard)");
const BARRIER = /\b(requireUser|requireOwner|requireLeadAccess|requirePermission)\s*\(/;

function listFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? listFiles(full) : /\.tsx?$/.test(name) ? [full] : [];
  });
}

function isUseServerFile(source: ts.SourceFile): boolean {
  const first = source.statements[0];
  return Boolean(
    first &&
      ts.isExpressionStatement(first) &&
      ts.isStringLiteral(first.expression) &&
      first.expression.text === "use server",
  );
}

function hasModifier(node: ts.Node, kind: ts.SyntaxKind): boolean {
  return ts.canHaveModifiers(node) && (ts.getModifiers(node) ?? []).some((m) => m.kind === kind);
}

/** Actions exportées dont la première instruction n'appelle pas une barrière. */
export function findUnguardedActions(fileName: string, code: string): string[] {
  const source = ts.createSourceFile(fileName, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  if (!isUseServerFile(source)) return [];
  const problems: string[] = [];

  const check = (name: string, body: ts.ConciseBody | undefined) => {
    if (!body || !ts.isBlock(body)) {
      problems.push(`${name} : corps sans bloc`);
      return;
    }
    const first = body.statements[0];
    if (!first || !BARRIER.test(first.getText(source))) problems.push(name);
  };

  for (const statement of source.statements) {
    if (ts.isFunctionDeclaration(statement) && hasModifier(statement, ts.SyntaxKind.ExportKeyword)) {
      check(statement.name?.text ?? "(anonyme)", statement.body);
    }
    if (ts.isVariableStatement(statement) && hasModifier(statement, ts.SyntaxKind.ExportKeyword)) {
      for (const decl of statement.declarationList.declarations) {
        const init = decl.initializer;
        if (init && (ts.isArrowFunction(init) || ts.isFunctionExpression(init))) check(decl.name.getText(source), init.body);
        else problems.push(`${decl.name.getText(source)} : export qui n'est pas une fonction`);
      }
    }
  }
  return problems;
}

describe("actions serveur du tableau de bord", () => {
  const files = listFiles(DASHBOARD_DIR);

  it("trouve les fichiers d'actions", () => {
    const actionFiles = files.filter((f) => readFileSync(f, "utf8").trimStart().startsWith('"use server"'));
    expect(actionFiles.length).toBeGreaterThanOrEqual(3);
  });

  it("chaque action exportée commence par une barrière d'accès", () => {
    const problems = files.flatMap((file) =>
      findUnguardedActions(file, readFileSync(file, "utf8")).map((p) => `${path.relative(DASHBOARD_DIR, file)} → ${p}`),
    );
    expect(problems).toEqual([]);
  });

  it("détecte une action sans barrière (contrôle du contrôle)", () => {
    const bad = `"use server";
      export async function supprimer(form: FormData) {
        const id = form.get("id");
        await requireUser();
      }
      export const fleche = async () => { return 1; };
      export async function bonne(form: FormData) {
        const { user } = await requireLeadAccess(form.get("leadId"));
        return user;
      }`;
    expect(findUnguardedActions("faux.ts", bad)).toEqual(["supprimer", "fleche"]);
    expect(findUnguardedActions("client.tsx", `"use client"; export async function x() {}`)).toEqual([]);
  });
});
