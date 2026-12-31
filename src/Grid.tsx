import { useMemo, useState, type ReactNode } from "react";
import {
  ArrowDown,
  ArrowUp,
  ChevronsUpDown,
  ChevronsLeft,
  ChevronsRight,
  ChevronLeft,
  ChevronRight,
  SlidersHorizontal,
} from "lucide-react";
type Cell = string | number;
const PAGE_SIZE = 25;

export function Grid({
  name,
  heads,
  rows,
  action,
  tools,
  queryKey = "",
}: {
  name: string;
  queryKey?: string;
  heads: string[];
  rows: Cell[][];
  action?: (n: number) => ReactNode;
  tools?: (h: string[], count: number, exportRows: () => Cell[][]) => ReactNode;
}) {
  const key = "edy.grid." + name + "." + heads.join("|");
  const [sort, setSort] = useState(-1),
    [asc, order] = useState(true),
    [filters, set] = useState<Record<number, string>>({});
  const scope = JSON.stringify([queryKey, filters, sort, asc]);
  const [position, setPosition] = useState({ scope, page: 1 });
  const [visible, toggle] = useState<number[]>(() => {
    try {
      const v = JSON.parse(localStorage.getItem(key) || "null");
      if (
        Array.isArray(v) &&
        v.length &&
        v.every((x) => Number.isInteger(x) && heads[x])
      )
        return v;
    } catch {}
    return heads.map((_, i) => i);
  });
  const list = useMemo(() => {
    const norm = (s: Cell) =>
      String(s)
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase();
    const terms = Object.entries(filters)
      .filter(([, s]) => s)
      .map(([i, s]) => [Number(i), norm(s)] as const);
    const indexed = rows.map((r, i) => ({ r, i }));
    const result = terms.length
      ? indexed.filter(({ r }) =>
          terms.every(([i, s]) => norm(r[i]).includes(s)),
        )
      : indexed;
    if (sort >= 0) {
      const cmp = new Intl.Collator("pt-BR", {
        numeric: true,
        sensitivity: "base",
      });
      result.sort(
        ({ r: a }, { r: b }) =>
          (asc ? 1 : -1) * cmp.compare(String(a[sort]), String(b[sort])),
      );
    }
    return result;
  }, [rows, filters, sort, asc]);
  const pages = Math.max(1, Math.ceil(list.length / PAGE_SIZE));
  const page = scope === position.scope ? Math.min(position.page, pages) : 1;
  if (scope !== position.scope || page !== position.page)
    setPosition({ scope, page });
  const start = (page - 1) * PAGE_SIZE;
  const cols = heads.map((_, i) => i).filter((i) => visible.includes(i));
  return (
    <div className="gridData">
      <div className="toolbar">
        <small aria-live="polite">
          {list.length} de {rows.length} registros
        </small>
        <details>
          <summary>
            <SlidersHorizontal size={15} /> Filtros e colunas
          </summary>
          <div className="fields">
            {heads.map((h, i) => (
              <div key={i}>
                <label className="check">
                  <input
                    type="checkbox"
                    checked={cols.includes(i)}
                    disabled={cols.length === 1 && cols.includes(i)}
                    onChange={() => {
                      const v = cols.includes(i)
                        ? cols.filter((n) => n !== i)
                        : [...cols, i];
                      toggle(v);
                      localStorage.setItem(key, JSON.stringify(v));
                    }}
                  />
                  {h}
                </label>
                <input
                  aria-label={"Filtrar por " + h}
                  placeholder="Contém…"
                  value={filters[i] || ""}
                  onChange={(e) => set({ ...filters, [i]: e.target.value })}
                />
              </div>
            ))}
          </div>
          <button
            onClick={() => {
              set({});
              toggle(heads.map((_, i) => i));
              setSort(-1);
              localStorage.removeItem(key);
            }}
          >
            Restaurar tabela
          </button>
        </details>
        {tools?.(
          cols.map((i) => heads[i]),
          list.length,
          () => list.map(({ r }) => cols.map((i) => r[i])),
        )}
      </div>
      {pages > 1 && (
        <div
          role="group"
          aria-label={"Paginação de " + name}
          className="gridPager"
        >
          <small aria-live="polite" aria-atomic="true">
            Página {page} de {pages} · Linhas {start + 1}–
            {Math.min(start + PAGE_SIZE, list.length)}
          </small>
          <div>
            {(
              [
                ["Primeira página", 1, ChevronsLeft],
                ["Página anterior", page - 1, ChevronLeft],
                ["Próxima página", page + 1, ChevronRight],
                ["Última página", pages, ChevronsRight],
              ] as const
            ).map(([label, target, Icon]) => (
              <button
                key={label}
                type="button"
                className="ghost"
                title={label}
                aria-label={label}
                disabled={target === page || target < 1 || target > pages}
                onClick={() => setPosition({ scope, page: target })}
              >
                <Icon aria-hidden="true" size={18} />
              </button>
            ))}
          </div>
        </div>
      )}
      <div className="table-wrap" tabIndex={0} role="region" aria-label={name}>
        <table>
          <thead>
            <tr>
              {cols.map((i) => (
                <th
                  key={i}
                  aria-sort={
                    sort === i ? (asc ? "ascending" : "descending") : "none"
                  }
                >
                  <button
                    onClick={() => {
                      order(sort === i ? !asc : true);
                      setSort(i);
                    }}
                  >
                    {heads[i]}
                    {sort !== i ? (
                      <ChevronsUpDown />
                    ) : asc ? (
                      <ArrowUp />
                    ) : (
                      <ArrowDown />
                    )}
                  </button>
                </th>
              ))}
              {action && <th>Ações</th>}
            </tr>
          </thead>
          <tbody>
            {list.slice(start, start + PAGE_SIZE).map(({ i, r }) => (
              <tr key={i}>
                {cols.map((j) => (
                  <td key={j}>{r[j]}</td>
                ))}
                {action && <td>{action(i)}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!list.length && (
        <p className="empty">Nenhum registro com esses filtros.</p>
      )}
    </div>
  );
}
