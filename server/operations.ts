import { createServer } from "node:http";
import type { FastifyInstance } from "fastify";
import type { Data } from "../shared.ts";
export function operations(app: FastifyInstance, log: boolean) {
  const startedAt = new Date().toISOString();
  const durations: number[] = [];
  let requests = 0,
    errors = 0,
    rejections = 0;
  app.addHook("onResponse", async (req, reply) => {
    const ms = Math.round(reply.elapsedTime);
    const status = reply.statusCode;
    if (status >= 500) errors++;
    if (status === 401 || status === 403) rejections++;
    requests++;
    durations.push(ms);
    if (durations.length > 500) durations.shift();
    if (log)
      console.log(
        JSON.stringify({
          at: new Date().toISOString(),
          event: "http",
          id: req.id,
          route: req.routeOptions.url || "unknown",
          method: req.method,
          status,
          ms,
        }),
      );
  });
  const snapshot = (jobs: Data["jobs"]) => {
    const times = durations.slice().sort((a, b) => a - b);
    const p95 = times[Math.ceil(times.length * 0.95) - 1] || 0;
    const delayed = jobs.filter(
      (j) => !j.protocol && Date.now() - Date.parse(j.at) > 300000,
    ).length;
    const failed = jobs.filter((j) => j.status === "falha").length;
    const alerts = [];
    if (delayed)
      alerts.push(
        delayed + " tarefas sem confirmação há mais de cinco minutos.",
      );
    if (failed)
      alerts.push(failed + " tarefas falharam. Verifique o reprocessamento.");
    if (p95 > 2000)
      alerts.push("O tempo de resposta no percentil 95 passou de 2 s.");
    if (errors)
      alerts.push(errors + " erros de serviço desde a inicialização.");
    return {
      startedAt,
      requests,
      errors,
      rejections,
      p95,
      delayed,
      failed,
      alerts,
    };
  };
  if (process.env.EDY_METRICS === "internal") {
    const endpoint = createServer((req, res) => {
      if (req.method !== "GET" || req.url !== "/metrics") {
        res.writeHead(404).end();
        return;
      }
      const { requests, errors, rejections, p95 } = snapshot([]);
      res
        .writeHead(200, {
          "Content-Type": "text/plain; version=0.0.4; charset=utf-8",
        })
        .end(
          [
            "edy_http_requests_total " + requests,
            "edy_http_errors_total " + errors,
            "edy_http_access_denied_total " + rejections,
            "edy_http_p95_seconds " + p95 / 1000,
            "",
          ].join("\n"),
        );
    });
    app.addHook("onReady", async () => {
      await new Promise<void>((resolve, reject) => {
        endpoint.once("error", reject);
        endpoint.listen(9464, "0.0.0.0", resolve);
      });
    });
    app.addHook("onClose", async () => {
      endpoint.close();
    });
  }
  return snapshot;
}
