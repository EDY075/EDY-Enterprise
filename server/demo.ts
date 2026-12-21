import type { Role } from "../shared.ts";
import type { Access } from "./config.ts";
const branches = [
  { id: "sp", name: "Matriz SP", company: "Horizonte Distribuição" },
  { id: "campinas", name: "Campinas", company: "Horizonte Distribuição" },
  { id: "rio", name: "Rio de Janeiro", company: "Meridiano Comércio" },
  { id: "niteroi", name: "Niterói", company: "Meridiano Comércio" },
];
const team: [string, string, Role][] = [
  ["gestor", "Marina Costa", "gestor"],
  ["conferente", "André Ramos", "conferente"],
  ["comprador", "Laura Prado", "comprador"],
  ["financeiro", "Miguel Reis", "financeiro"],
  ["solicitante", "Carla Leal", "solicitante"],
  ["auditor", "Eduardo Lima", "auditor"],
  ["admin", "Bianca Lopes", "admin"],
  ["gestor2", "João Luz", "gestor"],
];
export const demoAccess: Access = {
  branches,
  users: [
    ...team.map(([id, name, role]) => ({
      id,
      name,
      role,
      branches: branches.map((b) => b.id),
    })),
    ...branches.map((b) => ({
      id: "conferente-" + b.id,
      name: "Conferente · " + b.name,
      role: "conferente" as const,
      branches: [b.id],
    })),
  ],
};
