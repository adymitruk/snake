import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectDir = path.resolve(__dirname, "..");

const shareUrl = fs.readFileSync(path.join(projectDir, "share-url.txt"), "utf8").trim();
const css = fs.readFileSync(path.join(projectDir, "style.css"), "utf8");
const htmlTemplate = fs.readFileSync(path.join(projectDir, "index.html"), "utf8");

const jsOrder = [
  "src/event-store.js",
  "src/species.js",
  "src/slices/wfl1-start-game.js",
  "src/slices/wfl2-steer-snake.js",
  "src/slices/wfl3-move-and-eat.js",
  "src/slices/wfl4-pause-resume.js",
  "src/slices/wfl5-end-and-score.js",
  "src/enhanced-renderer.js",
  "src/gamepad.js",
  "src/touch.js",
  "src/app.js",
];

function stripModuleSyntax(source) {
  return source
    .replace(/^\s*import\s+[\s\S]*?\s+from\s+["'][^"']+["'];\s*$/gm, "")
    .replace(/^\s*export\s+(?=(?:async\s+)?(?:function|class|const|let|var)\b)/gm, "")
    .trim();
}

const bundledJs = [
  "(() => {",
  '  "use strict";',
  ...jsOrder.map((rel) => {
    const raw = fs.readFileSync(path.join(projectDir, rel), "utf8");
    return `\n  // --- ${rel} ---\n` + stripModuleSyntax(raw);
  }),
  "})();",
]
  .join("\n")
  .replace(/<\/script/gi, "<\\/script");

const safeShareUrl = shareUrl
  .replace(/&/g, "&amp;")
  .replace(/"/g, "&quot;")
  .replace(/</g, "&lt;")
  .replace(/>/g, "&gt;");

let outHtml = htmlTemplate;

// Inline CSS (replace external link or existing inline style)
if (/<link rel="stylesheet" href="style\.css">/.test(outHtml)) {
  outHtml = outHtml.replace(
    /<link rel="stylesheet" href="style\.css">/,
    `<style>\n${css.trim()}\n  </style>`
  );
} else {
  outHtml = outHtml.replace(
    /<style>[\s\S]*?<\/style>/,
    `<style>\n${css.trim()}\n  </style>`
  );
}

// Update live EMD button in topbar
outHtml = outHtml.replace(
  /<a\b[^>]*>View EMD[^<]*<\/a>/,
  `<a id="btn-live-emd" class="btn btn-primary" href="${safeShareUrl}" target="_blank" rel="noopener">View EMD on eventmodeling.ai</a>`
);

// Inline bundled JS (replace module script or existing inline bundle)
const inlineScriptTag = `<script>\n${bundledJs}\n  </script>`;
if (/<script type="module" src="src\/app\.js"><\/script>/.test(outHtml)) {
  outHtml = outHtml.replace(/<script type="module" src="src\/app\.js"><\/script>/, inlineScriptTag);
} else {
  outHtml = outHtml.replace(
    /<script>\n\(\(\) => \{[\s\S]*?\}\)\(\);\n\s*<\/script>/,
    inlineScriptTag
  );
}

fs.writeFileSync(path.join(projectDir, "index.html"), outHtml, "utf8");
console.log("Built self-contained static", path.join(projectDir, "index.html"), `(${outHtml.length} bytes)`);
