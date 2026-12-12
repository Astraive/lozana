import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { checkDocLinks } from "./check-doc-links.mjs";

function withTempRepo(fn) {
  const dir = mkdtempSync(join(tmpdir(), "lozana-doc-links-"));
  try {
    fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("valid markdown and HTML relative paths pass", () => {
  withTempRepo((root) => {
    mkdirSync(join(root, "docs", "assets"), { recursive: true });
    writeFileSync(join(root, "LICENSE"), "MIT\n");
    writeFileSync(join(root, "docs", "assets", "loza.svg"), "<svg></svg>\n");
    writeFileSync(
      join(root, "README.md"),
      '<img src="docs/assets/loza.svg" alt="Loza">\n[MIT](LICENSE)\n',
    );
    writeFileSync(join(root, "docs", "report.md"), "See [LICENSE](../LICENSE).\n");

    const result = checkDocLinks(root);
    assert.equal(result.total, 3);
    assert.deepEqual(result.broken, []);
  });
});

test("broken HTML src and subdirectory root-relative links fail", () => {
  withTempRepo((root) => {
    mkdirSync(join(root, "docs"), { recursive: true });
    writeFileSync(join(root, "LICENSE"), "MIT\n");
    writeFileSync(
      join(root, "README.md"),
      '<img src="../assets/branding/loza.svg" alt="Loza">\n[MIT](../LICENSE)\n',
    );
    writeFileSync(join(root, "docs", "report.md"), "See [LICENSE](LICENSE).\n");

    const result = checkDocLinks(root);
    assert.equal(result.total, 3);
    assert.deepEqual(result.broken, [
      "README.md:1 -> ../assets/branding/loza.svg",
      "README.md:2 -> ../LICENSE",
      "docs/report.md:1 -> LICENSE",
    ]);
  });
});
