import type { Action, Actor, Business, Data, Party, Sale } from "../shared.ts";
export const blank = (): Business => ({
  customers: [],
  sales: [],
  budgets: [],
  seen: [],
});
export const sum = (rows: { cents: number; qty?: number }[]) =>
  rows.reduce((s, r) => s + r.cents * (r.qty ?? 1), 0);
export const due = (sale: Sale) => sum(sale.lines) - sum(sale.payments);
export const today = () =>
  new Date().toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });
export const code = (p: string) =>
  p + "-" + crypto.randomUUID().slice(0, 8).toUpperCase();
function ok(v: unknown, msg: string): asserts v {
  if (!v) throw Error(msg);
}
function field(v: unknown, max = 120) {
  ok(
    typeof v === "string" && v.trim().length <= max && !v.includes("\0"),
    "Revise o preenchimento.",
  );
  return v.trim();
}
function cents(v: unknown) {
  ok(
    typeof v === "number" &&
      Number.isSafeInteger(v) &&
      v > 0 &&
      v <= 100000000000,
    "Valor inválido.",
  );
  return v;
}
function current(row: { rev?: number } | undefined, a: Action) {
  ok(row && a.rev === (row.rev ?? 0), "O registro mudou. Atualize a tela.");
  return (row.rev ?? 0) + 1;
}
export function business(d: Data, user: Actor, a: Action, at: string) {
  const b = (d.business ??= blank());
  const manage = user.role === "gestor" || user.role === "admin";
  const cash =
    user.role === "financeiro" &&
    (!user.finance || user.finance.includes("settle"));
  if (a.type === "biz.seen") {
    const id = field(a.id);
    ok(
      id && !b.seen.some((x) => x.id === id && x.who === user.id),
      "Notificação já lida.",
    );
    b.seen.unshift({ id, who: user.id });
    return "Notificação lida.";
  }
  if (a.type === "biz.party") {
    const vendor = a.kind === "supplier";
    ok(vendor || a.kind === "customer", "Cadastro inválido.");
    ok(
      manage ||
        (vendor ? user.role === "comprador" : user.role === "financeiro"),
      "Perfil sem acesso ao cadastro.",
    );
    const rows = vendor ? d.suppliers : b.customers;
    const previous = a.id ? rows.find((p) => p.id === a.id) : undefined;
    const rev = a.id ? current(previous, a) : 1;
    const name = field(a.name),
      taxId = field(a.taxId, 20)
        .replace(/[.\s/-]/g, "")
        .toUpperCase(),
      email = field(a.email ?? ""),
      phone = field(a.phone ?? "", 24),
      uf = field(a.uf ?? "", 2).toUpperCase(),
      postal = field(a.postal ?? "", 10).replace(/-/g, "");
    ok(
      name.length >= 2 && /^(\d{11}|[0-9A-Z]{12}\d{2})$/.test(taxId),
      "Confira o nome e o CPF ou CNPJ.",
    );
    ok(
      !rows.some(
        (p) =>
          p.id !== previous?.id &&
          (p.taxId === taxId || p.name.toLowerCase() === name.toLowerCase()),
      ),
      "Cadastro duplicado.",
    );
    ok(
      (!email || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) &&
        (!phone || /^[\d ()+-]{8,24}$/.test(phone)) &&
        (!uf || /^[A-Z]{2}$/.test(uf)) &&
        (!postal || /^\d{8}$/.test(postal)),
      "Verifique e-mail, telefone, CEP e UF.",
    );
    const terms = a.terms ?? 30;
    ok(
      Number.isInteger(terms) && terms >= 0 && terms <= 365,
      "Prazo inválido.",
    );
    const p: Party = {
      id: previous?.id ?? code(vendor ? "FOR" : "CLI"),
      rev,
      name,
      taxId,
      email,
      phone,
      uf,
      postal,
      terms,
      active: a.active !== false,
    };
    for (const k of [
      "alias",
      "address",
      "city",
      "contact",
      "registration",
    ] as const)
      p[k] = field(a[k] ?? "");
    if (previous) Object.assign(previous, p);
    else rows.unshift(p);
    return p.id + " · " + name + (p.active ? " salvo." : " inativado.");
  }
  if (a.type === "biz.sale") {
    ok(manage, "Venda exige permissão gerencial.");
    ok(
      b.customers.some((p) => p.id === a.client && p.active !== false) &&
        d.warehouses.includes(a.warehouse),
      "Confira cliente e depósito.",
    );
    ok(
      typeof a.due === "string" &&
        /^\d{4}-\d\d-\d\d$/.test(a.due) &&
        a.due >= today() &&
        Number.isFinite(Date.parse(a.due)) &&
        new Date(a.due).toISOString().startsWith(a.due),
      "Vencimento inválido.",
    );
    ok(
      Array.isArray(a.lines) && a.lines.length > 0 && a.lines.length <= 60,
      "Inclua de um a 60 itens.",
    );
    const taken = new Set();
    const lines = a.lines.map((l: any) => {
      ok(
        l &&
          d.items.some((p) => p.sku === l.sku && p.active !== false) &&
          !taken.has(l.sku) &&
          Number.isSafeInteger(l.qty) &&
          l.qty > 0 &&
          l.qty <= 1000000,
        "Revise o produto e a quantidade. Cada produto deve aparecer uma vez.",
      );
      taken.add(l.sku);
      return { sku: l.sku, qty: l.qty, cents: cents(l.cents) };
    });
    cents(sum(lines));
    const id = code("PV");
    b.sales.unshift({
      id,
      client: a.client,
      at,
      due: a.due,
      lines,
      warehouse: a.warehouse,
      status: "aberta",
      rev: 1,
      payments: [],
    });
    return id + " · Pedido de venda aberto.";
  }
  if (["biz.bill", "biz.cancel", "biz.collect"].includes(a.type)) {
    const sale = b.sales.find((x) => x.id === a.id);
    ok(sale, "Venda ausente.");
    const rev = current(sale, a);
    if (a.type === "biz.collect") {
      ok(
        cash && sale.status === "faturada",
        "Baixa exige perfil financeiro autorizado e venda faturada.",
      );
      const amount = cents(a.cents),
        ref = field(a.ref, 60).toUpperCase();
      ok(
        amount <= due(sale) &&
          ref.length >= 3 &&
          !b.sales.some((s) => s.payments.some((p) => p.ref === ref)),
        "Valor acima do saldo ou referência inválida ou repetida.",
      );
      sale.payments.unshift({ id: code("BX"), at, ref, cents: amount });
      sale.rev = rev;
      return (
        sale.id +
        " · " +
        (due(sale) ? "Recebimento parcial." : "Título quitado.")
      );
    }
    ok(
      manage && sale.status === "aberta",
      "Apenas vendas abertas podem ser faturadas ou canceladas.",
    );
    if (a.type === "biz.cancel") {
      sale.status = "cancelada";
      sale.rev = rev;
      return sale.id + " · Venda cancelada.";
    }
    ok(
      b.customers.some((c) => c.id === sale.client && c.active !== false),
      "Cliente inativo.",
    );
    for (const line of sale.lines) {
      const available = d.moves
        .filter((m) => m.sku === line.sku && m.warehouse === sale.warehouse)
        .reduce((s, m) => s + m.qty, 0);
      ok(
        available >= line.qty,
        "Saldo insuficiente de " +
          line.sku +
          ". Disponível no depósito: " +
          available +
          ".",
      );
    }
    for (const l of sale.lines)
      d.moves.unshift({
        id: code("MV"),
        kind: "venda",
        saleId: sale.id,
        sku: l.sku,
        qty: -l.qty,
        warehouse: sale.warehouse,
        author: user.id,
        at,
        note: sale.id,
      });
    sale.rev = rev;
    sale.status = "faturada";
    return sale.id + " · Estoque baixado e título a receber gerado.";
  }
  if (a.type === "biz.budget") {
    ok(manage, "Orçamento exige permissão gerencial.");
    const name = field(a.name, 70),
      month = field(a.month, 7);
    ok(
      name.length >= 2 && /^\d{4}-(0[1-9]|1[0-2])$/.test(month),
      "Informe centro e competência.",
    );
    const prev = b.budgets.find((r) => r.id === a.id);
    const amount = cents(a.cents);
    if (a.id) {
      const rev = current(prev, a);
      ok(
        prev &&
          prev.month === month &&
          prev.name === name &&
          sum(prev.expenses) <= amount,
        "Limite menor que o realizado ou centro incorreto.",
      );
      Object.assign(prev, { rev, cents: amount });
    } else {
      ok(
        !b.budgets.some(
          (x) =>
            x.name.toLowerCase() === name.toLowerCase() && x.month === month,
        ),
        "Já existe orçamento para este mês.",
      );
      b.budgets.unshift({
        id: code("CC"),
        name,
        month,
        cents: amount,
        expenses: [],
        rev: 1,
      });
    }
    return "Orçamento de " + name + " registrado.";
  }
  if (a.type === "biz.expense") {
    const budget = b.budgets.find((x) => x.id === a.id);
    ok(
      cash && budget,
      "Despesa exige permissão financeira e orçamento válido.",
    );
    const rev = current(budget, a),
      amount = cents(a.cents),
      label = field(a.label);
    ok(
      label.length >= 2 &&
        today().startsWith(budget.month) &&
        sum(budget.expenses) + amount <= budget.cents,
      "Use o mês atual, uma descrição e valor dentro do saldo.",
    );
    budget.expenses.unshift({ id: code("DS"), label, cents: amount, at });
    budget.rev = rev;
    return "Despesa registrada em " + budget.name + ".";
  }
  throw Error("Operação comercial inválida.");
}
export function samples(d: Data) {
  const b = (d.business = blank());
  const day = (n: number) => new Date(Date.now() + n * 86400000).toISOString();
  b.customers = [
    "Mercado Jacarandá",
    "Boreal Escritórios",
    "Alameda Soluções",
    "Instituto Ipê",
  ].map((name, i) => ({
    id: "CLI-00" + (i + 1),
    name,
    email: "contato" + i + "@example.invalid",
    active: true,
    rev: 1,
    terms: 30,
    taxId: "0000000000000" + i,
    city: "São Paulo",
    uf: "SP",
  }));
  b.budgets = ["Logística", "Comercial", "Tecnologia"].map((name, i) => ({
    id: "CC-0" + i,
    name,
    cents: [2200000, 1400000, 3000000][i],
    month: today().slice(0, 7),
    rev: 1,
    expenses: [],
  }));
  const prices = [
    47500, 31000, 81500, 162000, 45000, 185000, 17500, 246000, 218000, 76000,
    156000, 189000, 198000, 157000, 230000, 286000, 318000, 225000,
  ];
  b.sales = prices.map((cents, i) => ({
    id: "PV-" + (3000 - i),
    client: b.customers[i % 4].id,
    at: day(-2 - i * 4),
    due: day(14 - i * 4).slice(0, 10),
    status: "faturada",
    warehouse: "Principal",
    rev: 1,
    lines: [{ sku: "SERV-HIST", qty: 1, cents }],
    payments:
      i < 5
        ? []
        : [{ id: "BX-" + i, at: day(16 - i * 4), ref: "DEMO-" + i, cents }],
  }));
  for (let i = 0; i < 12; i++) {
    const at = day(-i * 4 - 1),
      month = new Date(at)
        .toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" })
        .slice(0, 7);
    const name = b.budgets[i % 3].name;
    let budget = b.budgets.find((x) => x.month === month && x.name === name);
    if (!budget) {
      budget = {
        id: "CC-D" + i,
        name,
        month,
        cents: 1800000,
        rev: 1,
        expenses: [],
      };
      b.budgets.push(budget);
    }
    budget.expenses.push({
      id: "DS-" + i,
      label: ["Frete", "Evento regional", "Licenças"][i % 3],
      cents: [126200, 84000, 160000, 51200][i % 4],
      at,
    });
  }
}
