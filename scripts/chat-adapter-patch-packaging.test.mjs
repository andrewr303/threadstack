import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import {
  applyBundledDependencyPatches,
  createBundledInstallManifest,
  materializePublishManifest,
  selectBundledDependencyPatches,
} from "./prepare-bundled-package.mjs";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));
const rootPackage = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8"),
);
const serverPackage = JSON.parse(
  readFileSync(new URL("../server/package.json", import.meta.url), "utf8"),
);
const workspace = readFileSync(
  new URL("../pnpm-workspace.yaml", import.meta.url),
  "utf8",
);
const required = [
  ["@chat-adapter/discord", "4.39.0"],
  ["@chat-adapter/github", "4.39.0"],
  ["@chat-adapter/slack", "4.39.0"],
  ["@chat-adapter/teams", "4.39.0"],
  ["@chat-adapter/telegram", "4.39.0"],
  ["@discordjs/ws", "1.2.3", "2.0.4"],
];

for (const [name, version, directVersion = version] of required) {
  test(`published server retains the patched ${name}@${version} runtime`, () => {
    const published = materializePublishManifest(serverPackage);
    const installed = createBundledInstallManifest(
      published,
      serverPackage.bundleDependencies,
    );
    assert.equal(
      serverPackage.dependencies[name],
      directVersion,
      "the direct dependency must have an exact version",
    );
    assert.ok(
      serverPackage.bundleDependencies.includes(name),
      "npm consumers cannot apply this repository's pnpm patches",
    );
    assert.equal(
      installed.dependencies[name],
      directVersion,
      "release staging must install the runtime before patching",
    );
    if (name === "@discordjs/ws") {
      assert.equal(installed.overrides["discord.js@14"][name], version);
      assert.equal(published.overrides, undefined);
    }
    assert.ok(
      published.bundleDependencies.includes(name),
      "the patched runtime must remain in the published tarball",
    );
    const specifier = `${name}@${version}`;
    const patchPath = rootPackage.pnpm.patchedDependencies[specifier];
    assert.equal(typeof patchPath, "string");
    assert.ok(
      workspace.includes(`"${specifier}": ${patchPath}`),
      "both supported pnpm configuration paths must match",
    );
    // Parse the actual full patch, not merely its configured filename. This is
    // read-only; clean-package materialization is a separate qualification.
    execFileSync("git", ["apply", "--stat", patchPath], {
      cwd: repoRoot,
      stdio: "pipe",
    });
  });
}

test("release selection includes each chat runtime, ACPX and provider patch", (t) => {
  const destination = mkdtempSync(
    join(tmpdir(), "paperclip-chat-release-contract-"),
  );
  t.after(() => rmSync(destination, { recursive: true, force: true }));
  const directPatches = [
    ["acpx", "0.22.0"],
    ["@agentclientprotocol/claude-agent-acp", "0.73.0"],
    ["@agentclientprotocol/codex-acp", "1.6.2"],
  ];
  for (const name of [...serverPackage.bundleDependencies, "discord.js"]) {
    const version = name === "discord.js" ? "14.27.0" : serverPackage.dependencies[name];
    const directory = join(destination, "node_modules", name);
    mkdirSync(directory, { recursive: true });
    writeFileSync(
      join(directory, "package.json"),
      JSON.stringify({ name, version }),
    );
  }
  const gatewayDir = join(destination, "node_modules/discord.js/node_modules/@discordjs/ws");
  mkdirSync(gatewayDir, { recursive: true });
  writeFileSync(
    join(gatewayDir, "package.json"),
    JSON.stringify({ name: "@discordjs/ws", version: "1.2.3" }),
  );
  const selected = selectBundledDependencyPatches(
    destination,
    serverPackage.bundleDependencies,
    rootPackage.pnpm.patchedDependencies,
  );
  assert.deepEqual(
    selected.map(({ specifier }) => specifier).sort(),
    [...required, ...directPatches].map(([name, version]) => `${name}@${version}`).sort(),
  );
  assert.equal(
    selected.find(({ packageName }) => packageName === "@discordjs/ws").packageDir,
    realpathSync(gatewayDir),
  );
  writeFileSync(
    join(gatewayDir, "package.json"),
    JSON.stringify({
      name: "@discordjs/ws",
      version: "1.2.4",
    }),
  );
  assert.throws(
    () =>
      selectBundledDependencyPatches(
        destination,
        serverPackage.bundleDependencies,
        rootPackage.pnpm.patchedDependencies,
      ),
    /installed @discordjs\/ws@1\.2\.4/,
  );
});

test("only the adapter's nested gateway receives the retirement patch", (t) => {
  const destination = mkdtempSync(join(tmpdir(), "paperclip-discord-gateway-"));
  t.after(() => rmSync(destination, { recursive: true, force: true }));
  const modules = join(destination, "node_modules");
  const adapter = join(modules, "@chat-adapter/discord");
  const discord = join(adapter, "node_modules/discord.js");
  const direct = join(modules, "@discordjs/ws");
  const nested = join(discord, "node_modules/@discordjs/ws");
  for (const [directory, name, version] of [
    [adapter, "@chat-adapter/discord", "4.39.0"],
    [discord, "discord.js", "14.27.0"],
    [direct, "@discordjs/ws", "2.0.4"],
    [nested, "@discordjs/ws", "1.2.3"],
  ]) {
    mkdirSync(directory, { recursive: true });
    writeFileSync(join(directory, "package.json"), JSON.stringify({ name, version }));
  }
  for (const directory of [direct, nested]) writeFileSync(join(directory, "marker"), "before\n");
  writeFileSync(join(destination, "package.json"), JSON.stringify({
    pnpm: { patchedDependencies: { "@discordjs/ws@1.2.3": "gateway.patch" } },
  }));
  writeFileSync(join(destination, "gateway.patch"), "--- a/marker\n+++ b/marker\n@@ -1 +1 @@\n-before\n+after\n");
  const bundled = ["@chat-adapter/discord", "@discordjs/ws"];
  applyBundledDependencyPatches(destination, bundled, destination);
  assert.equal(readFileSync(join(nested, "marker"), "utf8"), "after\n");
  assert.equal(readFileSync(join(direct, "marker"), "utf8"), "before\n");
  rmSync(nested, { recursive: true });
  assert.throws(() => applyBundledDependencyPatches(destination, bundled, destination), /installed @discordjs\/ws@2\.0\.4/);
  symlinkSync(direct, nested, "junction");
  assert.throws(() => applyBundledDependencyPatches(destination, bundled, destination), /linked bundled Discord dependency/);
});
