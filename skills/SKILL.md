---
name: web-search
description: Browser-backed web search using the web-search tool and Lightpanda. Use when you need current facts, source-backed results, or a quick search/refinement loop.
---

# Web Search Extension Skill

## Overview

This extension provides 5 tools for web research, with a priority chain:

```
web-search:   Exa → Parallel → Brave API → Google CSE → Tavily → SearXNG → static-fetch → Lightpanda → Playwright
open-url:     static-fetch → Lightpanda → Playwright
```

- **Search APIs** (Exa, Parallel, Brave, Google CSE, Tavily) are tried first — purpose-built for LLM/programmatic access. **Exa and Parallel need no API key** (anonymous MCP endpoints — the same ones opencode's `websearch` tool uses); Brave/Google CSE/Tavily are skipped unless configured via env vars. A backend that returns HTTP 429 cools down per `Retry-After` (default 60s, cap 10 min) and the chain moves on to the next.
- **SearXNG** aggregates across 70+ engines, so if one blocks others still work. Auto-detects at `http://localhost:8888`.
- **Static fetch** — plain native HTTP GET as a lightweight fallback before reaching for full renderers.
- **Lightpanda** is the primary renderer: fast, lightweight, no JavaScript.
- **Playwright** is the final fallback for JavaScript-heavy or bot-protected sites.
- **Results are cached** (5 min for search, 1 hour for pages) — repeated queries are instant.
- **Negative caching** — URLs that just failed all backends won't retry for 60 seconds.

## Quick Start

### Basic Search
```bash
web-search --query "Yasaka Kanako"
# → Tries Exa → Parallel → Brave API → Google CSE → Tavily → SearXNG → Lightpanda → Playwright
# If any API key is configured, that backend is tried first and falls through if it fails.
```

### Direct URL Access
```bash
open-url --url "https://en.wikipedia.org/wiki/Touhou_Project"
# → Static fetch → Lightpanda → Playwright if needed
```

### Reading the Output

```markdown
# Search results

Source: searxng (100.82.188.78:9999) — query "tailwind css v4"

- [Tailwind CSS v4.0](https://tailwindcss.com/blog/tailwindcss-v4) — … *(via google cse)*
- **Some result** — … *(via brave; link unavailable)*
```

- **`Source:`** names the backend that actually answered — SearXNG host plus query,
  an API name (`exa (search API)`), or the fetched URL for `open-url`. It is *not*
  the outbound search template URL.
- **Links are usable or explicitly flagged.** Duplicate destinations (same page
  reported by two engines) are collapsed. An entry marked `link unavailable` is
  still worth reading for its snippet, but do not treat it as a citation — search
  the title instead.
- `_N result(s) had no resolvable link._` at the bottom counts flagged entries.

### Fallback Chain
Tools automatically try: **Exa → Parallel → Brave API → Google CSE → Tavily → SearXNG → static-fetch → Lightpanda → Playwright**

API backends are tried in priority order. Each is skipped if its env var is unset.

## Detailed Tool Usage

### 1. web-search
**When to use:**
- Current or rapidly changing facts
- Documentation lookup
- Source-backed verification
- Refining a query after noisy results

**Fallback chain:**
1. **Exa** — Hosted MCP endpoint (`mcp.exa.ai`), **no key required**. Rich `Title/URL/Highlights` blocks. Optional `WEBSEARCH_EXA_KEY` for dedicated quota.
2. **Parallel** — Hosted MCP endpoint (`search.parallel.ai`), **no key required**. Optional `WEBSEARCH_PARALLEL_KEY` (Bearer auth).
3. **Brave Search API** — 2,000 free queries/month. Clean JSON. Set `WEBSEARCH_BRAVE_KEY`.
4. **Google CSE** — 100 free queries/day. Set `WEBSEARCH_GOOGLE_KEY` + `WEBSEARCH_GOOGLE_CX`.
5. **Tavily** — 1,000 free queries/month. Purpose-built for LLM RAG. Set `WEBSEARCH_TAVILY_KEY`.
6. **SearXNG** — Returns parsed `{title, snippet, url}` results. Fast, structured, engine-diverse.
7. **Static fetch** — Plain native HTTP GET with browser-like User-Agent. Fast, no JS.
8. **Lightpanda** — Renders Bing HTML search as markdown. Works for most queries.
9. **Playwright** — Full browser automation. Handles JS-heavy or protected sites.

**Workflow:**
1. Start with a precise query
2. Call `web-search` with the query
3. Read the returned results
4. If noisy, narrow with quoted phrases or `site:` filters
5. Prefer checking linked sources before answering with high confidence

### 2. open-url
**When to use:**
- You already know the page URL
- Search results point to a specific page
- Need to inspect page content directly

**Fallback chain:**
1. **Static fetch** — Plain HTTP GET, fast, no JS
2. **Lightpanda** — Fast rendering
3. **Playwright** — If Lightpanda is blocked or can't handle JS

### 3. install-lightpanda
**When to use:**
- `web-search` or `open-url` reports Lightpanda is missing
- Setting up the extension for the first time

**What it does:**
- Downloads Lightpanda binary for your platform
- Installs to `~/.pi/agent/bin/lightpanda`
- Auto-detects platform (Linux x64/arm64, macOS)

### 4. install-playwright
**When to use:**
- Playwright fallback reports Playwright is missing
- Need Chromium browser for difficult pages

**What it does:**
- Installs Playwright in the extension's package runtime
- Used as the final fallback when Lightpanda fails

### 5. set-browser-fallback
**When to use:**
- Automatic browser detection for Playwright fails
- You want to use a specific Chromium-based browser (Brave, Chrome, etc.)

**Example:**
```bash
set-browser-fallback --browserPath /usr/bin/brave-browser-stable
```

## Configuration

### API Key Management (via Secret Store)

API keys go in environment variables. The recommended workflow:

```bash
# Store your key in the secret store (safe, persisted in auth.json)
ask_secret --key WEBSEARCH_BRAVE_KEY --prompt "Enter your Brave Search API key"

# Then when starting pi, load it:
with_secret --key WEBSEARCH_BRAVE_KEY -- env WEBSEARCH_BRAVE_KEY=$SECRET pi
```

Alternatively, set them directly in your shell profile or pi config.

### Environment Variables

| Variable | Purpose | Default |
|---|---|---|
| `WEBSEARCH_EXA_KEY` | Exa MCP key (optional — anonymous access works) | — |
| `WEBSEARCH_PARALLEL_KEY` | Parallel MCP key (optional — anonymous access works) | — |
| `WEBSEARCH_BRAVE_KEY` | Brave Search API key (2,000 free queries/mo) | — |
| `WEBSEARCH_GOOGLE_KEY` | Google CSE API key (100 free queries/day) | — |
| `WEBSEARCH_GOOGLE_CX` | Google CSE search engine ID | — |
| `WEBSEARCH_TAVILY_KEY` | Tavily API key (1,000 free queries/mo) | — |
| `LIGHTPANDA_BIN` | Path to Lightpanda binary | `~/.pi/agent/bin/lightpanda` |
| `WEBSEARCH_URL_TEMPLATE` | Fallback search URL (when SearXNG is unavailable) | Bing HTML |
| `WEBSEARCH_BACKEND` | Search backend: `auto`, `searxng`, or `bing` | `auto` |
| `WEBSEARCH_SEARXNG_URL` | SearXNG instance URL | `http://localhost:8888` |
| `WEBSEARCH_MAX_RESULTS` | Max results per search backend (1–50) | `15` |
| `BROWSER_FALLBACK_BIN` | Browser path for Playwright fallback | Auto-detected |

API keys are checked at runtime. If the corresponding env var is unset, that backend is skipped entirely (no error).

### Search Backend Selection

Set `WEBSEARCH_BACKEND` to control which search source is used:

- **`auto`** (default) — Tries Exa → Parallel → Brave → Google CSE → Tavily first (Exa/Parallel work without keys, so they are always attempted). If all fail, probes `http://localhost:8888` for SearXNG. If found, uses it; otherwise falls through to static-fetch → Lightpanda → Playwright. To make a local SearXNG the default, use `searxng` mode.
- **`searxng`** — Always use SearXNG first (skips the availability probe). If SearXNG fails **or returns no results**, falls through to the API backends (Exa → Parallel → …), then Lightpanda/Playwright — an empty SearXNG answer never short-circuits the chain.
- **`bing`** — Skip SearXNG, go straight to Lightpanda/Bing.

Example:
```bash
export WEBSEARCH_BACKEND=searxng
export WEBSEARCH_SEARXNG_URL=http://192.168.1.50:8888
```

### Result Limits

Control the maximum number of results returned per search backend:

```bash
export WEBSEARCH_MAX_RESULTS=20  # default: 15, min: 1, max: 50
```

Each snippet/content field is capped at **300 characters**. Page-dump text (from Lightpanda/Playwright/static-fetch) is capped at **50,000 characters** with a "... [truncated]" marker.

## Advanced Patterns

### Query Refinement Loop

The fundamental research loop: search → inspect → refine → verify.

```
1. web-search "Touhou Project"
   → Broad results. Identifies topics like "Mountain of Faith", "Yasaka Kanako"
2. web-search "Yasaka Kanako site:en.wikipedia.org"
   → Narrowed to Wikipedia. Finds exact article.
3. open-url "https://en.wikipedia.org/wiki/Mountain_of_Faith"
   → Full page content. Read for details.
```

**Refinement techniques:**

| Technique | Example | Effect |
|---|---|---|
| Exact phrase | `"climate change policy"` | Match words in order |
| Exclude term | `jaguar -car` | Remove results about cars |
| Site filter | `node.js site:developer.mozilla.org` | Limit to one domain |
| File type | `report filetype:pdf` | Filter by format |
| Intitle | `intitle:"API reference"` | Match title only |
| Combine | `"Touhou" site:en.wikipedia.org -"List of"` | Narrow + exclude |

### Result Format by Backend

Knowing which backend served the result helps you interpret the output:

| Backend | Output Format | Content Quality | Speed |
|---|---|---|---|
| **Exa / Parallel** | MCP text — Exa: `Title/URL/Highlights` blocks; Parallel: one line per result | Highlights/excerpts, richer than snippets | Fast (~1-3s) |
| **SearXNG** | Structured `{title, snippet, url}` per result. Source engine noted. | Snippets may truncate. Consistently formatted. | Fastest (~1-3s) |
| **Static fetch** | Plain HTML → markdown. No JS. | Complete page text. May lose table structures. | Fast (~1-3s) |
| **Lightpanda** | Rendered page → plain markdown. Full HTML stripped to text. | Complete page text. May lose table structures. | Fast (~3-5s) |
| **Playwright** | Full browser render → `innerText` or fallback HTML→markdown | Highest fidelity, handles JS. Slower. | Slow (~5-15s) |

SearXNG results include `*(via engine_name)` per link — this tells you which of 70+ engines contributed that result. If a specific engine is unreliable, you know which results to treat with caution.

### Handling Protected Sites (Cloudflare, etc.)
- Lightpanda may fail on protected sites
- Playwright is more reliable but still detectable
- Truly locked-down sites (Turnstile) may need manual browsing
- Wikipedia works well with all backends
- SearXNG handles search queries without ever hitting protected search pages
- If all automated backends fail on a search: try SearXNG as a backend (it aggregates across engines many of which won't trigger protections)

### Performance & Cache Strategy

- **SearXNG** (or keyless **Exa**) is the fastest path — in `auto` mode Exa is attempted first; set `WEBSEARCH_BACKEND=searxng` if you want the local aggregator to be the default
- **Cached results** serve instantly — repeat a query you ran 2 minutes ago with no network cost
- **Cache TTL**: 5 minutes for searches, 1 hour for pages
- **Negative cache**: 60 seconds — URLs that just failed all backends won't retry
- If you need fresh results: either wait for TTL expiry, or delete the cache directory
- **Cache location**: `~/.pi/agent/cache/web-search/`
- **Clear cache**: `rm -rf ~/.pi/agent/cache/web-search/`

### SearXNG Setup (Docker)
```bash
docker run -d -p 8888:8080 --name searxng searxng/searxng
```
Point `WEBSEARCH_SEARXNG_URL=http://localhost:8888` and the extension will auto-detect it.

### Browser Detection Cache

The extension caches the result of browser detection for Playwright fallback. If you install a new browser while pi is running, restart pi (or reload the extension) to pick it up. The cache avoids re-probing all system binaries on every Playwright attempt.

## Troubleshooting

### "Lightpanda is not available"
1. Run `install-lightpanda`
2. Or set `LIGHTPANDA_BIN` manually
3. Verify: `/path/to/lightpanda version`

### "Playwright is not available"
1. Run `install-playwright`
2. Check: `cd ~/.pi-extensions/web-search && npm list playwright`
3. Ensure browser binaries are installed: `npx playwright install chromium`

### SearXNG not detected
1. Verify SearXNG is running: `curl http://localhost:8888/search?q=test&format=json`
2. Check `WEBSEARCH_SEARXNG_URL` is correct
3. Try setting `WEBSEARCH_BACKEND=searxng` explicitly
4. Docker: `docker ps` to verify the container is running

### All fallbacks failed
- Site may have strong anti-bot protection
- Try waiting before retrying (negative cache TTL is 60 seconds)
- Consider setting up SearXNG for search queries (bypasses protected search pages entirely)
- For particularly locked-down sites, manual browsing may be needed

### "Results look stale"
- Cache TTL is 5 min for searches, 1 hour for pages
- Force a fresh fetch: `rm -rf ~/.pi/agent/cache/web-search/`

## Development Notes

- Tools return rendered pages as markdown, not curated answers
- SearXNG returns structured `{title, snippet, url}` results from 70+ engines
- Use as a research step, then synthesize the result
- No robots.txt compliance (designed for single targeted requests)
- Lightpanda is fast but may not handle JavaScript-heavy pages
- Playwright handles JavaScript but is slower
- For bulk scraping, use dedicated tools (this extension is for targeted research)
- The extension has unit tests under `__tests__/` — run them with `npm test`
- After modifying the extension, validate with `npm run validate` and `npm test`
