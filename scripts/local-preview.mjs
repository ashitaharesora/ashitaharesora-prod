import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

// A private copy prevents preview fixtures or generated pages entering source.
// This script never calls fetch:cms, GitHub Actions, Git, or a deployment API.
const checkout = fileURLToPath(new URL("../", import.meta.url));
const options = process.argv.slice(2);
function option(name, fallback) {
  const index = options.indexOf(name);
  if (index === -1) return fallback;
  if (!options[index + 1] || options[index + 1].startsWith("--")) throw new Error(`${name} の値が必要です。`);
  return options[index + 1];
}
const source = path.resolve(option("--source", checkout));
const port = Number(option("--port", "8812"));
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("port は1〜65535で指定してください。");
const withSamples = options.includes("--cms-samples");
const directory = await fs.mkdtemp(path.join(os.tmpdir(), "seasonal-v2-preview-"));

try {
  await fs.cp(source, directory, { recursive: true, filter: file => {
    const name = path.basename(file);
    return ![".git", ".github", "node_modules", "tests", ".DS_Store"].includes(name)
      && !name.startsWith(".env") && !name.startsWith("金沢市の税理士");
  } });
  if (withSamples) {
    const samples = JSON.parse(await fs.readFile(new URL("../tests/fixtures/cms-samples.json", import.meta.url)));
    await fs.mkdir(path.join(directory, "assets/data"), { recursive: true });
    for (const [endpoint, data] of Object.entries(samples)) {
      await fs.writeFile(path.join(directory, "assets/data", `${endpoint === "column" ? "blogs" : endpoint}.json`), JSON.stringify(data));
    }
    await fs.symlink(path.join(checkout, "node_modules"), path.join(directory, "node_modules"), "dir");
    const result = spawnSync(process.execPath, ["scripts/build-pages.mjs"], { cwd: directory, encoding: "utf8" });
    if (result.status !== 0) throw new Error(result.stderr || result.stdout);
  }
} catch (error) {
  await fs.rm(directory, { recursive: true, force: true });
  throw error;
}

const types = {
  ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png",
  ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".woff": "font/woff", ".woff2": "font/woff2",
};
const server = http.createServer(async (request, response) => {
  try {
    if (!["GET", "HEAD"].includes(request.method)) {
      response.writeHead(405, { Allow: "GET, HEAD" }).end();
      return;
    }
    let pathname = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
    pathname = pathname.replace(/^\/ashitaharesora-dev\//, "/");
    const segments = pathname.split("/");
    if (segments.some(segment => segment.startsWith(".") || ["node_modules", "scripts", "templates", "tests"].includes(segment))) {
      response.writeHead(404).end();
      return;
    }
    let filename = path.resolve(directory, `.${pathname}`);
    if (!filename.startsWith(`${directory}${path.sep}`) && filename !== directory) {
      response.writeHead(404).end();
      return;
    }
    if ((await fs.stat(filename)).isDirectory()) filename = path.join(filename, "index.html");
    const content = await fs.readFile(filename);
    response.writeHead(200, {
      "Content-Type": types[path.extname(filename).toLowerCase()] || "application/octet-stream",
      "Content-Length": content.length,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    });
    response.end(request.method === "HEAD" ? undefined : content);
  } catch (error) {
    response.writeHead(error.code === "ENOENT" || error.code === "ENOTDIR" ? 404 : 400).end();
  }
});
server.once("error", async error => {
  console.error(error.message);
  await fs.rm(directory, { recursive: true, force: true });
  process.exitCode = 1;
});
server.listen(port, "127.0.0.1", () => {
  console.log(`Local preview: http://127.0.0.1:${port}/`);
  console.log(`Source: ${source}`);
  console.log(`Preview copy: ${directory}`);
  if (withSamples) console.log(`CMS samples: /news/preview-text/ and /works/preview-richtext/ (synthetic data only)`);
  console.log("Stop: Ctrl+C");
});
for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => {
  server.close(async () => {
    await fs.rm(directory, { recursive: true, force: true });
    process.exit(0);
  });
});
