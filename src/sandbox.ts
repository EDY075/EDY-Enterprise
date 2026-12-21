import { demoAccess } from "../server/demo";
import { dispatch } from "../server/dispatch";
import { scopeData } from "../server/scope";
import { seed } from "../seed";
import type { Actor, Data } from "../shared";
const key = "edy.rc3.public";
const startedAt = new Date().toISOString();
interface Sandbox {
  actor?: Actor;
  states: Record<string, { version: number; data: Data }>;
}
export function request(path: string, body: any): any {
  const s: Sandbox = JSON.parse(sessionStorage.getItem(key) || '{"states":{}}');
  const { branches, users } = demoAccess;
  if (path === "logout") delete s.actor;
  if (path === "login" || path === "branch") {
    const u = users.find(
      (x) => x.id === (path === "login" ? body.userId : s.actor?.id),
    );
    const branchId = path === "login" ? u?.branches[0] : body.branchId;
    if (!u || !u.branches.includes(branchId))
      throw Error("Perfil ou filial indisponível.");
    s.actor = { id: u.id, role: u.role, name: u.name, branchId };
  }
  const actor = s.actor;
  const save = () => {
    try {
      sessionStorage.setItem(key, JSON.stringify(s));
    } catch {
      throw Error(
        "Armazenamento da aba indisponível ou cheio. Reinicie a demonstração.",
      );
    }
  };
  if (!actor || !["state", "action", "operations"].includes(path)) {
    save();
    return {
      actor,
      branches: branches.filter((b) =>
        users.find((x) => x.id === actor?.id)?.branches.includes(b.id),
      ),
      users,
      members: users.filter((x) => x.branches.includes(actor?.branchId || "")),
      demo: true,
      csrf: "",
      env: "development",
    };
  }
  const st = (s.states[actor.branchId] ??= {
    version: 1,
    data: seed(actor.branchId),
  });
  if (path === "operations")
    return {
      startedAt,
      requests: st.version - 1,
      errors: 0,
      rejections: 0,
      p95: 0,
      delayed: 0,
      failed: 0,
      alerts: [
        "Demonstração isolada. Monitoração do servidor disponível na instalação completa.",
      ],
    };
  let message = "";
  if (path === "action") {
    const rule = st.data.restrictions?.find((r) => r.id === actor.id);
    if (
      rule &&
      (rule.mode !== "active" ||
        rule.denied.includes(body.type) ||
        (["biz.expense", "biz.collect"].includes(body.type) &&
          rule.denied.includes("ledger.settle")))
    )
      throw Error("Acesso restrito nesta filial.");
    message = dispatch(st.data, actor, body);
    st.version++;
  }
  save();
  return { data: scopeData(st.data, actor), version: st.version, message };
}
