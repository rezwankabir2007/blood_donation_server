import app from "./app.js";
import { env } from "./config/env.js";
import { initializeDatabase } from "./config/database.js";

await initializeDatabase();
app.listen(env.PORT, () => {
  console.log(`Blood Donation API listening on port ${env.PORT}`);
});
