import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import type { FastifyInstance } from "fastify";
const resolve = createRequire(import.meta.url).resolve;
export function swagger(app: FastifyInstance) {
  app.get("/docs", (_, reply) =>
    reply
      .type("text/html; charset=utf-8")
      .send(
        '<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>API | EDY Enterprise</title><link rel="stylesheet" href="/docs/swagger-ui.css"><main id="swagger-ui"></main><script src="/docs/swagger-ui-bundle.js"></script><script src="/docs/init.js"></script></html>',
      ),
  );
  app.get("/docs/init.js", (_, reply) =>
    reply
      .type("application/javascript")
      .send(
        'SwaggerUIBundle({url:"/api/v1/openapi.json",dom_id:"#swagger-ui",deepLinking:true,validatorUrl:null,filter:true,supportedSubmitMethods:["get"]})',
      ),
  );
  for (const file of ["swagger-ui.css", "swagger-ui-bundle.js"]) {
    app.get("/docs/" + file, async (_, reply) =>
      reply
        .type(file.endsWith("css") ? "text/css" : "application/javascript")
        .send(await readFile(resolve("swagger-ui-dist/" + file))),
    );
  }
}
