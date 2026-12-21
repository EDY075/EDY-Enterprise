import { zipSync, strToU8 } from "fflate";
const esc = (x: string) =>
  x
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
export function book(h: string[], rows: (number | string)[][]) {
  const ns = "http://schemas.openxmlformats.org/",
    rel = ns + "officeDocument/2006/relationships",
    ss = ns + "spreadsheetml/2006/main";
  const xml = (s: string) =>
    strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' + s);
  const link = (name: string, path: string) =>
    xml(
      `<Relationships xmlns="${ns}package/2006/relationships"><Relationship Id="r1" Type="${rel}/${name}" Target="${path}"/></Relationships>`,
    );
  const body = [h, ...rows]
    .map(
      (r, i) =>
        '<row r="' +
        (i + 1) +
        '">' +
        r
          .map((x, j) => {
            const ref = String.fromCharCode(65 + j) + (i + 1);
            return typeof x === "number"
              ? `<c r="${ref}"><v>${x}</v></c>`
              : `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${esc(x)}</t></is></c>`;
          })
          .join("") +
        "</row>",
    )
    .join("");
  return zipSync({
    "[Content_Types].xml": xml(
      `<Types xmlns="${ns}package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`,
    ),
    "_rels/.rels": link("officeDocument", "xl/workbook.xml"),
    "xl/_rels/workbook.xml.rels": link("worksheet", "worksheets/sheet1.xml"),
    "xl/workbook.xml": xml(
      `<workbook xmlns="${ss}" xmlns:r="${rel}"><sheets><sheet name="Relatório" sheetId="1" r:id="r1"/></sheets></workbook>`,
    ),
    "xl/worksheets/sheet1.xml": xml(
      `<worksheet xmlns="${ss}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" state="frozen"/></sheetView></sheetViews><cols><col min="1" max="${h.length}" width="24" customWidth="1"/></cols><sheetData>${body}</sheetData><autoFilter ref="A1:${String.fromCharCode(64 + h.length)}${rows.length + 1}"/></worksheet>`,
    ),
  });
}
export async function exportTable(
  fmt: string,
  name: string,
  h: string[],
  r: (number | string)[][],
) {
  if (fmt === "PDF") {
    const [{ jsPDF }, { autoTable }] = await Promise.all([
      import("jspdf"),
      import("jspdf-autotable"),
    ]);
    const doc = new jsPDF({ orientation: "landscape", unit: "mm" });
    doc.setFontSize(19);
    doc.setTextColor(15, 63, 59);
    doc.text("EDY Enterprise   /   " + name, 13, 15);
    doc.setFontSize(10);
    doc.text(
      new Date().toLocaleString("pt-BR") +
        "     |     " +
        r.length +
        " registros",
      13,
      22,
    );
    autoTable(doc, {
      head: [h],
      body: r,
      startY: 28,
      margin: 13,
      styles: { fontSize: 8, cellPadding: 2 },
      headStyles: { fillColor: [17, 72, 68] },
      alternateRowStyles: { fillColor: [242, 246, 243] },
    });
    for (let i = 1; i <= doc.getNumberOfPages(); i++) {
      doc.setPage(i);
      doc.text(i + " / " + doc.getNumberOfPages(), 270, 203);
    }
    doc.save("EDY-" + name + ".pdf");
    return;
  }
  const a = document.createElement("a");
  a.download = "EDY-" + name + ".xlsx";
  a.href = URL.createObjectURL(
    new Blob([new Uint8Array(book(h, r))], {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    }),
  );
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 15000);
}
