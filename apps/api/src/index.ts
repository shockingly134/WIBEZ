import { serve } from "@hono/node-server";
import { createApp } from "./app";
import { env } from "./env";

const app = createApp();

serve({ fetch: app.fetch, port: env.PORT }, () => {
  console.log(`API running on http://localhost:${env.PORT}`);
});

export default app;
