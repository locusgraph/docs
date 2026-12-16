import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ENDPOINTS } from "../lib/api/endpoints";
import { AGENT_PROMPTS } from "../lib/site/agent-prompts";
import { PRODUCT_INFO, PRODUCTS } from "../lib/site/products";
import { pages, SECTIONS } from "./site";

/**
 * Both files are build output and gitignored, the same as the search index, so
 * a clean checkout has neither. Generating them here rather than committing
 * them keeps the repo free of a quarter of a megabyte that is derived anyway,
 * and has the side effect of testing the generator on every run.
 *
 * Every run, not only when the files are missing. A checkout that built once
 * keeps them, so a page or an endpoint changed since then failed here against
 * yesterday's output until someone thought to rebuild, and `pre-push` refused
 * the push for it. The generator takes a tenth of a second.
 */
execFileSync("node", ["scripts/build-docs-artifacts.mjs"], { stdio: "ignore" });

/**
 * `llms.txt` and `llms-full.txt` list what the manifest serves.
 *
 * Both are generated in `prebuild` from the same traversal as the search index,
 * so they cannot drift by accident. What this catches is the generator being
 * changed, or run against a tree where a package page could not be read: a page
 * that silently failed to load is a page missing from the map, and nothing else
 * would notice.
 *
 * Only ready sections are listed, the same rule the host index follows.
 */
const READY = SECTIONS.filter((section) => section === "locusgraph" || section === "spendgraph");

describe("llms.txt", () => {
  const map = readFileSync("public/llms.txt", "utf8");

  /**
   * llmstxt.org: an H1, then an optional blockquote, then non-heading markdown,
   * then file lists delimited by **H2**. H3 was used to nest groups under each
   * product until this test was written; it is allowed only inside `Optional`,
   * where the heading names the group the links came from.
   */
  it("opens the way the format asks", () => {
    const lines = map.split("\n");
    expect(lines[0]?.startsWith("# ")).toBe(true);

    const blockquote = lines.findIndex((line) => line.startsWith("> "));
    const firstSection = lines.findIndex((line) => line.startsWith("## "));
    expect(blockquote).toBeGreaterThan(0);
    expect(blockquote).toBeLessThan(firstSection);
    expect(lines.slice(1, firstSection).filter((line) => line.startsWith("#"))).toEqual([]);
  });

  it("delimits its file lists on H2", () => {
    // H3 is allowed only under `Optional`, where it names the group the links
    // were lifted from. Anywhere above that is a heading inside a file list.
    const optional = map.indexOf("\n## Optional");
    const above = optional === -1 ? map : map.slice(0, optional);
    expect(above.split("\n").filter((line) => line.startsWith("### "))).toEqual([]);
    expect(map.split("\n").filter((line) => line.startsWith("## ")).length).toBeGreaterThan(2);
  });

  it("gives every item a link and a note", () => {
    for (const line of map.split("\n").filter((one) => one.startsWith("- "))) {
      expect(line, `${line} is not [name](url): note`).toMatch(
        /^- \[[^\]]+\]\(https:\/\/[^)]+\): .+$/
      );
    }
  });

  it("links every page the manifest serves", () => {
    for (const section of READY) {
      for (const slug of pages(section)) {
        expect(map, `${section}/${slug} is missing from llms.txt`).toContain(
          `/${section}/${slug})`
        );
      }
    }
  });

  it("links nothing that is not a page", () => {
    const listed = [...map.matchAll(/\]\(https:\/\/[^/]+\/([a-z-]+)\/([a-z0-9/-]+)\)/g)];
    for (const [, section, slug] of listed) {
      // The API reference is generated from its own spec, so the manifest has
      // nothing to say about it. `tests/api.test.ts` holds those.
      if (slug.startsWith("api/")) {
        const endpoint = slug.slice("api/".length);
        expect(
          ENDPOINTS.map((e) => e.slug),
          `${section}/${slug} is listed and no endpoint has that slug`
        ).toContain(endpoint);
        continue;
      }
      expect(pages(section), `${section}/${slug} is listed but not served`).toContain(slug);
    }
  });

  it("lists every endpoint", () => {
    for (const endpoint of ENDPOINTS) {
      expect(map, `${endpoint.slug} is missing from llms.txt`).toContain(
        `/${endpoint.product}/api/${endpoint.slug})`
      );
    }
  });

  it("leaves out a section that is not ready", () => {
    expect(map).not.toContain("/brainstorm/");
    expect(map).not.toContain("/locus-skill/");
  });
});

describe("llms-full.txt", () => {
  const full = readFileSync("public/llms-full.txt", "utf8");

  it("carries every page, with its source url", () => {
    for (const section of READY) {
      for (const slug of pages(section)) {
        expect(full, `${section}/${slug} has no entry`).toContain(`/${section}/${slug}\n`);
      }
    }
  });

  it("carries prose, not just headings", () => {
    // A generator that lost its body would still pass the url check above.
    expect(full.length).toBeGreaterThan(100_000);
  });

  it("keeps the underscores in a name", () => {
    for (const name of ["server_url", "agent_secret", "context_types", "LOCUSGRAPH_SERVER_URL"]) {
      expect(full).toContain(name);
    }
  });
});

/**
 * `@locusgraph/client` reads snake_case options from 2.0 and drops a camelCase
 * one without an error, so a page that shows the old spelling fails quietly.
 *
 * An option is a key (`graphId:`) or a name in backticks. A reader's own
 * variable (`tenant.graphId`) and the client's error text, which still says
 * `graphId`, are neither.
 */
describe("client options", () => {
  const OLD =
    "serverUrl|agentSecret|graphId|contextType|contextName|linkType|contextIds|contextTypes|expandDepth|semanticWeight|includeSelf|observedAt|fromContextId|toContextId|boostContextIds|coverageContextIds|coverageGroupPrefix";

  it("are snake_case on every LocusGraph page", () => {
    const option = new RegExp(`\\b(?:${OLD})\\??:|\`(?:${OLD})\\b`);
    for (const slug of pages("locusgraph")) {
      const page = readFileSync(`public/locusgraph/${slug}.md`, "utf8");
      expect(page.match(option)?.[0], `${slug} shows a camelCase option`).toBeUndefined();
    }
  });

  it("are snake_case in llms-full.txt", () => {
    const full = readFileSync("public/llms-full.txt", "utf8");
    expect(full.match(new RegExp(`\\b(?:${OLD})\\b`))?.[0]).toBeUndefined();
  });
});

/**
 * The format recommends a clean markdown copy of each page at the same path
 * with `.md` appended. Without them an agent following a link from the map
 * downloads the whole page shell to read a few hundred words.
 */
describe("the .md pages", () => {
  it("exists for every page the manifest serves", () => {
    for (const section of READY) {
      for (const slug of pages(section)) {
        expect(existsSync(`public/${section}/${slug}.md`), `${section}/${slug}.md is missing`).toBe(
          true
        );
      }
    }
  });

  it("keeps the code samples that the search index drops", () => {
    const concepts = readFileSync("public/locusgraph/concepts.md", "utf8");
    expect(concepts).toContain("```typescript");
    expect(concepts).toContain("client.storeEvent");
  });

  it("leaves no jsx or module syntax outside a code fence", () => {
    for (const section of READY) {
      for (const slug of pages(section)) {
        const prose = readFileSync(`public/${section}/${slug}.md`, "utf8")
          .split(/(```[\s\S]*?```)/g)
          .filter((_, i) => i % 2 === 0)
          .join("");
        expect(prose, `${section}/${slug}.md still has an import`).not.toMatch(/^import /m);
        expect(prose, `${section}/${slug}.md still has a component tag`).not.toMatch(
          /<\/?[A-Z][A-Za-z]*/
        );
        expect(prose, `${section}/${slug}.md still has its meta export`).not.toContain(
          "export const meta"
        );
      }
    }
  });
});

/**
 * An agent arriving at the site, rather than at `/llms.txt`, has to be told the
 * file exists.
 *
 * Two places, because they are read by different things. `alternates.types` in
 * `pageMeta` puts a `<link rel="alternate">` in the head, which is the shape a
 * standards-following client looks for. The footer says it again in the body,
 * because a crawler that reads rendered text never opens `head`.
 *
 * The footer copy is `sr-only`, not `hidden`: it is a real link to a real file,
 * so a screen reader announcing it is correct, and `display: none` would take
 * it out of the accessibility tree and read as something being concealed.
 */
describe("the pointer for agents", () => {
  it("is in the page metadata, where a canonical cannot drop it", () => {
    const seo = readFileSync("lib/site/seo.ts", "utf8");
    expect(seo).toContain('"text/plain"');
    expect(seo).toContain("/llms.txt");
    // `alternates` from a page replaces the layout's whole object rather than
    // merging, so this has to sit beside the canonical or it never renders.
    const block = seo.slice(seo.indexOf("alternates: {"), seo.indexOf("openGraph:"));
    expect(block).toContain("canonical");
    expect(block).toContain("types");
  });

  it("is in the body, and invisible", () => {
    const chrome = readFileSync("components/site/site-chrome.tsx", "utf8");
    const footer = chrome.slice(chrome.indexOf("export function SiteFooter"));
    expect(footer).toContain('href="/llms.txt"');
    expect(footer).toContain("sr-only");
    // The attribute, not the word: the comment above it explains why `hidden`
    // is the wrong tool here, and matching on the substring caught that.
    expect(footer).not.toMatch(/<[a-z]+[^>]*\shidden(\s|>|=)/);
  });
});

/**
 * An endpoint in the corpus has to be the reference, not a stub.
 *
 * It was a stub: the generator scraped `endpoints.ts` with a regex that reached
 * the summary and nothing else, so an agent reading `llms-full.txt` got a name
 * and one sentence per endpoint and no way to call anything. The data moved to
 * `endpoints.json` so the script and the app read the same thing.
 */
describe("the api in the corpus", () => {
  const full = readFileSync("public/llms-full.txt", "utf8");

  it("carries every parameter, response and failure", () => {
    for (const endpoint of ENDPOINTS) {
      const at = full.indexOf(`/${endpoint.product}/api/${endpoint.slug}\n`);
      expect(at, `${endpoint.slug} is missing`).toBeGreaterThan(-1);

      const entry = full.slice(at, full.indexOf("\nSource: ", at + 1));
      expect(entry, `${endpoint.slug} lists no parameters`).toContain("### Parameters");
      expect(entry, `${endpoint.slug} says nothing about failure`).toContain("### When it fails");
      for (const param of endpoint.params) {
        expect(entry, `${endpoint.slug} is missing ${param.name}`).toContain(`\`${param.name}\``);
      }
    }
  });

  it("gives each .md the whole page", () => {
    for (const endpoint of ENDPOINTS) {
      const md = readFileSync(`public/${endpoint.product}/api/${endpoint.slug}.md`, "utf8");
      expect(md).toContain(`${endpoint.method} ${endpoint.path}`);
      expect(md).toContain("## Parameters");
      expect(md.length, `${endpoint.slug}.md is a stub`).toBeGreaterThan(400);
    }
  });
});

/**
 * The Copy page control fetches `<pathname>.md`.
 *
 * It builds that path from the router rather than from a manifest, so a page
 * whose `.md` was never generated gives a button that fails on click and looks
 * broken. The generator and the control have to agree on the path for every
 * page the host serves, including the generated endpoint pages.
 */
describe("what Copy page fetches", () => {
  it("exists for every written page", () => {
    for (const section of READY) {
      for (const slug of pages(section)) {
        expect(
          existsSync(`public/${section}/${slug}.md`),
          `/${section}/${slug} has a Copy page button and no .md behind it`
        ).toBe(true);
      }
    }
  });

  it("exists for every endpoint page", () => {
    for (const endpoint of ENDPOINTS) {
      expect(
        existsSync(`public/${endpoint.product}/api/${endpoint.slug}.md`),
        `/${endpoint.product}/api/${endpoint.slug} has a Copy page button and no .md behind it`
      ).toBe(true);
    }
  });
});

/**
 * The prompts the host index copies, one per product.
 *
 * Each is pasted into somebody else's agent, which fetches what it is given
 * and cannot tell a moved page from a broken one. So every docs URL in a
 * prompt has to be a file the build writes, and each prompt has to stay on
 * its own product: the point of splitting them was that a reader who wants
 * one product does not hand their agent the other.
 *
 * Here rather than in a file of their own because they read what the
 * generator at the top of this file writes. A second file running the
 * generator in parallel clears `public/<section>/` while this one reads it.
 */
const DOCS = "https://docs.locusgraph.com";
const entries = Object.entries(AGENT_PROMPTS);

function urls(prompt: string): string[] {
  return (prompt.match(/https:\/\/\S+/g) ?? []).map((url) => url.replace(/[.,;:)]+$/, ""));
}

describe("agent prompts", () => {
  it("has one for every ready section", () => {
    const ready = PRODUCTS.filter((product) => PRODUCT_INFO[product].ready);
    expect(Object.keys(AGENT_PROMPTS).sort()).toEqual([...ready].sort());
  });

  for (const [product, prompt] of entries) {
    const others = PRODUCTS.filter((other) => other !== product);

    describe(product, () => {
      it("names its own product and no other", () => {
        expect(prompt).toContain(PRODUCT_INFO[product as keyof typeof PRODUCT_INFO].title);
        for (const other of others) {
          expect(prompt, `${product} names ${other}`).not.toContain(PRODUCT_INFO[other].title);
          expect(prompt, `${product} links into /${other}`).not.toContain(`/${other}/`);
        }
      });

      it("points at its own map and says .md works on any page", () => {
        expect(prompt).toContain(`${DOCS}/${product}/llms.txt`);
        expect(prompt).toContain("append .md to its URL");
      });

      it("names only docs files that the build writes", () => {
        const docs = urls(prompt).filter((url) => url.startsWith(DOCS));
        expect(docs.length).toBeGreaterThan(1);
        for (const url of docs) {
          const path = url.slice(DOCS.length);
          expect(existsSync(`public${path}`), `${path} does not exist`).toBe(true);
        }
      });

      it("names no other host but the API", () => {
        for (const url of urls(prompt).filter((one) => !one.startsWith(DOCS))) {
          expect(url).toBe("https://api.locusgraph.com/mcp");
        }
      });
    });
  }

  it("sends the LocusGraph agent to the MCP route and its page", () => {
    expect(AGENT_PROMPTS.locusgraph).toContain("https://api.locusgraph.com/mcp");
    expect(AGENT_PROMPTS.locusgraph).toContain(`${DOCS}/locusgraph/quickstart.md`);
    expect(AGENT_PROMPTS.locusgraph).toContain(`${DOCS}/locusgraph/mcp/connecting.md`);
  });

  it("sends the Spendgraph agent to getting started and the SDK quickstart", () => {
    expect(AGENT_PROMPTS.spendgraph).toContain(`${DOCS}/spendgraph/getting-started.md`);
    expect(AGENT_PROMPTS.spendgraph).toContain(`${DOCS}/spendgraph/sdk/quickstart.md`);
  });
});

describe("section maps", () => {
  for (const product of Object.keys(AGENT_PROMPTS)) {
    it(`/${product}/llms.txt lists only ${product} pages`, () => {
      const map = readFileSync(`public/${product}/llms.txt`, "utf8");
      const links = [...map.matchAll(/\]\(https:\/\/docs\.locusgraph\.com(\/[^)]*)\)/g)];
      expect(links.length).toBeGreaterThan(10);
      for (const [, path] of links) {
        expect(path.startsWith(`/${product}`), `${path} is not in ${product}`).toBe(true);
      }
    });
  }
});
