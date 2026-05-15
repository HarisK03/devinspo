#!/usr/bin/env node
import process from "process";
import { load as cheerioLoad } from "cheerio";
import {
	authSuperuser,
	listAllRecords,
	queuePocketBaseRequest,
} from "./pocketbase-store.js";

const REQUEST_MIN_INTERVAL_MS = Number(
	process.env.REQUEST_MIN_INTERVAL_MS || 250,
);
let lastRequestAt = 0;

async function limitedFetch(url, options) {
	const elapsed = Date.now() - lastRequestAt;
	if (elapsed < REQUEST_MIN_INTERVAL_MS) {
		await new Promise((resolve) =>
			setTimeout(resolve, REQUEST_MIN_INTERVAL_MS - elapsed),
		);
	}
	lastRequestAt = Date.now();
	return fetch(url, options);
}

function normalizeText(value) {
	if (!value) return null;
	const cleaned = String(value).replace(/\s+/g, " ").trim();
	return cleaned || null;
}

function cleanProjectTitle(value) {
	const cleaned = normalizeText(value);
	if (!cleaned) return null;
	const stripped = cleaned.replace(/\s*(?:[-|]\s*)?Devpost\s*$/i, "").trim();
	return stripped || null;
}

function toUrlOrNull(val) {
	if (!val) return null;
	const trimmed = String(val).trim();
	if (!trimmed) return null;
	const normalized = trimmed.startsWith("//")
		? `https:${trimmed}`
		: trimmed;
	try {
		new URL(normalized);
		return normalized;
	} catch (e) {
		return null;
	}
}

function resolveProjectUrl(hackathonSlug, href) {
	if (!href) return null;
	const base = hackathonSlug
		? `https://${hackathonSlug}.devpost.com`
		: "https://devpost.com";
	try {
		return new URL(href, base).toString();
	} catch (e) {
		return null;
	}
}

function isBlank(value) {
	return value === null || value === undefined || String(value).trim() === "";
}

function buildProjectUrl(project, hackathonSlugById) {
	const hackathonSlug = hackathonSlugById.get(project.hackathon);
	const fromRecord = resolveProjectUrl(hackathonSlug, project.url);
	if (fromRecord) return fromRecord;

	const slug = String(project.slug || "").trim();
	if (!slug) return null;

	if (hackathonSlug) {
		return toUrlOrNull(`https://${hackathonSlug}.devpost.com/software/${slug}`);
	}

	return toUrlOrNull(`https://devpost.com/software/${slug}`);
}

async function scrapeProjectDetails(projectUrl) {
	const details = { name: null, tagline: null, photo: null };
	if (!projectUrl) return details;

	try {
		const res = await limitedFetch(projectUrl, {
			headers: {
				"User-Agent": "devpost-scraper/0.1 (+https://github.com)",
			},
		});
		if (!res.ok) {
			return details;
		}
		const html = await res.text();
		const $ = cheerioLoad(html);

		const metaTitle =
			$("meta[property=\"og:title\"]").attr("content") ||
			$("meta[name=\"twitter:title\"]").attr("content") ||
			$("meta[name=\"title\"]").attr("content") ||
			null;
		details.name =
			cleanProjectTitle(metaTitle) ||
			cleanProjectTitle($("h1").first().text());

		const metaDescription =
			$("meta[property=\"og:description\"]").attr("content") ||
			$("meta[name=\"description\"]").attr("content") ||
			$("meta[name=\"twitter:description\"]").attr("content") ||
			null;
		details.tagline =
			normalizeText(metaDescription) ||
			normalizeText($(".app-description").first().text()) ||
			normalizeText($(".software-description").first().text());

		const metaImage =
			$("meta[property=\"og:image\"]").attr("content") ||
			$("meta[name=\"twitter:image\"]").attr("content") ||
			$("meta[name=\"image\"]").attr("content") ||
			null;
		const imageFromDom =
			$(".app-image img").first().attr("src") ||
			$(".software-entry img").first().attr("src") ||
			$("figure img").first().attr("src") ||
			null;
		details.photo = toUrlOrNull(metaImage) || toUrlOrNull(imageFromDom);
	} catch (e) {
		return details;
	}

	return details;
}

function parseArgs(args) {
	const options = { limit: null, dryRun: false, logEvery: 10, verbose: false };
	for (let i = 0; i < args.length; i++) {
		const arg = args[i];
		if (arg === "--limit" && args[i + 1]) {
			const value = Number(args[++i]);
			options.limit = Number.isFinite(value) ? value : null;
		} else if (arg === "--log-every" && args[i + 1]) {
			const value = Number(args[++i]);
			options.logEvery = Number.isFinite(value) && value > 0 ? value : 10;
		} else if (arg === "--dry-run") {
			options.dryRun = true;
		} else if (arg === "--verbose") {
			options.verbose = true;
		}
	}
	return options;
}

function hasMissingFields(record) {
	return (
		isBlank(record.name) ||
		isBlank(record.tagline) ||
		isBlank(record.photo)
	);
}

async function main() {
	const { limit, dryRun, logEvery, verbose } = parseArgs(
		process.argv.slice(2),
	);
	const pb = await authSuperuser();

	const hackathons = await listAllRecords(pb, "hackathons", {
		perPage: 200,
	});
	const hackathonSlugById = new Map(
		hackathons.map((h) => [h.id, h.slug]),
	);

	const missingFilter =
		'name = "" || name = null || ' +
		'tagline = "" || tagline = null || ' +
		'photo = "" || photo = null';

	let projects = [];
	try {
		projects = await listAllRecords(pb, "projects", {
			filter: missingFilter,
			perPage: 200,
		});
	} catch (err) {
		console.warn(
			"Filter query failed; falling back to client-side filtering:",
			err.message || err,
		);
		projects = await listAllRecords(pb, "projects", { perPage: 200 });
		projects = projects.filter(hasMissingFields);
	}

	if (limit && projects.length > limit) {
		projects = projects.slice(0, limit);
	}

	console.log(
		`Found ${projects.length} projects with missing name/tagline/photo.`,
	);
	if (projects.length === 0) return;
	console.log(
		`Logging progress every ${logEvery} project(s). Use --verbose for per-item logs.`,
	);

	let updated = 0;
	let skipped = 0;
	let unchanged = 0;
	let failed = 0;

	for (let i = 0; i < projects.length; i++) {
		const project = projects[i];
		const indexLabel = `[${i + 1}/${projects.length}]`;
		const label =
			project.project_key || project.slug || project.id || "unknown";
		const url = buildProjectUrl(project, hackathonSlugById);
		if (verbose || (i + 1) % logEvery === 0) {
			console.log(`${indexLabel} Fetching ${label}`);
		}
		if (!url) {
			if (verbose) {
				console.log(`${indexLabel} Skipping ${label} (no URL)`);
			}
			skipped += 1;
			continue;
		}
		if (verbose) {
			console.log(`${indexLabel} URL ${url}`);
		}

		const details = await scrapeProjectDetails(url);
		const update = {};

		if (isBlank(project.url)) {
			update.url = url;
		}
		if (isBlank(project.name) && details.name) {
			update.name = details.name;
		}
		if (isBlank(project.tagline) && details.tagline) {
			update.tagline = details.tagline;
		}
		if (isBlank(project.photo) && details.photo) {
			update.photo = details.photo;
		}

		if (Object.keys(update).length === 0) {
			if (verbose) {
				console.log(`${indexLabel} No new data found`);
			}
			unchanged += 1;
			continue;
		}

		update.scraped_at = new Date().toISOString();

		if (dryRun) {
			if (verbose) {
				console.log(
					`${indexLabel} Would update ${Object.keys(update).join(", ")}`,
				);
			}
			updated += 1;
			continue;
		}

		try {
			await queuePocketBaseRequest(() =>
				pb.collection("projects").update(project.id, update),
			);
			updated += 1;
			if (verbose) {
				console.log(
					`${indexLabel} Updated ${Object.keys(update).join(", ")}`,
				);
			}
		} catch (err) {
			failed += 1;
			console.error(
				`Failed to update ${project.id}:`,
				err.message || err,
			);
		}
	}

	console.log(
		`Done. Updated ${updated}, unchanged ${unchanged}, skipped ${skipped}, failed ${failed}.`,
	);
	if (dryRun) {
		console.log("Dry run enabled; no records were updated.");
	}
}

main().catch((err) => {
	console.error(err);
	process.exit(1);
});
