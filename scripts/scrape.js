import crypto from "node:crypto";
import fs from "fs";
import path from "path";
import { load as cheerioLoad } from "cheerio";
import {
	authSuperuser,
	createRecordsBatch,
	countRecords,
	dropCollectionFields,
	ensureCollection,
	listAllRecords,
	queuePocketBaseRequest,
	truncateCollection,
	upsertRecord,
} from "./pocketbase-store.js";

const OUTDIR = path.join(process.cwd(), "data");
if (!fs.existsSync(OUTDIR)) fs.mkdirSync(OUTDIR, { recursive: true });

const REQUEST_MIN_INTERVAL_MS = Number(
	process.env.REQUEST_MIN_INTERVAL_MS || 250,
);
let lastRequestAt = 0;
let pb = null;
let hackathonSlugCache = null;
let hackathonSlugCachePromise = null;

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

function getHackathonsCollectionSchema() {
	return {
		name: "hackathons",
		fields: [
			{
				name: "slug",
				type: "text",
				required: true,
				unique: true,
				options: {},
			},
			{
				name: "name",
				type: "text",
				required: false,
				unique: false,
				options: {},
			},
			{
				name: "url",
				type: "url",
				required: false,
				unique: false,
				options: {},
			},
			{
				name: "date",
				type: "text",
				required: false,
				unique: false,
				options: {},
			},
			{
				name: "year",
				type: "number",
				required: false,
				unique: false,
				options: {},
			},
			{
				name: "participant_count",
				type: "number",
				required: false,
				unique: false,
				options: {},
			},
			{
				name: "tags",
				type: "json",
				required: false,
				unique: false,
				options: {},
			},
			{
				name: "scraped_at",
				type: "date",
				required: false,
				unique: false,
				options: {},
			},
		],
	};
}

function getProjectsCollectionSchema(hackathonsCollectionId) {
	return {
		name: "projects",
		fields: [
			{
				name: "project_key",
				type: "text",
				required: true,
				unique: true,
				options: {},
			},
			{
				name: "hackathon",
				type: "relation",
				required: true,
				unique: false,
				// PocketBase v0.23+ requires collectionId at the top level
				collectionId: hackathonsCollectionId,
				options: {
					collectionId: hackathonsCollectionId,
					cascadeDelete: false,
					minSelect: 1,
					maxSelect: 1,
				},
			},
			{
				name: "slug",
				type: "text",
				required: true,
				unique: false,
				options: {},
			},
			{
				name: "name",
				type: "text",
				required: false,
				unique: false,
				options: {},
			},
			{
				name: "tagline",
				type: "text",
				required: false,
				unique: false,
				options: {},
			},
			{
				name: "photo",
				type: "url",
				required: false,
				unique: false,
				options: {},
			},
			{
				name: "url",
				type: "url",
				required: false,
				unique: false,
				options: {},
			},
			{
				name: "like_count",
				type: "number",
				required: false,
				unique: false,
				options: {},
			},
			{
				name: "comment_count",
				type: "number",
				required: false,
				unique: false,
				options: {},
			},
			{
				name: "winner",
				type: "bool",
				required: false,
				unique: false,
				options: {},
			},
			{
				name: "winner_category",
				type: "text",
				required: false,
				unique: false,
				options: {},
			},
			{
				name: "winner_categories",
				type: "json",
				required: false,
				unique: false,
				options: {},
			},
			{
				name: "tags",
				type: "json",
				required: false,
				unique: false,
				options: {},
			},
			{
				name: "members_json",
				type: "json",
				required: false,
				unique: false,
				options: {},
			},
			{
				name: "scraped_at",
				type: "date",
				required: false,
				unique: false,
				options: {},
			},
		],
	};
}

async function initDb() {
	pb = await authSuperuser();

	let hackathonsCollection;
	try {
		hackathonsCollection = await ensureCollection(pb, {
			...getHackathonsCollectionSchema(),
			type: "base",
			listRule: null,
			viewRule: null,
			createRule: null,
			updateRule: null,
			deleteRule: null,
			indexes: [],
		});
	} catch (err) {
		console.error("Error creating/updating `hackathons` collection:");
		try {
			console.error(JSON.stringify(err.response?.data || err, null, 2));
		} catch (e) {
			console.error(err);
		}
		throw err;
	}

	// fetch authoritative collection from server in case the returned object is stale
	try {
		const authoritative = await queuePocketBaseRequest(() =>
			pb.collections.getOne(
				hackathonsCollection.id || hackathonsCollection.name,
			),
		);
		const targetHackathonId = authoritative?.id || hackathonsCollection.id;

		console.error(
			"Hackathons collection authoritative ID:",
			targetHackathonId,
		);

		// small delay to ensure server has fully registered the collection
		await new Promise((r) => setTimeout(r, 150));

		await ensureCollection(pb, {
			...getProjectsCollectionSchema(targetHackathonId),
			type: "base",
			listRule: null,
			viewRule: null,
			createRule: null,
			updateRule: null,
			deleteRule: null,
			indexes: [],
		});
	} catch (err) {
		console.error("Error creating/updating `projects` collection:");
		try {
			console.error(JSON.stringify(err.response?.data || err, null, 2));
		} catch (e) {
			console.error(err);
		}
		throw err;
	}

	await dropCollectionFields(pb, "projects", [
		"hackathon_slug",
		"hackathon_name",
		"hackathon_year",
		"hackathon_date",
		"hackathon_participant_count",
		"hackathon_tags",
	]);
}

function slugFromHref(href) {
	if (!href) return null;
	try {
		const u = new URL(href, "https://devpost.com");
		if (u.hostname.endsWith(".devpost.com")) {
			return u.hostname.replace(/\.devpost\.com$/, "");
		}
		return u.pathname.split("/").filter(Boolean).pop();
	} catch (e) {
		const match = String(href).match(
			/^https?:\/\/([a-z0-9-]+)\.devpost\.com/i,
		);
		if (match) return match[1].toLowerCase();
		return href.split("/").filter(Boolean).pop();
	}
}

function hackathonSlugFromUrl(url) {
	if (!url) return null;
	try {
		const u = new URL(url);
		if (u.hostname.endsWith(".devpost.com")) {
			return u.hostname.replace(/\.devpost\.com$/, "");
		}
	} catch (e) {
		// ignore and try regex below
	}
	const match = String(url).match(/^https?:\/\/([a-z0-9-]+)\.devpost\.com/i);
	return match ? match[1].toLowerCase() : null;
}

function resolveProjectUrl(hackathonSlug, href) {
	if (!href) return null;
	const base = hackathonSlug
		? `https://${hackathonSlug}.devpost.com`
		: "https://devpost.com";
	try {
		return new URL(href, base).toString();
	} catch (e) {
		return href;
	}
}

async function fetchPage(url) {
	const res = await limitedFetch(url, {
		headers: {
			"User-Agent": "devpost-scraper/0.1 (+https://github.com)",
		},
	});
	if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
	return res.text();
}

async function loadHackathonSlugCache() {
	if (hackathonSlugCache) return hackathonSlugCache;
	if (hackathonSlugCachePromise) return hackathonSlugCachePromise;

	hackathonSlugCachePromise = (async () => {
		try {
			const records = await listAllRecords(pb, "hackathons", {
				perPage: 200,
			});
			const slugSet = new Set();
			for (const record of records) {
				if (!record?.slug) continue;
				slugSet.add(String(record.slug).toLowerCase());
			}
			hackathonSlugCache = slugSet;
			hackathonSlugCachePromise = null;
			return hackathonSlugCache;
		} catch (err) {
			hackathonSlugCachePromise = null;
			throw err;
		}
	})();

	return hackathonSlugCachePromise;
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

async function scrapeProjectMetadata(projectUrl) {
	const metadata = {
		tags: [],
		winner_category: null,
		name: null,
		tagline: null,
		photo: null,
	};

	if (!projectUrl) return metadata;

	try {
		const html = await fetchPage(projectUrl);
		const $ = cheerioLoad(html);

		const metaTitle =
			$("meta[property=\"og:title\"]").attr("content") ||
			$("meta[name=\"twitter:title\"]").attr("content") ||
			$("meta[name=\"title\"]").attr("content") ||
			null;
		metadata.name =
			cleanProjectTitle(metaTitle) ||
			cleanProjectTitle($("h1").first().text());

		const metaDescription =
			$("meta[property=\"og:description\"]").attr("content") ||
			$("meta[name=\"description\"]").attr("content") ||
			$("meta[name=\"twitter:description\"]").attr("content") ||
			null;
		metadata.tagline =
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
		metadata.photo = toUrlOrNull(metaImage) || toUrlOrNull(imageFromDom);

		const builtWithHeading = $("h2")
			.filter((i, el) => $(el).text().trim() === "Built With")
			.first();
		if (builtWithHeading.length > 0) {
			const builtWithList = builtWithHeading.nextAll("ul").first();
			builtWithList.find("span.cp-tag").each((i, el) => {
				const tagText = $(el).text().trim();
				if (tagText && !metadata.tags.includes(tagText)) {
					metadata.tags.push(tagText);
				}
			});
		}

		const winnerCategories = [];
		$("span.winner.label.radius.small.all-caps").each((i, el) => {
			const awardText = $(el).parent().text().replace(/\s+/g, " ").trim();
			const cleanedText = awardText.replace(/^Winner\s*/i, "").trim();
			if (cleanedText) {
				winnerCategories.push(cleanedText);
			}
		});
		if (winnerCategories.length > 0) {
			const uniq = [...new Set(winnerCategories)];
			metadata.winner_categories = uniq;
			metadata.winner_category = uniq.join(", ");
		}
	} catch (e) {
		// Fall back to gallery data when the project page is unavailable.
	}

	return metadata;
}

function parseGalleryHtml(html, hackathon) {
	const $ = cheerioLoad(html);
	const items = [];
	$(".gallery-item").each((i, el) => {
		const root = $(el);
		const name =
			root.find("div:nth-child(1) > h5:nth-child(1)").text().trim() ||
			null;
		const tagline =
			root.find("div:nth-child(1) > p.tagline").text().trim() || null;
		const photo =
			root
				.find(".software-entry > figure:nth-child(1) > img")
				.attr("src") || null;
		const linkHref = root.find("a:nth-child(1)").attr("href") || null;
		const slug = slugFromHref(linkHref);
		const link = resolveProjectUrl(hackathon, linkHref);
		const likeText = root.find(".counts .like-count").text().trim() || "0";
		const commentText =
			root.find(".counts .comment-count").text().trim() || "0";
		const like_count = parseInt(likeText.replace(/,/g, "")) || 0;
		const comment_count = parseInt(commentText.replace(/,/g, "")) || 0;

		let winner = false;
		const winner_categories = [];

		root.find("aside").each((j, badge) => {
			const badgeText = $(badge).text().trim();
			if (badgeText && badgeText.length > 0 && badgeText.length < 100) {
				winner = true;
				winner_categories.push(badgeText);
			}
		});

		root.find(
			'[class*="winner"], [class*="award"], [class*="badge"], .trophy-badge',
		).each((j, b) => {
			const text = $(b).text().trim();
			if (
				text &&
				text.length > 0 &&
				text.length < 100 &&
				!winner_categories.includes(text)
			) {
				winner = true;
				winner_categories.push(text);
			}
		});

		const winner_category =
			winner_categories.length > 0 ? winner_categories.join("; ") : null;
		const tags = [];

		const members = [];
		root.find(".gallery-entry .members .user-profile-link").each((j, m) => {
			const mm = $(m);
			const avatar = mm.find("img").attr("src") || null;
			const username = mm.find("img").attr("alt") || null;
			members.push({ username, avatar });
		});

		items.push({
			name,
			tagline,
			photo,
			url: link,
			slug,
			like_count,
			comment_count,
			winner,
			winner_category,
			tags,
			members,
			hackathon,
		});
	});
	return items;
}

async function scrapeHackathonMetadata(slug, apiData = {}) {
	try {
		let year = null;
		let date = null;
		let participant_count = null;
		let tags = [];

		if (apiData.participants_count) {
			participant_count = apiData.participants_count;
		}

		const url = `https://${slug}.devpost.com`;
		try {
			const html = await fetchPage(url);
			const $ = cheerioLoad(html);

			const metaDescr =
				$('meta[property="og:description"]').attr("content") || "";
			const pageText = $("body").text() || "";

			const yearMatch = (metaDescr + " " + pageText).match(/(20\d{2})/);
			if (yearMatch) {
				year = parseInt(yearMatch[1]);
			}

			let dateMatch = (metaDescr + " " + pageText).match(
				/(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]* \d{1,2}\s*[–-]\s*\d{1,2}?,? (20\d{2})/i,
			);
			if (!dateMatch) {
				dateMatch = (metaDescr + " " + pageText).match(
					/(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]* \d{1,2},? (20\d{2})/i,
				);
			}
			if (dateMatch) {
				date = dateMatch[0];
			}

			const participantMatch = pageText.match(
				/(\d{1,5})\s+(hackers?|participants?|developers?|people)/i,
			);
			if (participantMatch && !participant_count) {
				participant_count = parseInt(participantMatch[1]);
			}

			$(".label.theme-label").each((i, el) => {
				const tagText = $(el).text().trim();
				if (tagText && tagText.length > 0 && tagText.length < 100) {
					tags.push(tagText);
				}
			});
		} catch (e) {
			// continue with API data
		}

		return { year, date, participant_count, tags };
	} catch (e) {
		return { year: null, date: null, participant_count: null, tags: [] };
	}
}

async function scrapeHackathon(hackathon) {
	console.log("Scraping", hackathon);
	const base = `https://${hackathon}.devpost.com/project-gallery?page=`;
	const all = [];
	let page = 1;
	const maxPages = Number(process.env.MAX_PROJECT_PAGES || 0) || Infinity;
	while (true) {
		if (page > maxPages) break;
		const url = base + page;
		let html;
		try {
			html = await fetchPage(url);
		} catch (e) {
			console.error("Failed fetch", url, e.message);
			break;
		}
		const items = parseGalleryHtml(html, hackathon);
		if (!items || items.length === 0) break;
		all.push(...items);
		page++;
	}
	return all;
}

async function isHackathonScraped(hackathonSlug) {
	try {
		const slug = String(hackathonSlug || "").toLowerCase().trim();
		if (!slug) return false;
		const slugSet = await loadHackathonSlugCache();
		return slugSet.has(slug);
	} catch (e) {
		return false;
	}
}

async function processHackathonBatches() {
	console.log("Discovering and processing ended hackathons in batches...");
	const processed = new Set();
	let totalSaved = 0;
	const batchMaxOps = getPocketBaseBatchMaxOps();
	const projectBatcher = createProjectBatcher(batchMaxOps);

	for (let pageNumber = 1; ; pageNumber++) {
		const url = `https://devpost.com/api/hackathons?page=${pageNumber}&status[]=ended`;
		let json;
		try {
			const res = await limitedFetch(url, {
				headers: {
					"User-Agent": "devpost-scraper/0.1 (+https://github.com)",
					Accept: "application/json",
				},
			});
			if (!res.ok) {
				console.log(`Page ${pageNumber}: HTTP ${res.status}, stopping`);
				break;
			}
			json = await res.json();
		} catch (error) {
			console.error(
				`Error fetching hackathon page ${pageNumber}:`,
				error.message,
			);
			break;
		}

		const items = Array.isArray(json)
			? json
			: json.hackathons || json.results || [];
		if (items.length === 0) {
			console.log(`Page ${pageNumber}: no hackathons found, stopping`);
			break;
		}

		const pageHackathons = [];
		for (const item of items) {
			const slug = hackathonSlugFromUrl(item.url);
			if (slug && !processed.has(slug)) {
				pageHackathons.push({
					slug,
					name: item.name || slug,
					url: item.url,
					apiData: item,
				});
				processed.add(slug);
			}
		}

		console.log(
			`\nPage ${pageNumber}: ${items.length} hackathons, ${pageHackathons.length} new`,
		);

		for (const hackathonData of pageHackathons) {
			const alreadyScraped = await isHackathonScraped(hackathonData.slug);
			if (alreadyScraped) {
				console.log(
					`  ⊘ ${hackathonData.slug} (already in DB, skipping)`,
				);
				continue;
			}

			try {
				console.log(`  Scraping ${hackathonData.slug}...`);

				const metadata = await scrapeHackathonMetadata(
					hackathonData.slug,
					hackathonData.apiData || {},
				);
				const projects = await scrapeHackathon(hackathonData.slug);

				if (projects.length > 0 || metadata.date || metadata.year) {
					const hackathonRecord = await withRetries(() =>
						upsertHackathon({
							slug: hackathonData.slug,
							name: hackathonData.name,
							url: hackathonData.url,
							date: metadata.date,
							year: metadata.year,
							participant_count: metadata.participant_count,
							tags: metadata.tags || [],
						}),
					);

					if (projects.length > 0) {
						const { ok: inserted } = await insertProjects(
							projects,
							{
								id: hackathonRecord.id,
							},
							{ batcher: projectBatcher },
						);
						totalSaved += inserted;
						if (inserted > 0) {
							console.log(
								`    → Queued ${projects.length} projects; inserted ${inserted} (total: ${totalSaved})`,
							);
						} else {
							console.log(
								`    → Queued ${projects.length} projects (batch size ${batchMaxOps})`,
							);
						}
					} else {
						console.log("    → No projects found");
					}
				}
			} catch (e) {
				console.error(`    ✗ Error: ${formatPocketBaseError(e)}`);
			}
		}

		const maxPages =
			Number(process.env.MAX_HACKATHON_PAGES || 0) || Infinity;
		if (pageNumber >= maxPages) break;
	}

	const finalFlush = await projectBatcher.flushAll();
	totalSaved += finalFlush.ok;
	if (finalFlush.ok > 0 || finalFlush.failed > 0) {
		console.log(
			`Final batch flush: ${finalFlush.ok} ok, ${finalFlush.failed} failed`,
		);
	}

	return totalSaved;
}

async function upsertHackathon(hackathonData) {
	const { slug, name, url, date, year, tags, participant_count } =
		hackathonData;
	const record = await upsertRecord(pb, "hackathons", "slug", slug, {
		slug,
		name: name || slug,
		url: url || null,
		date: date || null,
		year: year || null,
		participant_count: participant_count || null,
		tags: tags || [],
		scraped_at: new Date().toISOString(),
	});

	if (hackathonSlugCache && slug) {
		hackathonSlugCache.add(String(slug).toLowerCase());
	}

	return record;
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

/** PocketBase accepts an optional 15-char id on create; deterministic ids avoid "id cannot be blank" failures. */
function pocketRecordId(seed) {
	const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
	const digest = crypto.createHash("sha256").update(seed).digest();
	let out = "";
	for (let i = 0; i < 15; i++) {
		out += alphabet[digest[i] % alphabet.length];
	}
	return out;
}

function sleep(ms) {
	if (ms > 0) return new Promise((r) => setTimeout(r, ms));
	return Promise.resolve();
}

/** Full API context for generic "Something went wrong." and other PocketBase errors. */
function formatPocketBaseError(err) {
	if (!err) return String(err);
	const status = err.status ?? err.originalError?.status;
	const url = err.url ?? "";
	const body = err.response ?? err.data;
	const bits = [];
	if (status) bits.push(`HTTP ${status}`);
	if (url) bits.push(url);
	if (typeof err.message === "string" && err.message) bits.push(err.message);
	if (body && typeof body === "object" && Object.keys(body).length > 0) {
		try {
			bits.push(JSON.stringify(body));
		} catch (_) {
			bits.push(String(body));
		}
	}
	return bits.join(" | ") || err.message || String(err);
}

function isRetryablePocketBaseError(err) {
	const status = err?.status ?? err?.originalError?.status ?? 0;
	if (status === 429 || status === 502 || status === 503 || status === 500)
		return true;
	const msg = String(
		err?.response?.message || err?.message || "",
	).toLowerCase();
	if (msg.includes("too many requests")) return true;
	if (msg.includes("something went wrong")) return true;
	if (msg.includes("timeout")) return true;
	if (msg.includes("econnreset")) return true;
	if (msg.includes("etimedout")) return true;
	if (msg.includes("bad gateway")) return true;
	if (msg.includes("service unavailable")) return true;
	return false;
}

/** Parses "retry after 1502 seconds" / "retry after 90s" from PocketBase / proxy errors. */
function parseRetryAfterSeconds(err) {
	const text = [
		err?.message,
		err?.response?.message,
		typeof err?.response === "object" ? JSON.stringify(err.response) : "",
	]
		.filter(Boolean)
		.join(" ");
	let m = text.match(/retry\s+after\s+(\d+)\s*(?:s(?:ec(?:onds?)?)?)?/i);
	if (m) return parseInt(m[1], 10);
	m = text.match(/retry\s+after\s*=\s*(\d+)/i);
	return m ? parseInt(m[1], 10) : null;
}

async function withRetries(operation, options = {}) {
	const retries = Number(process.env.POCKETBASE_WRITE_RETRIES || 5) || 5;
	const baseDelayMs =
		Number(process.env.POCKETBASE_RETRY_BASE_MS || 500) || 500;
	const max429WaitSec =
		Number(process.env.POCKETBASE_429_MAX_WAIT_SEC ?? 900) || 900;
	let lastErr;
	for (let attempt = 0; attempt < retries; attempt++) {
		try {
			if (attempt > 0) {
				const backoff = baseDelayMs * 2 ** (attempt - 1);
				const jitter = Math.floor(Math.random() * 250);
				await sleep(backoff + jitter);
			}
			return await operation();
		} catch (err) {
			lastErr = err;
			const status = err?.status ?? err?.originalError?.status ?? 0;
			if (status === 429 && attempt < retries - 1) {
				const sec = parseRetryAfterSeconds(err);
				const waitMs =
					sec != null
						? Math.min(sec * 1000, max429WaitSec * 1000)
						: baseDelayMs * 2 ** attempt + 500;
				console.error(
					`    Rate limited (429); waiting ${Math.ceil(waitMs / 1000)}s before retry (${attempt + 1}/${retries})...`,
				);
				await sleep(waitMs);
				continue;
			}
			if (!isRetryablePocketBaseError(err) || attempt === retries - 1) {
				throw err;
			}
		}
	}
	throw lastErr;
}

function getPocketBaseBatchMaxOps() {
	return Number(process.env.POCKETBASE_BATCH_MAX_OPS || 250) || 250;
}

function createProjectBatcher(batchMaxOps) {
	const queue = [];

	async function flushNext() {
		if (queue.length === 0) return { ok: 0, failed: 0 };
		const chunk = queue.splice(0, batchMaxOps);
		return insertProjectRecordsBatched(chunk);
	}

	async function add(records) {
		queue.push(...records);
		let addedOk = 0;
		let addedFailed = 0;
		while (queue.length >= batchMaxOps) {
			const r = await flushNext();
			addedOk += r.ok;
			addedFailed += r.failed;
		}
		return { ok: addedOk, failed: addedFailed };
	}

	async function flushAll() {
		let flushedOk = 0;
		let flushedFailed = 0;
		while (queue.length > 0) {
			const r = await flushNext();
			flushedOk += r.ok;
			flushedFailed += r.failed;
		}
		return { ok: flushedOk, failed: flushedFailed };
	}

	return { add, flushAll };
}

/**
 * One PocketBase batch HTTP request for many creates (see /api/batch).
 * On failure (transactional rollback), bisect to isolate bad rows or shrink payload.
 */
async function insertProjectRecordsBatched(records) {
	if (records.length === 0) return { ok: 0, failed: 0 };

	if (records.length === 1) {
		const rec = records[0];
		try {
			await withRetries(() =>
				queuePocketBaseRequest(() =>
					pb.collection("projects").create(rec),
				),
			);
			return { ok: 1, failed: 0 };
		} catch (err) {
			console.error(
				`  ✗ Failed to insert project "${rec.project_key}":`,
				formatPocketBaseError(err),
			);
			return { ok: 0, failed: 1 };
		}
	}

	try {
		await withRetries(() => createRecordsBatch(pb, "projects", records));
		return { ok: records.length, failed: 0 };
	} catch (_err) {
		const mid = Math.floor(records.length / 2);
		const a = await insertProjectRecordsBatched(records.slice(0, mid));
		const b = await insertProjectRecordsBatched(records.slice(mid));
		return { ok: a.ok + b.ok, failed: a.failed + b.failed };
	}
}

async function buildProjectRecords(projects, hackathonId) {
	const records = [];
	for (const project of projects) {
		const projectMetadata = await scrapeProjectMetadata(project.url);
		const tags =
			projectMetadata.tags && projectMetadata.tags.length > 0
				? projectMetadata.tags
				: project.tags || [];
		const winnerCategories =
			projectMetadata.winner_categories ||
			project.winner_categories ||
			[];
		const winnerCategory =
			projectMetadata.winner_category ||
			project.winner_category ||
			(winnerCategories.length > 0 ? winnerCategories.join(", ") : null);

		const projectKey = `${project.hackathon}::${project.slug}`;
		const name = project.name || projectMetadata.name || null;
		const tagline = project.tagline || projectMetadata.tagline || null;
		const photo =
			toUrlOrNull(project.photo) || toUrlOrNull(projectMetadata.photo);
		records.push({
			id: pocketRecordId(projectKey),
			project_key: projectKey,
			hackathon: hackathonId,
			slug: project.slug,
			name,
			tagline,
			photo,
			url: toUrlOrNull(project.url),
			like_count: project.like_count || 0,
			comment_count: project.comment_count || 0,
			winner: Boolean(
				project.winner || winnerCategories.length > 0 || winnerCategory,
			),
			winner_category: winnerCategory || null,
			winner_categories: winnerCategories || [],
			tags,
			members_json: project.members || [],
			scraped_at: new Date().toISOString(),
		});
	}

	return records;
}

async function insertProjects(projects, hackathonData = {}, options = {}) {
	if (projects.length === 0) return { ok: 0, failed: 0 };
	const hackathonId = hackathonData.id && String(hackathonData.id).trim();
	if (!hackathonId) {
		throw new Error(
			"Missing hackathon relation id for project batch insert",
		);
	}

	const records = await buildProjectRecords(projects, hackathonId);
	if (options.batcher) {
		return options.batcher.add(records);
	}

	const batchMaxOps =
		Number(options.batchMaxOps || getPocketBaseBatchMaxOps()) ||
		getPocketBaseBatchMaxOps();

	let ok = 0;
	let failed = 0;
	for (let i = 0; i < records.length; i += batchMaxOps) {
		const chunk = records.slice(i, i + batchMaxOps);
		const r = await insertProjectRecordsBatched(chunk);
		ok += r.ok;
		failed += r.failed;
	}

	if (failed > 0) {
		console.error(
			`    ⚠ Insert summary: ${ok} ok, ${failed} failed (of ${records.length})`,
		);
	}

	return { ok, failed };
}

async function main() {
	await initDb();

	const args = process.argv.slice(2);

	const shouldClear = process.env.CLEAR_DB === "1";
	let tableEmpty = false;
	try {
		tableEmpty = (await countRecords(pb, "projects")) === 0;
	} catch (e) {
		tableEmpty = true;
	}

	if (shouldClear || tableEmpty) {
		console.log("Clearing projects collection...");
		await truncateCollection(pb, "projects");
	} else {
		console.log(
			"Resuming scrape (collection has existing data, will skip already-scraped hackathons)...",
		);
	}

	if (args.length > 0) {
		console.log(`Scraping ${args.length} specified hackathon(s)...`);
		const batchMaxOps = getPocketBaseBatchMaxOps();
		const projectBatcher = createProjectBatcher(batchMaxOps);
		let totalSaved = 0;

		for (const slug of args) {
			try {
				console.log(`Scraping ${slug}...`);
				const metadata = await scrapeHackathonMetadata(slug, {});
				const hackathonRecord = await withRetries(() =>
					upsertHackathon({
						slug,
						name: slug,
						url: `https://${slug}.devpost.com`,
						date: metadata.date,
						year: metadata.year,
						participant_count: metadata.participant_count,
						tags: metadata.tags || [],
					}),
				);

				const projects = await scrapeHackathon(slug);
				if (projects.length > 0) {
					const { ok: inserted } = await insertProjects(
						projects,
						{
							id: hackathonRecord.id,
						},
						{ batcher: projectBatcher },
					);
					totalSaved += inserted;
					if (inserted > 0) {
						console.log(
							`  → Queued ${projects.length} projects; inserted ${inserted} (total: ${totalSaved})`,
						);
					} else {
						console.log(
							`  → Queued ${projects.length} projects (batch size ${batchMaxOps})`,
						);
					}
				}
			} catch (e) {
				console.error(
					`Error scraping ${slug}:`,
					formatPocketBaseError(e),
				);
			}
		}

		const finalFlush = await projectBatcher.flushAll();
		totalSaved += finalFlush.ok;
		if (finalFlush.ok > 0 || finalFlush.failed > 0) {
			console.log(
				`  Final batch flush: ${finalFlush.ok} ok, ${finalFlush.failed} failed`,
			);
		}

		console.log(`\nFinished: Saved ${totalSaved} projects to PocketBase`);
	} else {
		const totalSaved = await processHackathonBatches();
		console.log(`\n✓ Finished: Saved ${totalSaved} projects to PocketBase`);
	}
}

main().catch((err) => {
	console.error(err);
	process.exit(1);
});
