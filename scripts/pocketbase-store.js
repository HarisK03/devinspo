import PocketBase from "pocketbase";

const DEFAULT_BASE_URL = "https://devinspo.pockethost.io";

const DEFAULT_POCKETBASE_MAX_REQUESTS_PER_HOUR = 1000;
let pocketBaseRequestQueue = Promise.resolve();
let lastPocketBaseRequestAt = 0;

function getBaseUrl() {
	const baseUrl = process.env.POCKETBASE_URL || DEFAULT_BASE_URL;
	return baseUrl.replace(/\/+$/, "");
}

function createClient() {
	const pb = new PocketBase(getBaseUrl());
	pb.autoCancellation(false);
	return pb;
}

function getPocketBaseMinIntervalMs() {
	const explicitMinMs = Number(process.env.POCKETBASE_MIN_INTERVAL_MS || 0);
	if (explicitMinMs > 0) return explicitMinMs;

	const maxPerHour = Number(
		process.env.POCKETBASE_MAX_REQUESTS_PER_HOUR ||
			DEFAULT_POCKETBASE_MAX_REQUESTS_PER_HOUR,
	);
	if (!Number.isFinite(maxPerHour) || maxPerHour <= 0) return 0;

	return Math.ceil((60 * 60 * 1000) / maxPerHour);
}

function sleep(ms) {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

async function queuePocketBaseRequest(operation) {
	const run = pocketBaseRequestQueue
		.catch(() => undefined)
		.then(async () => {
			const minIntervalMs = getPocketBaseMinIntervalMs();
			if (minIntervalMs > 0) {
				const elapsed = Date.now() - lastPocketBaseRequestAt;
				if (elapsed < minIntervalMs) {
					await sleep(minIntervalMs - elapsed);
				}
			}
			lastPocketBaseRequestAt = Date.now();
			return operation();
		});

	pocketBaseRequestQueue = run.catch(() => undefined);
	return run;
}

async function authSuperuser() {
	const email = process.env.POCKETBASE_ADMIN_EMAIL || "";
	const password = process.env.POCKETBASE_ADMIN_PASSWORD || "";

	if (!email || !password) {
		throw new Error(
			"Set POCKETBASE_ADMIN_EMAIL and POCKETBASE_ADMIN_PASSWORD to initialize PocketBase schema.",
		);
	}

	const pb = createClient();
	await queuePocketBaseRequest(() =>
		pb.collection("_superusers").authWithPassword(email, password),
	);
	return pb;
}

function fieldNames(fields = []) {
	return new Set(fields.map((field) => field.name));
}

function normalizeField(field = {}) {
	const normalized = {
		name: field.name,
		type: field.type,
		required: Boolean(field.required),
		options: field.options || {},
	};

	// PocketBase v0.23+ stores collectionId at the top level for relation fields,
	// not nested under options. Preserve it from whichever location it appears.
	if (field.type === "relation") {
		const collectionId = field.collectionId || field.options?.collectionId;
		if (collectionId) normalized.collectionId = collectionId;
	}

	if (field.id) normalized.id = field.id;
	if (field.system !== undefined) normalized.system = field.system;
	if (field.hidden !== undefined) normalized.hidden = field.hidden;
	if (field.presentable !== undefined)
		normalized.presentable = field.presentable;

	return normalized;
}

function normalizeFieldForCreate(field = {}) {
	const normalized = normalizeField(field);

	if (normalized.type === "relation") {
		const collectionId =
			normalized.collectionId || normalized.options?.collectionId;
		if (!collectionId) {
			throw new Error(
				`Relation field "${normalized.name}" has empty collectionId: ${JSON.stringify(field)}`,
			);
		}
		// ensure it is always at the top level
		normalized.collectionId = collectionId;
	}

	return normalized;
}

async function ensureCollection(pb, collection) {
	const { name, fields } = collection;
	const normalizedFields = (fields || []).map(normalizeField);

	try {
		const existing = await queuePocketBaseRequest(() =>
			pb.collections.getOne(name),
		);
		const existingNames = fieldNames(existing.fields || []);
		const missingFields = normalizedFields.filter(
			(field) => !existingNames.has(field.name),
		);

		// if missing fields include relation fields, it's safer to recreate the collection
		const hasMissingRelationFields = missingFields.some(
			(f) => f.type === "relation",
		);
		if (missingFields.length > 0 && hasMissingRelationFields) {
			try {
				console.error(
					`Collection "${name}" is missing relation field(s); deleting and recreating...`,
				);
				await queuePocketBaseRequest(() =>
					pb.collections.delete(existing.id || name),
				);
			} catch (deleteErr) {
				console.error(
					`Warning: failed to delete collection "${name}":`,
					deleteErr.message,
				);
			}
			// fall through to create path
			throw new Error("404");
		}

		// for non-relation missing fields, add them to existing collection
		if (missingFields.length > 0) {
			const allFields = (existing.fields || [])
				.map(normalizeField)
				.concat(missingFields);
			await queuePocketBaseRequest(() =>
				pb.collections.update(existing.id || name, {
					fields: allFields,
				}),
			);
		}

		return existing;
	} catch (error) {
		// handle both real 404s and synthetic 404s (when we delete a collection to recreate with relation fields)
		const isNotFound = error.status === 404 || error.message === "404";
		if (!isNotFound) {
			const details =
				error.response?.data || error.response || error.message;
			throw new Error(
				`Failed to load collection '${name}': ${JSON.stringify(details)}`,
			);
		}

		try {
			// local validation: relation fields must include a collectionId
			const invalidRelations = normalizedFields.filter(
				(f) =>
					f.type === "relation" &&
					!f.collectionId &&
					!f.options?.collectionId,
			);
			if (invalidRelations.length > 0) {
				const names = invalidRelations.map((f) => f.name).join(", ");
				throw new Error(
					`Relation fields missing collectionId: ${names}`,
				);
			}

			// separate relation fields from non-relation fields
			// PocketBase create may not support relation fields inline, so create without them first
			const nonRelationFields = normalizedFields.filter(
				(f) => f.type !== "relation",
			);
			const relationFields = normalizedFields
				.filter((f) => f.type === "relation")
				.map(normalizeFieldForCreate);

			try {
				console.error(
					"PocketBase collection create payload (non-relation fields):",
					JSON.stringify(
						{ name, fields: nonRelationFields },
						null,
						2,
					),
				);
			} catch (e) {
				/* ignore logging errors */
			}

			const created = await queuePocketBaseRequest(() =>
				pb.collections.create({
					type: "base",
					listRule: null,
					viewRule: null,
					createRule: null,
					updateRule: null,
					deleteRule: null,
					indexes: [],
					...collection,
					fields: nonRelationFields,
				}),
			);

			// now add relation fields via update if any exist
			if (relationFields.length > 0) {
				try {
					const relFieldsForLog = relationFields.map((f) => ({
						name: f.name,
						type: f.type,
						collectionId: f.collectionId || f.options?.collectionId,
					}));
					console.error(
						"PocketBase adding relation fields - details:",
						JSON.stringify(relFieldsForLog, null, 2),
					);
					console.error("Created collection ID:", created.id);
				} catch (e) {
					/* ignore logging errors */
				}

				// fetch the freshly created collection to get server-assigned field IDs,
				// normalize each field so collectionId is always top-level, then append
				// the new relation fields before sending the update
				try {
					const fetched = await queuePocketBaseRequest(() =>
						pb.collections.getOne(created.id || created.name),
					);
					const existingFieldsWithIds = (fetched.fields || []).map(
						normalizeField,
					);

					try {
						console.error(
							"PocketBase update - existing fields with IDs:",
							existingFieldsWithIds.length,
						);
						console.error(
							"PocketBase update - adding relation fields:",
							relationFields.length,
						);
					} catch (e) {
						/* ignore logging errors */
					}

					return await queuePocketBaseRequest(() =>
						pb.collections.update(created.id || created.name, {
							fields: [
								...existingFieldsWithIds,
								...relationFields,
							],
						}),
					);
				} catch (updateError) {
					const details =
						updateError.response?.data ||
						updateError.response ||
						updateError.message;
					console.error(
						"PocketBase update error details:",
						JSON.stringify(details, null, 2),
					);
					throw updateError;
				}
			}

			return created;
		} catch (createError) {
			const details =
				createError.response?.data ||
				createError.response ||
				createError.message;
			try {
				const fieldsErr =
					createError.response?.data?.data?.fields ||
					createError.response?.data?.fields;
				if (fieldsErr && typeof fieldsErr === "object") {
					const mapped = Object.keys(fieldsErr).map((k) => ({
						index: k,
						name: (normalizedFields[Number(k)] || {}).name,
						error: fieldsErr[k],
					}));
					console.error(
						"PocketBase create field errors mapped to names:",
						JSON.stringify(mapped, null, 2),
					);
				}
			} catch (e) {
				/* ignore logging errors */
			}
			throw new Error(
				`Failed to create collection '${name}': ${JSON.stringify(details)}`,
			);
		}
	}
}

function serializeFilterValue(value) {
	if (typeof value === "number" || typeof value === "boolean")
		return String(value);
	if (value === null || value === undefined) return "null";
	return JSON.stringify(value);
}

function buildFilter(field, value) {
	return `${field} = ${serializeFilterValue(value)}`;
}

async function findFirstRecord(pb, collection, field, value) {
	const filter = buildFilter(field, value);
	try {
		return await queuePocketBaseRequest(() =>
			pb.collection(collection).getFirstListItem(filter),
		);
	} catch (error) {
		if (error.status === 404) return null;
		throw error;
	}
}

async function dropCollectionFields(pb, collection, fieldsToDrop = []) {
	if (!Array.isArray(fieldsToDrop) || fieldsToDrop.length === 0) return null;

	const existing = await queuePocketBaseRequest(() =>
		pb.collections.getOne(collection),
	);
	const filteredFields = (existing.fields || []).filter(
		(field) => !fieldsToDrop.includes(field.name),
	);

	if (filteredFields.length === (existing.fields || []).length) {
		return existing;
	}

	return queuePocketBaseRequest(() =>
		pb.collections.update(existing.id || collection, {
			...existing,
			fields: filteredFields,
		}),
	);
}

async function upsertRecord(pb, collection, field, value, data) {
	const existing = await findFirstRecord(pb, collection, field, value);
	if (existing) {
		return queuePocketBaseRequest(() =>
			pb.collection(collection).update(existing.id, data),
		);
	}

	return queuePocketBaseRequest(() => pb.collection(collection).create(data));
}

async function listAllRecords(
	pb,
	collection,
	{ filter, sort, perPage = 200 } = {},
) {
	const items = [];
	let page = 1;

	while (true) {
		const result = await queuePocketBaseRequest(() =>
			pb.collection(collection).getList(page, perPage, {
				filter,
				sort,
				requestKey: null,
			}),
		);
		items.push(...(result.items || []));

		if (page >= (result.totalPages || 0)) {
			break;
		}

		page += 1;
	}

	return items;
}

async function countRecords(pb, collection, filter) {
	const result = await queuePocketBaseRequest(() =>
		pb.collection(collection).getList(1, 1, {
			filter,
			requestKey: null,
		}),
	);
	return result.totalItems || 0;
}

async function truncateCollection(pb, collection) {
	return queuePocketBaseRequest(() => pb.collections.truncate(collection));
}

async function createRecordsBatch(pb, collection, records) {
	if (!records || records.length === 0) return null;

	const batch = pb.createBatch();
	for (const record of records) {
		batch.collection(collection).create(record);
	}

	return queuePocketBaseRequest(() => batch.send());
}

export {
	authSuperuser,
	buildFilter,
	createRecordsBatch,
	countRecords,
	dropCollectionFields,
	ensureCollection,
	findFirstRecord,
	listAllRecords,
	queuePocketBaseRequest,
	truncateCollection,
	upsertRecord,
};
