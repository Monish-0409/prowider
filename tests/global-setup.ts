import { Client } from "pg";
import { migrate } from "../scripts/migrate";

/** Rebuilds the test database from the real migrations. Refuses to touch any other database. */
export default async function setup() {
  const url = process.env.TEST_DATABASE_URL ?? "postgresql://postgres:postgres@localhost:5432/prowider_test";
  if (!new URL(url).pathname.endsWith("_test")) throw new Error("The test database name must end in _test.");
  const client = new Client({ connectionString: url });
  await client.connect();
  await client.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public");
  await client.end();
  await migrate(url);
}
