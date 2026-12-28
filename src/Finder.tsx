import { useEffect, useState, useRef } from "react";
import { Search, ArrowRight, X } from "lucide-react";
import type { Props, Order } from "../shared";
type Hit = { page: string; id?: string; title: string; detail: string };
const clean = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
export default function Finder({
  p,
  pages,
}: {
  p: Props;
  pages: Record<string, string>;
}) {
  const modal = useRef<HTMLDialogElement>(null),
    input = useRef<HTMLInputElement>(null);
  const [q, change] = useState(""),
    [selected, pick] = useState(0),
    [open, show] = useState(false);
  const [result, setResult] = useState<{
    query: string;
    revision: number | undefined;
    orders: Order[];
    message: string;
    stale?: boolean;
  }>();
  const query = q.trim();
  const remote = Boolean(open && query && p.queryOrders && pages.orders);
  const currentResult =
    remote && result?.query === query && result.revision === p.revision
      ? result
      : undefined;
  const more = currentResult?.orders ?? [];
  const status = remote ? (currentResult?.message ?? "Buscando pedidos…") : "";
  const term = clean(query);
  const hits: Hit[] = [];
  const append = (h: Hit) => {
    if (pages[h.page] && clean(h.title + " " + h.detail).includes(term))
      hits.push(h);
  };
  const { data: d } = p;
  for (const [page, title] of Object.entries(pages))
    append({ title, detail: "Área", page });
  if (term) {
    for (const r of d.requests)
      append({
        page: "requests",
        id: r.id,
        title: r.id,
        detail: "Requisição · " + r.status,
      });
    for (const inv of d.invoices)
      append({
        page: "invoices",
        id: inv.id,
        title: "Fatura " + inv.number,
        detail: inv.id + " · " + inv.orderId,
      });
    for (const i of d.issues)
      append({
        page: "issues",
        id: i.id,
        title: i.id,
        detail: i.orderId + " · " + i.text,
      });
    for (const item of d.items)
      append({
        page: "stock",
        id: item.sku,
        title: item.name,
        detail: "Estoque · " + item.sku,
      });
    if (pages.orders && (!remote || (currentResult && !currentResult.stale))) {
      const orders = new Map([...more, ...d.orders].map((o) => [o.id, o]));
      for (const order of orders.values()) {
        if (hits.length >= 40) break;
        const name =
          d.suppliers.find((s) => s.id === order.supplierId)?.name ||
          order.supplierId;
        const detail = name + " · " + order.lines.map((l) => l.sku).join(", ");
        if (
          more.some((o) => o.id === order.id) ||
          clean(order.id + " " + detail).includes(term)
        )
          hits.push({ page: "orders", id: order.id, title: order.id, detail });
      }
    }
  }
  const index = Math.min(selected, Math.max(0, hits.length - 1));
  function launch() {
    change("");
    setResult(undefined);
    pick(0);
    show(true);
    modal.current?.showModal();
    input.current?.focus();
  }
  function go(h: Hit) {
    modal.current?.close();
    p.go(h.page, h.id);
  }
  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      if (
        e.defaultPrevented ||
        e.isComposing ||
        document.querySelector("dialog[open]")
      )
        return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        launch();
      }
      if (e.altKey && e.key === "1") {
        e.preventDefault();
        p.go("home");
      }
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, [p.actor.id, p.actor.branchId]);
  useEffect(() => {
    if (!remote || !p.queryOrders) return;
    const { revision, queryOrders } = p;
    const context = { query, revision };
    let current = true;
    const timer = setTimeout(() => {
      queryOrders(new URLSearchParams({ limit: "10", q: query }))
        .then((r) => {
          if (!current) return;
          const stale = r.version !== revision;
          setResult({
            ...context,
            stale,
            orders: stale ? [] : r.items,
            message: stale
              ? "A fila mudou. Feche a busca e atualize a filial."
              : r.nextCursor
                ? "Refine a busca para ver mais pedidos."
                : "",
          });
        })
        .catch(() => {
          if (current)
            setResult({
              ...context,
              orders: [],
              message: "Consulta de pedidos indisponível.",
            });
        });
    }, 200);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [q, remote, p.revision]);
  useEffect(() => {
    if (open)
      modal.current
        ?.querySelector('[aria-selected="true"]')
        ?.scrollIntoView({ block: "nearest" });
  }, [index, open]);
  return (
    <>
      <button
        className="finderTrigger"
        type="button"
        aria-label="Buscar"
        aria-keyshortcuts="Control+k Meta+k"
        title="Busca global (Ctrl+K)"
        onClick={launch}
      >
        <Search size={18} />
        <span>Buscar</span>
        <kbd aria-hidden="true" data-key="Ctrl K"/>
      </button>
      <dialog
        className="finder"
        ref={modal}
        aria-label="Busca global"
        onClose={() => show(false)}
        onClick={(e) => {
          if (e.target === modal.current) modal.current.close();
        }}
      >
        <div>
          <div className="finderTop">
            <Search />
            <input
              ref={input}
              type="search"
              aria-label="Pesquisar na filial"
              role="combobox"
              aria-expanded="true"
              aria-controls="found"
              aria-autocomplete="list"
              aria-activedescendant={hits.length ? "hit-" + index : undefined}
              placeholder="Área, pedido, fatura ou produto"
              value={q}
              maxLength={100}
              onChange={(e) => {
                change(e.target.value);
                pick(0);
                setResult(undefined);
              }}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return;
                if (e.key === "Escape") {
                  e.preventDefault();
                  e.stopPropagation();
                  modal.current?.close();
                  return;
                }
                if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                  e.preventDefault();
                  pick(
                    Math.max(
                      0,
                      Math.min(
                        hits.length - 1,
                        index + (e.key === "ArrowUp" ? -1 : 1),
                      ),
                    ),
                  );
                }
                if (e.key === "Enter" && hits[index]) {
                  e.preventDefault();
                  go(hits[index]);
                }
              }}
            />
            <button
              className="icon"
              aria-label="Fechar busca"
              onClick={() => modal.current?.close()}
            >
              <X />
            </button>
          </div>
          <div id="found" role="listbox" aria-label="Resultados">
            {hits.map((h, i) => (
              <button
                type="button"
                tabIndex={-1}
                id={"hit-" + i}
                key={h.page + "-" + h.id}
                role="option"
                aria-selected={index === i}
                onClick={() => go(h)}
              >
                <span>
                  {h.title}
                  <small>{h.detail}</small>
                </span>
                <ArrowRight size={16} />
              </button>
            ))}
          </div>
          <footer role="status">
            {status ||
              (!hits.length
                ? "Nenhum resultado nesta filial."
                : "↑ ↓ selecionar · Enter abrir · Esc fechar · Alt 1 minha fila")}
          </footer>
        </div>
      </dialog>
    </>
  );
}
