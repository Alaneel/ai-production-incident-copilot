// The console's own presentation modules, for tests that evaluate
// IncidentConsole.tsx directly. Components are compiled with the React a test
// supplies (real, or a hook double), so static rendering exercises real markup.
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import ts from "typescript";
import * as consoleDemo from "../app/console-demo.ts";
import * as evidenceTimeline from "../app/evidence-timeline.ts";
import * as lifecycle from "../app/incident-lifecycle.ts";
import * as incidentList from "../app/incident-list.ts";

const options = { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } };
const nativeRequire = createRequire(import.meta.url);
const components = ["EvidenceTimeline", "LifecycleRail", "ServiceFlow", "CommandPalette", "IncidentInbox", "CopyButton"];
const compiled = Object.fromEntries(await Promise.all(components.map(async name =>
  [name, ts.transpileModule(await readFile(new URL(`../app/${name}.tsx`, import.meta.url), "utf8"), options).outputText])));

export function consoleViewModules(react) {
  const modules = { "./console-demo": consoleDemo, "./evidence-timeline": evidenceTimeline, "./incident-lifecycle": lifecycle };
  const resolve = name => name === "react" ? react : name === "./incident-list" ? incidentList : modules[name] ?? nativeRequire(name);
  for (const name of components) {
    const exports = {};
    new Function("require", "exports", compiled[name])(resolve, exports);
    modules[`./${name}`] = exports;
  }
  return modules;
}
