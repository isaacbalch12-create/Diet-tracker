import "./polyfills";
import "./styles.css";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { createRoot } from "react-dom/client";
import { StrictMode } from "react";
import * as schema from "@/lib/db/schema";
import { Providers } from "@/components/providers";
import { App } from "./app";
import { initCaps } from "./runtime";
import { setBrowserDb, type Db } from "./shims/db";
import { installFetch } from "./backend/server";
import { loadFromStore, watchRemote } from "./backend/persist";
import { installAi } from "./backend/ai";
import { installConnectors } from "./backend/connectors";
import { installArtifactUi } from "./artifact-ui";

const root = createRoot(document.getElementById("root")!);

function Splash({ text, error }: { text: string; error?: boolean }) {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-3 px-6 text-center">
      <span className="flex size-10 items-center justify-center rounded-xl bg-accent text-lg font-semibold text-accent-fg">M</span>
      <p className={error ? "max-w-sm text-sm text-critical" : "text-sm text-fg-2"} role={error ? "alert" : "status"}>
        {text}
      </p>
    </main>
  );
}

async function boot() {
  root.render(<Splash text="Loading Momentum…" />);
  const [, base] = await Promise.all([initCaps(), fetch("./base-db.tar.gz").then((r) => {
    if (!r.ok) throw new Error(`base-db ${r.status}`);
    return r.blob();
  })]);
  root.render(<Splash text="Opening your data…" />);
  const pg = await PGlite.create({ loadDataDir: base });
  const db = drizzle(pg, { schema }) as unknown as Db;
  setBrowserDb(db);
  installFetch();
  installAi();
  installConnectors();
  installArtifactUi();
  await loadFromStore(db);
  watchRemote(() => window.dispatchEvent(new Event("momentum:reloaded")));
  root.render(
    <StrictMode>
      <Providers>
        <App />
      </Providers>
    </StrictMode>,
  );
}

boot().catch((err) => {
  console.error(err);
  root.render(<Splash error text="Momentum couldn't start. Reload the page to try again." />);
});
