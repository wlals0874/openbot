import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const MOBILE = join(import.meta.dirname, "..", "apps", "mobile");
// The plugin and Babel are resolved as the mobile app resolves them.
const require = createRequire(join(MOBILE, "package.json"));
const CHAT = join(MOBILE, "src", "features", "chat");

function sources(dir: string, found: string[] = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) sources(path, found);
    else if (/\.tsx?$/.test(entry.name) && !/\.test\.|\.d\.ts$|\.generated\./.test(entry.name)) found.push(path);
  }
  return found;
}

// The worklets plugin turns each worklet declaration into `const name = factory([closure])`, read at
// that line. A worklet that calls one declared below it in the same file gets undefined in its closure:
// the module loads, tests that skip the plugin pass, and the call throws on the UI thread, which ends
// the app.
function forwardCalls(path: string) {
  const babel: typeof import("@babel/core") = require("@babel/core");
  const code =
    babel.transformSync(readFileSync(path, "utf8"), {
      babelrc: false,
      configFile: false,
      filename: path,
      presets: [[require.resolve("@babel/preset-typescript"), { isTSX: path.endsWith("x"), allExtensions: true }]],
      plugins: [[require.resolve("react-native-worklets/plugin"), {}]],
    })?.code ?? "";
  const declared = new Map<string, number>();
  const uses: { name: string; at: number; closure: string[] }[] = [];
  for (const match of code.matchAll(/^(?:export )?(?:const|let|var) (\w+) = function \w+Factory\(\[([^\]]*)\]\)/gm)) {
    declared.set(match[1] ?? "", match.index);
    uses.push({
      name: match[1] ?? "",
      at: match.index,
      closure: (match[2] ?? "")
        .split(",")
        .map((part) => part.trim())
        .slice(1),
    });
  }
  return uses.flatMap((use) =>
    use.closure
      .filter((name) => (declared.get(name) ?? -1) > use.at)
      .map((name) => `${relative(CHAT, path)}: ${use.name} calls ${name} before it is declared`),
  );
}

describe("mobile chat worklet order", () => {
  it("no worklet calls one declared below it", () => {
    const files = sources(CHAT).filter((path) => readFileSync(path, "utf8").includes("worklet"));
    expect(files.length).toBeGreaterThan(0);
    expect(files.flatMap(forwardCalls)).toEqual([]);
  }, 120_000);
});
