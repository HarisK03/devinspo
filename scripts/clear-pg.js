#!/usr/bin/env node
import pg from "pg";

const { Pool } = pg;

const pool = new Pool({
	connectionString: process.env.DATABASE_URL,
	host: process.env.PGHOST || "localhost",
	port: process.env.PGPORT ? Number(process.env.PGPORT) : 5432,
	user: process.env.PGUSER || "postgres",
	password: process.env.PGPASSWORD || "",
	database: process.env.PGDATABASE || "devpost",
});

try {
	console.log("Connecting to Postgres...");
	await pool.connect();
	console.log("Truncating table `projects` (if exists)...");
	await pool.query("TRUNCATE TABLE projects RESTART IDENTITY;");
	console.log("Truncated table: projects");
} catch (err) {
	console.error("Failed to truncate projects table:", err.message || err);
	process.exitCode = 1;
} finally {
	await pool.end();
}
