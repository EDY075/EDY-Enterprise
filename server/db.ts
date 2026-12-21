import { splitExisting } from "./procurement-db.ts";
import { documentKey, documentRevision } from "../shared.ts";
import { saveBusiness } from "./commercial-db.ts";
import {
  metadata,
  persistDocuments,
  baseline as snapshotDocs,
  hydrate,
  orderSearch,
} from "./db-documents.ts";
import { saveEvidence, packEvidence } from "./evidence.ts";
import { migrate } from "./migrations.ts";
import { project, setContext, verify } from "./db-projections.ts";
import { PGlite } from "@electric-sql/pglite";
import pg from "pg";
import {
  existsSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  unlinkSync,
} from "node:fs";
import { resolve } from "node:path";
import { createHash } from "node:crypto";
import type { Actor, Action, State, Data } from "../shared.ts";

export type Branch = { id: string; name: string; company: string };
export type Execute = (data: Data, actor: Actor, action: Action) => string;
type Query = (sql: string, params?: unknown[]) => Promise<{ rows: any[] }>;
type Driver = {
  atomic<T>(fn: (query: Query) => Promise<T>): Promise<T>;
  close(): Promise<void>;
};

export class Problem extends Error {
  statusCode: number;
  constructor(code: number, message: string) {
    super(message);
    this.statusCode = code;
  }
}

// O PGlite em disco requer um único processo por diretório.
function reserve(dir: string) {
  mkdirSync(dir, { recursive: true });
  const file = resolve(dir, "edy.pid");
  const release = () => {
    if (readFileSync(file, "utf8") === String(process.pid)) unlinkSync(file);
  };
  try {
    writeFileSync(file, String(process.pid), { flag: "wx" });
  } catch (e: any) {
    if (e.code !== "EEXIST") throw e;
    const pid = Number(readFileSync(file, "utf8"));
    try {
      process.kill(pid, 0);
    } catch (err: any) {
      if (err.code === "ESRCH") {
        unlinkSync(file);
        writeFileSync(file, String(process.pid), { flag: "wx" });
        return release;
      }
      throw err;
    }
    throw new Error(
      "Banco local em uso. Encerre a outra instância ou escolha outro EDY_DATA_DIR.",
    );
  }
  return release;
}

async function connect(dir: string, url?: string): Promise<Driver> {
  if (url) {
    const db = new pg.Pool({
      connectionString: url,
      max: 8,
      connectionTimeoutMillis: 8000,
    });
    db.on("error", () =>
      console.error("Conexão ociosa do PostgreSQL encerrada."),
    );
    return {
      async atomic(fn) {
        const client = await db.connect();
        try {
          await client.query("BEGIN");
          const result = await fn((sql, p = []) => client.query(sql, p));
          await client.query("COMMIT");
          return result;
        } catch (e) {
          await client.query("ROLLBACK").catch(() => undefined);
          throw e;
        } finally {
          client.release();
        }
      },
      close: () => db.end(),
    };
  }
  const memory = dir === ":memory:";
  const unlock = memory ? () => {} : reserve(dir);
  try {
    const lite = new PGlite(memory ? undefined : resolve(dir, "pg"));
    await lite.waitReady;
    return {
      atomic: (fn) =>
        lite.transaction((tx) => fn((sql, p = []) => tx.query(sql, p))),
      close: async () => {
        try {
          await lite.close();
        } finally {
          unlock();
        }
      },
    };
  } catch (e) {
    unlock();
    throw e;
  }
}

export function empty(): Data {
  return {
    suppliers: [],
    items: [],
    warehouses: ["Principal"],
    orders: [],
    receipts: [],
    requests: [],
    issues: [],
    invoices: [],
    moves: [],
    adjustments: [],
    limitCents: 0,
    events: [],
    jobs: [],
  };
}

export async function openStore(opts: {
  dir: string;
  url?: string;
  demo: boolean;
  branches: Branch[];
  seed: (id: string) => Data;
  execute: Execute;
  sourceOnly?: boolean;
}) {
  if (
    opts.sourceOnly &&
    !opts.url &&
    (opts.dir === ":memory:" ||
      !existsSync(resolve(opts.dir, "pg", "PG_VERSION")))
  )
    throw Error("Banco de origem local ausente.");
  const driver = await connect(opts.dir, opts.url);
  const zone = opts.demo ? "demo" : "oidc";
  function key(branchId: string) {
    const branch = opts.branches.find((b) => b.id === branchId);
    if (!branch) throw new Problem(403, "Filial não autorizada.");
    return [zone, branch.company, branch.id];
  }
  const scope = "zone=$1 AND company=$2 AND branch=$3";
  const select = "SELECT version, data FROM edy_branch_v1 WHERE " + scope;
  const history =
    "SELECT actor,request_id,body_hash,revision,message FROM edy_requests_v1 WHERE " +
    scope;
  try {
    await driver.atomic(async (q) => {
      if (
        opts.url &&
        (
          await q(
            "SELECT 1 FROM pg_roles WHERE rolname=current_user AND (rolsuper OR rolbypassrls)",
          )
        ).rows.length
      )
        throw Error("Use conta PostgreSQL sem superusuário nem BYPASSRLS.");
      if (
        opts.url &&
        (await q("SHOW server_encoding")).rows[0].server_encoding !== "UTF8"
      )
        throw new Error("O PostgreSQL de destino deve usar UTF8.");
      await migrate(q, !opts.url, opts.sourceOnly);
      for (const b of opts.branches) {
        const ids = key(b.id);
        await setContext(q, ids, !opts.url);
        if (opts.sourceOnly) {
          if (
            !(await q("SELECT 1 FROM edy_branch_v1 WHERE " + scope, ids)).rows
              .length
          )
            throw Error("Filial ausente na origem.");
          continue;
        }
        let current = (await q(select + " FOR UPDATE", ids)).rows[0];
        if (!current) {
          const data = opts.demo ? opts.seed(b.id) : empty();
          const inserted = await q(
            "INSERT INTO edy_branch_v1 VALUES ($1,$2,$3,1,$4::jsonb) ON CONFLICT DO NOTHING RETURNING version",
            [...ids, metadata(data)],
          );
          if (inserted.rows.length) current = { version: 1, data };
        }
        const snapshot =
          current ?? (await q(select + " FOR UPDATE", ids)).rows[0];
        if (!Array.isArray(snapshot.data.orders)) {
          if (snapshot.data.storageVersion !== 5)
            throw Error("Versão de dados incompatível.");
          await splitExisting(q, ids);
          continue;
        }
        await saveBusiness(q, ids, snapshot.data.business);
        await saveEvidence(q, ids, snapshot.data);
        await persistDocuments(q, ids, snapshot.data, snapshot.version);
        await project(q, ids, snapshot.data);
        await q("UPDATE edy_branch_v1 SET data=$4::jsonb WHERE " + scope, [
          ...ids,
          metadata(snapshot.data),
        ]);
      }
    });
  } catch (e) {
    await driver.close();
    throw e;
  }

  return {
    close: driver.close,
    restriction: (actor: Actor) =>
      driver.atomic(async (q) => {
        const ids = key(actor.branchId);
        await setContext(q, ids, !opts.url);
        const meta = (
          await q(
            "SELECT data->'restrictions' AS rules FROM edy_branch_v1 WHERE " +
              scope,
            ids,
          )
        ).rows[0];
        if (!meta) throw new Problem(403, "Filial indisponível.");
        return (meta.rules as Data["restrictions"])?.find(
          (r) => r.id === actor.id,
        );
      }),
    listOrders: (
      branch: string,
      window: (version: number) => {
        start: number;
        limit: number;
        status: unknown;
        q?: string;
        token: (position: number) => string;
      },
    ) =>
      driver.atomic(async (q) => {
        const ids = key(branch);
        await setContext(q, ids, !opts.url);
        const { version } = (
          await q(
            "SELECT version FROM edy_branch_v1 WHERE " + scope + " FOR SHARE",
            ids,
          )
        ).rows[0];
        const { start, limit, status, token, q: search } = window(version);
        const values: unknown[] = [...ids, start, limit + 1];
        let filter = status ? " AND status=$6" : "";
        if (status) values.push(status);
        if (search?.trim()) filter += orderSearch(values.push(search.trim()));
        const { rows } = await q(
          "SELECT document FROM edy_orders_v1 WHERE " +
            scope +
            filter +
            " ORDER BY created_at DESC,order_id DESC LIMIT $5 OFFSET $4",
          values,
        );
        return {
          version,
          items: rows.slice(0, limit).map((r) => r.document),
          nextCursor: rows.length > limit ? token(start + limit) : null,
        };
      }),
    evidence: (branch: string, receipt: string) =>
      driver.atomic(async (q) => {
        const ids = key(branch);
        await setContext(q, ids, !opts.url);
        const file = (
          await q(
            "SELECT photo FROM edy_evidence_v1 WHERE " +
              scope +
              " AND receipt=$4",
            [...ids, receipt],
          )
        ).rows[0];
        return file ? Buffer.from(file.photo) : null;
      }),
    read: (branch: string, workspace = false): Promise<State> =>
      driver.atomic(async (q) => {
        const ids = key(branch);
        await setContext(q, ids, !opts.url);
        const row = (await q(select + " FOR SHARE", ids)).rows[0];
        if (await hydrate(q, ids, row.data, undefined, workspace))
          row.ordersPartial = true;
        return row;
      }),
    apply: (
      actor: Actor,
      action: Action,
      version: number,
      requestId: string,
      returnChanges = false,
    ) =>
      driver.atomic(async (q) => {
        if (opts.sourceOnly)
          throw new Problem(403, "Abertura somente para exportação.");
        const ids = key(actor.branchId);
        await setContext(q, ids, !opts.url);
        const state: State = (await q(select + " FOR UPDATE", ids)).rows[0];
        const restriction = state.data.restrictions?.find(
          (r) => r.id === actor.id,
        );
        if (
          restriction &&
          (restriction.mode !== "active" ||
            restriction.denied.includes(action.type) ||
            (["biz.expense", "biz.collect"].includes(action.type) &&
              restriction.denied.includes("ledger.settle")))
        )
          throw new Problem(403, "Acesso restrito nesta filial.");
        const hash = createHash("sha256")
          .update(JSON.stringify([actor.role, action]))
          .digest("hex");
        const args = [...ids, actor.id, requestId];
        const prior = (
          await q(history + " AND actor=$4 AND request_id=$5", args)
        ).rows[0];
        if (prior) {
          if (prior.body_hash !== hash)
            throw new Problem(
              409,
              "Chave de repetição usada para outra operação.",
            );
          await hydrate(q, ids, state.data);
          return {
            ...state,
            message: prior.message,
            replayed: true,
            changedOrderIds: undefined,
            revision: prior.revision,
          };
        }
        const target = documentKey(action);
        const independent =
          (!!target ||
            ([
              "biz.collect",
              "biz.bill",
              "biz.cancel",
              "biz.budget",
              "biz.expense",
              "biz.party",
            ].includes(action.type) &&
              typeof action.id === "string" &&
              !!action.id)) &&
          Number.isSafeInteger(action.rev) &&
          version > 0 &&
          version < state.version;
        const stale = state.version !== version;
        if (stale && !independent)
          throw new Problem(
            412,
            "O registro foi alterado. Atualize a tela e revise os dados.",
          );
        const partial = await hydrate(
          q,
          ids,
          state.data,
          returnChanges && !stale ? action : undefined,
        );
        if (
          target &&
          action.rev !== undefined &&
          (!Number.isSafeInteger(action.rev) ||
            documentRevision(state.data, action) !== action.rev)
        )
          throw new Problem(
            412,
            "O documento foi alterado. Atualize os dados.",
          );
        if (stale && !target) {
          const b = state.data.business!;
          const rows =
            action.type === "biz.party"
              ? action.kind === "supplier"
                ? state.data.suppliers
                : b.customers
              : ["biz.budget", "biz.expense"].includes(action.type)
                ? b.budgets
                : b.sales;
          const row = rows.find((r) => r.id === action.id);
          if (!row || (row.rev ?? 0) !== action.rev)
            throw new Problem(
              412,
              "O documento foi alterado. Atualize os dados.",
            );
        }
        const docs = snapshotDocs(state.data);
        const baseline = new Map(
          state.data.orders.map((o) => [o.id, JSON.stringify(o)]),
        );
        let message: string;
        try {
          message = opts.execute(state.data, actor, action);
          await saveEvidence(q, ids, state.data);
        } catch (err) {
          if (!(err instanceof Error) || err.constructor !== Error)
            throw new Problem(422, "Verifique os dados informados.");
          throw new Problem(422, err.message);
        }
        state.version++;
        const changed = new Set(
          state.data.orders
            .filter((o) => baseline.get(o.id) !== JSON.stringify(o))
            .map((o) => o.id),
        );
        if (target?.collection === "orders") changed.add(target.id);
        for (const row of state.data.orders)
          if (changed.has(row.id)) Object.assign(row, { rev: state.version });
        if (action.type.startsWith("biz."))
          await saveBusiness(q, ids, state.data.business);
        const documents = await persistDocuments(
          q,
          ids,
          state.data,
          state.version,
          docs,
        );
        await project(q, ids, state.data, false, changed, {
          documents,
          partial,
          version: state.version,
        });
        await q(
          "UPDATE edy_branch_v1 SET version=$4,data=$5::jsonb WHERE " + scope,
          [...ids, state.version, metadata(state.data)],
        );
        await q(
          "INSERT INTO edy_requests_v1 VALUES ($1,$2,$3,$4,$5,$6,$7,$8)",
          [...args, hash, state.version, message],
        );
        return {
          ...state,
          message,
          revision: state.version,
          replayed: false,
          changedOrderIds: stale ? undefined : changed,
        };
      }),
    dump: () =>
      driver.atomic(async (q) => {
        const branches = [];
        for (const b of opts.branches) {
          const ids = key(b.id);
          await setContext(q, ids, !opts.url);
          const row = (await q(select + " FOR SHARE", ids)).rows[0];
          await hydrate(q, ids, row.data);
          await verify(q, ids, row.data);
          await packEvidence(q, ids, row.data);
          const requests = (await q(history + " ORDER BY revision", ids)).rows;
          branches.push({ branch: b, ...row, requests });
        }
        return { format: "edy-1", zone, branches };
      }),
    restore: (backup: unknown) =>
      driver.atomic(async (q) => {
        if (opts.sourceOnly)
          throw new Problem(403, "Abertura somente para exportação.");
        const source = structuredClone(backup) as {
          format: string;
          zone: string;
          branches: any[];
        };
        if (
          !source ||
          source.format !== "edy-1" ||
          source.zone !== zone ||
          !Array.isArray(source.branches) ||
          source.branches.length !== opts.branches.length
        )
          throw new Error("Cópia incompatível.");
        for (const b of opts.branches) {
          const row = source.branches.find(
            (r) => r.branch.id === b.id && r.branch.company === b.company,
          );
          if (
            !row ||
            !Number.isInteger(row.version) ||
            !Array.isArray(row.requests) ||
            row.requests.length !== row.version - 1 ||
            !Object.keys(empty()).every((k) =>
              k === "limitCents"
                ? Number.isSafeInteger(row.data[k])
                : Array.isArray(row.data[k]),
            )
          )
            throw new Error("Filial ausente ou inválida.");
          const ids = key(b.id);
          await setContext(q, ids, !opts.url);
          if ((await q(select + " FOR UPDATE", ids)).rows[0].version !== 1)
            throw new Error("Destino já utilizado.");
          await saveEvidence(q, ids, row.data, true);
          await q(
            "UPDATE edy_branch_v1 SET version=$4,data=$5::jsonb WHERE " + scope,
            [...ids, row.version, metadata(row.data)],
          );
          await persistDocuments(
            q,
            ids,
            row.data,
            row.version,
            undefined,
            true,
          );
          await saveBusiness(q, ids, row.data.business, true);
          await project(q, ids, row.data, true);
          for (const r of row.requests) {
            await q(
              "INSERT INTO edy_requests_v1 VALUES ($1,$2,$3,$4,$5,$6,$7,$8)",
              [
                ...ids,
                r.actor,
                r.request_id,
                r.body_hash,
                r.revision,
                r.message,
              ],
            );
          }
        }
      }),
  };
}

export type Store = Awaited<ReturnType<typeof openStore>>;
