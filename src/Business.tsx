import { useState, type FormEvent } from "react";
import type { Props, Party, Data } from "../shared";
import { blank, today, sum, due } from "../server/business";
import { Grid } from "./Grid";
import InvoiceImport from "./InvoiceImport";
import {
  ArrowDownLeft,
  ArrowUpRight,
  TrendingUp,
  Wallet,
  ChevronRight,
} from "lucide-react";
const money = (v: number) =>
  (v / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const cents = (v: unknown) =>
  Math.round(Number(String(v).replace(",", ".")) * 100);
const calendar = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "America/Sao_Paulo",
});
const businessDay = (s: string) =>
  s.length === 10 ? s : calendar.format(new Date(s));
const date = (s: string) => businessDay(s).split("-").reverse().join("/");
const form = (e: FormEvent<HTMLFormElement>) => {
  e.preventDefault();
  return Object.fromEntries(new FormData(e.currentTarget));
};
const input = (
  name: string,
  label: string,
  type = "text",
  v: string | number = "",
  required = true,
) => (
  <label>
    {label}
    <input
      name={name}
      type={type}
      required={required}
      defaultValue={v}
      maxLength={120}
      {...(type === "number" ? { min: 0.01, step: "0.01" } : {})}
    />
  </label>
);
const can = (p: Props) => ["gestor", "admin"].includes(p.actor.role);
const fin = (p: Props) =>
  p.actor.role === "financeiro" &&
  (!p.actor.finance || p.actor.finance.includes("settle"));
function books(d: Data) {
  const b = d.business || blank();
  return [
    ...b.sales.flatMap((s) =>
      s.payments.map((t) => ({
        at: t.at,
        label: s.id + " · " + t.ref,
        v: t.cents,
      })),
    ),
    ...b.budgets.flatMap((c) =>
      c.expenses.map((e) => ({
        at: e.at,
        label: c.name + " · " + e.label,
        v: -e.cents,
      })),
    ),
    ...d.invoices
      .filter((i) => i.payment && i.status === "baixada")
      .map((i) => ({
        at: i.payment.paidAt as string,
        label: "Fatura " + i.number,
        v: -Number(i.payment.amountCents),
      })),
  ].sort((a, b) => b.at.localeCompare(a.at));
}
export function notices(d: Data) {
  const now = today(),
    b = d.business || blank();
  return [
    ...d.receipts
      .filter((r) => r.status === "revisao")
      .map((r) => ({
        id: r.id,
        title: r.orderId + " · Aguardando conferência do gestor",
        page: "approvals",
      })),
    ...b.sales
      .filter((s) => s.status === "faturada" && due(s) > 0 && s.due < now)
      .map((s) => ({
        id: s.id,
        title: s.id + " · A receber em atraso · " + money(due(s)),
        page: "receivables",
      })),
    ...d.invoices
      .filter(
        (i) =>
          i.status === "bloqueada" || (i.status === "liberada" && i.due < now),
      )
      .map((i) => ({
        id: i.id,
        title:
          "Fatura " +
          i.number +
          " · " +
          (i.status === "bloqueada" ? "Bloqueada" : "Vencida"),
        page: "invoices",
      })),
    ...d.jobs
      .filter((j) => j.status === "falha")
      .map((j) => ({
        id: j.id,
        title: j.target + " · Falha de integração",
        page: "integrations",
      })),
    ...b.budgets
      .filter((c) => sum(c.expenses) >= 0.9 * c.cents)
      .map((c) => ({
        id: c.id,
        title: c.name + " · 90% do orçamento ou mais utilizado",
        page: "budgets",
      })),
  ];
}
function Dashboard(p: Props) {
  const d = p.data,
    b = d.business || blank(),
    ledger = books(d);
  const [days, period] = useState(30);
  const currentDay = today(),
    now = Date.parse(currentDay + "T12:00:00Z"),
    limit = new Date(now - (days - 1) * 86400000).toISOString().slice(0, 10);
  const billed = b.sales.filter((s) => s.status === "faturada");
  const inPeriod = (day: string) => day >= limit && day <= currentDay;
  const cash = ledger
    .map((m) => ({ ...m, day: businessDay(m.at) }))
    .filter((m) => inPeriod(m.day));
  const open = billed.reduce((s, v) => s + due(v), 0),
    pay = d.invoices
      .filter((i) => i.status === "liberada")
      .reduce((v, i) => v + sum(i.lines), 0);
  const metrics = [
    {
      title: "Vendas faturadas",
      value: billed
        .filter((s) => inPeriod(businessDay(s.at)))
        .reduce((v, s) => v + sum(s.lines), 0),
      icon: TrendingUp,
      page: "sales",
      hint: "Últimos " + days + " dias",
    },
    {
      title: "A receber",
      value: open,
      icon: ArrowDownLeft,
      page: "receivables",
      hint: "Saldo em aberto",
    },
    {
      title: "A pagar",
      value: pay,
      icon: ArrowUpRight,
      page: "payments",
      hint: "Títulos liberados",
    },
    {
      title: "Caixa líquido",
      value: cash.reduce((v, m) => v + m.v, 0),
      icon: Wallet,
      page: "cash",
      hint: "Últimos " + days + " dias",
    },
  ];
  const groups = Array.from({ length: days === 7 ? 7 : 10 }, (_, i) => {
    const width = days === 7 ? 1 : days / 10;
    const start = new Date(now - (days - 1 - i * width) * 86400000)
        .toISOString()
        .slice(0, 10),
      end = new Date(now - (days - 1 - (i + 1) * width) * 86400000)
        .toISOString()
        .slice(0, 10);
    const rows = cash.filter((r) => r.day >= start && r.day < end);
    return {
      start,
      in: rows.reduce((s, m) => s + Math.max(0, m.v), 0),
      out: rows.reduce((s, m) => s + Math.max(0, -m.v), 0),
    };
  });
  const max = Math.max(1, ...groups.map((g) => Math.max(g.in, g.out)));
  const current = b.budgets.filter((c) => c.month === today().slice(0, 7));
  return (
    <div className="stack dashboard">
      <div className="toolbar">
        <span className="muted">Posição em {date(today())} · BRL</span>
        <select
          value={days}
          onChange={(e) => period(+e.target.value)}
          aria-label="Período do painel"
        >
          {[7, 30, 90].map((n) => (
            <option value={n} key={n}>
              Últimos {n} dias
            </option>
          ))}
        </select>
      </div>
      <div className="metrics">
        {metrics.map(({ title, icon: Icon, page, value, hint }) => (
          <button key={title} onClick={() => p.go(page)}>
            <span>
              <Icon />
              {title}
            </span>
            <strong>{money(value)}</strong>
            <small>
              {hint} <ChevronRight />
            </small>
          </button>
        ))}
      </div>
      <div className="executive">
        <section className="panel">
          <div className="toolbar">
            <h2>Movimento de caixa</h2>
            <small>
              <i /> Entradas　
              <i className="out" /> Saídas
            </small>
          </div>
          <div className="chart">
            {groups.map((g) => (
              <div
                key={g.start}
                title={
                  date(g.start) + " · " + money(g.in) + " / " + money(g.out)
                }
              >
                <div className="bars">
                  <b style={{ height: (g.in / max) * 100 + "%" }} />
                  <b
                    className="out"
                    style={{ height: (g.out / max) * 100 + "%" }}
                  />
                </div>
                <small>{date(g.start).slice(0, 5)}</small>
              </div>
            ))}
          </div>
          <details>
            <summary>
              Ver valores por intervalo de {days === 7 ? 1 : days / 10} dia(s)
            </summary>
            {groups.map((g) => (
              <p key={g.start}>
                {date(g.start)} · {money(g.in)} entradas · {money(g.out)} saídas
              </p>
            ))}
          </details>
        </section>
        <section className="panel stack">
          <h2>Orçamento mensal</h2>
          {current.map((c) => (
            <div key={c.id}>
              <div className="toolbar">
                <b>{c.name}</b>
                <small>{Math.round((sum(c.expenses) / c.cents) * 100)}%</small>
              </div>
              <progress
                aria-label={c.name}
                max={c.cents}
                value={sum(c.expenses)}
              />
              <small>
                {money(sum(c.expenses))} de {money(c.cents)}
              </small>
            </div>
          ))}
          {!current.length && <p>Sem orçamento no mês.</p>}
          <button onClick={() => p.go("budgets")}>
            Consultar centros de custo
          </button>
        </section>
      </div>
      <section className="panel">
        <div className="toolbar">
          <h2>Últimas movimentações</h2>
          <button className="ghost" onClick={() => p.go("cash")}>
            Abrir fluxo de caixa
          </button>
        </div>
        {cash.slice(0, 5).map((m, i) => (
          <div className="movement" key={i}>
            <small>{date(m.at)}</small>
            <span>{m.label}</span>
            <b>{money(m.v)}</b>
          </div>
        ))}
        {!cash.length && <p>Sem movimentações neste período.</p>}
      </section>
    </div>
  );
}
function Parties(p: Props) {
  const [vendor, choose] = useState(p.actor.role === "comprador"),
    [person, edit] = useState<Party>();
  const customers = p.data.business?.customers ?? [];
  const rows = vendor ? p.data.suppliers : customers;
  const writable =
    can(p) ||
    (vendor ? p.actor.role === "comprador" : p.actor.role === "financeiro");
  return (
    <div className="stack">
      <div className="actions">
        {p.actor.role !== "comprador" && (
          <button
            aria-pressed={!vendor}
            onClick={() => {
              choose(false);
              edit(undefined);
            }}
          >
            Clientes
          </button>
        )}
        <button
          aria-pressed={vendor}
          onClick={() => {
            choose(true);
            edit(undefined);
          }}
        >
          Fornecedores
        </button>
        {writable && (
          <button
            className="primary"
            onClick={() => edit({ id: "", name: "" })}
          >
            {vendor ? "Novo fornecedor" : "Novo cliente"}
          </button>
        )}
      </div>
      {person && (
        <form
          key={person.id}
          className="panel stack"
          onSubmit={async (e) => {
            const values = form(e);
            if (
              await p.send({
                ...values,
                type: "biz.party",
                kind: vendor ? "supplier" : "customer",
                active: values.active === "yes",
                terms: +values.terms,
                id: person.id,
                rev: person.rev ?? 0,
              })
            )
              edit(undefined);
          }}
        >
          <h2>{vendor ? "Fornecedor" : "Cliente"}</h2>
          <div className="fields">
            {input("name", "Nome ou razão social", "text", person.name)}
            {input("taxId", "CPF ou CNPJ", "text", person.taxId)}
            {(
              [
                ["alias", "Nome fantasia"],
                ["registration", "Inscrição estadual"],
                ["contact", "Responsável"],
                ["email", "E-mail"],
                ["phone", "Telefone"],
                ["postal", "CEP"],
                ["address", "Endereço e número"],
                ["city", "Cidade"],
                ["uf", "UF"],
              ] as const
            ).map(([k, label]) => (
              <div key={k}>
                {input(
                  k,
                  label,
                  k === "email" ? "email" : "text",
                  person[k],
                  false,
                )}
              </div>
            ))}
            <label>
              Prazo em dias
              <input
                type="number"
                min={0}
                max={365}
                name="terms"
                defaultValue={person.terms ?? 30}
                required
              />
            </label>
            <label>
              Situação
              <select
                name="active"
                defaultValue={person.active === false ? "no" : "yes"}
              >
                <option value="yes">Ativo</option>
                <option value="no">Inativo</option>
              </select>
            </label>
          </div>
          <div className="actions">
            <button className="primary">Salvar cadastro</button>
            <button type="button" onClick={() => edit(undefined)}>
              Fechar
            </button>
          </div>
        </form>
      )}
      <section className="panel">
        <Grid
          key={String(vendor)}
          name={vendor ? "Fornecedores" : "Clientes"}
          heads={[
            "Código",
            "Nome",
            "CPF ou CNPJ",
            "Cidade",
            "E-mail",
            "Situação",
          ]}
          rows={rows.map((r) => [
            r.id,
            r.name,
            r.taxId || "—",
            r.city || "—",
            r.email || "—",
            r.active === false ? "Inativo" : "Ativo",
          ])}
          action={
            writable
              ? (i) => <button onClick={() => edit(rows[i])}>Editar</button>
              : undefined
          }
        />
      </section>
    </div>
  );
}
function Sales(p: Props) {
  const b = p.data.business || blank(),
    collect = p.page === "receivables";
  const rows = b.sales.filter((s) => !collect || s.status === "faturada");
  const [totals, setTotals] = useState<number[]>([0]),
    [open, show] = useState(false);
  const n = totals.length;
  const total = totals.reduce((a, b) => a + b, 0);
  const toggleOrder = () => {
    setTotals([0]);
    show(!open);
  };
  const name = (id: string) => b.customers.find((c) => c.id === id)?.name || id;
  return (
    <div className="stack">
      {!collect && can(p) && (
        <div className="actions">
          <button className="primary" onClick={toggleOrder}>
            {open ? "Fechar pedido" : "Nova venda"}
          </button>
        </div>
      )}
      {open && (
        <form
          className="panel stack"
          onChange={(e) => {
            const data = new FormData(e.currentTarget);
            setTotals(
              Array.from({ length: n }, (_, i) => {
                const qty = Number(data.get("qty" + i));
                const price = cents(data.get("price" + i));
                return qty > 0 && price > 0 && Number.isSafeInteger(qty)
                  ? qty * price
                  : 0;
              }),
            );
          }}
          onSubmit={async (e) => {
            const f = form(e);
            const items = Array.from({ length: n }, (_, i) => ({
              sku: f["sku" + i],
              qty: +f["qty" + i],
              cents: cents(f["price" + i]),
            }));
            if (
              await p.send({
                type: "biz.sale",
                client: f.client,
                warehouse: f.warehouse,
                due: f.due,
                lines: items,
              })
            ) {
              toggleOrder();
            }
          }}
        >
          <div className="fields">
            <label>
              Cliente
              <select name="client" required>
                {b.customers
                  .filter((c) => c.active !== false)
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
              </select>
            </label>
            <label>
              Depósito
              <select name="warehouse">
                {p.data.warehouses.map((w) => (
                  <option key={w}>{w}</option>
                ))}
              </select>
            </label>
            {input("due", "Vencimento", "date", today())}
          </div>
          {Array.from({ length: n }, (_, i) => (
            <div className="fields" key={i}>
              <label>
                Produto
                <select name={"sku" + i}>
                  {p.data.items
                    .filter((t) => t.active !== false)
                    .map((t) => (
                      <option key={t.sku} value={t.sku}>
                        {t.name} · {t.sku}
                      </option>
                    ))}
                </select>
              </label>
              <label>
                Quantidade
                <input
                  type="number"
                  min={1}
                  name={"qty" + i}
                  defaultValue={1}
                  required
                />
              </label>
              {input("price" + i, "Preço unitário (R$)", "number")}
            </div>
          ))}
          <div className="actions">
            <button
              type="button"
              disabled={n === 60}
              onClick={() => setTotals([...totals, 0])}
            >
              Adicionar item
            </button>
            {n > 1 && (
              <button
                type="button"
                onClick={() => setTotals(totals.slice(0, -1))}
              >
                Remover último
              </button>
            )}
            <output className="orderTotal" aria-live="polite">
              Total do pedido{" "}
              <strong>
                {Number.isSafeInteger(total) ? money(total) : "—"}
              </strong>
            </output>
            <button className="primary">Registrar pedido</button>
          </div>
        </form>
      )}
      <section className="panel">
        <Grid
          name={collect ? "Recebíveis" : "Vendas"}
          heads={[
            "Pedido",
            "Cliente",
            "Vencimento",
            "Total",
            "Saldo",
            "Situação",
          ]}
          rows={rows.map((s) => [
            s.id,
            name(s.client),
            date(s.due),
            money(sum(s.lines)),
            s.status === "faturada" ? money(due(s)) : "—",
            s.status !== "faturada"
              ? s.status
              : !due(s)
                ? "quitada"
                : s.due < today()
                  ? "vencida"
                  : "em aberto",
          ])}
          action={(i) => {
            const s = rows[i];
            return (
              <details>
                <summary>Detalhes</summary>
                {s.lines.map((l) => (
                  <p key={l.sku}>
                    {l.sku === "SERV-HIST" ? "Serviço demonstrativo" : l.sku} ·{" "}
                    {l.qty} × {money(l.cents)}
                  </p>
                ))}
                {s.payments.map((t) => (
                  <p key={t.id}>
                    {date(t.at)} · {t.ref} · {money(t.cents)}
                  </p>
                ))}
                {can(p) && s.status === "aberta" && (
                  <div className="actions">
                    {["bill", "cancel"].map((k) => (
                      <button
                        key={k}
                        onClick={() => {
                          if (
                            confirm(
                              k === "bill"
                                ? "Baixar os itens do estoque e gerar título?"
                                : "Cancelar o pedido de venda?",
                            )
                          )
                            void p.send({
                              type: "biz." + k,
                              id: s.id,
                              rev: s.rev,
                            });
                        }}
                      >
                        {k === "bill" ? "Faturar" : "Cancelar"}
                      </button>
                    ))}
                  </div>
                )}
                {collect && fin(p) && due(s) > 0 && (
                  <form
                    className="stack"
                    onSubmit={async (e) => {
                      const el = e.currentTarget,
                        f = form(e);
                      if (
                        await p.send({
                          type: "biz.collect",
                          id: s.id,
                          rev: s.rev,
                          cents: cents(f.amount),
                          ref: f.ref,
                        })
                      )
                        el.reset();
                    }}
                  >
                    {input(
                      "amount",
                      "Valor recebido",
                      "number",
                      (due(s) / 100).toFixed(2),
                    )}
                    {input("ref", "Referência do recebimento")}
                    <button>Registrar recebimento</button>
                  </form>
                )}
              </details>
            );
          }}
        />
      </section>
    </div>
  );
}
function Budgets(p: Props) {
  const b = p.data.business || blank();
  return (
    <div className="stack">
      {can(p) && (
        <form
          className="panel fields"
          onSubmit={async (e) => {
            const el = e.currentTarget,
              f = form(e);
            if (
              await p.send({
                type: "biz.budget",
                name: f.name,
                month: f.month,
                cents: cents(f.amount),
              })
            )
              el.reset();
          }}
        >
          {input("name", "Centro de custo")}
          {input("month", "Competência", "month", today().slice(0, 7))}
          {input("amount", "Limite mensal", "number")}
          <button className="primary">Criar orçamento</button>
        </form>
      )}
      <section className="panel">
        <Grid
          name="Orçamentos"
          heads={["Centro", "Competência", "Orçado", "Realizado", "Disponível"]}
          rows={b.budgets.map((c) => [
            c.name,
            c.month,
            money(c.cents),
            money(sum(c.expenses)),
            money(c.cents - sum(c.expenses)),
          ])}
          action={(i) => {
            const c = b.budgets[i];
            return (
              <details>
                <summary>Consultar</summary>
                {c.expenses.map((e) => (
                  <p key={e.id}>
                    {date(e.at)} · {e.label} · {money(e.cents)}
                  </p>
                ))}
                {(can(p) || (fin(p) && c.month === today().slice(0, 7))) && (
                  <form
                    className="stack"
                    onSubmit={async (e) => {
                      const el = e.currentTarget,
                        f = form(e);
                      if (
                        await p.send({
                          type: can(p) ? "biz.budget" : "biz.expense",
                          id: c.id,
                          rev: c.rev,
                          name: c.name,
                          month: c.month,
                          label: f.label,
                          cents: cents(f.amount),
                        })
                      )
                        el.reset();
                    }}
                  >
                    {!can(p) && input("label", "Descrição da despesa")}
                    {input(
                      "amount",
                      can(p) ? "Novo limite" : "Despesa paga (R$)",
                      "number",
                    )}
                    <button>
                      {can(p) ? "Revisar limite" : "Lançar despesa"}
                    </button>
                  </form>
                )}
              </details>
            );
          }}
        />
      </section>
    </div>
  );
}
export default function Business(p: Props) {
  const d = p.data;
  if (p.page === "dashboard") return <Dashboard {...p} />;
  if (p.page === "parties") return <Parties {...p} />;
  if (["sales", "receivables"].includes(p.page)) return <Sales {...p} />;
  if (p.page === "budgets") return <Budgets {...p} />;
  if (p.page === "xml") return <InvoiceImport {...p} />;
  if (p.page === "cash") {
    let total = 0;
    const rows = books(d)
      .reverse()
      .map((m) => [
        date(m.at),
        m.label,
        m.v > 0 ? money(m.v) : "—",
        m.v < 0 ? money(-m.v) : "—",
        money((total += m.v)),
      ])
      .reverse();
    return (
      <section className="panel">
        <h2>Saldo acumulado · {money(total)}</h2>
        <Grid
          name="Fluxo"
          heads={["Data", "Origem", "Entrada", "Saída", "Saldo"]}
          rows={rows}
        />
      </section>
    );
  }
  if (p.page === "integrations")
    return (
      <section className="panel">
        <p>
          {p.demo
            ? "Simulador local · nenhum envio externo."
            : "Confirmações da ponte de integração."}
        </p>
        <Grid
          name="Integrações"
          heads={[
            "Destino",
            "Operação",
            "Data",
            "Status",
            "Tentativas",
            "Protocolo",
          ]}
          rows={d.jobs.map((j) => [
            j.target,
            j.payload?.action || j.eventId,
            date(j.at),
            j.status,
            j.attempts,
            j.protocol || "—",
          ])}
        />
        <button onClick={() => p.go("settings")}>Gerenciar fila</button>
      </section>
    );
  const list = notices(d);
  return (
    <section className="panel stack">
      {!list.length && <p>Sem pendências.</p>}
      {list.map((n) => {
        const seen = d.business?.seen.some(
          (s) => s.who === p.actor.id && s.id === n.id,
        );
        return (
          <div className="toolbar" key={n.id}>
            <button className="ghost" onClick={() => p.go(n.page, n.id)}>
              {n.title}
            </button>
            {seen ? (
              <small>Lida</small>
            ) : (
              p.actor.role !== "auditor" && (
                <button onClick={() => p.send({ type: "biz.seen", id: n.id })}>
                  Marcar como lida
                </button>
              )
            )}
          </div>
        );
      })}
    </section>
  );
}
