import { useState, type ReactNode } from "react";
import {
  ArrowDown,
  ArrowUp,
  ChevronsUpDown,
  SlidersHorizontal,
} from "lucide-react";
type Cell = string | number;
export function Grid({
  name,
  heads,
  rows,
  action,
  tools,
}: {
  name: string;
  heads: string[];
  rows: Cell[][];
  action?: (n: number) => ReactNode;
  tools?: (h: string[], r: Cell[][]) => ReactNode;
}) {
  const key = "edy.grid." + name + "." + heads.join("|");
  const [sort, setSort] = useState(-1),
    [asc, order] = useState(true),
    [filters, set] = useState<Record<number, string>>({}),
    [count, more] = useState(25);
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
  const norm = (s: Cell) =>
    String(s)
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase();
  const list = rows
    .map((r, i) => ({ r, i }))
    .filter(({ r }) =>
      Object.entries(filters).every(([i, s]) => norm(r[+i]).includes(norm(s))),
    );
  const cmp = new Intl.Collator("pt-BR", {
    numeric: true,
    sensitivity: "base",
  });
  if (sort >= 0)
    list.sort(
      ({ r: a }, { r: b }) =>
        (asc ? 1 : -1) * cmp.compare(String(a[sort]), String(b[sort])),
    );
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
          list.map(({ r }) => cols.map((i) => r[i])),
        )}
      </div>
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
            {list.slice(0, count).map(({ i, r }) => (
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
      {count < list.length && (
        <button onClick={() => more(count + 50)}>Mostrar mais</button>
      )}
    </div>
  );
}
