import { useEffect, useState } from "react";
import type { Props, OrderPage } from "../shared";

export function useOrders(p: Props, term: string, status: string) {
  const [history, setHistory] = useState<string[]>([""]);
  const [response, setResponse] = useState<OrderPage>();
  const [error, setError] = useState("");
  const [attempt, retry] = useState(0);
  const [pending, setPending] = useState(!!p.queryOrders);
  const context = JSON.stringify([term, status, p.revision, p.actor.branchId]);
  const [last, setLast] = useState(context);
  const pages = context === last ? history : [""];
  const cursor = pages.at(-1)!;
  useEffect(() => {
    if (!p.queryOrders) return;
    if (last !== context) {
      setLast(context);
      setHistory([""]);
    }
    let alive = true;
    setError("");
    setPending(true);
    const params = new URLSearchParams({ limit: "8" });
    if (cursor) params.set("cursor", cursor);
    if (status) params.set("status", status);
    if (term.trim()) params.set("q", term.trim());
    const query = p.queryOrders;
    const timer = window.setTimeout(
      async () => {
        try {
          const result = await query(params);
          if (!alive) return;
          if (result.version !== p.revision)
            throw Error("A fila mudou. Atualize a filial antes de continuar.");
          setResponse(result);
        } catch (e) {
          if (alive)
            setError(e instanceof Error ? e.message : "Consulta indisponível.");
        } finally {
          if (alive) setPending(false);
        }
      },
      term ? 220 : 0,
    );
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [context, cursor, attempt, !!p.queryOrders]);
  return {
    response,
    pending: p.queryOrders && pending,
    error,
    page: pages.length,
    previous: () => setHistory(pages.slice(0, -1)),
    next: () => {
      if (response?.nextCursor) setHistory([...pages, response.nextCursor]);
    },
    retry: () => {
      setHistory([""]);
      retry((n) => n + 1);
    },
  };
}
