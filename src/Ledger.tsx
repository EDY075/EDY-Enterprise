import { useState, useRef, useEffect } from "react";
import type { FormEvent } from "react";
import type { Data, Props, Invoice, Order } from "../shared.ts";

const money = (n: number) =>
  (n / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const total = (inv: Invoice) =>
  inv.lines.reduce((n, l) => n + l.qty * l.cents, 0);
const today = () =>
  new Date().toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });
const fmt = (date: string) => date.slice(0, 10).split("-").reverse().join("/");
const price = (v: FormDataEntryValue | null) => {
  const s = String(v).trim().replace(",", ".");
  return /^\d+([.]\d{1,2})?$/.test(s) ? Math.round(Number(s) * 100) : -1;
};
const supplier = (d: Data, order?: Order) =>
  d.suppliers.find((s) => s.id === order?.supplierId)?.name ?? "Fornecedor";
const units = (n: number) => n.toLocaleString("pt-BR") + " un.";
function Note() {
  return (
    <label>
      Motivo
      <input
        required
        maxLength={240}
        name="note"
        placeholder="Justifique a operação"
      />
    </label>
  );
}

function ApprovalQueue({ data, actor, send, page }: Props) {
  const [showAll, setShowAll] = useState(false);
  const requests = data.adjustments.filter(
    (x) => (x.kind === "estorno") === (page === "payments"),
  );
  if (!requests.length) return null;
  const pending = requests.filter((x) => x.status === "pendente");
  return (
    <section className="panel stack">
      <div className="toolbar">
        <h2>
          {page === "payments"
            ? "Estornos de baixa"
            : "Inventários e devoluções"}
        </h2>
        <button className="ghost" onClick={() => setShowAll(!showAll)}>
          {showAll ? "Pendentes" : "Ver histórico"}
        </button>
      </div>
      {(showAll ? requests : pending).map((x) => (
        <div key={x.id} className="callout stack">
          <div className="row">
            <strong>
              {x.kind === "estorno"
                ? `Estorno da fatura ${x.invoiceNumber} · ${money(x.amountCents)}`
                : x.kind === "inventário"
                  ? `Inventário · ${x.sku} · ${x.warehouse} · ${x.before} para ${units(x.qty)}`
                  : `Devolução · ${x.orderId} · ${x.sku} · ${units(x.qty)} · ${x.cancel ? "cancelar saldo" : "repor saldo"}`}
            </strong>
            <span className="badge">{x.status}</span>
          </div>
          <div>{x.note}</div>
          <small className="muted">
            {x.author} · {fmt(x.at)} · {x.id}
            {x.decidedBy ? " · Decisão de " + x.decidedBy : ""} {x.reason}
          </small>
          {x.status === "pendente" && actor.role === "gestor" && (
            <form
              className="row"
              onSubmit={(e) => {
                e.preventDefault();
                const approve =
                  (e.nativeEvent as SubmitEvent).submitter?.getAttribute(
                    "value",
                  ) === "approve";
                const note = new FormData(e.currentTarget).get("note");
                if (
                  confirm(
                    (approve ? "Aprovar" : "Recusar") +
                      " solicitação " +
                      x.id +
                      "?",
                  )
                )
                  void send({ type: "ledger.decide", id: x.id, approve, note });
              }}
            >
              <label>
                Motivo se recusar
                <input maxLength={240} name="note" />
              </label>
              <button value="reject">Recusar</button>
              <button className="primary" value="approve">
                Aprovar solicitação
              </button>
            </form>
          )}
        </div>
      ))}
      {!showAll && !pending.length && (
        <div className="muted">Não há decisões pendentes.</div>
      )}
    </section>
  );
}

function Stock(props: Props) {
  const { data: d, actor, focusId, go, send } = props;
  const [sku, setSku] = useState(
    d.items.find((i) => i.sku === focusId)?.sku || "",
  );
  const [warehouse, setWarehouse] = useState("");
  const [mode, setMode] = useState("");
  const [moveId, setMoveId] = useState("");
  const formRef = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (mode) formRef.current?.focus();
  }, [mode, moveId]);
  const options = d.items.map((i) => (
    <option key={i.sku} value={i.sku}>
      {i.sku} · {i.name}
    </option>
  ));
  const stores = d.warehouses.map((x) => <option key={x}>{x}</option>);
  const moves = d.moves.filter(
    (m) => (!sku || m.sku === sku) && (!warehouse || m.warehouse === warehouse),
  );
  const balances = d.items
    .filter((i) => !sku || i.sku === sku)
    .map((i) => ({
      ...i,
      qty: moves.reduce((n, m) => (m.sku === i.sku ? n + m.qty : n), 0),
    }));
  const pendingReturns = new Set(
    d.adjustments
      .filter((x) => x.kind === "devolução" && x.status === "pendente")
      .map((x) => x.moveId),
  );
  const returned = new Map<string, number>();
  for (const m of d.moves)
    if (m.originId)
      returned.set(m.originId, (returned.get(m.originId) ?? 0) - m.qty);
  const source = d.moves.find((m) => m.id === moveId);
  const left = source
    ? source.qty +
      d.moves.reduce((n, x) => (x.originId === source.id ? n + x.qty : n), 0)
    : 0;
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const values = Object.fromEntries(f);
    if (
      confirm(
        mode === "transfer"
          ? "Confirmar transferência entre depósitos?"
          : mode === "warehouse"
            ? "Cadastrar este depósito?"
            : "Enviar ao gestor para aprovação?",
      )
    ) {
      if (
        await send({
          type: "ledger." + mode,
          ...values,
          qty: Number(values.qty || 0),
          moveId,
          cancel: values.cancel === "sim",
        })
      )
        setMode("");
    }
  }
  return (
    <div className="stack">
      <ApprovalQueue {...props} />
      <section className="panel stack">
        <div className="toolbar">
          <h2>Saldo disponível</h2>
          <div className="row">
            {actor.role === "conferente" && (
              <>
                <button onClick={() => setMode("count")}>Inventário</button>
                <button className="primary" onClick={() => setMode("transfer")}>
                  Transferir
                </button>
              </>
            )}
            {actor.role === "admin" && (
              <button onClick={() => setMode("warehouse")}>
                Novo depósito
              </button>
            )}
          </div>
        </div>
        <div className="fields">
          <label>
            Depósito
            <select
              value={warehouse}
              onChange={(e) => setWarehouse(e.target.value)}
            >
              <option value="">Todos os depósitos</option>
              {stores}
            </select>
          </label>
          <label>
            Produto
            <select value={sku} onChange={(e) => setSku(e.target.value)}>
              <option value="">Todos os produtos</option>
              {options}
            </select>
          </label>
        </div>
        {mode && mode !== "return" && (
          <form
            key={mode}
            ref={formRef}
            tabIndex={-1}
            className="callout stack"
            onSubmit={submit}
          >
            <h3>
              {mode === "transfer"
                ? "Transferência interna"
                : mode === "count"
                  ? "Contagem física"
                  : "Cadastrar depósito"}
            </h3>
            {mode === "warehouse" ? (
              <label>
                Nome do depósito
                <input name="name" maxLength={50} required />
              </label>
            ) : (
              <>
                <div className="fields">
                  <label>
                    Item
                    <select name="sku" defaultValue={sku} required>
                      <option value="">Selecione o item</option>
                      {options}
                    </select>
                  </label>
                  <label>
                    Origem
                    <select
                      name="warehouse"
                      defaultValue={warehouse || d.warehouses[0]}
                      required
                    >
                      {stores}
                    </select>
                  </label>
                  {mode === "transfer" && (
                    <label>
                      Destino
                      <select
                        name="to"
                        defaultValue={d.warehouses.find(
                          (x) => x !== (warehouse || d.warehouses[0]),
                        )}
                        required
                      >
                        {stores}
                      </select>
                    </label>
                  )}
                  <label>
                    {mode === "transfer" ? "Quantidade" : "Total contado"}
                    <input
                      name="qty"
                      type="number"
                      min={mode === "transfer" ? 1 : 0}
                      max={100000000}
                      required
                    />
                  </label>
                </div>
                {mode === "count" && (
                  <small>O saldo só muda após aprovação do gestor.</small>
                )}
                <Note />
              </>
            )}
            <div className="actions">
              <button type="button" onClick={() => setMode("")}>
                Cancelar
              </button>
              <button className="primary">
                {mode === "count"
                  ? "Enviar contagem"
                  : mode === "transfer"
                    ? "Confirmar transferência"
                    : "Cadastrar"}
              </button>
            </div>
          </form>
        )}
        {balances.length ? (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>SKU</th>
                  <th>Produto</th>
                  <th>Disponível</th>
                </tr>
              </thead>
              <tbody>
                {balances.map((i) => (
                  <tr key={i.sku}>
                    <td>
                      <button className="ghost" onClick={() => setSku(i.sku)}>
                        {i.sku}
                      </button>
                    </td>
                    <td>{i.name}</td>
                    <td className="money">{units(i.qty)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="empty">Nenhum item cadastrado.</div>
        )}
      </section>
      <section className="panel stack">
        <div className="toolbar">
          <h2>Movimentações</h2>
          <span className="muted">{moves.length} registros</span>
        </div>
        {mode === "return" && source && (
          <form
            ref={formRef}
            tabIndex={-1}
            className="callout stack"
            onSubmit={submit}
          >
            <h3>
              Devolver ao fornecedor · {source.sku} · {source.orderId}
            </h3>
            <div className="fields">
              <label>
                Quantidade a devolver
                <input type="number" name="qty" min={1} max={left} required />
              </label>
              <label>
                Saldo do pedido
                <select name="cancel">
                  <option value="não">Aguardar reposição</option>
                  <option value="sim">Cancelar quantidade devolvida</option>
                </select>
              </label>
            </div>
            <Note />
            <small>
              O gestor decide a saída do estoque e a revisão da cobrança.
            </small>
            <div className="actions">
              <button type="button" onClick={() => setMode("")}>
                Cancelar
              </button>
              <button className="primary">Solicitar devolução</button>
            </div>
          </form>
        )}
        {moves.length ? (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Data</th>
                  <th>Movimento</th>
                  <th>Item</th>
                  <th>Depósito</th>
                  <th>Qtd.</th>
                  <th>Origem</th>
                </tr>
              </thead>
              <tbody>
                {moves.map((m) => (
                  <tr key={m.id}>
                    <td>{fmt(m.at)}</td>
                    <td>
                      {m.kind}
                      <div className="muted">{m.note}</div>
                      <small>{m.link || m.adjustmentId || m.receiptId}</small>
                    </td>
                    <td>{m.sku}</td>
                    <td>{m.warehouse}</td>
                    <td className={m.qty > 0 ? "good" : "warn"}>
                      {m.qty > 0 ? "+" : ""}
                      {m.qty}
                    </td>
                    <td>
                      {m.orderId ? (
                        <button
                          className="ghost"
                          onClick={() => go("orders", m.orderId)}
                        >
                          {m.orderId}
                        </button>
                      ) : (
                        m.author
                      )}
                      {actor.role === "conferente" &&
                        m.kind === "entrada" &&
                        m.qty > (returned.get(m.id) ?? 0) &&
                        (pendingReturns.has(m.id) ? (
                          <small className="warn">Devolução em análise</small>
                        ) : (
                          <button
                            onClick={() => {
                              setMoveId(m.id);
                              setMode("return");
                            }}
                          >
                            Devolver
                          </button>
                        ))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="empty">Sem movimentos para este filtro.</p>
        )}
      </section>
    </div>
  );
}

function InvoiceForm({
  data: d,
  send,
  focusId,
  replace,
  close,
}: {
  data: Data;
  send: Props["send"];
  focusId?: string;
  replace?: Invoice;
  close: () => void;
}) {
  const formRef = useRef<HTMLFormElement>(null);
  useEffect(() => {
    formRef.current?.focus();
  }, []);
  const orders = d.orders.filter(
    (o) => !["aprovacao", "cancelado"].includes(o.status),
  );
  const [id, setId] = useState(
    replace?.orderId ||
      orders.find((o) => o.id === focusId)?.id ||
      orders[0]?.id,
  );
  const order = orders.find((o) => o.id === id);
  const [error, setError] = useState("");
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!order) return;
    const f = new FormData(e.currentTarget);
    const lines = order.lines
      .map((l, i) => ({
        sku: l.sku,
        qty: Number(f.get("qty" + i)),
        cents: price(f.get("price" + i)),
      }))
      .filter((l) => l.qty > 0);
    if (!lines.length) {
      setError("Inclua ao menos um item com quantidade maior que zero.");
      return;
    }
    if (lines.some((l) => l.cents <= 0)) {
      setError("Use preços positivos com até duas casas decimais.");
      return;
    }
    const value = lines.reduce((n, l) => n + l.qty * l.cents, 0);
    if (
      confirm(
        (replace ? "Substituir documento e registrar" : "Registrar") +
          " fatura de " +
          money(value) +
          " para " +
          order.id +
          "?",
      ) &&
      (await send({
        type: "ledger.invoice",
        orderId: order.id,
        lines,
        number: f.get("number"),
        series: f.get("series"),
        issued: f.get("issued"),
        due: f.get("due"),
        replaces: replace?.id,
        note: f.get("note"),
      }))
    )
      close();
  }
  return (
    <form ref={formRef} tabIndex={-1} className="panel stack" onSubmit={submit}>
      <div className="toolbar">
        <h2>
          {replace ? "Substituir fatura " + replace.number : "Registrar fatura"}
        </h2>
        <button type="button" onClick={close}>
          Cancelar
        </button>
      </div>
      {order ? (
        <>
          <label>
            Pedido de compra
            <select
              value={id}
              disabled={!!replace}
              onChange={(e) => setId(e.target.value)}
            >
              {orders.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.id} · {supplier(d, o)}
                </option>
              ))}
            </select>
          </label>
          <div className="fields">
            <label>
              Número da fatura
              <input name="number" required maxLength={32} />
            </label>
            <label>
              Série
              <input
                name="series"
                defaultValue={replace?.series || "1"}
                required
                maxLength={32}
              />
            </label>
            <label>
              Emissão
              <input
                type="date"
                name="issued"
                max={today()}
                defaultValue={today()}
                required
              />
            </label>
            <label>
              Vencimento
              <input type="date" name="due" required />
            </label>
          </div>
          <small className="muted">
            Use quantidade zero nos itens ausentes da fatura. Um preço diferente
            bloqueia a liberação.
          </small>
          {order.lines.map((line, i) => {
            const billed = d.invoices
              .filter(
                (x) =>
                  x.orderId === order.id &&
                  x.id !== replace?.id &&
                  x.status !== "substituida" &&
                  x.status !== "cancelada",
              )
              .reduce(
                (n, x) =>
                  n + (x.lines.find((y) => y.sku === line.sku)?.qty || 0),
                0,
              );
            const pending = Math.max(0, line.qty - line.cancelled - billed);
            return (
              <div className="fields" key={order.id + ":" + line.sku}>
                <div>
                  <strong>{line.sku}</strong>
                  <div className="muted">
                    Recebido {line.received} · Faturável {pending}
                  </div>
                </div>
                <label>
                  Qtd. faturada
                  <input
                    name={"qty" + i}
                    type="number"
                    min={0}
                    max={pending}
                    defaultValue={pending}
                    required
                  />
                </label>
                <label>
                  Preço unitário (R$)
                  <input
                    inputMode="decimal"
                    name={"price" + i}
                    defaultValue={(line.cents / 100)
                      .toFixed(2)
                      .replace(".", ",")}
                  />
                </label>
              </div>
            );
          })}
          {replace && <Note />}
          {error && <p role="alert">{error}</p>}
          <div className="actions">
            <button className="primary">Registrar e conciliar</button>
          </div>
        </>
      ) : (
        <div className="empty">Emita um pedido antes de lançar a fatura.</div>
      )}
    </form>
  );
}

const labels: Record<Invoice["status"], string> = {
  bloqueada: "Bloqueada",
  conciliada: "Conciliada",
  liberada: "Liberada",
  baixada: "Baixada",
  substituida: "Substituída",
  cancelada: "Cancelada",
};
function Finance(props: Props) {
  const { data: d, actor, focusId, page, send, go } = props;
  const [selected, setSelected] = useState(focusId);
  const [creating, setCreating] = useState(false);
  const [replace, setReplace] = useState<Invoice>();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("");
  const [reversing, setReversing] = useState(false);
  const cash = page === "payments",
    can = (permission: string) =>
      actor.role === "financeiro" &&
      (actor.finance === undefined || actor.finance.includes(permission));
  const docs = d.invoices
    .filter(
      (i) => !cash || (i.status !== "substituida" && i.status !== "cancelada"),
    )
    .sort((a, b) =>
      cash ? a.due.localeCompare(b.due) : b.at.localeCompare(a.at),
    );
  const sum = (s: string) =>
    docs.filter((i) => i.status === s).reduce((n, i) => n + total(i), 0);
  const late = (i: Invoice) => i.due < today() && i.status === "liberada";
  const filtered = docs.filter(
    (i) =>
      (!filter || i.status === filter || (filter === "late" && late(i))) &&
      [
        i.orderId,
        i.number,
        supplier(
          d,
          d.orders.find((o) => o.id === i.orderId),
        ),
      ]
        .join(" ")
        .toLowerCase()
        .includes(query.toLowerCase().trim()),
  );
  const inv =
    filtered.find((i) => i.id === selected || i.orderId === selected) ||
    filtered[0];
  const order = d.orders.find((o) => o.id === inv?.orderId);
  const panelRef = useRef<HTMLElement>(null);
  function open(id: string) {
    requestAnimationFrame(() => panelRef.current?.focus());
    setSelected(id);
    setReversing(false);
  }
  function start(prev?: Invoice) {
    setReplace(prev);
    setCreating(true);
  }
  async function settle(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    if (
      confirm(
        "Registrar pagamento externo de " +
          money(total(inv)) +
          "? Esta ação não envia dinheiro.",
      )
    )
      await send({
        type: "ledger.settle",
        id: inv.id,
        paidAt: f.get("paidAt"),
        reference: f.get("reference"),
        amountCents: price(f.get("amount")),
      });
  }
  return (
    <div className="stack">
      {cash && <ApprovalQueue {...props} />}
      <div className="kpis">
        <div>
          <small>Bloqueado</small>
          <strong className="warn">{money(sum("bloqueada"))}</strong>
        </div>
        <div>
          <small>Conciliado</small>
          <strong>{money(sum("conciliada"))}</strong>
        </div>
        <div>
          <small>A pagar</small>
          <strong>{money(sum("liberada"))}</strong>
        </div>
        <div>
          <small>Vencido em aberto</small>
          <strong>
            {money(docs.filter(late).reduce((n, i) => n + total(i), 0))}
          </strong>
        </div>
      </div>
      {creating && can("invoice") ? (
        <InvoiceForm
          data={d}
          send={send}
          focusId={focusId}
          replace={replace}
          close={() => {
            setCreating(false);
            setQuery("");
            setFilter("");
            setSelected(undefined);
          }}
        />
      ) : (
        <>
          <section className="panel stack">
            <div className="toolbar">
              <h2>
                {cash ? "Títulos por vencimento" : "Conciliação de faturas"}
              </h2>
              {can("invoice") && !cash && (
                <button className="primary" onClick={() => start()}>
                  Nova fatura
                </button>
              )}
            </div>
            <div className="fields">
              <label>
                Buscar
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Pedido, fatura ou fornecedor"
                />
              </label>
              <label>
                Situação
                <select
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                >
                  <option value="">Todas</option>
                  {Object.entries(labels)
                    .filter(
                      ([k]) =>
                        !cash || (k !== "substituida" && k !== "cancelada"),
                    )
                    .map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  <option value="late">Vencida em aberto</option>
                </select>
              </label>
            </div>
          </section>
          <div className="split">
            <section className="panel stack">
              <h2>
                {filtered.length}{" "}
                {filtered.length === 1 ? "documento" : "documentos"}
              </h2>
              {filtered.length ? (
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Fatura</th>
                        <th>Vencimento</th>
                        <th>Valor</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filtered.map((i) => (
                        <tr
                          key={i.id}
                          className={i.id === inv.id ? "selected" : ""}
                        >
                          <td>
                            <button
                              className="ghost"
                              aria-pressed={i.id === inv.id}
                              onClick={() => open(i.id)}
                            >
                              Fatura {i.number}
                            </button>
                            <div className="muted">{i.orderId}</div>
                          </td>
                          <td>
                            {fmt(i.due)}
                            <div
                              className={
                                late(i) || i.status === "bloqueada"
                                  ? "warn"
                                  : "muted"
                              }
                            >
                              {late(i) ? "Vencida" : labels[i.status]}
                            </div>
                          </td>
                          <td className="money">{money(total(i))}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="empty">Nenhum documento encontrado.</div>
              )}
            </section>
            {inv && order && (
              <section
                ref={panelRef}
                tabIndex={-1}
                className="panel stack"
                key={inv.id}
              >
                <div className="toolbar">
                  <h2>Fatura {inv.number}</h2>
                  <span className="badge">{labels[inv.status]}</span>
                </div>
                <div>
                  {supplier(d, order)} · Série {inv.series || "1"}
                  <div className="muted">
                    Emissão {fmt(inv.issued || inv.at)} · Vencimento{" "}
                    {fmt(inv.due)}
                  </div>
                </div>
                <div className="toolbar">
                  <button
                    className="ghost"
                    onClick={() => go("orders", inv.orderId)}
                  >
                    {inv.orderId}
                  </button>
                  <strong>{money(total(inv))}</strong>
                </div>
                {inv.cancellation && (
                  <div className="callout">
                    <strong>Cancelamento de fatura</strong>
                    <p>{inv.cancellation.note}</p>
                    <small className="muted">
                      {inv.cancellation.by} · {fmt(inv.cancellation.at)} ·
                      Situação anterior{" "}
                      {
                        labels[
                          inv.cancellation.previousStatus as Invoice["status"]
                        ]
                      }
                    </small>
                  </div>
                )}
                {inv.status !== "substituida" &&
                  inv.status !== "cancelada" &&
                  inv.reason && (
                    <div className="callout warn">{inv.reason}</div>
                  )}
                {inv.replaces && (
                  <p>
                    Correção da fatura{" "}
                    {d.invoices.find((i) => i.id === inv.replaces)?.number} ·{" "}
                    {inv.note}
                  </p>
                )}
                {inv.replacedBy && (
                  <p>
                    Substituída pela fatura{" "}
                    {d.invoices.find((i) => i.id === inv.replacedBy)?.number}
                  </p>
                )}
                {inv.lines.map((l) => {
                  const item = order.lines.find((x) => x.sku === l.sku);
                  return item ? (
                    <div className="callout stack" key={l.sku}>
                      <strong>
                        {l.sku} · {d.items.find((i) => i.sku === l.sku)?.name}
                      </strong>
                      <div className="toolbar">
                        <span>Pedido líquido</span>
                        <span>
                          {item.qty - item.cancelled} × {money(item.cents)}
                        </span>
                      </div>
                      <div className="toolbar">
                        <span>Recebido acumulado</span>
                        <span>{units(item.received)}</span>
                      </div>
                      <div className="toolbar">
                        <span>Faturado neste documento</span>
                        <span>
                          {l.qty} × {money(l.cents)}
                        </span>
                      </div>
                    </div>
                  ) : null;
                })}
                {can("invoice") &&
                  ["conciliada", "bloqueada"].includes(inv.status) &&
                  !cash && (
                    <button onClick={() => start(inv)}>
                      Substituir fatura
                    </button>
                  )}
                {can("cancelInvoice") &&
                  !cash &&
                  ["bloqueada", "conciliada"].includes(inv.status) && (
                    <details>
                      <summary>Cancelar fatura</summary>
                      <form
                        className="stack"
                        onSubmit={(e) => {
                          e.preventDefault();
                          const note = String(
                            new FormData(e.currentTarget).get("note") || "",
                          ).trim();
                          if (
                            confirm(
                              "Cancelar a fatura " +
                                inv.number +
                                " de " +
                                money(total(inv)) +
                                "? O documento continuará no histórico e não será pago.",
                            )
                          ) {
                            void send({
                              type: "ledger.cancelInvoice",
                              id: inv.id,
                              note,
                            });
                          }
                        }}
                      >
                        <p className="muted">
                          Libera a quantidade faturada para correção sem alterar
                          as entradas de estoque. O número original ficará
                          reservado.
                        </p>
                        <label>
                          Motivo do cancelamento
                          <input
                            name="note"
                            required
                            pattern=".*\S.*"
                            maxLength={240}
                          />
                        </label>
                        <button className="danger">
                          Confirmar cancelamento
                        </button>
                      </form>
                    </details>
                  )}
                {can("release") && inv.status === "conciliada" && (
                  <button
                    className="primary"
                    onClick={() => {
                      if (
                        confirm(
                          "Liberar " +
                            money(total(inv)) +
                            " para pagamento externo?",
                        )
                      )
                        void send({ type: "ledger.release", id: inv.id });
                    }}
                  >
                    Liberar título
                  </button>
                )}
                {inv.status === "liberada" && !cash && (
                  <button onClick={() => go("payments", inv.id)}>
                    Ver em contas a pagar
                  </button>
                )}
                {can("settle") && cash && inv.status === "liberada" && (
                  <form className="stack" onSubmit={settle}>
                    <h3>Registrar baixa manual</h3>
                    <small className="muted">
                      Informe o pagamento já realizado fora do sistema.
                    </small>
                    <div className="fields">
                      <label>
                        Data do pagamento
                        <input
                          type="date"
                          defaultValue={today()}
                          min={inv.issued}
                          max={today()}
                          name="paidAt"
                          required
                        />
                      </label>
                      <label>
                        Valor pago (R$)
                        <input
                          name="amount"
                          inputMode="decimal"
                          required
                          defaultValue={(total(inv) / 100)
                            .toFixed(2)
                            .replace(".", ",")}
                        />
                      </label>
                    </div>
                    <label>
                      Referência do comprovante
                      <input name="reference" required maxLength={80} />
                    </label>
                    <button className="primary">Registrar baixa</button>
                  </form>
                )}
                {inv.payment && (
                  <div className="good">
                    Baixa em {fmt(inv.payment.paidAt)} · {inv.payment.reference}
                  </div>
                )}
                {inv.reversals?.map((r: any) => (
                  <div className="muted" key={r.reference}>
                    Estorno de {r.reference} em {fmt(r.reversedAt)} · {r.note}
                  </div>
                ))}
                {can("reverse") &&
                  cash &&
                  inv.payment &&
                  (reversing ? (
                    <form
                      className="stack"
                      onSubmit={async (e) => {
                        e.preventDefault();
                        const note = new FormData(e.currentTarget).get("note");
                        if (
                          confirm("Enviar pedido de estorno ao gestor?") &&
                          (await send({
                            type: "ledger.reverse",
                            id: inv.id,
                            note,
                          }))
                        )
                          setReversing(false);
                      }}
                    >
                      <Note />
                      <button>Enviar pedido de estorno</button>
                    </form>
                  ) : (
                    <button onClick={() => setReversing(true)}>
                      Solicitar estorno
                    </button>
                  ))}
              </section>
            )}
          </div>
        </>
      )}
    </div>
  );
}

export default function Ledger(props: Props) {
  const key = [
    props.actor.id,
    props.actor.branchId,
    props.page,
    props.focusId,
  ].join(":");
  return props.page === "stock" ? (
    <Stock key={key} {...props} />
  ) : (
    <Finance key={key} {...props} />
  );
}
