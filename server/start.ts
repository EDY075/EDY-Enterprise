import { simulator } from "./simulation.ts";
import { openStore } from "./db.ts";
import { buildApp } from "./api.ts";
import { config } from "./config.ts";
import { seed } from "../seed.ts";
import { dispatch } from "./dispatch.ts";

const cfg = config();
const db = await openStore({
  ...cfg,
  branches: cfg.access().branches,
  demo: !cfg.oidc,
  seed,
  execute: dispatch,
});
try {
  const app = await buildApp(db, cfg);
  const stop =
    !cfg.oidc && process.env.EDY_SIMULATOR === "1"
      ? simulator(db, cfg.access().branches)
      : undefined;
  app.addHook("onClose", async () => {
    await stop?.();
    await db.close();
  });
  const url = await app.listen({ host: cfg.host, port: cfg.port });
  console.log(
    "EDY Enterprise · " + (cfg.oidc ? "OIDC" : "demonstração") + " · " + url,
  );
  for (const sig of ["SIGINT", "SIGTERM"] as const)
    process.once(sig, () => {
      void app.close();
    });
} catch (e) {
  await db.close();
  throw e;
}
