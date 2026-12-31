import { documentRevision } from "../shared";
import Business, { notices } from "./Business";
import {
  LayoutDashboard,
  Users,
  Handshake,
  CalendarCheck,
  ChartSpline,
  Landmark,
  FileInput,
  Bell,
  Network,
  PanelLeft,
} from "lucide-react";
import Finder from "./Finder";
import { useEffect, useRef, useState, type ReactNode, Component } from "react";
import { createRoot } from "react-dom/client";
import {
  LayoutList,
  ShoppingCart,
  ClipboardCheck,
  PackageOpen,
  Boxes,
  ReceiptText,
  Wallet,
  TriangleAlert,
  ChartNoAxesCombined,
  History,
  Settings2,
  ClipboardList,
  PackageSearch,
  Building2,
  Menu,
  X,
  LogOut,
  RefreshCw,
  BookOpen,
  Check,
  SunMoon,
} from "lucide-react";
import type { Actor, State, Action, Props, Role } from "../shared";
import Buy from "./Buy";
import Ledger from "./Ledger";
import Office from "./Office";
import "./style.css";
import "./premium.css";

type Session = {
  actor: Actor | null;
  users: Actor[];
  branches: { id: string; name: string; company: string }[];
  csrf: string;
  demo: boolean;
  members?: Props["members"];
  env?: string;
};
const roles: Record<Role, string> = {
  solicitante: "Solicitante",
  comprador: "Comprador",
  gestor: "Gestor",
  conferente: "Conferente",
  financeiro: "Financeiro",
  auditor: "Auditor",
  admin: "Administrador",
};
const navigation = [
  [
    "Trabalho",
    [
      ["dashboard", "Visão executiva", LayoutDashboard],
      ["home", "Minha fila", LayoutList],
      ["alerts", "Notificações", Bell],
      ["approvals", "Aprovações", ClipboardCheck],
      ["issues", "Pendências", TriangleAlert],
    ],
  ],
  [
    "Comercial",
    [
      ["parties", "Clientes e fornecedores", Users],
      ["sales", "Vendas", Handshake],
    ],
  ],
  [
    "Suprimentos",
    [
      ["requests", "Requisições", ClipboardList],
      ["orders", "Compras", ShoppingCart],
      ["receipts", "Recebimentos", PackageOpen],
      ["stock", "Estoque", Boxes],
      ["catalog", "Cadastros", PackageSearch],
    ],
  ],
  [
    "Financeiro",
    [
      ["receivables", "Contas a receber", CalendarCheck],
      ["cash", "Fluxo de caixa", ChartSpline],
      ["budgets", "Centros de custo", Landmark],
      ["xml", "Importar NF-e", FileInput],
      ["invoices", "Faturas", ReceiptText],
      ["payments", "Contas a pagar", Wallet],
    ],
  ],
  [
    "Controle",
    [
      ["integrations", "Integrações", Network],
      ["reports", "Relatórios", ChartNoAxesCombined],
      ["audit", "Histórico", History],
      ["settings", "Configurações", Settings2],
      ["guide", "Guia do piloto", BookOpen],
    ],
  ],
] as const;
const titles: Record<string, string> = {};
for (const [, items] of navigation)
  for (const [id, title] of items) titles[id] = title;
const available: Record<Role, string[]> = {
  solicitante: ["requests"],
  conferente: ["orders", "receipts", "stock", "issues", "catalog"],
  comprador: [
    "parties",
    "requests",
    "orders",
    "catalog",
    "issues",
    "receipts",
    "reports",
  ],
  financeiro: [
    "sales",
    "dashboard",
    "alerts",
    "receivables",
    "cash",
    "budgets",
    "parties",
    "xml",
    "invoices",
    "payments",
    "issues",
    "orders",
    "reports",
    "audit",
  ],
  gestor: Object.keys(titles),
  admin: Object.keys(titles),
  auditor: Object.keys(titles),
};
const allowed = (r: Role, id: string) =>
  id === "xml"
    ? r === "financeiro"
    : ["home", "settings", "guide"].includes(id) || available[r].includes(id);
const brand = (
  <div className="brand">
    <svg width="29" height="29" viewBox="0 0 40 40" aria-hidden="true">
      <path
        fill="currentColor"
        d="M3 3h34L28 12H3Zm0 13h27l-9 9H3Zm0 13h21l8-8 6 6-10 10H3Z"
      />
    </svg>
    <b>
      EDY <span>Enterprise</span>
    </b>
  </div>
);
const startRoute = () => {
  const [page, focusId] = location.hash.slice(1).split("/");
  return { page: page || "home", focusId };
};
const themeList = ["Grafite", "Areia", "Índigo", "Sistema"];
class Boundary extends Component<{ children: ReactNode }, { error: boolean }> {
  state = { error: false };
  static getDerivedStateFromError() {
    return { error: true };
  }
  render() {
    return this.state.error ? (
      <div role="alert" className="panel">
        Não foi possível exibir esta área.{" "}
        <button onClick={() => location.reload()}>Recarregar</button>
      </div>
    ) : (
      this.props.children
    );
  }
}
const portfolio = import.meta.env.MODE === "portfolio";
async function api(
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
) {
  if (portfolio) return (await import("./sandbox")).request(path, body);
  const res = await fetch("/api/v1/" + path, {
    method: body ? "POST" : "GET",
    headers: {
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store",
  });
  const data = await res.json();
  if (!res.ok)
    throw Object.assign(new Error(data.error || "Ação recusada."), {
      status: res.status,
    });
  return data;
}
function App() {
  const [slim, collapse] = useState(
    () => localStorage.getItem("edy.slim") === "1",
  );
  const [session, setSession] = useState<Session>(),
    [state, setState] = useState<State>(),
    [route, setRoute] = useState(startRoute),
    [busy, setBusy] = useState(false),
    [toast, setToast] = useState<{ message: string; error: boolean }>(),
    [drawer, setDrawer] = useState(false);
  const [theme, setTheme] = useState(
    () => localStorage.getItem("edy.v1.theme") || "Grafite",
  );
  const actor = session?.actor,
    branch = session?.branches.find((b) => actor?.branchId === b.id);
  const [branchQuery, setBranchQuery] = useState("");
  const companies = new Map<string, Session["branches"]>();
  for (const unit of session?.branches ?? []) {
    const group = companies.get(unit.company) ?? [];
    group.push(unit);
    companies.set(unit.company, group);
  }
  function changeBranch(id: string) {
    const target = session?.branches.find(b => b.id === id);
    if (!target || id === actor?.branchId || busy) return;
    if (confirm("Trocar de filial? Destino: " + target.company + " / " + target.name +
        ". Conclua ou salve a edição em andamento antes de continuar.")) {
      void access("branch", { branchId: id });
    }
  }
  const guard = useRef(false),
    drawerBtn = useRef<HTMLButtonElement>(null),
    timer = useRef<number | undefined>(undefined);
  const page = actor && allowed(actor.role, route.page) ? route.page : "home";
  const go = (name: string, id?: string) => {
    location.hash = name + (id ? "/" + id : "");
    setDrawer(false);
  };
  const notice = (message: string, error = false) => {
    clearTimeout(timer.current);
    setToast({ message, error });
    timer.current = window.setTimeout(
      () => setToast(undefined),
      error ? 12000 : 4400,
    );
  };
  useEffect(() => {
    const system = matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      document.documentElement.dataset.theme =
        theme === "Sistema" ? (system.matches ? "Grafite" : "Areia") : theme;
      localStorage.setItem("edy.v1.theme", theme);
    };
    apply();
    system.addEventListener("change", apply);
    return () => system.removeEventListener("change", apply);
  }, [theme]);
  useEffect(() => {
    const hash = () => {
      setRoute(startRoute());
      setDrawer(false);
      window.scrollTo(0, 0);
      document.getElementById("content")?.focus({ preventScroll: true });
    };
    const resize = () => {
      if (innerWidth > 1030) setDrawer(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !document.querySelector("dialog[open]")) {
        setDrawer(false);
        drawerBtn.current?.focus();
      }
    };
    window.addEventListener("hashchange", hash);
    window.addEventListener("resize", resize);
    window.addEventListener("keydown", key);
    void access();
    return () => {
      window.removeEventListener("hashchange", hash);
      window.removeEventListener("resize", resize);
      window.removeEventListener("keydown", key);
    };
  }, []);
  useEffect(() => {
    document.title = titles[page] + " · EDY Enterprise";
  }, [page]);
  const needsAll =
    !!state?.ordersPartial &&
    ["invoices", "receipts", "reports", "xml"].includes(page);
  useEffect(() => {
    if (needsAll && !busy) void access("session", undefined, true);
  }, [needsAll, busy]);
  async function access(op = "session", body?: object, complete = false) {
    if (guard.current) return;
    guard.current = true;
    setBusy(true);
    try {
      const s: Session = await api(
        op,
        body,
        session?.csrf ? { "X-CSRF": session.csrf } : {},
      );
      const result: State | undefined = s.actor
        ? await api("state", undefined, {
            "X-Branch": s.actor.branchId,
            "X-CSRF": s.csrf,
            "X-Orders": complete ? "all" : "workspace",
          })
        : undefined;
      setState(result);
      setSession(s);
      if (op !== "session") setBranchQuery("");
      setToast(undefined);
      if (op !== "session")
        go(portfolio && s.actor?.role === "gestor" ? "dashboard" : "home");
    } catch (e: any) {
      setSession(undefined);
      setState(undefined);
      notice(e.message, true);
    } finally {
      guard.current = false;
      setBusy(false);
    }
  }
  async function send(a: Action): Promise<boolean> {
    if (!actor || !session || !state || guard.current) return false;
    guard.current = true;
    setBusy(true);
    const key = crypto.randomUUID();
    const revision = documentRevision(state.data, a);
    if (revision !== undefined) a = { ...a, rev: revision };
    try {
      const headers = {
        "X-CSRF": session.csrf,
        "X-Branch": actor.branchId,
        "Idempotency-Key": key,
        Prefer: "return=changes",
        "If-Match": '"' + state.version + '"',
      };
      let next;
      try {
        next = await api("action", a, headers);
      } catch (err) {
        if (err instanceof TypeError) next = await api("action", a, headers);
        else throw err;
      }
      if (next.mergeOrders) {
        next.ordersPartial = state.ordersPartial;
        const orders: State["data"]["orders"] = next.data.orders;
        const changes = new Map(orders.map((order) => [order.id, order]));
        const existing = new Set(state.data.orders.map((order) => order.id));
        next.data.orders = [
          ...orders.filter((order) => !existing.has(order.id)),
          ...state.data.orders.map((order) => changes.get(order.id) ?? order),
        ];
      }
      setState(next);
      notice(next.message);
      return true;
    } catch (e: any) {
      if (
        e.status === 401 ||
        e.status === 403 ||
        e.status === 409 ||
        e.status === 412
      ) {
        guard.current = false;
        await access();
      }
      notice(
        e instanceof TypeError
          ? "Resposta incerta. Atualize a fila e confira o histórico antes de reenviar."
          : e.message,
        true,
      );
      return false;
    } finally {
      guard.current = false;
      setBusy(false);
    }
  }
  const themeControl = (
    <label className="control">
      <SunMoon size={17} />
      <select
        aria-label="Tema"
        value={theme}
        onChange={(e) => setTheme(e.target.value)}
      >
        {themeList.map((t) => (
          <option key={t}>{t}</option>
        ))}
      </select>
    </label>
  );
  const feedback = toast && (
    <button
      className={"toast " + (toast.error ? "error" : "")}
      aria-label={"Fechar mensagem · " + toast.message}
      onClick={() => setToast(undefined)}
    >
      {toast.error ? <TriangleAlert /> : <Check />}
      <span role={toast.error ? "alert" : "status"}>{toast.message}</span>
      <X size={15} />
    </button>
  );
  if (!session)
    return (
      <main className="loading">
        {brand}
        {busy ? (
          "Abrindo ambiente…"
        ) : (
          <button onClick={() => access()}>Reconectar ao servidor</button>
        )}
        {feedback}
      </main>
    );
  const profiles = session.users.map((u) => (
    <option key={u.id} value={u.id}>
      {roles[u.role]} · {u.name}
    </option>
  ));
  if (!actor || !state)
    return (
      <div className="welcome">
        <header>
          {brand}
          {themeControl}
        </header>
        <main>
          <section>
            <div className="eyebrow">EDY ENTERPRISE / GESTÃO EMPRESARIAL</div>
            <h1>
              Da compra
              <br />
              ao caixa<span>.</span>
            </h1>
            <p>
              Acompanhe vendas, entregas e compromissos financeiros de cada
              filial.
            </p>
            <div className="ribbon" aria-hidden="true">
              {[34, 51, 45, 63, 72, 56, 81, 74, 89, 99, 85, 106].map((h, i) => (
                <i style={{ height: h }} key={i} />
              ))}
            </div>
          </section>
          <section className="panel stack">
            <h2>{session.demo ? "Escolha um perfil" : "Acesse sua conta"}</h2>
            {session.demo ? (
              <form
                className="stack"
                onSubmit={(e) => {
                  e.preventDefault();
                  void access("login", {
                    userId: new FormData(e.currentTarget).get("user"),
                  });
                }}
              >
                <p className="muted">
                  {portfolio
                    ? "Use apenas dados fictícios. As alterações ficam nesta aba."
                    : "Use somente dados fictícios. Troque de perfil para percorrer as etapas."}
                </p>
                <label>
                  Perfil de demonstração
                  <select name="user" defaultValue="gestor">
                    {profiles}
                  </select>
                </label>
                <button className="primary" disabled={busy}>
                  Entrar na demonstração
                </button>
                <div className="callout">
                  {portfolio
                    ? "Escolha Gestor para abrir a visão executiva."
                    : "Como Gestor, abra Visão executiva no menu."}{" "}
                  No perfil Conferente, teste o pedido PC-1048.
                </div>
              </form>
            ) : (
              <a className="primary" href="/api/v1/oidc/login">
                Entrar com a organização
              </a>
            )}
          </section>
        </main>
        {feedback}
      </div>
    );
  const d = state.data;
  const pills: Record<string, number> = {
    alerts: notices(d).filter(
      (n) => !d.business?.seen.some((x) => x.who === actor.id && x.id === n.id),
    ).length,
    approvals: d.receipts.filter((r) => r.status === "revisao").length,
    issues: d.issues.filter((i) => i.status === "aberta").length,
  };
  const props: Props = {
    page,
    actor,
    data: d,
    revision: state.version,
    members: session.members,
    demo: session.demo,
    operations: () =>
      api("operations", undefined, {
        "X-Branch": actor.branchId,
        "X-CSRF": session.csrf,
      }),
    queryOrders:
      !portfolio && (state.ordersPartial || d.orders.length > 8)
        ? (params) =>
            api("orders?" + params, undefined, {
              "X-Branch": actor.branchId,
              "X-CSRF": session.csrf,
            })
        : undefined,
    go,
    send,
    focusId: route.focusId,
  };
  return (
    <div className={"shell " + (slim ? "slim " : "") + (drawer ? "open" : "")}>
      <a
        href="#content"
        className="skip"
        onClick={(e) => {
          e.preventDefault();
          document.getElementById("content")?.focus();
        }}
      >
        Pular para conteúdo
      </a>
      {drawer && <div className="veil" onClick={() => setDrawer(false)} />}
      <aside id="sidebar">
        <div className="lockup">
          {brand}
          <button
            className="mobile icon"
            aria-label="Fechar menu"
            onClick={() => setDrawer(false)}
          >
            <X />
          </button>
        </div>
        <nav>
          {navigation.map(([group, items]) => (
            <div key={group}>
              {items.some(([id]) => allowed(actor.role, id)) && (
                <small>{group}</small>
              )}
              {items.map(
                ([id, label, Icon]) =>
                  allowed(actor.role, id) && (
                    <a
                      key={id}
                      title={label}
                      aria-label={slim ? label : undefined}
                      href={"#" + id}
                      aria-current={id === page ? "page" : undefined}
                      onClick={() => setDrawer(false)}
                    >
                      <Icon />
                      <span>{label}</span>
                      {pills[id] > 0 && <b>{pills[id]}</b>}
                    </a>
                  ),
              )}
            </div>
          ))}
        </nav>
        <div className="person">
          <div>
            <strong>{actor.name}</strong>
            <small>{roles[actor.role]}</small>
          </div>
          <button
            className="icon"
            aria-label="Sair"
            title="Sair"
            onClick={() => access("logout", {})}
          >
            <LogOut />
          </button>
        </div>
      </aside>
      <div className="workspace" inert={drawer}>
        <header className="controls">
          <button
            className="collapse icon"
            aria-label={slim ? "Expandir menu" : "Recolher menu"}
            aria-expanded={!slim}
            onClick={() => {
              collapse(!slim);
              localStorage.setItem("edy.slim", slim ? "0" : "1");
            }}
          >
            <PanelLeft />
          </button>
          <button
            className="mobile icon"
            aria-label="Abrir menu"
            ref={drawerBtn}
            onClick={() => {
              setDrawer(true);
              setTimeout(() =>
                document
                  .querySelector<HTMLButtonElement>(".open aside button")
                  ?.focus(),
              );
            }}
          >
            <Menu />
          </button>
          <label className="control branch">
            <Building2 />
            <select
              aria-label="Filial"
              disabled={busy}
              value={actor.branchId}
              onChange={(e) => changeBranch(e.target.value)}
            >
              {[...companies].map(([company, units]) => (
                <optgroup key={company} label={company}>
                  {units.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
                </optgroup>
              ))}
            </select>
          </label>
          <Finder
            key={actor.id + ":" + actor.branchId}
            p={props}
            pages={Object.fromEntries(
              Object.entries(titles).filter(([name]) =>
                allowed(actor.role, name),
              ),
            )}
          />
          {session.demo && (
            <label className="control profile">
              <select
                aria-label="Perfil de demonstração"
                value={actor.id}
                disabled={busy}
                onChange={(e) => access("login", { userId: e.target.value })}
              >
                {profiles}
              </select>
            </label>
          )}
          {themeControl}
          <button
            className="icon"
            disabled={busy}
            aria-label="Atualizar"
            title="Atualizar dados"
            onClick={() => access()}
          >
            <RefreshCw />
          </button>
        </header>
        <main id="content" tabIndex={-1}>
          <div className="eyebrow">
            {branch?.company} &nbsp; / &nbsp;{" "}
            {session.demo ? (
              portfolio ? (
                <>
                  Simulação nesta aba ·{" "}
                  <button
                    onClick={() => {
                      if (confirm("Reiniciar os dados fictícios desta aba?")) {
                        sessionStorage.removeItem("edy.rc3.public");
                        location.reload();
                      }
                    }}
                  >
                    Reiniciar
                  </button>
                </>
              ) : (
                "Demonstração local"
              )
            ) : session.env === "production" ? (
              "Produção"
            ) : (
              "Ambiente de homologação"
            )}
          </div>
          <h1>{titles[page]}</h1>
          {(page === "dashboard" || page === "home") && (
            <details className="branch-map" key={actor.id + actor.branchId}>
              <summary>Empresas e filiais · {branch?.name}</summary>
              <label>Buscar nos meus acessos
                <input type="search" value={branchQuery} maxLength={80}
                  onChange={e => setBranchQuery(e.target.value)}
                  placeholder="Empresa, filial ou código" />
              </label>
              {(() => {
                const normalize = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
                const query = normalize(branchQuery.trim());
                const groups = [...companies].flatMap(([company, units]) => {
                  const matches = units.filter(b => normalize([company,b.name,b.id].join(" ")).includes(query));
                  return matches.length ? [<section key={company}>
                    <h2>{company}</h2>
                    {matches.map(b => <button type="button" key={b.id} disabled={busy || b.id === actor.branchId}
                      onClick={() => changeBranch(b.id)}>
                      {b.name} · {b.id}{b.id === actor.branchId ? " · Atual" : ""}
                    </button>)}
                  </section>] : [];
                });
                return groups.length ? groups : <p role="status">Nenhuma filial encontrada.</p>;
              })()}
            </details>
          )}
          <Boundary
            key={[actor.id, actor.branchId, page, route.focusId].join(":")}
          >
            {state.ordersPartial &&
              page === "home" &&
              ["conferente", "auditor", "admin"].includes(actor.role) && (
                <p className="callout">
                  A fila mostra uma seleção de pedidos. Consulte a lista
                  completa em <a href="#orders">Compras</a>.
                </p>
              )}
            {needsAll ? (
              <p role="status">Carregando todos os pedidos da filial…</p>
            ) : [
                "dashboard",
                "parties",
                "sales",
                "receivables",
                "cash",
                "budgets",
                "xml",
                "alerts",
                "integrations",
              ].includes(page) ? (
              <Business {...props} />
            ) : [
                "catalog",
                "requests",
                "orders",
                "receipts",
                "approvals",
                "issues",
              ].includes(page) ? (
              <Buy {...props} />
            ) : ["stock", "invoices", "payments"].includes(page) ? (
              <Ledger {...props} />
            ) : (
              <Office {...props} />
            )}
          </Boundary>
        </main>
      </div>
      {feedback}
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
