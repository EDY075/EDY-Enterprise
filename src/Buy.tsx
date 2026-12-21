import { useOrders } from "./useOrders";
import { gap as differs } from "./gap";
import { useState, useEffect, useRef, type FormEvent } from "react";
import type {
  Action,
  Data,
  Line,
  Order,
  Props,
  Receipt,
  RequestDoc,
} from "../shared";
import "./buy.css";

const money = (c: number) =>
  (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const date = (at: string) =>
  new Date(at).toLocaleString("pt-BR", {
    dateStyle: "short",
    timeStyle: "short",
  });
const total = (lines: Line[]) => lines.reduce((v, l) => v + l.qty * l.cents, 0);
const price = (v: FormDataEntryValue | null) => {
  const s = String(v).trim().replace(",", ".");
  return /^\d{1,7}(\.\d{1,2})?$/.test(s) ? Math.round(Number(s) * 100) : 0;
};
const balance = (l: Line) => l.qty - l.received - l.cancelled;
const item = (d: Data, key: string) =>
  d.items.find((i) => i.sku === key)?.name ?? key;
const supplier = (d: Data, key: string) =>
  d.suppliers.find((i) => i.id === key)?.name ?? key;
const valid = (o: Order) => o.status === "aberto" || o.status === "parcial";
const norm = (v: string) =>
  v
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
const labels: Record<string, string> = {
  revisao: "Em análise",
  aprovacao: "Em aprovação",
  concluido: "Concluído",
  aberto: "Aberto",
  rejeitado: "Rejeitado",
  devolvido: "Devolvido",
  aprovado: "Aprovado",
  cancelado: "Cancelado",
  parcial: "Parcial",
};
const skuList = (d: Data, o: Order) =>
  o.lines.map((l) => l.sku + " " + item(d, l.sku)).join(" ");
const match = (d: Data, o: Order, q: string) =>
  norm(o.id + " " + supplier(d, o.supplierId) + " " + skuList(d, o)).includes(
    norm(q.trim()),
  );
function submit(fn: (f: FormData) => Promise<boolean>, confirmation?: string) {
  return async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    if (confirmation && !confirm(confirmation)) return;
    if (await fn(new FormData(form))) form.reset();
  };
}
function Suppliers({ d }: { d: Data }) {
  return (
    <label>
      Fornecedor
      <select name="supplierId" required defaultValue="">
        <option value="" disabled>
          Selecione
        </option>
        {d.suppliers
          .filter((s) => s.active !== false)
          .map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
      </select>
    </label>
  );
}
function Search({ q, set }: { q: string; set: (s: string) => void }) {
  return (
    <input
      type="search"
      value={q}
      onChange={(e) => set(e.target.value)}
      aria-label="Buscar pedido, produto ou fornecedor"
      placeholder="Buscar pedido, produto ou fornecedor"
    />
  );
}
function Catalog({ actor, data: d, send }: Props) {
  const [q, set] = useState("");
  const editable = ["comprador", "admin"].includes(actor.role);
  return (
    <div className="stack">
      <input
        type="search"
        aria-label="Filtrar cadastros"
        value={q}
        onChange={(e) => set(e.target.value)}
        placeholder="Pesquisar por SKU, nome ou fornecedor"
      />
      <div className="split">
        {["item", "supplier"].map((type) => {
          const isSku = type === "item";
          const rows = (
            isSku
              ? d.items.map((i) => ({ id: i.sku, name: i.name }))
              : d.suppliers
          ).filter((r) => norm(r.id + " " + r.name).includes(norm(q)));
          return (
            <section className="panel stack" key={type}>
              <h2>
                {isSku ? "Produtos" : "Fornecedores"} · {rows.length}
              </h2>
              {editable && (
                <form
                  className="stack"
                  onSubmit={submit((f) =>
                    send({
                      type: "buy." + type,
                      name: f.get("name"),
                      sku: f.get("sku"),
                    }),
                  )}
                >
                  <div className="fields">
                    {isSku && (
                      <label>
                        SKU
                        <input
                          required
                          name="sku"
                          maxLength={30}
                          placeholder="MOU-100"
                        />
                      </label>
                    )}
                    <label>
                      Nome
                      <input required name="name" maxLength={80} />
                    </label>
                  </div>
                  <button>Cadastrar {isSku ? "produto" : "fornecedor"}</button>
                </form>
              )}
              {rows.map((r) => (
                <div className="buy-line" key={r.id}>
                  <span>{r.name}</span>
                  <small className="muted">{r.id}</small>
                </div>
              ))}
              {!rows.length && (
                <p className="empty">Nenhum cadastro encontrado.</p>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}
function LineEditor({
  d,
  mode,
  initial = [],
}: {
  d: Data;
  mode: "order" | "request" | "quote";
  initial?: Line[];
}) {
  const [ids, set] = useState(() =>
    Array.from({ length: initial.length || 1 }, (_, i) => i),
  );
  const seq = useRef(ids.length);
  return (
    <div className="stack">
      {ids.map((key) => (
        <div className="fields buy-line-edit" key={key}>
          {mode === "quote" ? (
            <strong>
              {item(d, initial[key].sku)} · {initial[key].qty} un.
            </strong>
          ) : (
            <>
              <label>
                Produto
                <select
                  name="sku"
                  required
                  defaultValue={initial[key]?.sku ?? ""}
                >
                  <option value="" disabled>
                    Selecione
                  </option>
                  {d.items
                    .filter((i) => i.active !== false)
                    .map((i) => (
                      <option key={i.sku} value={i.sku}>
                        {i.sku} · {i.name}
                      </option>
                    ))}
                </select>
              </label>
              <label>
                Quantidade
                <input
                  name="qty"
                  type="number"
                  min={1}
                  max={1000000}
                  required
                  defaultValue={initial[key]?.qty}
                />
              </label>
            </>
          )}
          {mode !== "request" && (
            <label>
              Preço unitário (R$)
              <input
                name="price"
                inputMode="decimal"
                required
                pattern="[0-9]{1,7}([.,][0-9]{1,2})?"
                placeholder="79,90"
              />
            </label>
          )}
          {mode !== "quote" && ids.length > 1 && (
            <button
              type="button"
              onClick={() => set(ids.filter((i) => i !== key))}
            >
              Remover item
            </button>
          )}
        </div>
      ))}
      {mode !== "quote" && ids.length < Math.min(d.items.length, 40) && (
        <div>
          <button type="button" onClick={() => set([...ids, seq.current++])}>
            Adicionar item
          </button>
        </div>
      )}
    </div>
  );
}
function readLines(f: FormData) {
  const qty = f.getAll("qty"),
    cost = f.getAll("price");
  return f
    .getAll("sku")
    .map((sku, i) => ({ sku, qty: Number(qty[i]), cents: price(cost[i]) }));
}
function RequestForm({ p, r }: { p: Props; r?: RequestDoc }) {
  const [version, reset] = useState(0);
  return (
    <form
      className="stack"
      key={version}
      onSubmit={submit(async (f) => {
        const done = await p.send({
          type: r ? "buy.submitRequest" : "buy.request",
          id: r?.id,
          center: f.get("center"),
          need: f.get("need"),
          purpose: f.get("purpose"),
          draft: f.has("draft"),
          lines: readLines(f),
        });
        if (done) reset((n) => n + 1);
        return done;
      })}
    >
      <div className="fields">
        <label>
          Centro de custo
          <input
            name="center"
            defaultValue={r?.center}
            required
            maxLength={80}
          />
        </label>
        <label>
          Data necessária
          <input name="need" type="date" defaultValue={r?.need} required />
        </label>
      </div>
      <label>
        Finalidade
        <input
          name="purpose"
          defaultValue={r?.purpose}
          required
          maxLength={300}
        />
      </label>
      <LineEditor mode="request" d={p.data} initial={r?.lines} />
      {!r && (
        <label className="buy-check">
          <input type="checkbox" name="draft" /> Salvar como rascunho
        </label>
      )}
      <div>
        <button className="primary">Salvar requisição</button>
      </div>
    </form>
  );
}
function Review({ p, r }: { p: Props; r: RequestDoc }) {
  const [note, set] = useState("");
  const run = (a: Action, text: string) => {
    if (confirm(text + " · " + r.id + "?"))
      void p.send({ ...a, id: r.id, note });
  };
  return (
    <div className="stack">
      <label>
        Motivo da decisão
        <input
          value={note}
          onChange={(e) => set(e.target.value)}
          maxLength={300}
        />
      </label>
      <div className="actions">
        {r.author === p.actor.id ? (
          <button
            className="danger"
            disabled={!note.trim()}
            onClick={() =>
              run({ type: "buy.cancelRequest" }, "Cancelar esta requisição")
            }
          >
            Cancelar requisição
          </button>
        ) : (
          <>
            <button
              disabled={!note.trim()}
              onClick={() =>
                run(
                  { type: "buy.reviewRequest", decision: "return" },
                  "Devolver para revisão",
                )
              }
            >
              Devolver
            </button>
            <button
              className="primary"
              onClick={() =>
                run(
                  { type: "buy.reviewRequest", decision: "approve" },
                  "Autorizar cotação",
                )
              }
            >
              Autorizar cotação
            </button>
          </>
        )}
      </div>
    </div>
  );
}
type Offer = {
  supplierId: string;
  amount: number;
  days: number;
  lines: Line[];
};
function Quotes({ p, r }: { p: Props; r: RequestDoc }) {
  const [note, set] = useState("");
  const offers: Offer[] = r.offers || [];
  return (
    <div className="stack">
      <h3>Cotações</h3>
      {offers.length > 0 && (
        <div className="stack">
          {p.actor.role === "comprador" && r.status === "autorizada" && (
            <label>
              Justificativa da escolha
              <input
                value={note}
                maxLength={300}
                onChange={(e) => set(e.target.value)}
                placeholder="Obrigatória para proposta única ou mais cara"
              />
            </label>
          )}
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Fornecedor</th>
                  <th>Prazo</th>
                  <th>Total</th>
                  <th>Escolha</th>
                </tr>
              </thead>
              <tbody>
                {[...offers]
                  .sort((a, b) => a.amount - b.amount)
                  .map((o) => (
                    <tr key={o.supplierId}>
                      <td>
                        {supplier(p.data, o.supplierId)}
                        {o.lines.map((l) => (
                          <small className="buy-small" key={l.sku}>
                            {l.sku} · {money(l.cents)} / un.
                          </small>
                        ))}
                      </td>
                      <td>{o.days} dias</td>
                      <td>{money(o.amount)}</td>
                      <td>
                        {p.actor.role === "comprador" &&
                          r.status === "autorizada" && (
                            <button
                              onClick={() => {
                                if (
                                  confirm(
                                    "Gerar pedido de " + money(o.amount) + "?",
                                  )
                                )
                                  void p.send({
                                    type: "buy.choose",
                                    id: r.id,
                                    supplierId: o.supplierId,
                                    note,
                                  });
                              }}
                            >
                              Gerar pedido
                            </button>
                          )}
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
      {p.actor.role === "comprador" && r.status === "autorizada" && (
        <form
          className="stack"
          onSubmit={submit((f) =>
            p.send({
              type: "buy.quote",
              id: r.id,
              supplierId: f.get("supplierId"),
              days: Number(f.get("days")),
              lines: r.lines.map((l: Line, i: number) => ({
                ...l,
                cents: price(f.getAll("price")[i]),
              })),
            }),
          )}
        >
          <div className="fields">
            <Suppliers d={p.data} />
            <label>
              Prazo em dias
              <input type="number" name="days" min="0" max="3650" required />
            </label>
          </div>
          <LineEditor mode="quote" d={p.data} initial={r.lines} />
          <button>Registrar proposta</button>
        </form>
      )}
    </div>
  );
}
function Requests(p: Props) {
  const { actor, data: d } = p;
  const creator = ["comprador", "solicitante"].includes(actor.role);
  const requests = d.requests.filter(
    (r) =>
      r.author === actor.id ||
      (actor.role !== "solicitante" && r.status !== "rascunho"),
  );
  return (
    <div className="stack">
      {creator && (
        <details className="panel">
          <summary>Nova requisição</summary>
          <RequestForm p={p} />
        </details>
      )}
      {requests.map((r) => (
        <details
          key={r.id}
          className="panel"
          open={p.focusId === r.id || undefined}
        >
          <summary>
            {r.id} · {r.purpose} · {r.status}
          </summary>
          <div className="stack">
            <p>
              {r.center} · Necessidade em {r.need} · {r.author}
            </p>
            {r.note && <p className="callout">{r.note}</p>}
            {r.lines.map((l: Line) => (
              <div key={l.sku}>
                {item(d, l.sku)} · {l.qty} un.
              </div>
            ))}
            {r.author === actor.id &&
              ["rascunho", "devolvida"].includes(r.status) && (
                <RequestForm p={p} r={r} />
              )}
            {((r.author === actor.id &&
              !["cancelada", "atendida"].includes(r.status)) ||
              (actor.role === "gestor" && r.status === "enviada")) && (
              <Review p={p} r={r} />
            )}
            {actor.role !== "solicitante" &&
              ["autorizada", "atendida"].includes(r.status) && (
                <Quotes p={p} r={r} />
              )}
            {r.orderId && actor.role === "solicitante" && (
              <strong>Pedido gerado · {r.orderId}</strong>
            )}
            {r.orderId && actor.role !== "solicitante" && (
              <button onClick={() => p.go("orders", r.orderId)}>
                Ver {r.orderId}
              </button>
            )}
          </div>
        </details>
      ))}
      {!requests.length && (
        <p className="empty">Nenhuma requisição nesta fila.</p>
      )}
    </div>
  );
}
function Orders(p: Props) {
  const { actor, data: d, send } = p;
  const [q, set] = useState(p.focusId || ""),
    [version, reset] = useState(0),
    [status, filter] = useState("");
  const pager = useOrders(p, q, status);
  const list = p.queryOrders
    ? pager.pending || pager.error
      ? []
      : (pager.response?.items ?? [])
    : d.orders.filter(
        (o) => match(d, o, q) && (!status || o.status === status),
      );
  return (
    <div className="stack">
      {actor.role === "comprador" && (
        <details className="panel" key={version}>
          <summary>Novo pedido direto</summary>
          <form
            className="stack"
            onSubmit={submit(async (f) => {
              const ok = await send({
                type: "buy.order",
                supplierId: f.get("supplierId"),
                lines: readLines(f),
                note: f.get("note"),
              });
              if (ok) reset((n) => n + 1);
              return ok;
            }, "Enviar pedido para aprovação?")}
          >
            <Suppliers d={d} />
            <LineEditor mode="order" d={d} />
            <label>
              Motivo da compra sem cotação
              <input name="note" required maxLength={300} />
            </label>
            <button className="primary">Enviar para aprovação</button>
          </form>
        </details>
      )}
      <div className="fields">
        <Search q={q} set={set} />
        <select
          aria-label="Filtrar situação"
          value={status}
          onChange={(e) => filter(e.target.value)}
        >
          <option value="">Todas as situações</option>
          {["aprovacao", "aberto", "parcial", "concluido", "cancelado"].map(
            (k) => (
              <option key={k} value={k}>
                {labels[k]}
              </option>
            ),
          )}
        </select>
      </div>
      {list.map((o) => (
        <details
          key={o.id}
          className="panel"
          open={p.focusId === o.id || undefined}
        >
          <summary>
            {o.id} · {supplier(d, o.supplierId)} · {money(total(o.lines))} ·{" "}
            {labels[o.status]}
          </summary>
          <div className="stack">
            <small className="muted">
              {date(o.at)} · {o.author} · {o.requestId || "Pedido direto"}
            </small>
            {o.note && <p>{o.note}</p>}
            {o.lines.map((l) => (
              <div className="buy-line" key={l.sku}>
                <div>
                  {item(d, l.sku)}
                  <small className="buy-small">
                    {l.sku} · {l.qty} × {money(l.cents)}
                  </small>
                </div>
                <div>
                  {l.received} recebidas · Saldo {balance(l)}
                  {l.cancelled ? " · " + l.cancelled + " canceladas" : ""}
                </div>
              </div>
            ))}
            {o.status === "aprovacao" && (
              <p className="callout">
                Aprovações {o.approvals.length} de {o.required ?? 1} ·{" "}
                {o.approvals.join(", ") || "Aguardando gestor"}
              </p>
            )}
            {o.closingReason && <p>Encerramento · {o.closingReason}</p>}
            <div className="actions">
              {actor.role !== "financeiro" && valid(o) && (
                <button onClick={() => p.go("receipts", o.id)}>
                  Ver recebimento
                </button>
              )}
              {actor.role === "gestor" &&
                o.status === "aprovacao" &&
                !o.approvals.includes(actor.id) && (
                  <button
                    className="primary"
                    onClick={() => {
                      if (
                        confirm(
                          "Autorizar " +
                            o.id +
                            " no total de " +
                            money(total(o.lines)) +
                            "?",
                        )
                      )
                        void send({ type: "buy.approveOrder", id: o.id });
                    }}
                  >
                    Aprovar pedido
                  </button>
                )}
              {actor.role === "gestor" &&
                (valid(o) || o.status === "aprovacao") && (
                  <button
                    className="danger"
                    onClick={() => {
                      const note = prompt(
                        "Por que cancelar o saldo em aberto de " + o.id + "?",
                      );
                      if (
                        note?.trim() &&
                        confirm("Encerrar saldo de " + o.id + "?")
                      )
                        void send({ type: "buy.cancelOrder", id: o.id, note });
                    }}
                  >
                    Cancelar saldo
                  </button>
                )}
            </div>
          </div>
        </details>
      ))}
      {pager.pending ? (
        <p role="status">Consultando pedidos…</p>
      ) : pager.error ? (
        <p role="alert">
          {pager.error} <button onClick={pager.retry}>Tentar novamente</button>
        </p>
      ) : (
        !list.length && <p className="empty">Nenhum pedido encontrado.</p>
      )}
      {p.queryOrders && !pager.error && (
        <nav className="fields" aria-label="Páginas de compras">
          <button
            disabled={pager.pending || pager.page === 1}
            onClick={pager.previous}
          >
            Anterior
          </button>
          <span aria-live="polite">Página {pager.page}</span>
          <button
            disabled={pager.pending || !pager.response?.nextCursor}
            onClick={pager.next}
          >
            Próxima
          </button>
        </nav>
      )}
    </div>
  );
}

type Draft = {
  warehouse: string;
  note: string;
  photo: string;
  lines: Receipt["lines"];
};
function RecordDelivery({
  p,
  o,
  last,
}: {
  p: Props;
  o: Order;
  last?: Receipt;
}) {
  const { actor, data: d, send } = p;
  const key = JSON.stringify([
    "edy.receipt.1",
    actor.id,
    actor.branchId,
    o.id,
    last?.id,
    ...o.lines.map(balance),
  ]);
  const defaultLines = o.lines
    .filter((l) => balance(l) > 0)
    .map((l) => ({
      sku: l.sku,
      invoice: balance(l),
      count: 0,
      damaged: 0,
      accepted: 0,
    }));
  const initial: Draft = {
    warehouse: d.warehouses[0],
    note: "",
    photo: "",
    lines: defaultLines,
  };
  const [draft, set] = useState<Draft>(() => {
    try {
      const old = JSON.parse(sessionStorage.getItem(key) || "null");
      if (
        old?.lines?.length === defaultLines.length &&
        defaultLines.every((l, i) => old.lines[i].sku === l.sku)
      )
        return old;
    } catch {}
    return initial;
  });
  const [busy, lock] = useState(false),
    [error, fail] = useState(""),
    [message, info] = useState("");
  const { warehouse, note, photo, lines } = draft;
  const file = useRef<HTMLInputElement>(null);
  function change(v: Partial<Draft>) {
    const next = { ...draft, ...v };
    set(next);
    try {
      sessionStorage.setItem(key, JSON.stringify(next));
      info("Rascunho salvo nesta aba.");
    } catch {
      info("Armazenamento indisponível. Não feche a tela antes de enviar.");
    }
  }
  function reset() {
    try {
      sessionStorage.removeItem(key);
    } catch {}
    set(initial);
    if (file.current) file.current.value = "";
    info("");
    fail("");
  }
  async function attach(f: File) {
    lock(true);
    fail("");
    try {
      if (
        !["image/png", "image/jpeg", "image/webp"].includes(f.type) ||
        f.size > 8 * 1024 * 1024
      )
        throw Error();
      const source = await createImageBitmap(f);
      const ratio = Math.min(1, 950 / Math.max(source.width, source.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(source.width * ratio));
      canvas.height = Math.max(1, Math.round(source.height * ratio));
      canvas
        .getContext("2d")!
        .drawImage(source, 0, 0, canvas.width, canvas.height);
      source.close();
      let jpeg = canvas.toDataURL("image/jpeg", 0.72);
      if (jpeg.length > 350000) jpeg = canvas.toDataURL("image/jpeg", 0.4);
      if (jpeg.length > 350000) throw Error();
      change({ photo: jpeg });
    } catch {
      if (file.current) file.current.value = "";
      fail("Use uma foto JPEG, PNG ou WebP de até 8 MB e com menor resolução.");
    } finally {
      lock(false);
    }
  }
  const gap = lines.some((l, i) =>
    differs({ ...l, expected: defaultLines[i].invoice }),
  );
  return (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault();
        if (
          busy ||
          !confirm("Enviar a conferência de " + o.id + " para aprovação?")
        )
          return;
        lock(true);
        void send({ type: "buy.receive", orderId: o.id, ...draft })
          .then((ok) => {
            if (ok) reset();
          })
          .finally(() => lock(false));
      }}
    >
      {last?.status === "devolvido" && (
        <p className="callout">Recontar · {last.decision}</p>
      )}
      <label>
        Depósito
        <select
          disabled={busy}
          value={warehouse}
          onChange={(e) => change({ warehouse: e.target.value })}
          required
        >
          {d.warehouses.map((w) => (
            <option key={w}>{w}</option>
          ))}
        </select>
      </label>
      {lines.map((l, i) => {
        const max = defaultLines[i].invoice;
        const adjust = (
          field: "invoice" | "count" | "damaged" | "accepted",
          value: number,
        ) => {
          const row = { ...l, [field]: value };
          if (field === "count" || field === "damaged")
            row.accepted = Math.max(0, Math.min(row.count - row.damaged, max));
          change({ lines: lines.map((v, j) => (j === i ? row : v)) });
        };
        const qty = (
          field: "invoice" | "count" | "damaged" | "accepted",
          label: string,
          limit = 1000000,
        ) => (
          <label>
            {label}
            <input
              disabled={busy}
              type="number"
              inputMode="numeric"
              name={field}
              min="0"
              max={Number.isFinite(limit) ? Math.max(0, limit) : 0}
              required
              value={Number.isFinite(l[field]) ? l[field] : ""}
              onChange={(e) =>
                adjust(
                  field,
                  e.target.value === "" ? Number.NaN : Number(e.target.value),
                )
              }
            />
          </label>
        );
        return (
          <div className="stack buy-block" key={l.sku}>
            <strong>
              {item(d, l.sku)} · {l.sku}
            </strong>
            <small className="muted">
              Pedido de {o.lines.find((v) => v.sku === l.sku)!.qty} · Saldo de{" "}
              {max} un.
            </small>
            <div className="fields quantities">
              {qty("invoice", "Na nota")}
              {qty("count", "Contagem física")}
              {qty("damaged", "Avariadas", l.count)}
              {qty("accepted", "Aceite", Math.min(l.count - l.damaged, max))}
            </div>
            <p className={differs({ ...l, expected: max }) ? "warn" : "good"}>
              {differs({ ...l, expected: max }) ? "Divergência · " : ""}
              Diferença na nota · {(l.count || 0) - (l.invoice || 0)} un.
              <br />
              Saldo após aceite · {max - (l.accepted || 0)} un.
            </p>
          </div>
        );
      })}
      <label>
        Justificativa{gap ? " · obrigatória" : ""}
        <textarea
          disabled={busy}
          required={gap}
          maxLength={300}
          value={note}
          onChange={(e) => change({ note: e.target.value })}
        />
      </label>
      <label>
        Foto da entrega · opcional
        <input
          ref={file}
          disabled={busy}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void attach(f);
          }}
        />
      </label>
      {error && (
        <p role="alert" className="warn">
          {error}
        </p>
      )}
      {photo && (
        <div>
          <img className="buy-photo" src={photo} alt="Foto da entrega" />
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              change({ photo: "" });
              if (file.current) file.current.value = "";
            }}
          >
            Retirar foto
          </button>
        </div>
      )}
      {message && (
        <small className="muted" role="status">
          {message}
        </small>
      )}
      <div className="actions">
        <button
          disabled={busy}
          type="button"
          onClick={() => {
            if (confirm("Descartar este rascunho?")) reset();
          }}
        >
          Descartar rascunho
        </button>
        <button className="primary" disabled={busy}>
          Enviar para aprovação
        </button>
      </div>
    </form>
  );
}
function Receipts(p: Props) {
  const { actor, data: d, focusId } = p;
  const [q, set] = useState(""),
    [choice, choose] = useState(focusId || "");
  const available = d.orders.filter((o) => match(d, o, q));
  const o =
    available.find((o) => o.id === choice) ||
    available.find(
      (o) =>
        valid(o) &&
        !d.receipts.some((r) => r.orderId === o.id && r.status === "revisao"),
    ) ||
    available[0];
  const history = d.receipts.filter((r) => r.orderId === o?.id);
  const pending = history.some((r) => r.status === "revisao");
  return (
    <div className="stack">
      <div className="fields">
        <label>
          Localizar
          <Search q={q} set={set} />
        </label>
        <label>
          Pedido
          <select value={o?.id ?? ""} onChange={(e) => choose(e.target.value)}>
            {available.map((x) => (
              <option key={x.id} value={x.id}>
                {x.id} · {supplier(d, x.supplierId)} · {labels[x.status]}
              </option>
            ))}
          </select>
        </label>
      </div>
      {!o ? (
        <p className="empty">Nenhum pedido encontrado.</p>
      ) : (
        <div className="buy-split">
          <section className="panel stack">
            <h2>
              {o.id} · {supplier(d, o.supplierId)}
            </h2>
            {pending ? (
              <p className="callout">Conferência enviada para aprovação.</p>
            ) : valid(o) && actor.role === "conferente" ? (
              <RecordDelivery
                key={JSON.stringify([
                  actor.id,
                  actor.branchId,
                  o.id,
                  history[0]?.id,
                  ...o.lines.map(balance),
                ])}
                p={p}
                o={o}
                last={history[0]}
              />
            ) : (
              <p className="muted">
                {valid(o)
                  ? "Aguardando o conferente."
                  : "Pedido " + labels[o.status].toLowerCase() + "."}
              </p>
            )}
            {actor.role === "gestor" && pending && (
              <button onClick={() => p.go("approvals", o.id)}>
                Analisar conferência
              </button>
            )}
          </section>
          <section className="panel stack">
            <h2>Entregas</h2>
            {o.lines.map((l) => (
              <div key={l.sku} className="buy-line">
                <span>{item(d, l.sku)}</span>
                <strong>
                  {l.received} / {l.qty} un.
                </strong>
              </div>
            ))}
            {history.map((r) => (
              <details key={r.id}>
                <summary>
                  {r.id} · {labels[r.status]}
                </summary>
                <p>
                  {r.author} · {date(r.at)} · {r.warehouse}
                </p>
                {r.lines.map((l) => (
                  <p key={l.sku}>
                    {l.sku} · Nota {l.invoice} · Contagem {l.count} · Aceite
                    proposto {l.accepted}
                    {l.expected !== undefined && <> · Esperado {l.expected}</>}
                    {differs(l) && (
                      <strong className="warn"> · Divergência</strong>
                    )}
                  </p>
                ))}
                <p>{r.note}</p>
                {r.decidedBy && (
                  <p>
                    {r.decidedBy} · {r.decision || labels[r.status]}
                  </p>
                )}
                {r.photo && (
                  <img
                    className="buy-photo"
                    src={r.photo}
                    alt="Evidência da conferência"
                  />
                )}
              </details>
            ))}
            {!history.length && (
              <p className="muted">
                A primeira entrega ainda não foi registrada.
              </p>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
function Decision({
  p,
  r,
  o,
  back,
}: {
  p: Props;
  r: Receipt;
  o: Order;
  back: () => void;
}) {
  const [note, set] = useState("");
  const [busy, lock] = useState(false);
  const accepted = r.lines.reduce((n, l) => n + l.accepted, 0);
  const line = (sku: string) => o.lines.find((l) => l.sku === sku)!;
  const value = r.lines.reduce((n, l) => n + l.accepted * line(l.sku).cents, 0);
  const billed = r.lines.reduce((n, l) => n + l.invoice * line(l.sku).cents, 0);
  const pending = o.lines.reduce((n, l) => n + balance(l), 0);
  const decision = async (kind: string, message: string) => {
    if (!confirm(message + " · " + o.id + "?")) return;
    lock(true);
    try {
      if (await p.send({ type: "buy.decide", id: r.id, decision: kind, note }))
        back();
    } finally {
      lock(false);
    }
  };
  const first = r.lines[0];
  return (
    <section className="panel stack buy-decision">
      <div className="buy-line">
        <button className="buy-back" onClick={back}>
          ← Voltar à fila
        </button>
        <strong>{o.id}</strong>
        <small className="muted">{r.id}</small>
      </div>
      <div>
        <h2>
          {r.lines.length === 1
            ? item(p.data, first.sku)
            : r.lines.length + " produtos"}
        </h2>
        <small className="muted">
          {supplier(p.data, o.supplierId)} · {r.warehouse} · {date(r.at)}
        </small>
      </div>
      {r.lines.map((l) => (
        <div className="stack" key={l.sku}>
          <small>
            {l.sku} · {money(line(l.sku).cents)} / un. · Saldo{" "}
            {balance(line(l.sku))}
          </small>
          <div className="buy-measure">
            {[
              ["Pedido", line(l.sku).qty],
              ["Nota", l.invoice],
              ["Contagem", l.count],
              ["Aceite", l.accepted],
            ].map(([label, n]) => (
              <div key={label}>
                <small className="muted">{label}</small>
                <strong
                  className={
                    label === "Contagem" && n !== l.invoice ? "warn" : ""
                  }
                >
                  {n}
                </strong>
              </div>
            ))}
          </div>
          <meter
            aria-label={"Proporção aceita de " + l.sku}
            min={0}
            max={balance(line(l.sku)) || 1}
            value={l.accepted}
          />
          {differs({ ...l, expected: l.expected ?? balance(line(l.sku)) }) && (
            <span className="warn">
              Divergência · {l.expected ?? balance(line(l.sku))} esperadas ·{" "}
              {l.accepted} para aceite
              {l.damaged > 0 ? " · " + l.damaged + " avariadas" : ""}
            </span>
          )}
        </div>
      ))}
      <div>
        <div className="buy-line">
          Previsão de entrada<strong>{money(value)}</strong>
        </div>
        <div className="buy-line">
          Nota ao preço acordado<strong>{money(billed)}</strong>
        </div>
      </div>
      <div className="callout">
        <strong>
          {pending - accepted
            ? "Saldo após aprovação · " + (pending - accepted) + " un."
            : "Entrega integral"}
        </strong>
        <p>
          O aceite atualiza o estoque. O financeiro ainda precisa conciliar a
          fatura.
        </p>
        {r.note && (
          <p>
            {r.author} · {r.note}
          </p>
        )}
      </div>
      {r.photo && (
        <details>
          <summary>Ver evidência</summary>
          <img
            className="buy-photo"
            src={r.photo}
            alt="Evidência de recebimento"
          />
        </details>
      )}
      {p.actor.role === "gestor" && (
        <>
          <label>
            Motivo da decisão
            <textarea
              maxLength={300}
              value={note}
              onChange={(e) => set(e.target.value)}
              placeholder="Obrigatório para devolver ou rejeitar"
            />
          </label>
          <div className="actions">
            <button
              disabled={busy || !note.trim()}
              className="danger"
              onClick={() => decision("reject", "Rejeitar e abrir pendência")}
            >
              Rejeitar
            </button>
            <button
              disabled={busy || !note.trim()}
              onClick={() => decision("return", "Solicitar recontagem")}
            >
              Devolver
            </button>
            <button
              disabled={busy || !accepted}
              className="primary"
              onClick={() =>
                decision(
                  "approve",
                  "Confirmar entrada de " + accepted + " un. no estoque",
                )
              }
            >
              Aprovar {accepted} un.
            </button>
          </div>
        </>
      )}
    </section>
  );
}
function Approvals(p: Props) {
  const { data: d } = p;
  const [q, set] = useState(""),
    [diff, filter] = useState(false),
    [chosen, select] = useState(p.focusId),
    [detail, show] = useState(!!p.focusId);
  const [sort, order] = useState<0 | 1 | -1>(0);
  const ref = useRef<HTMLDivElement>(null);
  const rows = d.receipts
    .filter((r) => r.status === "revisao")
    .map((r) => {
      const o = getOrder(r, d);
      const gap = r.lines.filter((l) =>
        differs({
          ...l,
          expected:
            l.expected ?? balance(o.lines.find((x) => x.sku === l.sku)!),
        }),
      ).length;
      return { r, o, gap };
    })
    .filter(
      ({ r, o, gap }) =>
        (match(d, o, q) || norm(r.id).includes(norm(q))) && (!diff || gap > 0),
    );
  if (sort) rows.sort((a, b) => (a.gap - b.gap) * sort);
  const current =
    rows.find((x) => x.r.id === chosen || x.o.id === chosen) || rows[0];
  const active = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (!window.matchMedia("(max-width: 940px)").matches) return;
    if (detail) ref.current?.focus();
    else if (active.current?.isConnected) active.current.focus();
  }, [detail]);
  const orders = d.orders.filter((o) => o.status === "aprovacao");
  return (
    <div className="stack">
      {orders.length > 0 && (
        <section className="panel">
          <h2>Compras em aprovação</h2>
          {orders.map((o) => (
            <div className="buy-line" key={o.id}>
              {supplier(d, o.supplierId)} · {money(total(o.lines))}
              <button onClick={() => p.go("orders", o.id)}>
                Analisar {o.id}
              </button>
            </div>
          ))}
        </section>
      )}
      <div
        className={
          "buy-split buy-desk" + (current && detail ? " buy-detail" : "")
        }
      >
        <section className="panel stack buy-list">
          <div className="toolbar">
            <h2>Conferências · {rows.length}</h2>
            <button aria-pressed={diff} onClick={() => filter(!diff)}>
              {diff ? "Mostrar todas" : "Só divergências"}
            </button>
          </div>
          <Search q={q} set={set} />
          {rows.length ? (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Pedido</th>
                    <th>Fornecedor</th>
                    <th
                      aria-sort={
                        sort
                          ? sort > 0
                            ? "ascending"
                            : "descending"
                          : undefined
                      }
                    >
                      <button
                        title="Quantidade de itens divergentes"
                        onClick={() => order(sort === -1 ? 1 : -1)}
                      >
                        Divergências
                        {sort === 1 ? " ↑" : sort === -1 ? " ↓" : ""}
                      </button>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map(({ r, o, gap }) => (
                    <tr
                      key={r.id}
                      className={current?.r.id === r.id ? "selected" : ""}
                      onClick={() => {
                        select(r.id);
                        show(true);
                      }}
                    >
                      <td>
                        <button
                          aria-pressed={current?.r.id === r.id}
                          onClick={(e) => (active.current = e.currentTarget)}
                        >
                          {o.id}
                        </button>
                      </td>
                      <td>
                        {supplier(d, o.supplierId)}
                        <small className="buy-small">
                          {r.lines.length === 1
                            ? item(d, r.lines[0].sku)
                            : r.lines.length + " produtos"}
                        </small>
                      </td>
                      <td className={gap ? "warn" : ""}>
                        {gap
                          ? gap + (gap === 1 ? " item" : " itens")
                          : "Confere"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="empty">
              {q || diff
                ? "Nenhuma entrega neste filtro."
                : "Fila de recebimentos em dia."}
            </p>
          )}
        </section>
        <div tabIndex={-1} className="buy-editor" ref={ref}>
          {current && (
            <Decision
              key={current.r.id}
              p={p}
              {...current}
              back={() => show(false)}
            />
          )}
        </div>
      </div>
    </div>
  );
}
function getOrder(r: Receipt, d: Data) {
  return d.orders.find((o) => o.id === r.orderId)!;
}
function Issues(p: Props) {
  const [q, set] = useState(p.focusId || ""),
    [closed, toggle] = useState(!!p.focusId);
  const focused = p.data.issues.find(
    (i) => i.id === p.focusId && q === p.focusId,
  );
  const rows = p.data.issues.filter(
    (i) =>
      (focused
        ? i.id === focused.id
        : norm(
            i.orderId + " " + i.owner + " " + i.text + " " + i.id + " " + i.due,
          ).includes(norm(q))) &&
      (closed || i.status === "aberta"),
  );
  return (
    <div className="stack">
      <div className="fields">
        <input
          type="search"
          aria-label="Filtrar pendências"
          placeholder="Pedido, responsável, prazo ou motivo"
          value={q}
          onChange={(e) => set(e.target.value)}
        />
        <button aria-pressed={closed} onClick={() => toggle(!closed)}>
          {closed ? "Somente abertas" : "Incluir resolvidas"}
        </button>
      </div>
      {rows.map((i) => (
        <section key={i.id} className="panel stack">
          <div className="buy-line">
            <strong>
              {i.id} · {i.owner} · {i.status}
            </strong>
            <button onClick={() => p.go("orders", i.orderId)}>
              {i.orderId}
            </button>
          </div>
          <p>{i.text}</p>
          {i.due && (
            <small
              className={
                i.status === "aberta" &&
                i.due < new Date().toLocaleDateString("sv-SE")
                  ? "warn"
                  : "muted"
              }
            >
              Prazo · {i.due}
            </small>
          )}
          {i.history?.map((h: any) => (
            <p key={h.at}>
              {date(h.at)} · {h.author} · {h.status} · {h.note}
            </p>
          ))}
          {["gestor", "financeiro", "comprador"].includes(p.actor.role) && (
            <details
              key={i.history?.length ?? 0}
              open={focused?.id === i.id || undefined}
            >
              <summary>Atualizar pendência</summary>
              <form
                className="stack"
                onSubmit={submit(
                  (f) =>
                    p.send({
                      type: "buy.issue",
                      id: i.id,
                      owner: f.get("owner"),
                      due: f.get("due"),
                      resolve: f.has("resolve"),
                      note: f.get("note"),
                    }),
                  "Registrar mudança na pendência?",
                )}
              >
                <div className="fields">
                  <label>
                    Responsável
                    <input
                      required
                      name="owner"
                      maxLength={80}
                      defaultValue={i.owner}
                    />
                  </label>
                  <label>
                    Prazo
                    <input
                      type="date"
                      name="due"
                      defaultValue={
                        i.due || new Date().toLocaleDateString("sv-SE")
                      }
                      required
                    />
                  </label>
                </div>
                <label>
                  Motivo
                  <input name="note" required maxLength={300} />
                </label>
                <label className="buy-check">
                  <input
                    type="checkbox"
                    name="resolve"
                    defaultChecked={i.status === "resolvida"}
                  />{" "}
                  Resolvida
                </label>
                <button>Salvar atualização</button>
              </form>
            </details>
          )}
        </section>
      ))}
      {!rows.length && <p className="empty">Sem pendências neste filtro.</p>}
    </div>
  );
}
export default function Buy(p: Props) {
  const Page = (
    {
      catalog: Catalog,
      requests: Requests,
      orders: Orders,
      receipts: Receipts,
      approvals: Approvals,
      issues: Issues,
    } as Record<string, typeof Catalog>
  )[p.page];
  return (
    <Page
      key={[p.actor.id, p.actor.branchId, p.page, p.focusId].join("|")}
      {...p}
    />
  );
}
