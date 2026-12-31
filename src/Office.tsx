import { Grid } from "./Grid";
import { due, sum } from "../server/business";
import Administration from "./Administration";
import { gap } from "./gap";
import { useState } from "react";
import type { Props, Data, Role } from "../shared";
import { Download, Check, Search, SlidersHorizontal } from "lucide-react";
const money = (n: number) =>
  (n / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const dt = (s: string) =>
  new Date(s).toLocaleString("pt-BR", {
    dateStyle: "short",
    timeStyle: "short",
  });
const short = (s: string) => s.slice(0, 10).split("-").reverse().join("/");
const norm = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
const total = (lines: { qty: number; cents: number }[]) =>
  lines.reduce((sum, l) => sum + l.cents * l.qty, 0);
const labels: Record<string, string> = {
  approvals: "Conferências",
  orders: "Compras",
  issues: "Pendências",
  stock: "Estoque",
  invoices: "Faturas",
  payments: "Financeiro",
  receipts: "Recebimentos",
  requests: "Requisições",
  settings: "Integrações",
};
type Task = {
  page: string;
  id: string;
  ref: string;
  name: string;
  info: string;
  detail: string;
  at: string;
  alert: boolean;
  button: string;
  orderId?: string;
};
function tasks(d: Data, role: Role) {
  const all: Task[] = [];
  const show = (...roles: Role[]) =>
    roles.includes(role) || ["admin", "auditor"].includes(role);
  const supplier = (id: string) =>
    d.suppliers.find((s) => s.id === id)?.name || id;
  for (const r of d.receipts.filter((t) => t.status === "revisao")) {
    const order = d.orders.find((o) => o.id === r.orderId)!;
    const diff = r.lines.some(gap);
    if (show("gestor"))
      all.push({
        id: r.id,
        ref: r.orderId,
        page: "approvals",
        name: supplier(order.supplierId),
        detail: r.note || "Confira a entrega antes de autorizar a entrada.",
        info: diff ? "Divergência" : "Conferido",
        at: r.at,
        alert: diff,
        button: "Revisar entrega",
        orderId: r.orderId,
      });
  }
  for (const order of d.orders) {
    const o = {
      id: order.id,
      ref: order.id,
      name: supplier(order.supplierId),
      at: order.at,
      orderId: order.id,
    };
    if (order.status === "aprovacao" && show("gestor", "comprador"))
      all.push({
        ...o,
        page: "orders",
        info: "Em aprovação",
        detail:
          "Compra de " + money(total(order.lines)) + " aguardando autorização.",
        alert: false,
        button: "Abrir compra",
      });
    if (
      show("conferente") &&
      ["aberto", "parcial"].includes(order.status) &&
      !d.receipts.some((r) => r.orderId === order.id && r.status === "revisao")
    ) {
      const back =
        d.receipts.find((r) => r.orderId === order.id)?.status === "devolvido";
      all.push({
        ...o,
        page: "receipts",
        info: back
          ? "Recontagem"
          : order.status === "parcial"
            ? "Complemento"
            : "A receber",
        detail: back
          ? "Revise o motivo da devolução e envie a nova contagem."
          : "Compare nota e contagem física antes de enviar ao gestor.",
        alert: back,
        button: "Conferir entrega",
      });
    }
  }
  for (const req of d.requests)
    if (
      (req.status === "enviada" && show("gestor")) ||
      (req.status === "autorizada" && show("comprador")) ||
      (["devolvida", "rascunho"].includes(req.status) &&
        show("solicitante", "comprador"))
    )
      all.push({
        page: "requests",
        id: req.id,
        ref: req.id,
        name: req.purpose || "Solicitação de material",
        info: req.status,
        at: req.at,
        detail: "Verifique os itens e acompanhe a próxima decisão.",
        alert: req.status === "devolvida",
        button: "Ver requisição",
      });
  for (const issue of d.issues)
    if (issue.status === "aberta" && show("comprador", "gestor", "financeiro"))
      all.push({
        page: "issues",
        id: issue.id,
        ref: issue.orderId,
        name: issue.owner,
        info: issue.due ? "Até " + short(issue.due) : "Em aberto",
        detail: issue.text,
        at: issue.at,
        alert: true,
        button: "Tratar pendência",
        orderId: issue.orderId,
      });
  for (const adj of d.adjustments)
    if (adj.status === "pendente" && show("gestor"))
      all.push({
        page: adj.kind === "estorno" ? "payments" : "stock",
        id: adj.id,
        ref: adj.id,
        name: "Ajuste de estoque ou estorno",
        info: "Autorização",
        detail: adj.note || "Analisar solicitação.",
        at: adj.at,
        alert: true,
        button: "Abrir ajustes",
      });
  for (const inv of d.invoices)
    if (
      show("financeiro") &&
      !["substituida", "baixada", "cancelada"].includes(inv.status)
    ) {
      const ready = inv.status !== "bloqueada";
      all.push({
        page: ready ? "payments" : "invoices",
        id: inv.id,
        ref: inv.orderId,
        name: "Fatura " + inv.number,
        info: inv.status,
        detail:
          (inv.reason || "Vencimento em " + short(inv.due)) +
          " · " +
          money(total(inv.lines)),
        at: inv.at,
        alert: !ready || inv.due < new Date().toISOString().slice(0, 10),
        button: ready ? "Abrir título" : "Conferir fatura",
        orderId: inv.orderId,
      });
    }
  return all.sort(
    (a, b) => Number(b.alert) - Number(a.alert) || a.at.localeCompare(b.at),
  );
}
function Queue({ data: d, actor, go }: Props) {
  const [filter, setFilter] = useState(""),
    [search, setSearch] = useState(""),
    [active, setActive] = useState(""),
    [asc, setAsc] = useState<boolean | null>(null);
  const list = tasks(d, actor.role);
  const rows = list.filter(
    (t) =>
      (!filter || t.page === filter) &&
      norm([t.id, t.name, t.ref, t.info, t.detail].join(" ")).includes(
        norm(search),
      ),
  );
  if (asc !== null)
    rows.sort((a, b) => (asc ? 1 : -1) * a.ref.localeCompare(b.ref));
  const t = rows.find((a) => a.id === active) || rows[0];
  const order = d.orders.find((o) => o.id === t?.orderId);
  const r = d.receipts.find((v) => v.id === t?.id);
  const links: Record<Role, [string, string]> = {
    gestor: ["approvals", "Ver aprovações"],
    financeiro: ["invoices", "Registrar fatura"],
    conferente: ["receipts", "Conferir entrega"],
    comprador: ["orders", "Nova compra"],
    solicitante: ["requests", "Nova requisição"],
    admin: ["settings", "Configurações"],
    auditor: ["audit", "Ver histórico"],
  };
  const [link, label] = links[actor.role];
  return (
    <div className="stack">
      <div className="toolbar overview">
        <p className="muted">
          {list.length} tarefas · {list.filter((t) => t.alert).length} exigem
          atenção
        </p>
        <button onClick={() => go(link)}>{label}</button>
      </div>
      <div className={"desk " + (active && t ? "chosen" : "")}>
        <section className="queue">
          <div className="tools">
            <label className="search">
              <Search />
              <input
                type="search"
                placeholder="Buscar pedido ou tarefa"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setActive("");
                }}
              />
            </label>
            <label className="control">
              <SlidersHorizontal />
              <select
                aria-label="Filtrar por área"
                value={filter}
                onChange={(e) => {
                  setFilter(e.target.value);
                  setActive("");
                }}
              >
                <option value="">Todas as áreas</option>
                {[...new Set(list.map((o) => o.page))].map((k) => (
                  <option value={k} key={k}>
                    {labels[k]}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <table>
            <thead>
              <tr>
                <th
                  aria-sort={
                    asc === null ? "none" : asc ? "ascending" : "descending"
                  }
                >
                  <button className="ghost" onClick={() => setAsc(!asc)}>
                    Referência {asc === null ? "" : asc ? "↑" : "↓"}
                  </button>
                </th>
                <th>Tarefa</th>
                <th>Situação</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((a) => (
                <tr
                  key={a.page + a.id}
                  className={t === a ? "selected" : ""}
                  onClick={() => setActive(a.id)}
                >
                  <td>
                    <button aria-pressed={t === a} className="ghost">
                      {a.ref}
                    </button>
                  </td>
                  <td>
                    <b>{a.name}</b>
                    <small>
                      {labels[a.page]} · {a.id}
                    </small>
                  </td>
                  <td className={a.alert ? "warn" : ""}>{a.info}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!rows.length && <p className="empty">Nenhuma tarefa encontrada.</p>}
        </section>
        {t ? (
          <section className="ticket">
            <button className="back" onClick={() => setActive("")}>
              ← Voltar à fila
            </button>
            <div className="toolbar">
              <strong className="good">{t.ref}</strong>
              <span className={t.alert ? "warn" : "muted"}>{t.info}</span>
            </div>
            <h2>
              {order?.lines.length === 1
                ? d.items.find((i) => i.sku === order.lines[0].sku)?.name
                : t.name}
            </h2>
            <p className="muted">
              {labels[t.page]} · {dt(t.at)}
            </p>
            {order?.lines.map((l) => {
              const rl = r?.lines.find((x) => x.sku === l.sku);
              const right = rl ? rl.accepted : l.received;
              return (
                <div key={l.sku} className="measure">
                  <small>
                    {l.sku} · {money(l.cents)} / un.
                  </small>
                  <div className="row">
                    <div>
                      Pedido<b>{l.qty}</b>
                    </div>
                    <div>
                      {rl ? "Nota" : "Recebido"}
                      <b>{rl ? rl.invoice : l.received}</b>
                    </div>
                    <div>
                      {rl ? "Contagem" : "Saldo"}
                      <b className={t.alert ? "warn" : ""}>
                        {rl ? rl.count : l.qty - l.received - l.cancelled}
                      </b>
                    </div>
                  </div>
                  <progress
                    aria-label={"Avanço " + l.sku}
                    max={l.qty}
                    value={Math.min(l.qty, right)}
                  />
                </div>
              );
            })}
            {order && (
              <div className="line">
                Total do pedido <strong>{money(total(order.lines))}</strong>
              </div>
            )}
            {r && order && (
              <div className="line">
                Aceite proposto{" "}
                <strong>
                  {money(
                    r.lines.reduce(
                      (n, l) =>
                        n +
                        l.accepted *
                          order.lines.find((x) => x.sku === l.sku)!.cents,
                      0,
                    ),
                  )}
                </strong>
              </div>
            )}
            <p className="callout">{t.detail}</p>
            <button className="primary" onClick={() => go(t.page, t.id)}>
              {t.button}
            </button>
          </section>
        ) : (
          <section className="ticket">
            <h2>Fila em dia</h2>
            <p>Confira os filtros ou abra uma área no menu.</p>
          </section>
        )}
      </div>
    </div>
  );
}
function Reports({ data: d, actor, send }: Props) {
  const [kind, setKind] = useState("pedidos"),
    [start, setStart] = useState(""),
    [end, setEnd] = useState(""),
    [q, setQ] = useState("");
  const local = (s: string) => new Date(s).toLocaleDateString("sv-SE");
  const within = (s: string) =>
    (!start || local(s) >= start) && (!end || local(s) <= end);
  const gaps = d.receipts.filter((r) => within(r.at) && r.lines.some(gap));
  const invoices = d.invoices.filter((i) => within(i.at));
  const stats = (status: string) =>
    money(
      invoices
        .filter((i) => i.status === status)
        .reduce((s, i) => s + total(i.lines), 0),
    );
  const today = local(new Date().toISOString());
  const late = invoices.filter((i) => i.status === "liberada" && i.due < today);
  const checks = d.receipts.filter((r) => within(r.at)).flatMap((r) => r.lines);
  const issues = checks.filter(gap).length;
  const reports: Record<string, { h: string[]; rows: (string | number)[][] }> =
    {
      vendas: {
        h: [
          "Pedido",
          "Cliente",
          "Data",
          "Vencimento",
          "Total (R$)",
          "Saldo (R$)",
          "Situação",
        ],
        rows: (d.business?.sales || [])
          .filter((s) => within(s.at))
          .map((s) => [
            s.id,
            d.business?.customers.find((c) => c.id === s.client)?.name ||
              s.client,
            dt(s.at),
            short(s.due),
            sum(s.lines) / 100,
            s.status === "faturada" ? due(s) / 100 : 0,
            s.status,
          ]),
      },
      orcamento: {
        h: ["Centro", "Mês", "Limite (R$)", "Gastos (R$)", "Disponível (R$)"],
        rows: (d.business?.budgets || [])
          .filter(
            (c) =>
              (!start || c.month >= start.slice(0, 7)) &&
              (!end || c.month <= end.slice(0, 7)),
          )
          .map((c) => [
            c.name,
            c.month,
            c.cents / 100,
            sum(c.expenses) / 100,
            (c.cents - sum(c.expenses)) / 100,
          ]),
      },
      pedidos: {
        h: [
          "Pedido",
          "Data",
          "Fornecedor",
          "SKU",
          "Qtd.",
          "Recebida",
          "Saldo",
          "Estado",
        ],
        rows: d.orders
          .filter((o) => within(o.at))
          .flatMap((o) =>
            o.lines.map((l) => [
              o.id,
              dt(o.at),
              d.suppliers.find((s) => s.id === o.supplierId)?.name ||
                o.supplierId,
              l.sku,
              l.qty,
              l.received,
              l.qty - l.received - l.cancelled,
              o.status,
            ]),
          ),
      },
      entradas: {
        h: [
          "Movimento",
          "Data",
          "SKU",
          "Depósito",
          "Quantidade",
          "Tipo",
          "Origem",
        ],
        rows: d.moves
          .filter((m) => within(m.at))
          .map((m) => [
            m.id,
            dt(m.at),
            m.sku,
            m.warehouse,
            m.qty,
            m.kind,
            m.orderId || "—",
          ]),
      },
      faturas: {
        h: [
          "Fatura",
          "Pedido",
          "Registro",
          "Vencimento",
          "Valor (BRL)",
          "Situação",
        ],
        rows: invoices.map((i) => [
          i.number,
          i.orderId,
          dt(i.at),
          short(i.due),
          (total(i.lines) / 100).toFixed(2).replace(".", ","),
          i.status,
        ]),
      },
      divergencias: {
        h: [
          "Conferência",
          "Pedido",
          "Data",
          "SKU",
          "Nota",
          "Contagem",
          "Aceite",
          "Estado",
        ],
        rows: gaps.flatMap((r) =>
          r.lines
            .filter(gap)
            .map((l) => [
              r.id,
              r.orderId,
              dt(r.at),
              l.sku,
              l.invoice,
              l.count,
              l.accepted,
              r.status,
            ]),
        ),
      },
    };
  const { h, rows } = reports[kind];
  const visible = rows.filter((row) => norm(row.join(" ")).includes(norm(q)));
  async function download(
    fmt: string,
    h: string[],
    visible: (number | string)[][],
  ) {
    if (!(await send({ type: "report.export", report: kind }))) return;
    if (fmt !== "CSV") {
      await (
        await import("./exports")
      ).exportTable(fmt, actor.branchId + "-" + kind, h, visible);
      return;
    }
    const quote = (v: number | string) =>
      '"' +
      (typeof v === "string"
        ? v.replace(/^\s*[=+@-]/, "'$&")
        : String(v)
      ).replaceAll('"', '""') +
      '"';
    const link = document.createElement("a");
    link.href = URL.createObjectURL(
      new Blob(
        [
          "\ufeff" +
            [h, ...visible].map((row) => row.map(quote).join(";")).join("\r\n"),
        ],
        { type: "text/csv;charset=utf-8" },
      ),
    );
    link.download = "EDY-" + actor.branchId + "-" + kind + ".csv";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 2000);
  }
  return (
    <div className="stack">
      <section className="panel">
        <div className="fields">
          <label>
            Registro de
            <input
              type="date"
              value={start}
              onChange={(e) => setStart(e.target.value)}
            />
          </label>
          <label>
            Até
            <input
              type="date"
              value={end}
              onChange={(e) => setEnd(e.target.value)}
            />
          </label>
        </div>
        {end && start > end && <p role="alert">Revise as datas do período.</p>}
      </section>
      <div className="kpis">
        <div>
          <small>Faturas bloqueadas</small>
          <strong>{stats("bloqueada")}</strong>
        </div>
        <div>
          <small>A pagar</small>
          <strong>{stats("liberada")}</strong>
        </div>
        <div>
          <small>Vencido dentro de a pagar</small>
          <strong>
            {money(late.reduce((sum, i) => sum + total(i.lines), 0))}
          </strong>
        </div>
        <div>
          <small>Baixado</small>
          <strong>{stats("baixada")}</strong>
        </div>
        <div>
          <small>Itens com divergência</small>
          <strong>
            {checks.length
              ? (issues / checks.length).toLocaleString("pt-BR", {
                  style: "percent",
                  maximumFractionDigits: 1,
                })
              : "—"}
          </strong>
        </div>
        <div>
          <small>Conferências com diferença</small>
          <strong>
            {gaps.length} / {d.receipts.filter((r) => within(r.at)).length}
          </strong>
        </div>
      </div>
      <section className="panel stack">
        <div className="toolbar">
          <select
            value={kind}
            aria-label="Relatório"
            onChange={(e) => {
              setKind(e.target.value);
              setQ("");
            }}
          >
            {d.business && (
              <>
                <option value="vendas">Vendas e recebíveis</option>
                <option value="orcamento">Orçamentos</option>
              </>
            )}
            <option value="pedidos">Pedidos</option>
            <option value="entradas">Movimentações</option>
            <option value="faturas">Faturas</option>
            <option value="divergencias">Divergências</option>
          </select>
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Filtrar linhas"
            aria-label="Filtrar linhas"
          />
        </div>
        <Grid
          key={kind}
          name={kind}
          queryKey={JSON.stringify([q, start, end])}
          heads={h}
          rows={visible}
          tools={(titles, count, exportRows) =>
            ["admin", "financeiro", "gestor"].includes(actor.role) && (
              <div className="actions">
                {["PDF", "Excel", "CSV"].map((fmt) => (
                  <button
                    key={fmt}
                    onClick={() => download(fmt, titles, exportRows())}
                    disabled={!count}
                  >
                    <Download />
                    {fmt}
                  </button>
                ))}
              </div>
            )
          }
        />
        <small>
          A exportação inclui todas as páginas filtradas e apenas as colunas
          visíveis. Indicadores por período.
        </small>
      </section>
    </div>
  );
}
function Audit({ data: d }: Props) {
  const [q, setQ] = useState(""),
    [size, setSize] = useState(25);
  const rows = d.events.filter((e) =>
    norm(JSON.stringify(e)).includes(norm(q)),
  );
  return (
    <section className="panel stack">
      <div className="toolbar">
        <h2>Trilha de auditoria</h2>
        <input
          aria-label="Buscar no histórico"
          type="search"
          placeholder="Pessoa, documento ou evento"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
      </div>
      {rows.slice(0, size).map((e) => (
        <details key={e.id}>
          <summary>
            {e.message}
            <small>
              {dt(e.at)} · {e.actor} · {e.role}
            </small>
          </summary>
          <div className="callout">
            {e.changes?.map((c) => (
              <p key={c}>{c}</p>
            ))}
            <small>
              {e.type} · {e.id}
            </small>
          </div>
        </details>
      ))}
      {rows.length > size && (
        <button onClick={() => setSize(size + 25)}>Mostrar mais</button>
      )}
      {!rows.length && <p>Nenhum registro encontrado.</p>}
    </section>
  );
}
function Settings(p: Props) {
  const { data: d, actor, send } = p;
  const [v, setV] = useState((d.limitCents / 100).toFixed(2).replace(".", ",")),
    [test, setTest] = useState("12000"),
    [all, setAll] = useState(false);
  const amount = (value: string) =>
    Math.round(Number(value.replace(",", ".")) * 100);
  const can = actor.role === "admin";
  const jobs = d.jobs.filter((j) => all || !j.protocol);
  return (
    <div className="stack">
      <section className="panel stack">
        <h2>Alçada da filial</h2>
        <p>
          Até {money(d.limitCents)}, um gestor aprova. Acima desse limite, o
          pedido exige duas pessoas diferentes.
        </p>
        <div className="fields">
          {can && (
            <label>
              Novo limite (R$)
              <input
                value={v}
                inputMode="decimal"
                onChange={(e) => setV(e.target.value)}
              />
            </label>
          )}
          <label>
            Simular pedido (R$)
            <input
              value={test}
              inputMode="decimal"
              onChange={(e) => setTest(e.target.value)}
            />
          </label>
        </div>
        <p className="callout">
          {amount(test) > 0 && amount(v) > 0
            ? "Com esse limite, o pedido exige " +
              (amount(test) > amount(v) ? "dois gestores." : "um gestor.")
            : "Confira os valores."}
        </p>
        {can && (
          <button
            disabled={
              !/^\d+([.,]\d{1,2})?$/.test(v) || amount(v) === d.limitCents
            }
            onClick={() =>
              confirm("Alterar a alçada para novas compras?") &&
              send({ type: "admin.limit", cents: amount(v) })
            }
          >
            Salvar limite
          </button>
        )}
      </section>
      {can && <Administration {...p} />}
      {["admin", "gestor", "auditor"].includes(actor.role) && (
        <section className="panel stack">
          <div className="toolbar">
            <h2>
              {p.demo ? "Integrações simuladas" : "Protocolos de integração"}
            </h2>
            <button onClick={() => setAll(!all)}>
              {all ? "Somente pendentes" : "Ver todos"}
            </button>
          </div>
          <p className="muted">
            {p.demo
              ? "Fila local. Os testes não enviam dados à TOTVS."
              : "A confirmação depende do conector autorizado para a filial."}
          </p>
          {jobs.map((j) => (
            <div key={j.id} className="job">
              <p>
                <b>{j.target}</b> ·{" "}
                {d.events.find((e) => e.id === j.eventId)?.message}
              </p>
              <small>
                {j.status} · {j.attempts} tentativas · {j.protocol || dt(j.at)}
              </small>
              {can && p.demo && !j.protocol && (
                <div className="actions">
                  <button
                    onClick={() =>
                      send({ type: "admin.sync", id: j.id, failure: true })
                    }
                  >
                    Simular falha
                  </button>
                  <button
                    onClick={() => send({ type: "admin.sync", id: j.id })}
                  >
                    <Check />
                    {j.attempts ? "Reprocessar" : "Simular envio"}
                  </button>
                </div>
              )}
            </div>
          ))}
          {!jobs.length && <p className="muted">Nenhum envio nesta fila.</p>}
        </section>
      )}
    </div>
  );
}
export default function Office(props: Props) {
  if (props.page === "home") return <Queue {...props} />;
  if (props.page === "reports") return <Reports {...props} />;
  if (props.page === "audit") return <Audit {...props} />;
  if (props.page === "settings") return <Settings {...props} />;
  return (
    <section className="panel stack guide">
      <h2>Como testar a compra PC-1048</h2>
      <p>
        Use Ctrl+K para buscar documentos ou áreas. Navegue com as setas e abra
        com Enter. Alt+1 volta à fila.
      </p>
      <p>
        Use dados fictícios na Matriz SP. Se o pedido já tiver sido usado, crie
        outro como Comprador e peça a aprovação a um Gestor.
      </p>
      {[
        "Financeiro · Em Faturas, registre 100 unidades do MOU-100 a R$ 79,90. Até a conciliação, o total de R$ 7.990,00 fica bloqueado.",
        "Conferente · Em Recebimentos, informe 100 na nota, 95 na contagem e 95 no aceite. Justifique a falta.",
        "Gestor · Confira a entrega em Aprovações. A entrada de 95 unidades não libera a fatura de 100.",
        "Conferente e Gestor · Registrem e aprovem a entrega complementar de 5 unidades.",
        "Financeiro · Confira a conciliação, libere o título e registre a baixa externa. Nenhuma transferência é realizada.",
        "Auditor · Consulte os eventos pelo pedido. Compare estoque e títulos nos relatórios.",
      ].map((t, i) => (
        <div key={i} className="step">
          <b>{i + 1}</b>
          <p>{t}</p>
        </div>
      ))}
      <p className="callout">
        As contas da demonstração são fictícias. As simulações de integração não
        enviam informações para sistemas externos.
      </p>
    </section>
  );
}
