import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dir, "..");

describe("packaging and discovery metadata", () => {
  test("server.json matches package.json version and declares npm package", () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as { version: string };
    const server = JSON.parse(readFileSync(join(ROOT, "server.json"), "utf8")) as {
      name: string;
      version: string;
      packages: Array<{ identifier: string; version: string; transport: { type: string } }>;
    };
    expect(server.name).toBe("io.github.zz-plant/tear-health");
    expect(server.version).toBe(pkg.version);
    expect(server.packages[0]?.identifier).toBe("tear-health");
    expect(server.packages[0]?.version).toBe(pkg.version);
    expect(server.packages[0]?.transport.type).toBe("stdio");
  });

  test("docs/llms.txt and docs/authoring-rules.md exist with core references", () => {
    const llmsPath = join(ROOT, "docs", "llms.txt");
    const authoringPath = join(ROOT, "docs", "authoring-rules.md");
    expect(existsSync(llmsPath)).toBe(true);
    expect(existsSync(authoringPath)).toBe(true);

    const llms = readFileSync(llmsPath, "utf8");
    expect(llms).toContain("fhir-mcp");
    expect(llms).toContain("clinical-calculation-evidence");

    const authoring = readFileSync(authoringPath, "utf8");
    expect(authoring).toContain("fhir-mcp");
    expect(authoring).toContain("ProxyEndpoint");
    expect(authoring).toContain("clinical-calculation-evidence");
  });

  test("Dockerfile uses a non-root user and /healthz healthcheck", () => {
    const dockerfilePath = join(ROOT, "Dockerfile");
    expect(existsSync(dockerfilePath)).toBe(true);
    const dockerfile = readFileSync(dockerfilePath, "utf8");
    expect(dockerfile).toMatch(/^USER\s+(?!root\b)\S+/m);
    expect(dockerfile).toMatch(/^HEALTHCHECK\b.*\/healthz/ms);
  });
});
