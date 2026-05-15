#!/usr/bin/env node
import { authSuperuser, listAllRecords } from "./pocketbase-store.js";

function list(value) {
	return Array.isArray(value) ? value : [];
}

try {
	const pb = await authSuperuser();
	const hackathons = await listAllRecords(pb, "hackathons", { perPage: 200 });
	const projects = await listAllRecords(pb, "projects", { perPage: 200 });
	const hackathonById = new Map(hackathons.map((h) => [h.id, h]));

	console.log(`\n📊 Hackathons: ${hackathons.length}`);
	console.log("Sample hackathons:");
	hackathons.slice(0, 3).forEach((row) => {
		console.log(`  • ${row.slug}`);
		console.log(
			`    Year: ${row.year}, Date: ${row.date}, Participants: ${row.participant_count}`,
		);
		console.log(`    Tags: ${JSON.stringify(row.tags || [])}`);
	});

	console.log(`\n📦 Projects: ${projects.length}`);
	console.log("Sample projects:");
	projects.slice(0, 5).forEach((row) => {
		const hackathon = hackathonById.get(row.hackathon);
		console.log(`  • ${row.name}`);
		console.log(`    Hackathon: ${hackathon?.slug || "N/A"}`);
		if (list(row.tags).length > 0) {
			console.log(`    Built with: ${list(row.tags).join(", ")}`);
		}
		if (row.winner) {
			const winnerLabel =
				list(row.winner_categories).length > 0
					? list(row.winner_categories).join(", ")
					: row.winner_category;
			console.log(
				`    🏆 Winner${winnerLabel ? ": " + winnerLabel : ""}`,
			);
		}
	});

	const winnersCount = projects.filter((row) => row.winner).length;
	console.log(`\n🏆 Winners: ${winnersCount}/${projects.length}`);

	const tagsCount = projects.filter(
		(row) => list(row.tags).length > 0,
	).length;
	console.log(`🏷️  Projects with tech tags: ${tagsCount}/${projects.length}`);

	const tagCounts = new Map();
	for (const project of projects) {
		for (const tag of list(project.tags)) {
			const key = String(tag);
			tagCounts.set(key, (tagCounts.get(key) || 0) + 1);
		}
	}

	const topTags = [...tagCounts.entries()]
		.sort((a, b) => b[1] - a[1])
		.slice(0, 10);

	if (topTags.length > 0) {
		console.log(`\nTop 10 technologies used:`);
		topTags.forEach((row, i) => {
			console.log(`  ${i + 1}. ${row[0]} (${row[1]} projects)`);
		});
	}
} catch (err) {
	console.error("Error:", err.message);
	process.exit(1);
}
