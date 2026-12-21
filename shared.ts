export type Role =
  | "solicitante"
  | "comprador"
  | "conferente"
  | "gestor"
  | "financeiro"
  | "auditor"
  | "admin";
export type Actor = {
  id: string;
  name: string;
  role: Role;
  branchId: string;
  finance?: string[];
  managers?: number;
};
export type Action = { type: string } & Record<string, any>;
export type Party = {
  id: string;
  name: string;
  active?: boolean;
  taxId?: string;
  alias?: string;
  email?: string;
  phone?: string;
  postal?: string;
  address?: string;
  city?: string;
  uf?: string;
  contact?: string;
  registration?: string;
  terms?: number;
  rev?: number;
};
export type Supplier = Party;
export type Sale = {
  id: string;
  client: string;
  at: string;
  due: string;
  warehouse: string;
  lines: { sku: string; qty: number; cents: number }[];
  status: "aberta" | "faturada" | "cancelada";
  rev: number;
  payments: { id: string; ref: string; at: string; cents: number }[];
};
export type Budget = {
  id: string;
  name: string;
  month: string;
  cents: number;
  rev: number;
  expenses: { id: string; label: string; at: string; cents: number }[];
};
export type Business = {
  customers: Party[];
  sales: Sale[];
  budgets: Budget[];
  seen: { id: string; who: string }[];
};
export type Item = { sku: string; name: string; active?: boolean };
export type Line = {
  sku: string;
  qty: number;
  cents: number;
  received: number;
  cancelled: number;
};
export type Order = {
  id: string;
  supplierId: string;
  lines: Line[];
  status: "aprovacao" | "aberto" | "parcial" | "concluido" | "cancelado";
  author: string;
  at: string;
  approvals: string[];
  requestId?: string;
  [k: string]: any;
};
export type Receipt = {
  id: string;
  orderId: string;
  warehouse: string;
  lines: {
    sku: string;
    invoice: number;
    count: number;
    damaged: number;
    accepted: number;
    expected?: number;
  }[];
  status: "revisao" | "aprovado" | "devolvido" | "rejeitado";
  author: string;
  at: string;
  note: string;
  decision?: string;
  [k: string]: any;
};
export type Move = {
  id: string;
  at: string;
  sku: string;
  warehouse: string;
  qty: number;
  kind: string;
  author: string;
  orderId?: string;
  receiptId?: string;
  note?: string;
  [k: string]: any;
};
export type Invoice = {
  id: string;
  orderId: string;
  number: string;
  due: string;
  lines: { sku: string; qty: number; cents: number }[];
  status:
    | "bloqueada"
    | "conciliada"
    | "liberada"
    | "baixada"
    | "substituida"
    | "cancelada";
  at: string;
  author: string;
  [k: string]: any;
};
export type RequestDoc = {
  id: string;
  status: string;
  at: string;
  author: string;
  [k: string]: any;
};
export type Issue = {
  id: string;
  orderId: string;
  text: string;
  at: string;
  status: "aberta" | "resolvida";
  owner: string;
  [k: string]: any;
};
export type Restriction = {
  id: string;
  mode: "suspended" | "readonly" | "active";
  denied: string[];
};
export type Member = {
  id: string;
  name: string;
  role: Role;
  finance?: string[];
};
export type Data = {
  business?: Business;
  restrictions?: Restriction[];
  suppliers: Supplier[];
  items: Item[];
  warehouses: string[];
  orders: Order[];
  receipts: Receipt[];
  requests: RequestDoc[];
  issues: Issue[];
  invoices: Invoice[];
  moves: Move[];
  adjustments: any[];
  limitCents: number;
  events: {
    id: string;
    at: string;
    actor: string;
    role: Role;
    type: string;
    message: string;
    userId?: string;
    ref?: string;
    changes?: string[];
  }[];
  jobs: {
    id: string;
    eventId: string;
    payload?: {
      version: 1;
      action: string;
      reference: string;
      orderId?: string;
      items: { sku: string; qty: number; cents?: number }[];
    };
    target: string;
    status: string;
    at: string;
    attempts: number;
    protocol?: string;
    nextAt?: string;
  }[];
};
export type State = { data: Data; version: number; ordersPartial?: boolean };
export type OrderPage = {
  items: Order[];
  nextCursor: string | null;
  version: number;
};
export type Props = {
  queryOrders?: (params: URLSearchParams) => Promise<OrderPage>;
  revision?: number;
  members?: Member[];
  demo?: boolean;
  operations?: () => Promise<{
    requests: number;
    p95: number;
    rejections: number;
    alerts: string[];
  }>;
  data: Data;
  actor: Actor;
  page: string;
  send: (a: Action) => Promise<boolean>;
  go: (page: string, id?: string) => void;
  focusId?: string;
};

// O servidor escolhe o agregado protegido a partir do comando.
export const targets = {
  "buy.submitRequest": "requests",
  "buy.cancelRequest": "requests",
  "buy.reviewRequest": "requests",
  "buy.quote": "requests",
  "buy.choose": "requests",
  "buy.approveOrder": "orders",
  "buy.cancelOrder": "orders",
  "buy.receive": "orders",
  "buy.decide": "receipts",
  "buy.issue": "issues",
  "ledger.invoice": "orders",
  "ledger.cancelInvoice": "invoices",
  "ledger.release": "invoices",
  "ledger.settle": "invoices",
  "ledger.reverse": "invoices",
  "ledger.decide": "adjustments",
  "admin.sync": "jobs",
} as const;
export function documentKey(a: Action) {
  if (!Object.hasOwn(targets, a.type)) return;
  const collection = targets[a.type as keyof typeof targets];
  const id =
    a.type === "buy.receive" || a.type === "ledger.invoice" ? a.orderId : a.id;
  if (typeof id !== "string" || !id || id.length > 120) return;
  return { collection, id };
}
export function documentRevision(data: Data, a: Action) {
  const key = documentKey(a);
  if (!key) return;
  const record = data[key.collection].find((r) => r.id === key.id) as
    { rev?: number } | undefined;
  return record ? (record.rev ?? 0) : undefined;
}
