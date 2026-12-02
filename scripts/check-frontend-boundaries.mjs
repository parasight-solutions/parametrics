import { readdirSync, readFileSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const apps = fileURLToPath(new URL("../apps/", import.meta.url));
const violations = [];
const inside = (target, base) => {
  const relative = path.relative(base, target);
  return relative === "" || (!path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(".." + path.sep));
};

function* files(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const filename = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* files(filename);
    else yield filename;
  }
}

for (const app of ["client", "web"]) {
  const root = path.join(apps, app);
  const require = createRequire(path.join(root, "package.json"));
  const { parse } = createRequire(require.resolve("eslint"))("espree");
  const blocked = [path.join(apps, app === "client" ? "web" : "client"), path.join(apps, "shared")];
  for (const file of files(path.join(root, "src"))) {
    const check = (specifier, line) => {
      if (typeof specifier !== "string") return;
      const value = specifier.split(/[?#]/)[0];
      let target;
      if (value.startsWith(".")) target = path.resolve(path.dirname(file), value);
      else if (value.startsWith("/@fs/")) target = path.resolve(value.slice(5));
      else if (value.startsWith("/")) target = path.join(root, value);
      else if (path.isAbsolute(value)) target = value;
      else if (/^(?:apps\/)?(?:client|web|shared)\//.test(value)) target = path.join(apps, value.replace(/^apps\//, ""));
      else return;
      let resolved = target;
      try { resolved = realpathSync(target); } catch { /* extensionless and missing imports still have a lexical path */ }
      if (blocked.some((base) => inside(target, base) || inside(resolved, base))) {
        violations.push(`${path.relative(process.cwd(), file)}:${line}: ${specifier}`);
      }
    };
    if (/\.[cm]?jsx?$/.test(file)) {
      const ast = parse(readFileSync(file, "utf8"), {
        ecmaVersion: "latest", sourceType: "module", ecmaFeatures: { jsx: true }, loc: true,
      });
      const visit = (node) => {
        if (!node || typeof node !== "object") return;
        if (node.source) check(node.source.value ?? (node.source.expressions?.length === 0
          ? node.source.quasis[0].value.cooked : undefined), node.loc.start.line);
        if (node.type === "CallExpression" && node.callee.name === "require") check(node.arguments[0]?.value, node.loc.start.line);
        if (node.type === "NewExpression" && node.callee.name === "URL" &&
          node.arguments[1]?.object?.type === "MetaProperty" && node.arguments[1]?.property?.name === "url") {
          check(node.arguments[0]?.value, node.loc.start.line);
        }
        for (const value of Object.values(node)) {
          if (Array.isArray(value)) value.forEach(visit);
          else if (value?.type) visit(value);
        }
      };
      visit(ast);
    } else if (file.endsWith(".css")) {
      const css = readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
      for (const match of css.matchAll(/@(?:import|source)\s+(?:url\(\s*)?["']([^"']+)["']/g)) {
        check(match[1], css.slice(0, match.index).split("\n").length);
      }
    }
  }
}

if (violations.length) {
  console.error(violations.join("\n"));
  process.exitCode = 1;
} else console.log("Frontend import boundaries passed.");
