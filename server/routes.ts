import type { Action, Actor, Data } from "../shared.ts";
import { Problem } from "./db.ts";

export const resources = {
  customers: "customers",
  sales: "sales",
  budgets: "budgets",
  orders: "orders",
  warehouses: "warehouses",
  receipts: "receipts",
  requisitions: "requests",
  invoices: "invoices",
  payables: "invoices",
  "stock-moves": "moves",
  issues: "issues",
  adjustments: "adjustments",
  suppliers: "suppliers",
  products: "items",
  events: "events",
  jobs: "jobs",
} as const;
export const commands: Record<string, string> = {
  "/parties": "biz.party",
  "/sales": "biz.sale",
  "/sales/:id/bill": "biz.bill",
  "/sales/:id/collections": "biz.collect",
  "/sales/:id/cancellations": "biz.cancel",
  "/budgets": "biz.budget",
  "/budgets/:id/expenses": "biz.expense",
  "/orders": "buy.order",
  "/orders/:id/approvals": "buy.approveOrder",
  "/orders/:id/cancellations": "buy.cancelOrder",
  "/orders/:id/receipts": "buy.receive",
  "/receipts/:id/decisions": "buy.decide",
  "/requisitions": "buy.request",
  "/requisitions/:id/quotes": "buy.quote",
  "/requisitions/:id/decisions": "buy.reviewRequest",
  "/requisitions/:id/selection": "buy.choose",
  "/requisitions/:id/submissions": "buy.submitRequest",
  "/requisitions/:id/cancellations": "buy.cancelRequest",
  "/issues/:id/changes": "buy.issue",
  "/suppliers": "buy.supplier",
  "/products": "buy.item",
  "/invoices": "ledger.invoice",
  "/invoices/:id/cancellations": "ledger.cancelInvoice",
  "/payables/:id/releases": "ledger.release",
  "/payables/:id/settlements": "ledger.settle",
  "/payables/:id/reversals": "ledger.reverse",
  "/warehouses": "ledger.warehouse",
  "/transfers": "ledger.transfer",
  "/counts": "ledger.count",
  "/returns": "ledger.return",
  "/adjustments/:id/decisions": "ledger.decide",
  "/settings/access": "admin.access",
  "/settings/limit": "admin.limit",
  "/reports/exports": "report.export",
  "/jobs/:id/attempts": "admin.sync",
};

export function mapCommand(input: unknown, type?: string, id?: string): Action {
  if (!input || typeof input !== "object" || Array.isArray(input))
    throw new Problem(400, "Envie um objeto JSON.");
  const a = input as Action;
  if (!type) return a;
  const field = type === "buy.receive" ? "orderId" : "id";
  if (
    (a.type !== undefined && a.type !== type) ||
    (id && a[field] !== undefined && a[field] !== id)
  )
    throw new Problem(400, "Ação ou identificador diverge da rota.");
  return id ? { ...a, type, [field]: id } : { ...a, type };
}

export function paginate(
  data: Data,
  actor: Actor,
  version: number,
  name: keyof typeof resources,
  params: Record<string, unknown>,
  id?: string,
) {
  const rows: Record<string, any>[] =
    name === "warehouses"
      ? data.warehouses.map((id) => ({ id, name: id }))
      : name === "customers" || name === "sales" || name === "budgets"
        ? (data.business?.[name] ?? [])
        : data[resources[name]];
  if (id) {
    const item = rows.find((r) => (r.id ?? r.sku) === id);
    if (!item) throw new Problem(404, "Registro indisponível.");
    return { item, version };
  }
  const { status, limit, token, start } = pageWindow(
    params,
    actor,
    name,
    version,
  );
  const filtered = rows
    .filter((o) => !status || o.status === status)
    .sort(
      (a, b) =>
        String(b.at ?? "").localeCompare(String(a.at ?? "")) ||
        String(b.id ?? b.sku).localeCompare(String(a.id ?? a.sku)),
    );
  const end = start + Number(limit);
  return {
    items: filtered.slice(start, end),
    nextCursor: end < filtered.length ? token(end) : null,
    version,
  };
}

export function openapi(demo: boolean) {
  const paths: Record<string, Record<string, unknown>> = {};
  function add(
    path: string,
    method: string,
    summary: string,
    headers: string[] = [],
    params: object[] = [],
    fields: string[] = [],
  ) {
    const name = path.replace(":id", "{id}");
    const parameters: object[] = headers.map((key) => ({
      name: key,
      in: "header",
      required: true,
      schema: { type: "string" },
    }));
    if (headers.includes("Idempotency-Key"))
      parameters.push({
        name: "Prefer",
        in: "header",
        required: false,
        schema: { type: "string", enum: ["return=changes"] },
        description:
          "Com mergeOrders=true, combinar os pedidos novos ou atualizados por ID e substituir as demais listas. Repetições devolvem o estado completo.",
      });
    if (path.includes(":id"))
      parameters.push({
        name: "id",
        in: "path",
        required: true,
        schema: { type: "string" },
      });
    const response = {
      description: "Operação concluída",
      content: { "application/json": { schema: { type: "object" } } },
    };
    const error = {
      description: "Erro de validação ou autorização",
      content: {
        "application/json": {
          schema: { type: "object", properties: { error: { type: "string" } } },
        },
      },
    };
    const properties = Object.fromEntries(
      fields.map((key) => [key, { type: "string" }]),
    );
    const requestBody =
      method === "post"
        ? {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties,
                  required: fields,
                  additionalProperties: true,
                },
              },
            },
          }
        : undefined;
    paths[name] ??= {};
    paths[name][method] = {
      summary,
      parameters: [...parameters, ...params],
      requestBody,
      responses: { 200: response, default: error },
    };
  }
  add("/session", "get", "Sessão e perfis disponíveis");
  if (demo)
    add(
      "/login",
      "post",
      "Selecionar perfil de demonstração",
      [],
      [],
      ["userId"],
    );
  add("/logout", "post", "Sair", ["X-CSRF"]);
  add("/branch", "post", "Mudar de filial", ["X-CSRF"], [], ["branchId"]);
  add(
    "/operations",
    "get",
    "Saúde da API e alertas da fila para administração",
    ["X-Branch"],
  );
  add("/state", "get", "Estado autorizado da filial", ["X-Branch"]);
  const h = ["X-CSRF", "X-Branch", "If-Match", "Idempotency-Key"];
  add("/action", "post", "Comando de domínio", h, [], ["type"]);
  for (const name of Object.keys(resources)) {
    add(
      "/" + name,
      "get",
      "Listar " + name,
      ["X-Branch"],
      ["limit", "cursor", "status", ...(name === "orders" ? ["q"] : [])].map(
        (key) => ({
          name: key,
          in: "query",
          schema:
            key === "limit"
              ? { type: "integer", minimum: 1, maximum: 100 }
              : { type: "string" },
        }),
      ),
    );
    add("/" + name + "/:id", "get", "Detalhar " + name, ["X-Branch"]);
  }
  for (const [path, type] of Object.entries(commands))
    add(path, "post", type, h);
  paths["/evidence/{branch}/{id}"] = {
    get: {
      summary: "Foto de recebimento na filial da sessão",
      parameters: ["branch", "id"].map((name) => ({
        name,
        in: "path",
        required: true,
        schema: { type: "string" },
      })),
      responses: {
        200: {
          description: "Foto",
          content: {
            "image/jpeg": { schema: { type: "string", format: "binary" } },
          },
        },
        403: { description: "Sem acesso" },
        404: { description: "Ausente" },
      },
    },
  };
  return {
    openapi: "3.1.0",
    info: {
      title: "EDY Enterprise",
      version: "1.0.0-rc.3",
      description:
        "Sessão HTTP em cookie. Informe If-Match com a versão da filial entre aspas e Idempotency-Key com UUID. As rotas de domínio inferem type pelo caminho. Campos da ação são validados pelo domínio.",
    },
    servers: [{ url: "/api/v1" }],
    paths,
  };
}
export function pageWindow(
  params: Record<string, unknown>,
  actor: Actor,
  name: string,
  version: number,
) {
  const { status, limit = "50", cursor, q } = params;
  if (
    q !== undefined &&
    (typeof q !== "string" || q.length > 128 || name !== "orders")
  )
    throw new Problem(400, "Informe um termo de busca com até 128 caracteres.");
  if (
    typeof limit !== "string" ||
    !/^([1-9][0-9]?|100)$/.test(limit) ||
    (status !== undefined && typeof status !== "string")
  )
    throw new Problem(400, "Use limite de 1 a 100 e um único estado.");
  const token = (offset: number) =>
    Buffer.from(
      JSON.stringify([
        offset,
        actor.id,
        actor.role,
        actor.branchId,
        name,
        status,
        q,
        version,
      ]),
    ).toString("base64url");
  let start = 0;
  if (cursor !== undefined) {
    if (typeof cursor !== "string" || cursor.length > 1024)
      throw new Problem(400, "Cursor inválido.");
    try {
      start = JSON.parse(Buffer.from(cursor, "base64url").toString())[0];
    } catch {
      throw new Problem(400, "Cursor inválido.");
    }
    if (!Number.isSafeInteger(start) || start < 0 || token(start) !== cursor)
      throw new Problem(
        409,
        "Contexto da lista alterado. Reinicie a consulta.",
      );
  }
  return { start, status, limit: Number(limit), token, q };
}
