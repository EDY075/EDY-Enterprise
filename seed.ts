import { samples, blank } from "./server/business.ts";
import { reconcile } from "./server/ledger.ts";
import type { Data, Receipt, Order } from "./shared.ts";

export function empty(): Data {
  return {
    business: blank(),
    suppliers: [],
    items: [],
    warehouses: ["Principal", "Reserva"],
    orders: [],
    receipts: [],
    requests: [],
    issues: [],
    invoices: [],
    moves: [],
    adjustments: [],
    limitCents: 1000000,
    events: [],
    jobs: [],
  };
}
export function seed(branchId: string): Data {
  const d = empty();
  const now = Date.now();
  const stamp = (hours: number) =>
    new Date(now - hours * 3600000).toISOString();
  const examples: [
    string,
    string,
    string,
    number,
    number,
    number | null,
    boolean,
  ][] = [
    ["Ponto Digital", "Mouse sem fio", "MOU-100", 100, 7990, null, false],
    ["Central Office", "Teclado compacto", "TEC-042", 40, 11900, null, false],
    ["Orbe Sistemas", "Roteador Wi-Fi 6", "ROT-006", 10, 44990, 10, false],
    ["Aurora Tech", "Headset USB", "FON-115", 24, 15080, 24, true],
    ["Vetor Cabos", "Adaptador USB-C", "USB-002", 60, 4950, 56, false],
    ["Central Office", "Suporte de notebook", "SUP-031", 50, 8740, 48, false],
    ["Orbe Sistemas", "SSD 1 TB", "SSD-001", 30, 38550, 30, true],
    ["Ponto Digital", "Monitor IPS 24″", "MON-024", 15, 85900, 12, true],
    ["Vetor Cabos", "Cabo de rede CAT6", "CAB-006", 80, 1290, 80, true],
    ["Aurora Tech", "Webcam Full HD", "CAM-108", 20, 18990, 20, true],
  ];
  for (const [
    i,
    [name, product, sku, qty, cents, count, accepted],
  ] of examples.entries()) {
    const supplierId = "FOR-" + (examples.findIndex((a) => a[0] === name) + 1);
    if (!d.suppliers.some((s) => s.id === supplierId))
      d.suppliers.push({ id: supplierId, name });
    d.items.push({ sku, name: product });
    if (branchId !== "sp" && i > 1) continue;
    const id = "PC-" + (1048 - i),
      at = stamp(i * 20 + 14),
      received = accepted ? count! : 0;
    const order: Order = {
      id,
      supplierId,
      author: "comprador",
      at,
      approvals:
        qty * cents > d.limitCents ? ["gestor", "gestor2"] : ["gestor"],
      status: received === qty ? "concluido" : received ? "parcial" : "aberto",
      lines: [{ sku, qty, cents, received, cancelled: 0 }],
    };
    d.orders.push(order);
    d.events.push({
      id: "DEMO-" + i,
      at,
      type: "seed",
      actor: "Carga inicial",
      role: "admin",
      ref: id,
      message: "Pedido de demonstração " + id + " · " + name,
    });
    if (count === null) continue;
    const receipt: Receipt = {
      id: "REC-" + (2048 - i),
      orderId: id,
      at: stamp(i * 20 + 5),
      author: "conferente",
      warehouse: "Principal",
      status: accepted ? "aprovado" : "revisao",
      note:
        count < qty
          ? "Faltaram " + (qty - count) + " unidades na entrega."
          : "",
      lines: [
        {
          sku,
          expected: qty,
          invoice: qty,
          count,
          accepted: count,
          damaged: 0,
        },
      ],
    };
    d.receipts.push(receipt);
    if (accepted) {
      d.moves.push({
        id: "MOV-" + (2048 - i),
        at: stamp(i * 20),
        sku,
        warehouse: "Principal",
        qty: count,
        kind: "entrada",
        author: "gestor",
        orderId: id,
        receiptId: receipt.id,
      });
      if (count < qty)
        d.issues.push({
          id: "PEN-101",
          orderId: id,
          text:
            "Solicitar complemento de " +
            (qty - count) +
            " unidades ao fornecedor.",
          at: receipt.at,
          status: "aberta",
          owner: "Compras",
          due: stamp(-24).slice(0, 10),
        });
    }
    if (i !== 4 && i !== 5)
      d.invoices.push({
        id: "FAT-" + (2048 - i),
        orderId: id,
        number: String(6200 - i),
        series: "1",
        issued: at.slice(0, 10),
        due: stamp(-24 * (i + 1)).slice(0, 10),
        lines: [{ sku, qty, cents }],
        status: received === qty ? "conciliada" : "bloqueada",
        at,
        author: "financeiro",
      });
  }
  if (branchId === "sp") {
    d.suppliers[0].taxId = "12345678000199";
    samples(d);
  }
  reconcile(d);
  return d;
}
