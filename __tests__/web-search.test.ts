import { describe, it, expect, afterEach, vi } from "vitest";
import { parseMcpResponse, isCoolingDown, noteRateLimit, hasSearchResults, normalizeUrl, isLikelyClientRendered } from "../src/extensions/web-search/web-search";

// ── Replicate pure helper functions from web-search.ts for testing ─────

function simpleHash(str: string): string {
  let hash = 5381;
  for (let i = 0; i < str.length; i++) {
    hash = ((hash << 5) + hash) + str.charCodeAt(i);
    hash = (hash & hash) >>> 0;
  }
  return hash.toString(16);
}

function safeStr(v: unknown): string {
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  return "";
}

function safeStrArray(arr: unknown): string[] {
  if (!Array.isArray(arr)) return [];
  return arr.filter((x): x is string => typeof x === "string");
}

function isMissingModuleError(error: unknown, moduleName: string): boolean {
  if (!(error instanceof Error)) return false;
  const haystack = `${error.message} ${(error as Error & { code?: string }).code ?? ""}`.toLowerCase();
  return (
    haystack.includes(`cannot find module '${moduleName}'`) ||
    haystack.includes(`cannot find module "${moduleName}"`) ||
    haystack.includes("module not found") ||
    haystack.includes("err_module_not_found")
  );
}

function isBlockedOrChallenge(text: string): boolean {
  const n = text.toLowerCase();
  return (
    n.includes("navigation failed") ||
    n.includes("performing security verification") ||
    n.includes("verification successful") ||
    // Cloudflare challenge: requires both "cloudflare" AND a challenge phrase
    (n.includes("cloudflare") && (
      n.includes("just a moment") ||
      n.includes("checking your browser") ||
      n.includes("please complete the security check") ||
      n.includes("attention required") ||
      n.includes("ddos protection")
    )) ||
    n.includes("bot verification") ||
    (n.includes("duckduckgo") && n.includes("select all squares containing a duck"))
  );
}

// normalizeUrl is imported from the source above. It used to be replicated
// here (a verbatim copy of the production function), which meant the whole
// `describe("normalizeUrl")` block tested the copy and could never catch a
// change to the real one — exactly the drift this import removes.

function htmlToMarkdown(html: string): string {
  const clean = html
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, "")
    .replace(/<\s*br\s*\/?>/gi, "\n")
    .replace(/<\/?(p|div|section|article|header|footer|main|aside|tr|table|thead|tbody|tfoot|blockquote|h[1-6])\b[^>]*>/gi, "\n")
    .replace(/<li\b[^>]*>/gi, "\n- ")
    .replace(/<\/li>/gi, "")
    .replace(/<a\b[^>]*>([\s\S]*?)<\/a>/gi, "$1")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'");
  return clean.replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
}

// ── Tests ──────────────────────────────────────────────────────────────

describe("simpleHash", () => {
  it("returns a stable hash for the same input", () => {
    expect(simpleHash("hello")).toBe(simpleHash("hello"));
  });

  it("returns different hashes for different inputs", () => {
    expect(simpleHash("hello")).not.toBe(simpleHash("world"));
  });

  it("handles empty string", () => {
    expect(simpleHash("")).toBe("1505");
  });

  it("returns a hex string", () => {
    expect(simpleHash("https://example.com")).toMatch(/^[0-9a-f]+$/);
  });

  it("handles long URLs without collision", () => {
    const a = simpleHash("https://example.com/this-is-a-very-long-url-path/with/many/segments?q=search+term&page=1");
    const b = simpleHash("https://example.com/other-path/with/different?q=stuff");
    expect(a).not.toBe(b);
  });
});

describe("safeStr", () => {
  it("passes strings through", () => {
    expect(safeStr("hello")).toBe("hello");
  });

  it("coerces numbers", () => {
    expect(safeStr(42)).toBe("42");
    expect(safeStr(0)).toBe("0");
  });

  it("coerces booleans", () => {
    expect(safeStr(true)).toBe("true");
    expect(safeStr(false)).toBe("false");
  });

  it("returns empty string for null", () => {
    expect(safeStr(null)).toBe("");
  });

  it("returns empty string for undefined", () => {
    expect(safeStr(undefined)).toBe("");
  });

  it("returns empty string for objects", () => {
    expect(safeStr({})).toBe("");
  });

  it("returns empty string for arrays", () => {
    expect(safeStr([1, 2, 3])).toBe("");
  });
});

describe("safeStrArray", () => {
  it("filters to only strings", () => {
    expect(safeStrArray(["a", 1, "b", null, "c"])).toEqual(["a", "b", "c"]);
  });

  it("returns empty array for non-array input", () => {
    expect(safeStrArray(null)).toEqual([]);
    expect(safeStrArray(undefined)).toEqual([]);
    expect(safeStrArray("string")).toEqual([]);
    expect(safeStrArray(42)).toEqual([]);
  });

  it("returns empty array for empty input", () => {
    expect(safeStrArray([])).toEqual([]);
  });

  it("passes through string arrays unchanged", () => {
    expect(safeStrArray(["hello", "world"])).toEqual(["hello", "world"]);
  });
});

describe("isMissingModuleError", () => {
  it("detects ESM-style missing module error", () => {
    const err = new Error("Cannot find module 'playwright'");
    expect(isMissingModuleError(err, "playwright")).toBe(true);
  });

  it("detects ERR_MODULE_NOT_FOUND", () => {
    const err = new Error("Module not found: playwright");
    (err as Error & { code?: string }).code = "ERR_MODULE_NOT_FOUND";
    expect(isMissingModuleError(err, "playwright")).toBe(true);
  });

  it("returns false for non-Error values", () => {
    expect(isMissingModuleError("some string", "playwright")).toBe(false);
    expect(isMissingModuleError(null, "playwright")).toBe(false);
    expect(isMissingModuleError(undefined, "playwright")).toBe(false);
  });

  it("returns false for unrelated errors", () => {
    const err = new Error("Something went wrong");
    expect(isMissingModuleError(err, "playwright")).toBe(false);
  });

  it("detects module not found in message", () => {
    const err = new Error("module not found: some-module");
    expect(isMissingModuleError(err, "some-module")).toBe(true);
  });
});

describe("isBlockedOrChallenge", () => {
  it("detects navigation failed", () => {
    expect(isBlockedOrChallenge("Navigation failed: timeout")).toBe(true);
  });

  it("detects cloudflare challenge", () => {
    expect(isBlockedOrChallenge("Checking your browser before accessing this Cloudflare-protected site")).toBe(true);
  });

  it("detects cloudflare just-a-moment page", () => {
    expect(isBlockedOrChallenge("Just a moment... Verifying you are human. (Cloudflare)")).toBe(true);
  });

  it("detects cloudflare attention required", () => {
    expect(isBlockedOrChallenge("Attention Required! Cloudflare security check")).toBe(true);
  });

  it("does not false-positive on cloudflare mentions in search results", () => {
    expect(isBlockedOrChallenge("Speed test results from speed.cloudflare.com show 500Mbps")).toBe(false);
    expect(isBlockedOrChallenge("Cloudflare is used by 20% of the internet")).toBe(false);
  });

  it("detects bot verification page", () => {
    expect(isBlockedOrChallenge("Bot verification detected")).toBe(true);
  });

  it("detects duckduckgo challenge", () => {
    expect(isBlockedOrChallenge("DuckDuckGo select all squares containing a duck")).toBe(true);
  });

  it("returns false for normal text", () => {
    expect(isBlockedOrChallenge("Here are the search results for cats")).toBe(false);
  });

  it("returns false for empty text", () => {
    expect(isBlockedOrChallenge("")).toBe(false);
  });

  it("detects performing security verification", () => {
    expect(isBlockedOrChallenge("Performing security verification, please wait...")).toBe(true);
  });

  it("detects verification successful", () => {
    expect(isBlockedOrChallenge("Verification successful, redirecting...")).toBe(true);
  });
});

describe("normalizeUrl", () => {
  it("normalizes a valid URL", () => {
    expect(normalizeUrl("https://example.com")).toBe("https://example.com/");
  });

  it("trims whitespace", () => {
    expect(normalizeUrl("  https://example.com  ")).toBe("https://example.com/");
  });

  it("rejects ftp protocol", () => {
    expect(() => normalizeUrl("ftp://example.com")).toThrow("Only http and https URLs");
  });

  it("rejects file protocol", () => {
    expect(() => normalizeUrl("file:///tmp/test")).toThrow("Only http and https URLs");
  });

  it("preserves path and query", () => {
    expect(normalizeUrl("https://example.com/path?q=hello")).toBe("https://example.com/path?q=hello");
  });

  it("rejects empty string", () => {
    expect(() => normalizeUrl("")).toThrow();
  });

  // Regression: bare hosts used to throw `Invalid URL` because `new URL()`
  // needs a scheme — reported as "open_url not working" (2026-11-28).
  it("accepts a bare domain", () => {
    expect(normalizeUrl("example.com")).toBe("https://example.com/");
  });

  it("accepts a protocol-relative URL", () => {
    expect(normalizeUrl("//example.com")).toBe("https://example.com/");
  });

  it("accepts a bare host with a path", () => {
    expect(normalizeUrl("www.example.com/path")).toBe("https://www.example.com/path");
  });

  it("accepts localhost with a port", () => {
    expect(normalizeUrl("localhost:8777")).toBe("https://localhost:8777/");
  });

  it("accepts host:port with a path (colon is not a scheme)", () => {
    expect(normalizeUrl("example.com:8080/x")).toBe("https://example.com:8080/x");
  });

  it("accepts an IP with a port", () => {
    expect(normalizeUrl("192.168.1.1:8080")).toBe("https://192.168.1.1:8080/");
  });

  it("still rejects non-http schemes", () => {
    expect(() => normalizeUrl("mailto:foo@bar.com")).toThrow("Only http and https URLs");
  });
});

describe("isLikelyClientRendered", () => {
  // Regression: static-fetch returned a bare <title> for JS-rendered SPAs
  // because it had no minimum-content guard (2026-11-28).
  const shell = '<html><head><title>SPA test</title></head><body><div id="root"></div>' +
    "<script>document.getElementById('root').innerHTML = '<h1>MARKER</h1>'</script></body></html>";

  it("flags a script-heavy shell with almost no text", () => {
    expect(isLikelyClientRendered(shell, "SPA test")).toBe(true);
  });

  it("does not flag a page with substantial static text", () => {
    expect(isLikelyClientRendered(shell, "word ".repeat(200))).toBe(false);
  });

  it("does not flag a short page with no scripts", () => {
    expect(isLikelyClientRendered("<html><body>hi</body></html>", "hi")).toBe(false);
  });

  it("does not flag an empty body with no scripts", () => {
    expect(isLikelyClientRendered("<html></html>", "")).toBe(false);
  });
});

describe("htmlToMarkdown", () => {
  it("strips script tags", () => {
    const result = htmlToMarkdown("<p>Hello</p><script>alert('xss')</script><p>World</p>");
    expect(result).not.toContain("alert");
    expect(result).toContain("Hello");
    expect(result).toContain("World");
  });

  it("strips style tags", () => {
    const result = htmlToMarkdown("<style>body { color: red; }</style><p>Content</p>");
    expect(result).not.toContain("color");
    expect(result).toContain("Content");
  });

  it("converts <br> to newlines", () => {
    expect(htmlToMarkdown("Line1<br>Line2")).toBe("Line1\nLine2");
  });

  it("replaces block elements with newlines", () => {
    const result = htmlToMarkdown("<p>First</p><p>Second</p>");
    expect(result).toContain("First");
    expect(result).toContain("Second");
  });

  it("converts list items with dashes", () => {
    const result = htmlToMarkdown("<ul><li>Item 1</li><li>Item 2</li></ul>");
    expect(result).toContain("- Item 1");
    expect(result).toContain("- Item 2");
  });

  it("decodes HTML entities", () => {
    const result = htmlToMarkdown("<p>AT&amp;T &lt;test&gt; &quot;quote&quot;</p>");
    expect(result).toContain("AT&T");
    expect(result).toContain("<test>");
    expect(result).toContain('"quote"');
  });

  it("handles empty input", () => {
    expect(htmlToMarkdown("")).toBe("");
  });

  it("handles input with only tags", () => {
    expect(htmlToMarkdown("<script>code</script><style>css</style>")).toBe("");
  });
});

// ── MCP response parsing (Exa / Parallel backends) ─────────────────

describe("parseMcpResponse", () => {
  it("parses a direct JSON body", () => {
    const body = JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      result: { content: [{ type: "text", text: "Title: Example\nURL: https://example.com" }] },
    });
    expect(parseMcpResponse(body)).toBe("Title: Example\nURL: https://example.com");
  });

  it("parses an SSE data line", () => {
    const payload = JSON.stringify({
      result: { content: [{ type: "text", text: "SSE result text" }] },
    });
    const body = `event: message\ndata: ${payload}\n\n`;
    expect(parseMcpResponse(body)).toBe("SSE result text");
  });

  it("finds the data line among multiple SSE lines", () => {
    const payload = JSON.stringify({
      result: { content: [{ type: "text", text: "second line wins" }] },
    });
    const body = `event: message\ndata: {"not":"json-with-content"}\nevent: message\ndata: ${payload}\n`;
    expect(parseMcpResponse(body)).toBe("second line wins");
  });

  it("picks the first text content item", () => {
    const body = JSON.stringify({
      result: { content: [{ type: "text", text: "first" }, { type: "text", text: "second" }] },
    });
    expect(parseMcpResponse(body)).toBe("first");
  });

  it("returns undefined for garbage", () => {
    expect(parseMcpResponse("<html>rate limited</html>")).toBeUndefined();
    expect(parseMcpResponse("")).toBeUndefined();
    expect(parseMcpResponse("data: not json\n")).toBeUndefined();
  });

  it("returns undefined when content is empty or missing", () => {
    expect(parseMcpResponse(JSON.stringify({ result: { content: [] } }))).toBeUndefined();
    expect(parseMcpResponse(JSON.stringify({ error: { message: "boom" } }))).toBeUndefined();
  });
});

// ── Empty-result detection (forced-searxng fallthrough) ────────────

describe("hasSearchResults", () => {
  it("rejects the empty sentinel and empties", () => {
    expect(hasSearchResults("No results found.")).toBe(false);
    expect(hasSearchResults("  No results found.  ")).toBe(false);
    expect(hasSearchResults("")).toBe(false);
    expect(hasSearchResults("   ")).toBe(false);
    expect(hasSearchResults(undefined)).toBe(false);
  });

  it("accepts real result text", () => {
    expect(hasSearchResults("- [Title](https://x.example) — snippet *(via google)*")).toBe(true);
    expect(hasSearchResults("**12 results**\n\n- [A](https://a.example) *(via wikipedia)*")).toBe(true);
    // a real result that merely mentions the sentinel phrase still counts
    expect(hasSearchResults('title: "How to handle No results found" — https://x.example')).toBe(true);
  });
});

// ── 429 cooldown (mirrors opencode's provider rotation) ────────────

describe("rate-limit cooldown", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("unknown backends are never cooling down", () => {
    expect(isCoolingDown("never-seen")).toBe(false);
  });

  it("a 429 without Retry-After cools down for 60s", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
    noteRateLimit("t-cooldown-default", new Response(null, { status: 429 }));
    expect(isCoolingDown("t-cooldown-default")).toBe(true);
    vi.setSystemTime(new Date("2026-01-01T00:00:59Z"));
    expect(isCoolingDown("t-cooldown-default")).toBe(true);
    vi.setSystemTime(new Date("2026-01-01T00:01:01Z"));
    expect(isCoolingDown("t-cooldown-default")).toBe(false);
  });

  it("honors a numeric Retry-After (seconds)", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
    noteRateLimit("t-cooldown-numeric", new Response(null, { status: 429, headers: { "Retry-After": "120" } }));
    expect(isCoolingDown("t-cooldown-numeric")).toBe(true);
    vi.setSystemTime(new Date("2026-01-01T00:01:30Z"));
    expect(isCoolingDown("t-cooldown-numeric")).toBe(true);
    vi.setSystemTime(new Date("2026-01-01T00:02:01Z"));
    expect(isCoolingDown("t-cooldown-numeric")).toBe(false);
  });

  it("caps cooldowns at 10 minutes", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
    noteRateLimit("t-cooldown-cap", new Response(null, { status: 429, headers: { "Retry-After": "86400" } }));
    expect(isCoolingDown("t-cooldown-cap")).toBe(true);
    vi.setSystemTime(new Date("2026-01-01T00:09:59Z"));
    expect(isCoolingDown("t-cooldown-cap")).toBe(true);
    vi.setSystemTime(new Date("2026-01-01T00:10:01Z"));
    expect(isCoolingDown("t-cooldown-cap")).toBe(false);
  });
});

// ── Result URL hygiene (brave click-tracking repair) ──────────────────
import {
  braveTokenFromUrl,
  isUsableResultUrl,
  extractTargetFromBraveWrapper,
  extractRedirectTarget,
} from "../src/extensions/web-search/web-search";

describe("isUsableResultUrl", () => {
  it("accepts absolute http(s) URLs with a host", () => {
    expect(isUsableResultUrl("https://tailwindcss.com/blog/tailwindcss-v4")).toBe(true);
    expect(isUsableResultUrl("http://localhost:9999/search?q=x")).toBe(true);
    expect(isUsableResultUrl("http://100.82.188.78:9999/")).toBe(true);
  });

  it("rejects the mangled form SearXNG emits for relative hrefs", () => {
    expect(isUsableResultUrl("http:///go/v1/AbCdEf")).toBe(false);
    expect(isUsableResultUrl("/go/v1/AbCdEf")).toBe(false);
    expect(isUsableResultUrl("")).toBe(false);
    expect(isUsableResultUrl("javascript:alert(1)")).toBe(false);
  });
});

describe("braveTokenFromUrl", () => {
  it("extracts the token from both broken and absolute brave forms", () => {
    expect(braveTokenFromUrl("http:///go/v1/AY1jdtgJbKXoawpXJAHz")).toBe("AY1jdtgJbKXoawpXJAHz");
    expect(braveTokenFromUrl("https://search.brave.com/go/v1/AY1jdtgJbKXoawpXJAHz")).toBe("AY1jdtgJbKXoawpXJAHz");
    expect(braveTokenFromUrl("/go/v1/Ab-Cd_9")).toBe("Ab-Cd_9");
  });

  it("returns undefined for ordinary URLs", () => {
    expect(braveTokenFromUrl("https://tailwindcss.com/blog")).toBeUndefined();
    expect(braveTokenFromUrl("")).toBeUndefined();
  });
});

describe("extractTargetFromBraveWrapper", () => {
  const wrapper = `<html><head><link rel="preload" href="https://cdn.search.brave.com/app.css"></head>
<body><a href="https://tailwindcss.com/blog/tailwindcss-v4">go</a>
<img src="http://www.w3.org/2000/svg"></body></html>`;

  it("returns the first non-brave destination URL", () => {
    expect(extractTargetFromBraveWrapper(wrapper)).toBe("https://tailwindcss.com/blog/tailwindcss-v4");
  });

  it("returns undefined when only brave/asset URLs are present", () => {
    expect(extractTargetFromBraveWrapper('<img src="https://cdn.search.brave.com/x.png">')).toBeUndefined();
  });
});

describe("extractRedirectTarget", () => {
  it("reads a meta-refresh redirect stub", () => {
    const html = `<html><head><title>Redirecting to https://docs.searxng.org/</title>
<meta http-equiv="refresh" content="0; URL=https://docs.searxng.org/"></head><body></body></html>`;
    expect(extractRedirectTarget(html)).toBe("https://docs.searxng.org/");
  });

  it("ignores pages that merely mention a URL", () => {
    expect(extractRedirectTarget("<p>Read the docs at https://docs.searxng.org/</p>")).toBeUndefined();
  });
});
