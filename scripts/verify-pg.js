import pg from "pg";

const { Pool } = pg;

const pool = new Pool({
	host: process.env.PGHOST || "localhost",
	port: Number(process.env.PGPORT || 5432),
	user: process.env.PGUSER || "postgres",
	password: process.env.PGPASSWORD || "postgres",
	database: process.env.PGDATABASE || "devpost",
});

const countRes = await pool.query(
	"SELECT COUNT(*)::int AS count FROM projects",
);
const sampleRes = await pool.query(
	"SELECT hackathon, slug, winner FROM projects LIMIT 1",
);

console.log("rows", countRes.rows[0].count);
console.log("sample", JSON.stringify(sampleRes.rows[0] || null));

await pool.end();
