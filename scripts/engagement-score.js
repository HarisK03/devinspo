#!/usr/bin/env node
/**
 * Calculate engagement metrics for projects stored in PocketBase.
 * Normalizes engagement by participant count to show quality of projects.
 */

import { authSuperuser, listAllRecords } from "./pocketbase-store.js";

async function getEngagementScores() {
	try {
		const pb = await authSuperuser();
		const projects = await listAllRecords(pb, "projects", { perPage: 200 });
		const hackathons = await listAllRecords(pb, "hackathons", {
			perPage: 200,
		});
		const hackathonById = new Map(hackathons.map((h) => [h.id, h]));

		const scored = projects
			.filter(
				(row) =>
					Number(
						hackathonById.get(row.hackathon)?.participant_count ||
							0,
					) > 0,
			)
			.map((row) => {
				const hackathon = hackathonById.get(row.hackathon);
				const participantCount = Number(
					hackathon?.participant_count || 0,
				);
				const likePerParticipantPct =
					participantCount > 0
						? Number(
								(
									(Number(row.like_count || 0) /
										participantCount) *
									100
								).toFixed(2),
							)
						: 0;
				const commentPerParticipantPct =
					participantCount > 0
						? Number(
								(
									(Number(row.comment_count || 0) /
										participantCount) *
									100
								).toFixed(2),
							)
						: 0;

				return {
					name: row.name,
					like_count: row.like_count,
					comment_count: row.comment_count,
					participant_count: participantCount,
					hackathon: hackathon?.slug || "N/A",
					year: hackathon?.year,
					like_per_participant_pct: likePerParticipantPct,
					comment_per_participant_pct: commentPerParticipantPct,
					engagement_score: Number(
						(
							likePerParticipantPct + commentPerParticipantPct
						).toFixed(2),
					),
					winner: row.winner,
				};
			})
			.sort((a, b) => b.engagement_score - a.engagement_score)
			.slice(0, 20);

		console.log("\n📊 Top 20 Projects by Engagement Score\n");
		console.log(
			"Rank".padEnd(5) +
				"Project".padEnd(40) +
				"Hackathon".padEnd(25) +
				"Score".padEnd(8) +
				"🏆",
		);
		console.log("=".repeat(85));

		scored.forEach((row, i) => {
			const name =
				row.name.substring(0, 37) + (row.name.length > 37 ? "..." : "");
			const hackathon =
				row.hackathon.substring(0, 22) +
				(row.hackathon.length > 22 ? "..." : "");
			const winner = row.winner ? "✓" : " ";
			console.log(
				`${(i + 1).toString().padEnd(5)} ${name.padEnd(40)} ${hackathon.padEnd(25)} ${row.engagement_score.toString().padEnd(8)} ${winner}`,
			);
		});

		console.log("\n📈 Engagement Score Breakdown:\n");
		console.log(
			"   Score = (likes/participants + comments/participants) * 100",
		);
		console.log(
			"   Higher score = more engaged audience for that project\n",
		);

		const participantRows = projects.filter(
			(row) =>
				Number(
					hackathonById.get(row.hackathon)?.participant_count || 0,
				) > 0,
		);
		const avgLikes =
			participantRows.length > 0
				? (participantRows.reduce((sum, row) => {
						const participantCount = Number(
							hackathonById.get(row.hackathon)
								?.participant_count || 0,
						);
						return participantCount > 0
							? sum +
									Number(row.like_count || 0) /
										participantCount
							: sum;
					}, 0) /
						participantRows.length) *
					100
				: 0;
		const avgComments =
			participantRows.length > 0
				? (participantRows.reduce((sum, row) => {
						const participantCount = Number(
							hackathonById.get(row.hackathon)
								?.participant_count || 0,
						);
						return participantCount > 0
							? sum +
									Number(row.comment_count || 0) /
										participantCount
							: sum;
					}, 0) /
						participantRows.length) *
					100
				: 0;

		console.log("📌 Average Engagement:");
		console.log(`   Likes per participant: ${avgLikes.toFixed(2)}%`);
		console.log(
			`   Comments per participant: ${avgComments.toFixed(2)}%\n`,
		);
	} catch (err) {
		console.error("Error:", err.message);
		process.exit(1);
	}
}

getEngagementScores();
