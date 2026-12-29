import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8");

test("the skill catalog points at files that exist, where OpenCode looks for them", () => {
  const catalog = JSON.parse(read("skills/index.json")) as {
    skills: Array<{ name: string; version: string; files: string[] }>;
  };
  expect(catalog.skills.map((s) => s.name)).toEqual(["tear-health"]);
  for (const skill of catalog.skills) {
    expect(skill.files).toContain("SKILL.md");
    for (const file of skill.files) {
      // OpenCode downloads <catalog>/<skill name>/<file>.
      expect(existsSync(join(root, "skills", skill.name, file)), file).toBe(true);
      expect(read(`.opencode/skills/${skill.name}/${file}`)).toBe(read(`skills/${skill.name}/${file}`));
    }
    expect(read(`skills/${skill.name}/SKILL.md`)).toContain(`\nname: ${skill.name}\n`);
  }
});
