import { createApp } from "./app.js";
import { env } from "./config/env.js";
import { connectToDatabase, ensureDatabaseIndexes } from "./config/database.js";

await connectToDatabase();
await ensureDatabaseIndexes();
const app = createApp();
app.listen(env.PORT, () => {
  console.log(`Blood Donation API listening on http://localhost:${env.PORT}`);
});
