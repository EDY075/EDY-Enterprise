import type { Receipt } from "../shared.ts";

export function gap(line: Receipt["lines"][number]): boolean {
  return (
    line.count !== line.invoice ||
    line.count !== line.accepted ||
    line.damaged > 0 ||
    (line.expected !== undefined && line.accepted !== line.expected)
  );
}
