import jpeg from "jpeg-js";
import type { Data } from "../shared.ts";
import type { Query } from "./db-projections.ts";
const mime = "data:image/jpeg;base64,";
function validate(value: string, scrub: boolean) {
  if (
    typeof value !== "string" ||
    !value.startsWith(mime) ||
    value.length > 500000
  )
    throw Error("Anexo JPEG inválido.");
  const buffer = Buffer.from(value.slice(mime.length), "base64");
  const { width, height, data } = jpeg.decode(buffer, {
    maxResolutionInMP: 1,
    maxMemoryUsageInMB: 48,
    tolerantDecoding: false,
  });
  if (!width || !height || width > 1024 || height > 1024)
    throw Error("Tamanho inválido.");
  const image = scrub ? jpeg.encode({ width, height, data }, 72).data : buffer;
  if (image.length > 370000) throw Error("Anexo muito grande.");
  return image;
}
export async function saveEvidence(
  q: Query,
  ids: string[],
  d: Data,
  restoring = false,
) {
  let changed = false;
  for (const r of d.receipts) {
    if (!r.photo) continue;
    const path =
      "/api/v1/evidence/" +
      encodeURIComponent(ids[2]) +
      "/" +
      encodeURIComponent(r.id);
    if (!restoring && r.photo === path) continue;
    let bytes;
    try {
      bytes = validate(r.photo, !restoring);
    } catch {
      throw Error("Foto inválida. Envie uma captura JPEG menor.");
    }
    await q(
      "INSERT INTO edy_evidence_v1(zone,company,branch,receipt,photo) VALUES($1,$2,$3,$4,$5)",
      [...ids, r.id, bytes],
    );
    r.photo = path;
    changed = true;
  }
  return changed;
}
export async function packEvidence(q: Query, ids: string[], d: Data) {
  const rows = await q(
    "SELECT receipt,photo FROM edy_evidence_v1 WHERE zone=$1 AND company=$2 AND branch=$3",
    ids,
  );
  const images = new Map(
    rows.rows.map((x) => [x.receipt, Buffer.from(x.photo)]),
  );
  for (const r of d.receipts)
    if (r.photo) {
      const bytes = images.get(r.id);
      if (!bytes) throw Error("Anexo ausente na cópia.");
      r.photo = mime + bytes.toString("base64");
    }
}
