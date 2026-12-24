import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "../scripts/preview.mjs";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

test("the committed preview is what the build makes from web/ today", () => {
  const dir = mkdtempSync(join(tmpdir(), "tandemdesk-preview-"));
  try {
    build(dir);
    const made = readdirSync(dir).sort();
    assert.deepEqual(readdirSync(join(ROOT, "docs", "preview")).sort(), made);
    for (const file of made) {
      assert.equal(readFileSync(join(ROOT, "docs", "preview", file), "utf8"), readFileSync(join(dir, file), "utf8"), `${file} is stale: run npm run build:preview`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the preview page works from a sub-folder and says what it is", () => {
  const dir = join(ROOT, "docs", "preview");
  const html = readFileSync(join(dir, "index.html"), "utf8");
  assert.doesNotMatch(html, /(?:src|href)="\//, "no address may start at the site root");
  assert.doesNotMatch(readFileSync(join(dir, "app.js"), "utf8"), /["'`]\/(?:api|render|art)/);
  assert.ok(html.indexOf("shim.js") < html.indexOf("app.js"), "the stand-in server must load first");
  const shim = readFileSync(join(dir, "shim.js"), "utf8");
  assert.match(shim, /canned text/);
  assert.match(shim, /sample readings/);
});

test("the preview holds only the demo model and no prices", () => {
  const data = readFileSync(join(ROOT, "docs", "preview", "data.js"), "utf8");
  const models = JSON.parse(data.replace(/^export default /, "").replace(/;\s*$/, "")).demoModels;
  assert.ok(models.length >= 2);
  for (const m of models) {
    assert.match(m.id, /^demo-/);
    assert.equal(m.input, undefined);
    assert.equal(m.output, undefined);
  }
});

test("every picture the README shows is in the repository", () => {
  const readme = readFileSync(join(ROOT, "README.md"), "utf8");
  const shown = [...readme.matchAll(/(?:\]\(|src=")(docs\/[^)"\s]+)/g)].map((m) => m[1]);
  assert.ok(shown.length >= 7);
  for (const path of shown) assert.ok(existsSync(join(ROOT, path)), path);
});
