import { useState } from "react";
import type { Props } from "../shared";
import { today } from "../server/business";
export function parseNfe(raw: string) {
  if (raw.length > 1500000 || /<!DOCTYPE|<!ENTITY/i.test(raw))
    throw Error("XML muito grande ou com entidades não permitidas.");
  const xml = new DOMParser().parseFromString(raw, "application/xml");
  const all = (node: Element | Document, tag: string) =>
    Array.from(node.getElementsByTagNameNS("*", tag));
  const one = (node: Element | Document, tag: string) => {
    const found = all(node, tag);
    if (found.length !== 1) throw Error("Campo ausente ou duplicado: " + tag);
    return found[0];
  };
  const value = (parent: Element, tag: string) =>
    one(parent, tag).textContent?.trim() || "";
  if (xml.querySelector("parsererror")) throw Error("XML inválido.");
  const info = one(xml, "infNFe"),
    ide = one(info, "ide"),
    emit = one(info, "emit"),
    cnpj = value(emit, "CNPJ"),
    nfeKey = (info.getAttribute("Id") || "").replace(/^NFe/, "");
  if (
    value(ide, "mod") !== "55" ||
    !/^\d{44}$/.test(nfeKey) ||
    nfeKey.slice(6, 20) !== cnpj
  )
    throw Error("Confira chave, emitente e modelo 55.");
  const lines = all(info, "det").map((item) => {
    const prod = one(item, "prod"),
      sku = value(prod, "cProd"),
      qty = Number(value(prod, "qCom")),
      price = Number(value(prod, "vUnCom")),
      cents = Math.round(price * 100);
    if (
      !sku ||
      !Number.isSafeInteger(qty) ||
      qty <= 0 ||
      !Number.isSafeInteger(cents) ||
      cents <= 0 ||
      Math.abs(price * 100 - cents) > 1e-6 ||
      Math.round(Number(value(prod, "vProd")) * 100) !== qty * cents
    )
      throw Error(
        "Revise quantidades e preços. Use unidades inteiras e valores em centavos.",
      );
    return { sku, qty, cents };
  });
  if (!lines.length || lines.length > 500)
    throw Error("A nota deve conter de 1 a 500 itens.");
  const amount = Math.round(Number(value(one(info, "ICMSTot"), "vNF")) * 100);
  if (lines.reduce((s, l) => s + l.qty * l.cents, 0) !== amount)
    throw Error(
      "Total divergente. Confira frete, impostos e descontos manualmente.",
    );
  return {
    cnpj,
    nfeKey,
    number: value(ide, "nNF"),
    series: value(ide, "serie"),
    issued: value(ide, "dhEmi").slice(0, 10),
    vendor: value(emit, "xNome"),
    lines,
    amount,
  };
}
export default function InvoiceImport({ data, send, go, demo }: Props) {
  const [xml, set] = useState<ReturnType<typeof parseNfe>>(),
    [error, fail] = useState("");
  const supplier = data.suppliers.find((s) => s.taxId === xml?.cnpj);
  const orders = data.orders.filter(
    (o) =>
      o.supplierId === supplier?.id &&
      ["aberto", "parcial", "concluido"].includes(o.status) &&
      xml?.lines.every((l) => o.lines.some((x) => x.sku === l.sku)),
  );
  return (
    <section className="panel stack">
      <h2>Vincular NF-e a uma compra</h2>
      <p>
        O arquivo é lido no navegador. O sistema registra os dados para
        conciliação interna, sem validar assinatura ou autorização fiscal.
      </p>
      {demo && (
        <a href="./exemplo-nfe.xml" download>
          Baixar XML fictício · PC-1048 da Matriz SP
        </a>
      )}
      <label>
        Arquivo XML do modelo 55
        <input
          type="file"
          accept=".xml"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            set(undefined);
            fail("");
            if (!f) return;
            try {
              if (f.size > 1500000) throw Error("Limite de 1,5 MB.");
              set(parseNfe(await f.text()));
            } catch (x: any) {
              fail(x.message);
            }
          }}
        />
      </label>
      {error && <p role="alert">{error}</p>}
      {xml && (
        <>
          <h3>
            {xml.vendor} · NF {xml.number} / {xml.series}
          </h3>
          <p>
            {xml.cnpj} · {xml.issued} ·{" "}
            {(xml.amount / 100).toLocaleString("pt-BR", {
              style: "currency",
              currency: "BRL",
            })}
          </p>
          {xml.lines.map((l, i) => (
            <div key={i}>
              {l.sku} · {l.qty} un. × R$ {(l.cents / 100).toFixed(2)}
            </div>
          ))}
          {!orders.length ? (
            <p role="alert">
              Nenhum pedido compatível. Confira o CNPJ do fornecedor e os
              códigos dos produtos.
            </p>
          ) : (
            <form
              className="stack"
              onSubmit={async (e) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget);
                if (
                  await send({
                    type: "ledger.invoice",
                    orderId: f.get("order"),
                    nfeKey: xml.nfeKey,
                    issued: xml.issued,
                    number: xml.number,
                    series: xml.series,
                    lines: xml.lines,
                    due: f.get("due"),
                  })
                )
                  go("invoices");
              }}
            >
              <label>
                Pedido vinculado
                <select name="order" required>
                  {orders.map((o) => (
                    <option key={o.id}>{o.id}</option>
                  ))}
                </select>
              </label>
              <label>
                Vencimento
                <input
                  type="date"
                  name="due"
                  min={xml.issued}
                  defaultValue={today()}
                  required
                />
              </label>
              <button className="primary">Importar e conciliar</button>
            </form>
          )}
        </>
      )}
    </section>
  );
}
