# Devpost Project Scraper

Scrapes all projects from ended Devpost hackathons into PostgreSQL with rich metadata: hackathon date/year/participant count, project engagement metrics, and winner tracking.

## Features

- 🔄 **Incremental scraping**: Processes hackathons in batches and writes to DB immediately (low RAM usage)
- 🚫 **Duplicate detection**: Skips already-scraped hackathons on resume
- 📅 **Hackathon metadata**: Captures date ranges, year, participant count, and hackathon tags
- 🏷️ **Hackathon tags**: Extracts labels like Design, Beginner Friendly, and Low/No Code
- 🏆 **Winner tracking**: Tracks winner status for each project
- 📊 **Engagement scoring**: Normalizes likes/comments by participant count to find quality projects
- 🔎 **Advanced search**: Filter by hackathon, year, winner status, and tags
- 📊 **PostgreSQL**: Uses Postgres for scalability; auto-creates DB if missing

## Schema

### `hackathons` table

```
id                BIGSERIAL PRIMARY KEY
slug              TEXT NOT NULL UNIQUE
name              TEXT
url               TEXT
date              TEXT (human-readable format, e.g. "May 1, 2026")
year              INTEGER (e.g. 2026)
participant_count INTEGER (total participants in hackathon)
tags              JSONB (array of strings)
scraped_at        TIMESTAMPTZ
```

### `projects` table

```
id                BIGSERIAL PRIMARY KEY
hackathon_id      BIGINT (foreign key → hackathons.id)
hackathon         TEXT (slug for reference)
slug              TEXT NOT NULL
name              TEXT
tagline           TEXT
photo             TEXT (image URL)
url               TEXT (project URL)
like_count        INTEGER
comment_count     INTEGER
winner            BOOLEAN
winner_category   TEXT (typically "Winner", fetched from gallery)
tags              JSONB (array of strings, tech stack)
members_json      JSONB (array of {username, avatar})
scraped_at        TIMESTAMPTZ
```

## Setup

### Installation

```bash
npm install
```

### Configure PostgreSQL

Set environment variables (or use defaults):

```powershell
$env:PGHOST = 'localhost'
$env:PGPORT = '5432'
$env:PGUSER = 'postgres'
$env:PGPASSWORD = 'your_password'
$env:PGDATABASE = 'devpost'
```

Or provide a connection string:

```powershell
$env:DATABASE_URL = 'postgresql://user:password@localhost:5432/devpost'
```

### Configure PocketBase

Set the PocketBase admin credentials used by the scraper:

```powershell
$env:POCKETBASE_URL = 'https://devinspo.pockethost.io'
$env:POCKETBASE_ADMIN_EMAIL = 'you@example.com'
$env:POCKETBASE_ADMIN_PASSWORD = 'your_password'
```

Optional throttle controls:

```powershell
$env:POCKETBASE_MAX_REQUESTS_PER_HOUR = '900'
$env:POCKETBASE_MIN_INTERVAL_MS = '0'
```

## Usage

### Full Scrape (All Ended Hackathons)

First run (will clear existing data):

```bash
$env:CLEAR_DB = '1'
npm run scrape
```

Resume/continue (skips already-scraped hackathons):

```bash
npm run scrape
```

### Bounded Test Run

Test with 1 page of hackathons (≈9) and 1 page of projects per hackathon:

```powershell
$env:MAX_HACKATHON_PAGES='1'
$env:MAX_PROJECT_PAGES='1'
npm run scrape
```

### Verify Data

```bash
node scripts/verify-enriched.js
```

### Search Projects

**By winner:**

```bash
node scripts/search.js --winner --limit 10
```

**By hackathon:**

```bash
node scripts/search.js --hackathon "pihacks" --limit 5
```

**By year:**

```bash
node scripts/search.js --year 2026 --limit 5
```

**By project name:**

```bash
node scripts/search.js --name "AI" --limit 5
```

**Combined (e.g., winners from 2026):**

```bash
node scripts/search.js --year 2026 --winner --limit 10
```

### View Engagement Scores

Normalized by participant count to identify high-quality projects:

```bash
node scripts/engagement-score.js
```

Shows top projects ranked by engagement score = (likes + comments) / participants \* 100

## Scripts

- `npm run scrape` — Run full scraper (discover & scrape all hackathons)
- `node scripts/verify-enriched.js` — Show stats and sample data
- `node scripts/verify-pg.js` — Test Postgres connection
- `node scripts/search.js [options]` — Search projects by filters
- `node scripts/engagement-score.js` — Top projects by engagement (normalized)
- `node scripts/clear-pg.js` — Manually truncate projects table

## Search Output Example

```
1. Peersuade
   Hackathon: unihack2026 (2026)
   Participants: 887
   A real-time 1v1 debate game...
   ❤️  86 likes | 💬 2 comments
   🏆 Winner: Winner
```

## Engagement Score Example

```
Rank Project                      Hackathon              Score
1    Opportunity OS               bitbuilders-code-race  13.58
2    Peersuade                    unihack2026            9.92 ✓
3    Sentinel AI                  unihack2026            7.44 ✓

Score = (likes/participants + comments/participants) * 100
```

## Performance

- **Full scrape**: ~30-60 minutes
- **RAM usage**: ~50-100 MB (batches 9 hackathons at a time)
- **Storage**: ~100-500 MB depending on project count

## Limitations & Notes

- **Award categories**: The gallery view only shows "Winner" status. Detailed award names (e.g., "Best Innovation", "People's Choice Award") are only available on individual project pages and would require separate fetches (slow).
- **Tech stack tags**: Built-with technologies are only on individual project detail pages, not in the gallery view. Full tech tag extraction would require fetching each project separately.
- **Rate limiting**: Devpost may rate-limit requests. Scraper includes polite delays and handles connection errors gracefully.

## Troubleshooting

### "role 'user' does not exist"

Set explicit Postgres credentials:

```powershell
$env:PGUSER = 'postgres'
$env:PGPASSWORD = 'your_password'
```

### "database 'devpost' does not exist"

Normal on first run — scraper auto-creates the DB.

### Slow scrape

- Check internet connection
- Devpost may be rate-limiting; try again later
- Reduce `MAX_PROJECT_PAGES` for testing
