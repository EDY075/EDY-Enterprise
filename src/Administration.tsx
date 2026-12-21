import { useEffect, useState } from "react";
import type { Props } from "../shared";
const labels = {
  invoice: "Registrar faturas",
  cancelInvoice: "Cancelar faturas",
  release: "Liberar títulos",
  settle: "Registrar baixa",
  reverse: "Estornar baixa",
};
export default function Administration(p: Props) {
  const users = p.members?.filter((u) => u.role !== "admin") || [];
  const [id, choose] = useState(users[0]?.id || "");
  const current = users.find((u) => u.id === id);
  const rule = p.data.restrictions?.find((r) => r.id === id);
  const [op, set] =
    useState<Awaited<ReturnType<NonNullable<Props["operations"]>>>>();
  const [tick, refresh] = useState(0);
  const [error, fail] = useState(false);
  useEffect(() => {
    let live = true;
    p.operations?.()
      .then((r) => {
        if (live) {
          set(r);
          fail(false);
        }
      })
      .catch(() => {
        if (live) fail(true);
      });
    return () => {
      live = false;
    };
  }, [tick, p.revision]);
  return (
    <>
      <section className="panel stack">
        <h2>Acesso à filial</h2>
        <p className="muted">
          Defina restrições para vínculos existentes. O diretório da organização
          determina o acesso máximo.
        </p>
        {!current ? (
          <p>Sem outros vínculos nesta filial.</p>
        ) : (
          <>
            <label>
              Profissional
              <select value={id} onChange={(e) => choose(e.target.value)}>
                {users.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name} · {u.role}
                  </option>
                ))}
              </select>
            </label>
            <form
              className="stack"
              key={id + JSON.stringify(rule)}
              onSubmit={async (e) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget);
                if (
                  confirm(
                    "Aplicar a alteração e encerrar as sessões desta pessoa na filial?",
                  )
                )
                  await p.send({
                    type: "admin.access",
                    id,
                    mode: f.get("mode"),
                    reason: f.get("reason"),
                    denied: f.getAll("denied"),
                  });
              }}
            >
              <label>
                Nível de acesso
                <select name="mode" defaultValue={rule?.mode || "active"}>
                  <option value="active">Conforme perfil</option>
                  <option value="readonly">Somente consulta</option>
                  <option value="suspended">Suspenso</option>
                </select>
              </label>
              {current.role === "financeiro" && (
                <fieldset>
                  <legend>Bloquear operações financeiras</legend>
                  {Object.entries(labels)
                    .filter(
                      ([key]) =>
                        !current.finance || current.finance.includes(key),
                    )
                    .map(([key, label]) => (
                      <label className="check" key={key}>
                        <input
                          name="denied"
                          type="checkbox"
                          value={"ledger." + key}
                          defaultChecked={rule?.denied.includes(
                            "ledger." + key,
                          )}
                        />
                        {label}
                      </label>
                    ))}
                </fieldset>
              )}
              <label>
                Motivo da alteração
                <input name="reason" required minLength={5} maxLength={160} />
              </label>
              <button type="submit">Salvar acesso</button>
            </form>
          </>
        )}
      </section>
      <section className="panel stack">
        <div className="toolbar">
          <h2>Saúde do serviço</h2>
          <button onClick={() => refresh(tick + 1)}>Verificar agora</button>
        </div>
        {error ? (
          <p role="alert">Medição indisponível.</p>
        ) : op ? (
          <>
            <p>
              API desde a inicialização · {op.requests} requisições ·{" "}
              {op.rejections} acessos recusados · P95 de {op.p95} ms nas últimas
              500 requisições.
            </p>
            {op.alerts.length ? (
              op.alerts.map((a) => (
                <p className="callout" key={a}>
                  {a}
                </p>
              ))
            ) : (
              <p>Sem alertas da API ou da fila desta filial.</p>
            )}
          </>
        ) : (
          <p>Aguardando medição…</p>
        )}
      </section>
    </>
  );
}
