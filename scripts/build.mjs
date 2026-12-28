import { build, transform } from "esbuild";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

mkdirSync("dist", { recursive: true });

// Minify embedded UI assets cleanly into temporary generated module
const rawCss = readFileSync("src/ui/styles.css", "utf8");
const rawJs = readFileSync("src/ui/app.rawjs", "utf8");

const minCss = (await transform(rawCss, { loader: "css", minify: true, charset: "utf8" })).code;
const minJs = (await transform(rawJs, { loader: "js", minify: true, target: "es2022", charset: "utf8" })).code;

const assetPlugin = {
  name: "inline-minified-ui",
  setup(b) {
    b.onLoad({ filter: /styles\.css$/ }, () => ({
      contents: minCss,
      loader: "text",
    }));
    b.onLoad({ filter: /app\.rawjs$/ }, () => ({
      contents: minJs,
      loader: "text",
    }));
  },
};

await build({
  entryPoints: ["src/index.ts"],
  bundle: true,
  format: "esm",
  target: "es2022",
  platform: "neutral",
  mainFields: ["worker", "browser", "module", "main"],
  conditions: ["workerd", "worker", "browser"],
  external: ["cloudflare:workers"],
  plugins: [assetPlugin],
  outfile: "dist/worker.js",
  minify: true,
  charset: "utf8",
  sourcemap: false,
});

const size = readFileSync("dist/worker.js").length;
console.log(`Built dist/worker.js (${size} bytes)`);
