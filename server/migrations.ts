import {procurementSchema,procurementTables} from "./procurement-db.ts";
import {commercialSchema,commercialTables} from "./commercial-db.ts";
import { createHash } from "node:crypto";
import type { Query } from "./db-projections.ts";

const prefix = "zone text NOT NULL,company text NOT NULL,branch text NOT NULL";
const keys = "zone,company,branch";

const policies = `zone=current_setting('edy.zone',true)
 AND company=current_setting('edy.company',true)
 AND branch=current_setting('edy.branch',true)`;
const projected = [
  "edy_orders_v1",
  "edy_lines_v1",
  "edy_moves_v1",
  "edy_payables_v1",
  "edy_settlements_v1",
];
const tables = [
  "edy_evidence_v1",
  "edy_branch_v1",
  "edy_requests_v1",
  ...projected,
];

const lock = "SELECT pg_advisory_xact_lock(13798718,120021)";
const localSetup = [
  `DO $$ BEGIN IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='edy_local_app') THEN
    CREATE ROLE edy_local_app NOLOGIN NOSUPERUSER NOBYPASSRLS;
    END IF;
  END $$`,
  "GRANT USAGE ON SCHEMA public TO edy_local_app",
  "GRANT SELECT,INSERT ON edy_evidence_v1 TO edy_local_app",
  "GRANT SELECT,INSERT,UPDATE ON edy_branch_v1 TO edy_local_app",
  "GRANT SELECT,INSERT ON edy_requests_v1 TO edy_local_app",
  "GRANT SELECT,INSERT,UPDATE,DELETE ON " +
    projected.join(",") +
    " TO edy_local_app",
];

// As versões publicadas são imutáveis. Acrescente novas alterações no fim.
const migrations = [
  {
    version: 1,
    name: "estado e idempotência",
    statements: [
      `CREATE TABLE IF NOT EXISTS edy_branch_v1 (
        zone text NOT NULL, company text NOT NULL, branch text NOT NULL,
        version int NOT NULL CHECK(version>0), data jsonb NOT NULL CHECK(jsonb_typeof(data)='object'),
        PRIMARY KEY(zone,company,branch))`,
      `CREATE TABLE IF NOT EXISTS edy_requests_v1 (
        zone text NOT NULL, company text NOT NULL, branch text NOT NULL,
        actor text NOT NULL, request_id uuid NOT NULL, body_hash text NOT NULL,
        revision integer NOT NULL, message text NOT NULL, PRIMARY KEY(zone,company,branch,actor,request_id),
        FOREIGN KEY(zone,company,branch) REFERENCES edy_branch_v1(zone,company,branch))`,
    ],
  },
  {
    version: 2,
    name: "projeções de compras, estoque e financeiro",
    statements: [
      `CREATE TABLE IF NOT EXISTS edy_orders_v1 (
  ${prefix},order_id text NOT NULL,supplier text NOT NULL,status text NOT NULL,
  PRIMARY KEY (${keys},order_id),
  FOREIGN KEY (${keys}) REFERENCES edy_branch_v1(${keys}))`,
      `CREATE TABLE IF NOT EXISTS edy_lines_v1 (
  ${prefix},order_id text NOT NULL,sku text NOT NULL,qty bigint NOT NULL CHECK(qty>0),
  received bigint NOT NULL CHECK(received>=0),cancelled bigint NOT NULL CHECK(cancelled>=0),
  cents bigint NOT NULL CHECK(cents>0),CHECK(received+cancelled<=qty),
  PRIMARY KEY (${keys},order_id,sku),
  FOREIGN KEY (${keys},order_id) REFERENCES edy_orders_v1(${keys},order_id))`,
      `CREATE TABLE IF NOT EXISTS edy_moves_v1 (
  ${prefix},move_id text NOT NULL,order_id text,sku text NOT NULL,warehouse text NOT NULL,
  kind text NOT NULL,qty bigint NOT NULL,posted_at timestamptz NOT NULL,receipt text,origin text,
  PRIMARY KEY (${keys},move_id),
  FOREIGN KEY (${keys}) REFERENCES edy_branch_v1(${keys}),
  FOREIGN KEY (${keys},order_id,sku) REFERENCES edy_lines_v1(${keys},order_id,sku),
  FOREIGN KEY (${keys},origin) REFERENCES edy_moves_v1(${keys},move_id),
  CHECK(kind<>'devolução' OR (origin IS NOT NULL AND qty<0)),
  CHECK(kind<>'entrada' OR (order_id IS NOT NULL AND qty>0)))`,
      `CREATE TABLE IF NOT EXISTS edy_payables_v1 (
  ${prefix},invoice_id text NOT NULL,order_id text NOT NULL,number text NOT NULL,
  status text NOT NULL,due date NOT NULL,amount_cents bigint NOT NULL CHECK(amount_cents>0),
  PRIMARY KEY (${keys},invoice_id),
  FOREIGN KEY (${keys},order_id) REFERENCES edy_orders_v1(${keys},order_id))`,
      `CREATE TABLE IF NOT EXISTS edy_settlements_v1 (
  ${prefix},invoice_id text NOT NULL,reference text NOT NULL,amount_cents bigint NOT NULL CHECK(amount_cents>0),
  paid_at date NOT NULL,reversed_at timestamptz,PRIMARY KEY (${keys},reference),
  FOREIGN KEY (${keys},invoice_id) REFERENCES edy_payables_v1(${keys},invoice_id))`,
      `CREATE INDEX IF NOT EXISTS edy_sku_balance ON edy_moves_v1(${keys},sku,warehouse,posted_at)`,
      `CREATE INDEX IF NOT EXISTS edy_origin_line ON edy_moves_v1(${keys},order_id,sku)`,
      `CREATE INDEX IF NOT EXISTS edy_due ON edy_payables_v1(${keys},status,due)`,
      `CREATE UNIQUE INDEX IF NOT EXISTS edy_open_payment ON edy_settlements_v1(${keys},invoice_id) WHERE reversed_at IS NULL`,
    ],
  },
  {
    version: 3,
    name: "anexos e paginação de pedidos",
    statements: [
      `CREATE TABLE IF NOT EXISTS edy_evidence_v1 (
  ${prefix}, receipt text NOT NULL, photo bytea NOT NULL CHECK(octet_length(photo) BETWEEN 32 AND 370000),
  PRIMARY KEY (${keys},receipt), FOREIGN KEY (${keys}) REFERENCES edy_branch_v1(${keys}))`,
      `ALTER TABLE edy_orders_v1 ADD COLUMN IF NOT EXISTS document jsonb, ADD COLUMN IF NOT EXISTS created_at timestamptz`,
      `CREATE INDEX IF NOT EXISTS edy_orders_time ON edy_orders_v1(${keys},created_at DESC,order_id DESC)`,
      `CREATE INDEX IF NOT EXISTS edy_orders_status ON edy_orders_v1(${keys},status,created_at DESC,order_id DESC)`,
    ],
  },
  {
    version: 4,
    name: "isolamento por empresa e filial",
    statements: tables.flatMap((table) => [
      `ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY`,
      `ALTER TABLE ${table} FORCE ROW LEVEL SECURITY`,
      `DROP POLICY IF EXISTS edy_scope ON ${table}`,
      `CREATE POLICY edy_scope ON ${table} USING (${policies}) WITH CHECK (${policies})`,
    ]),
    local: localSetup,
  },
  {
    version: 5, name: "documentos individuais e posição persistente",
    statements: [
      "ALTER TABLE edy_orders_v1 ADD COLUMN IF NOT EXISTS sort_key bigint",
      `CREATE INDEX IF NOT EXISTS edy_orders_sequence ON edy_orders_v1(${keys},sort_key,order_id)`,
      `CREATE TABLE IF NOT EXISTS edy_documents_v1 (
       ${prefix},collection text NOT NULL,document_id text NOT NULL,sort_key bigint NOT NULL,
       document jsonb NOT NULL CHECK(jsonb_typeof(document)='object'),
       PRIMARY KEY(${keys},collection,document_id),
       FOREIGN KEY(${keys}) REFERENCES edy_branch_v1(${keys}))`,
      `CREATE INDEX IF NOT EXISTS edy_documents_sequence ON edy_documents_v1(${keys},collection,sort_key,document_id)`,
      "ALTER TABLE edy_documents_v1 ENABLE ROW LEVEL SECURITY",
      "ALTER TABLE edy_documents_v1 FORCE ROW LEVEL SECURITY",
      "DROP POLICY IF EXISTS edy_scope ON edy_documents_v1",
      `CREATE POLICY edy_scope ON edy_documents_v1 USING (${policies}) WITH CHECK (${policies})`
    ], local:["GRANT SELECT,INSERT,UPDATE,DELETE ON edy_documents_v1 TO edy_local_app"]
  },
commercialSchema(prefix,policies),
procurementSchema(prefix,policies),
].map((entry) => ({
  ...entry,
  checksum: createHash("sha256")
    .update(JSON.stringify(entry).replaceAll("\\r\\n", "\\n"))
    .digest("hex"),
}));

async function verifySchema(q: Query, local: boolean, version:number) {
  if (
    local &&
    !(
      await q(
        "SELECT 1 FROM pg_roles WHERE rolname='edy_local_app' AND NOT (rolsuper OR rolbypassrls OR rolcanlogin)",
      )
    ).rows.length
  )
    throw Error(
      "A conta de aplicação local está ausente ou tem privilégios excessivos.",
    );
  const checked =
    await q(`SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    JOIN pg_policy p ON p.polrelid=c.oid
    WHERE n.nspname=current_schema() AND c.relkind='r' AND c.relrowsecurity AND c.relforcerowsecurity
    AND p.polname='edy_scope' AND p.polqual IS NOT NULL AND p.polwithcheck IS NOT NULL`);
  const required=[...tables,...(version>=5?['edy_documents_v1']:[]),...(version>=6?commercialTables:[]),...(version>=7?procurementTables:[])]
  if (required.some((t) => !checked.rows.some((r) => r.relname === t)))
    throw Error("Esquema incompleto ou isolamento de dados inválido.");
  await q("SELECT document,created_at FROM edy_orders_v1 LIMIT 0");
}

// A chamada faz parte da mesma transação que valida e reconcilia os dados.
export async function migrate(q: Query, local: boolean, sourceOnly = false) {
  await q(lock);
  const tracked = (
    await q(
      "SELECT to_regclass('edy_schema_migrations') IS NOT NULL AS present",
    )
  ).rows[0].present;
  if (!tracked && !sourceOnly) {
    await q(`CREATE TABLE edy_schema_migrations(
      version integer PRIMARY KEY CHECK(version>0),name text NOT NULL,checksum text NOT NULL,
      applied_at timestamptz NOT NULL DEFAULT clock_timestamp(),applied_by text NOT NULL DEFAULT current_user)`);
  }
  const history = tracked
    ? (
        await q(
          "SELECT version,name,checksum FROM edy_schema_migrations ORDER BY version",
        )
      ).rows
    : [];
  for (const [idx, row] of history.entries()) {
    const expected = migrations[idx];
    if (
      !expected ||
      row.version !== expected.version ||
      row.name !== expected.name ||
      row.checksum !== expected.checksum
    )
      throw Error(
        "Histórico de migrações incompatível. Confira a versão da aplicação e a origem do banco.",
      );
  }
  if (sourceOnly && tracked && history.length < 4)
    throw Error(
      "Banco com migrações pendentes. Use uma versão compatível para exportar.",
    );
  if (!sourceOnly)
    for (const step of migrations.slice(history.length)) {
      for (const sql of step.statements) await q(sql);
      if (local && "local" in step && step.local) for (const sql of step.local) await q(sql);
      await q(
        "INSERT INTO edy_schema_migrations(version,name,checksum) VALUES ($1,$2,$3)",
        [step.version, step.name, step.checksum],
      );
    }
  await verifySchema(q, local,sourceOnly?history.length:migrations.length);
}
