// Loads .env.local into the vitest process so TEST_DATABASE_URL reaches the database suite.
import { config } from "dotenv";

config({ path: ".env.local", quiet: true });
