#!/usr/bin/env node
/**
 * Search projects stored in PocketBase.
 * Usage:
 *   node scripts/search.js --year 2026
 *   node scripts/search.js --winner
 *   node scripts/search.js --tag "AI"
 *   node scripts/search.js --hackathon "pihacks"
 */

import process from "process";
import { authSuperuser, listAllRecords } from "./pocketbase-store.js";

function normalizeList(value) {
	return Array.isArray(value) ? value : [];
}

async function search() {
	const args = process.argv.slice(2);
	const pb = await authSuperuser();
	let records = await listAllRecords(pb, "projects", { perPage: 200 });
	const hackathons = await listAllRecords(pb, "hackathons", { perPage: 200 });
	const hackathonById = new Map(hackathons.map((h) => [h.id, h]));

	let limit = 20;
	let offset = 0;
	let yearFilter = null;
	let hackathonFilter = null;
	let winnerOnly = false;
	let tagFilter = null;
	let nameFilter = null;

	for (let i = 0; i < args.length; i++) {
		const arg = args[i];

		if (arg === "--year" && args[i + 1]) {
			yearFilter = Number(args[++i]);
		} else if (arg === "--hackathon" && args[i + 1]) {
			hackathonFilter = String(args[++i]).toLowerCase();
		} else if (arg === "--winner") {
			winnerOnly = true;
		} else if (arg === "--tag" && args[i + 1]) {
			tagFilter = String(args[++i]).toLowerCase();
		} else if (arg === "--name" && args[i + 1]) {
			nameFilter = String(args[++i]).toLowerCase();
		} else if (arg === "--limit" && args[i + 1]) {
			limit = Number(args[++i]);
		} else if (arg === "--offset" && args[i + 1]) {
			offset = Number(args[++i]);
		}
	}

	records = records.filter((record) => {
		const hackathon = hackathonById.get(record.hackathon);
		if (yearFilter !== null && Number(hackathon?.year) !== yearFilter)
			return false;
		if (
			hackathonFilter &&
			!String(hackathon?.slug || "")
				.toLowerCase()
				.includes(hackathonFilter)
		)
			return false;
		if (winnerOnly && !record.winner) return false;
		if (
			nameFilter &&
			!String(record.name || "")
				.toLowerCase()
				.includes(nameFilter)
		)
			return false;
		if (tagFilter) {
			const projectTags = normalizeList(record.tags).map((tag) =>
				String(tag).toLowerCase(),
			);
			if (!projectTags.includes(tagFilter)) return false;
		}
		return true;
	});

	records.sort((a, b) => {
		const likesDelta =
			Number(b.like_count || 0) - Number(a.like_count || 0);
		if (likesDelta !== 0) return likesDelta;
		return Number(b.comment_count || 0) - Number(a.comment_count || 0);
	});

	const page = records.slice(offset, offset + limit);

	console.log(`\n📌 Found ${records.length} projects:\n`);

	page.forEach((row, i) => {
		const hackathon = hackathonById.get(row.hackathon);
		console.log(`${i + 1}. ${row.name}`);
		const hackathonInfo = `${hackathon?.slug || "N/A"} (${hackathon?.year || "N/A"}${hackathon?.date ? ", " + hackathon.date : ""})`;
		const hackathonTags = normalizeList(hackathon?.tags);
		if (hackathonTags.length > 0) {
			console.log(`   Hackathon: ${hackathonInfo}`);
			console.log(`   Tags: ${hackathonTags.join(", ")}`);
		} else {
			console.log(`   Hackathon: ${hackathonInfo}`);
		}
		console.log(
			`   Participants: ${hackathon?.participant_count || "N/A"}`,
		);
		console.log(`   ${row.tagline || "(no tagline)"}`);
		console.log(
			`   ❤️  ${row.like_count || 0} likes | 💬 ${row.comment_count || 0} comments`,
		);
		if (row.winner) {
			const winnerCategories = normalizeList(row.winner_categories);
			const winnerLabel =
				winnerCategories.length > 0
					? winnerCategories.join(", ")
					: row.winner_category;
			console.log(`   🏆 Winner${winnerLabel ? ": " + winnerLabel : ""}`);
		}
		const projectTags = normalizeList(row.tags);
		if (projectTags.length > 0) {
			console.log(`   Project tags: ${projectTags.join(", ")}`);
		}
		console.log();
	});

	console.log(`Showing ${Math.min(page.length, limit)} results`);
}

search().catch((err) => {
	console.error("Search error:", err.message);
	process.exit(1);
});
