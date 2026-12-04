# Dependency security — 2026-10-14 UTC release candidate

The [pre-remediation snapshot](dependency-security-before-remediation.md) remains historical evidence. This record describes the patched, exact release graph; no forced audit fix or downgrade was used.

## Applied fixes and reproducibility

| Scope | Before | Current release inputs |
|---|---|---|
| Console/platform | Next 16.2.6, React/RSC 19.2.6, Vite 8.0.13 and older vinext/Cloudflare tooling | Next 16.4.0, React/RSC 19.2.8, Vite 8.3.4, Vinext 1.1.0, Wrangler 4.150.0; exact npm integrity lock, patched compatible transitive overrides |
| Python service runtime | checkpoint-postgres 3.1.0, SDK 0.4.2, urllib3 2.7.0 | checkpoint-postgres 3.1.1, SDK 0.4.4, urllib3 2.8.0; SHA256 runtime/build/test/fault-lab locks |
| Python tools/runtime | pip 24.2, pytest 8.4.2, CPython 3.13.0 | pip 26.2.1, pytest 9.0.3, CPython 3.13.16 |
| Gateway | Observed Go 1.25.6; floating Docker builder 1.23 | Exact Go 1.26.9 in go.mod, CI and digest-pinned Docker builder; local vet/race/build and actual binary metadata verified |
| Local container dependencies | Floating database/base images and older observability versions | Exact tag+manifest digests, including PostgreSQL 17.11/Redis 7.4.11; isolated real-dependency checks and local image scans are separately recorded |

The Postgres checkpoint fix follows the [namespace advisory](https://github.com/langchain-ai/langgraph/security/advisories/GHSA-47pj-3jcm-6whg); the SDK fix follows [custom-auth action handling](https://github.com/langchain-ai/langgraph/security/advisories/GHSA-fvww-7h3r-vfhp); urllib3 uses the retrieved 2.8.0 fixed boundary, including [proxy TLS handling](https://github.com/urllib3/urllib3/security/advisories/GHSA-8988-9cw3-xx77). A newer checkpoint-postgres 3.1.3 would require checkpoint 4.3+, conflicting with the intentionally unchanged LangGraph 1.2.9/checkpoint 4.1.1 graph. The minimum fixed compatible versions resolved cleanly and passed the behavioral suite.

The additional npm overrides address the actual nested Babel, PostCSS, URI, expansion, websocket, compression, image and esbuild findings. Vite/Cloudflare secure versions changed 83 nested package records; the installed graph matches the regenerated lock and all 209 original frontend tests remain. The upgraded Vinext output imports `cloudflare:workers`; HTML tests now run the real local workerd runtime rather than using Node to impersonate that platform. [Release validation](release-verification-2026-10-13.md) separates local observed checks from future hosted CI.

## 2026-11-27 UTC Dependabot remediation

GitHub reported 22 open alerts on `main`, all opened 2026-11-10. Each was fixed at the smallest change that reaches a patched release at least two weeks old:

| Alerts | Where | Change |
|---|---|---|
| `undici` ×5 (4 High) | `package-lock.json`, via `miniflare` | Override `undici@^7` → 7.30.2 |
| `fast-uri` ×4 | `package-lock.json`, via `ajv` | Existing override 3.1.8 → 3.1.9 |
| `minimatch` ×1 | `package-lock.json`, via `@typescript-eslint/typescript-estree` | Override `minimatch@^10` → 11.0.7 (upstream `typescript-eslint` 8.73 moved to minimatch 11); adds `@isaacs/nonrecursive-glob-match` 1.1.0, BlueOak-1.0.0 |
| `go-jose/v4` ×6 (2 High) | Loki and Tempo recipe `go.mod` | v4.1.4 → v4.1.9 |
| `otlptrace` exporters ×6 (Low) | Loki and Tempo recipe `go.mod` | v1.44.0 / v1.43.0 → v1.47.0, matching the already-pinned OpenTelemetry SDK |

The Go updates were resolved with `go get` against the pinned upstream source archives inside the digest-pinned Go 1.26.9 builder; only the listed modules changed. Both images were then rebuilt on linux/arm64 (`opspilot-loki:3.7.8-security-20261127`, `opspilot-tempo:2.10.8-security-20261127`), the binaries' embedded module versions were read back, and each started as UID 10001 and answered `/ready` on loopback. The image IDs and lock hashes are bound in [`container-images.lock.json`](../container-images.lock.json). The images were not scanned, published or deployed, and the fault-lab matrix was not re-run on them. The 220 frontend tests and lint pass on the new npm graph.

## 2026-11-27 UTC Redis recipe: withdrawn zlib package replaced

The Redis recipe pinned Alpine v3.21 `zlib-1.3.2-r1.apk` by URL and SHA-256. Alpine replaced it with `zlib 1.4-r0` on 2026-11-06 UTC and the pinned URL then returned 404 for both architectures, so the recipe, and `docker compose up --build` on a clean machine, stopped building. No alert reported this; it was found by running the Compose build.

`packages.lock` now pins the v3.21 `zlib 1.4-r0` packages, whose vendor recipe lists CVE-2026-4738 as fixed in that revision. The image was rebuilt as `opspilot-redis:7.4.11-security-20261127` on linux/arm64 and, under emulation, linux/amd64; both passed the URL, SHA-256 and Alpine signature checks. On arm64 the installed package set, the inherited server, CLI and entrypoint hashes and a locked-down start (no network, read-only root, no capabilities, uid 999) with `PING`, `SET`/`GET` and an AOF rewrite were checked. The new image was **not** scanned, and the earlier 26-check persistence validation and Compose acceptance were not repeated. The official `7.4.11-alpine` tag has since been rebuilt and `7.4.12-alpine` exists; neither was validated, and moving the parent is still to do. The [recipe record](../deploy/images/redis-security/README.md) has the details.

A pin by URL to a distribution mirror fails this way whenever the distribution publishes a newer revision. The postgres and Grafana recipes pin v3.24 `zlib 1.4-r0` the same way and were still served on this date.

## 2026-11-27 UTC Redis recipe: rebased on the official 7.4.12 image

The Redis recipe now builds on `redis:7.4.12-alpine@sha256:7f7d30b7…287fbe` (Alpine 3.22.8, main supported until 2027-05-01). It replaces the unpatched `7.4.11-alpine` digest on Alpine 3.21, whose support ended on 2026-11-01. The new parent's OpenSSL `3.5.9-r0` already carries the upstream fixes for the ten CVEs that the v3.21 `3.3.7-r2` pin backported, so the OpenSSL pins are gone. Neither the rebuilt `7.4.11-alpine` nor `7.4.12-alpine` ships zlib 1.4-r0; both have `1.3.2-r1`. So `packages.lock` still pins one package for aarch64 and x86_64: the v3.22 `zlib 1.4-r0` (CVE-2026-4738). That pin will return 404 when Alpine publishes a newer zlib revision, as the earlier one did.

The image was rebuilt as `opspilot-redis:7.4.12-security-20261127`, natively on linux/arm64 and under emulation on linux/amd64. On both architectures:

- the package set differs from the parent only in zlib;
- the server, CLI, entrypoint and container configuration equal the parent's;
- a locked-down start (no network, read-only root, no capabilities, uid 999) passed `PING`, `SET`/`GET`, an AOF rewrite and an AOF read-back after a restart. On amd64 this ran under QEMU.

A `docker compose up --build` stack reported `"task_state":"redis"`. The Helm chart's optional Redis now defaults to the same upstream digest, which still ships zlib 1.3.2-r1.

Alpine 3.22's later OpenSSL revisions `3.5.9-r1` and `-r2` fix seven Low-severity CVEs. They are not in the parent and are deliberately not pinned. The new image was **not** scanned, and the 26-check persistence validation and Kubernetes acceptance were not run. The [recipe record](../deploy/images/redis-security/README.md) has the details. The Redis row in the qualification table below still describes the 2026-10-14 image.

## 2026-11-28 UTC PostgreSQL recipe: names corrected

The PostgreSQL recipe's image title, license directory and `dev.*` labels still carried names from the recipe it was adapted from: `TPP local PostgreSQL 17.11 security derivative`, `/usr/local/share/licenses/tpp-postgres-helper/` and `dev.tpp.*`. They now use OpsPilot's names, and the image is tagged `opspilot-postgres:17.11-security-20261128`. Nothing else in the recipe changed.

The linux/arm64 rebuild matches the previous `…-20261121` image file for file. The server, entrypoint, gosu, zlib and container configuration are identical. Three things differ:

- the license directory's name;
- a build timestamp in `/var/log/apk.log`;
- the mode of the four license files, now 0644. The previous image had 0600, from the checkout it was built in.

The image started the way Compose starts it, kept its data across a restart and passed a compressed dump/restore. The linux/amd64 build could not be checked locally, because the Go toolchain crashes under Docker Desktop's emulator; CI builds the recipe natively on x86_64. The image was not scanned. The PostgreSQL row in the qualification table below still describes the 2026-10-14 image. The [recipe record](../deploy/images/postgres-security/README.md) has the details.

## 2026-12-04 UTC Go recipe Dependabot alerts

GitHub reported five open alerts in the Go image recipes. One was fixed, three wait for Tempo upstream, and one was dismissed:

| Alert | Where | Disposition |
|---|---|---|
| `exporterhelper` < 0.164.0, GHSA-cx3c-rmcx-ff35 (Medium) | Collector | **Fixed.** The lock selects 0.165.0, the release paired with the configgrpc/confighttp 1.71.0 already in it. |
| `configgrpc` and `confighttp` < 1.71.0, GHSA-vf52-ppm4-c35w (High ×2) | Tempo | **Open.** Waits for a Tempo release. |
| `exporterhelper` < 0.164.0, GHSA-cx3c-rmcx-ff35 (Medium) | Tempo | **Open.** Waits for a Tempo release. |
| `moby/moby/v2` < 2.0.0-beta.25, GHSA-6m9p-4h64-m6vh (Medium) | Loki | **Dismissed** as vulnerable code not used. |

**Collector.** The change and its checks are in the [recipe record](../deploy/images/collector-security/README.md). The image `opspilot-collector:0.162.0-security-20261204` was built natively on linux/arm64. A test span sent over OTLP/HTTP through the fault-lab pipeline configuration was delivered. The image was not scanned, and the fault-lab and Kubernetes acceptance were not repeated.

**Tempo.** Tempo 2.10.8 pins the collector at 0.150. Two approaches were tried, and neither builds:

- Raising only the three alerted modules fails inside the collector's own `otlpreceiver` and contrib `ottl` 0.150 packages.
- Raising every collector and contrib module in lockstep to 0.165 fails in Tempo's own `modules/distributor/receiver/shim.go`, whose receiver configuration fields changed.

This recipe keeps upstream server source unchanged, so it was not patched. No Tempo release uses the fixed modules yet: 2.10.10 and 3.1.1 pin collector 0.150 and 0.153. Tempo's `main` already has them, and on 2026-12-03 upstream opened the backports for the 2.10 branch: grafana/tempo#8557 (configgrpc) and grafana/tempo#8558 (confighttp). Once a 2.10 release with them exists, the recipe should move to it.

Until then, the affected OTLP receivers on 4317 and 4318 are reachable only on the Compose network. Compose publishes only Tempo's query port 3200, on loopback. Any container on that network can still reach them.

**Loki.** `github.com/moby/moby/v2` is required only by Loki's `clients/cmd/docker-driver`. It is not linked into the `loki` binary this recipe builds: `go version -m` lists no moby module, and `cmd/loki` imports none of its packages. The advisory concerns encrypted Swarm overlay networks. Raising the module to 2.0.0-beta.25 would also move 63 other modules and raise the `go` directive to 1.26.8. 41 of those modules are linked into the binary, among them memberlist, the Prometheus client, bbolt and the AWS SDK. So the module was left as it is and the alert was dismissed as "vulnerable code not actually used".

## 2026-12-04 UTC npm license inventory refreshed

The [installed npm license inventory](../LICENSES/npm-install-license-inventory.json) no longer matched `package-lock.json`. 12 of its 501 entries named versions the lock had already replaced:

- Next.js and its packages at 16.4.0, and React, React DOM and `react-server-dom-webpack` at 19.2.8. The lock has had Next.js 16.4.5 since 2026-11-17 and React 19.2.9 since 2026-11-11, before the inventory was last committed.
- `ws` 8.22.0, `cross-spawn` 7.0.6, `minimatch` 11.0.7 and `terser` 5.51.2, which the npm security updates of 2026-12-02 and 2026-12-03 changed only in the lock.

The inventory was regenerated from a clean `npm ci --ignore-scripts` install of the current lock on macOS arm64, which is the basis of the existing file. There is one entry for each lock path installed on that platform, and each entry takes its license from the lock. Only those 12 entries changed, and every license is unchanged. Nothing checks this file automatically, so a dependency change must regenerate it.

Native `npm audit` reported no advisories for the current lock on 2026-12-04 UTC. That includes no record for `braces 3.0.3`, which is still in the graph. Why npm no longer reports it was not investigated, so the braces disposition below still applies. The Console/platform row in the table above still describes the 2026-10-14 release candidate.

## Remaining unfixed build advisory: conditionally mitigated

Final native `npm audit` reports **eight High inherited package records, zero Critical/Moderate/Low**. These eight records reduce to one vulnerable package/advisory: `braces 3.0.3`, [CVE-2026-93687 / GHSA-vfj7-8cjw-p6xm](https://github.com/advisories/GHSA-vfj7-8cjw-p6xm). The reviewed affected range is <= 3.0.3, no patched version is listed, and the official registry's latest remains 3.0.3. The vulnerable upstream package has not been declared fixed. `fflate 0.8.3` removed its separate malformed-ZIP finding; forced npm suggestions to downgrade Next/Vinext were rejected.

Observed call paths:

- `eslint-config-next → @next/eslint-plugin-next → fast-glob`: `get-root-dirs.js` derives patterns from repository lint settings.
- `vinext → vite-plugin-commonjs → vite-plugin-dynamic-import → fast-glob`: the Vite transform's `globFiles` derives patterns from source AST import expressions and configured extensions.
- `fast-glob` calls `micromatch.braces(pattern, {expand:true})`; micromatch invokes braces' recursive compile/expand walkers.

Those inputs are repository source/configuration at build or lint time. Application request handlers expose no glob/build input endpoint. The [release build guard](../build/release-bundle-boundary.ts) refuses these five build-tool packages in every emitted chunk's modules and external/dynamic imports. It also checks nested and Windows paths; [regressions](../tests/release-bundle-boundary.test.mjs) cover each denied package. The actual production build and lexical bundle scan show no such runtime package references.

Local maintainer builds use reviewed source and a loopback development server. Pull-request CI can execute untrusted fork source: ephemeral disposable runners, read-only permissions, no provider/deployment secrets and a 20-minute job timeout bound its residual denial-of-service exposure. An untrusted contributor can still exhaust or fail their isolated build job; braces remains affected. The production graph guard verifies the current reviewed bundle, not an arbitrary fork. Do not provide remote builds or pattern processing to untrusted users. If that boundary changes, this disposition becomes a release blocker. Future upstream fixes must be reviewed and locked rather than suppressing advisory output.

## Security coverage and limits

A complete graph export to OSV was rejected by automatic approval review; it was not executed or retried. Current validation uses the authorized native npm result and local checks. An independent offline comparison of 695 graph records/686 unique versions against the previously retrieved primary advisory cache found 150 affected rows no longer matching final versions, two removed, and only braces still matching; it had no comparison errors. This establishes closure of prior findings, not absence of newly published advisories. The independent fresh local Trivy database scan covered all 686 unique graph versions: 617 npm versions (one High braces match), 68 actual third-party Python distributions (zero matches), and one actual compiled Go 1.26.9 stdlib SBOM entry (zero matches). No graph metadata was exported. The raw Mach-O filesystem scanner is unsupported and is not reported as passing; the Go SBOM is derived from actual binary build metadata plus the verified absence of third-party modules. Container OS/native/image scans remain separate gates.

Package version matches and npm inherited records are different units and do not prove exploitability. No global severity downgrade or zero-vulnerability claim is made. The container OS/native library, host runtime and provider platform scopes require their own evidence; static package scans do not prove application authorization or model safety. Keep [local development boundaries](../SECURITY.md), [API authorization](api-authorization.md), and the explicit production gaps in the README.

## Exact current container qualification

All eleven current Linux arm64 image IDs were scanned locally with Trivy 0.75.0 against the database updated **2026-10-14 07:11:52 UTC** (downloaded 13:07:06 UTC). The scan used only the local Docker image source, disabled telemetry, registry fallback and database updates, retained raw unsuppressed findings, and checked that the database hash stayed fixed. Container recipes and actual IDs are recorded in the [image lock](../container-images.lock.json).

| Actual runtime scope | Raw residual findings and disposition |
|---|---|
| Three Python images | Each has 0 Critical, 44 High, 58 Medium, 61 Low and 1 Unknown OS records. Their 50/50/37 installed Python distributions have zero matches. Eight unique OS High IDs are retained: systemd-homed and Perl Archive::Tar/Pod::Text components are absent; infocmp remains installed, with no first-party invocation found; app ELF linkage has no libacl. Privileged mount/nsenter conditions are mitigated only within the actual nonroot, cap-drop-ALL, no-new-privileges, read-only Compose configuration, with no privileged workflow or inherited cgroup descriptor. Nonroot alone is not the argument. |
| Python installer artifacts | Global/venv pip and unused build tools are removed; CPython's dormant `ensurepip/_bundled/pip-26.2.1-py3-none-any.whl` remains. Its archived vendors include msgpack 1.1.2, setuptools 70.3.0 and urllib3 2.7.0 with known findings. There is no application installer/shell endpoint; activating the archive manually is outside the verified application scope. Installed-package scans do not prove compressed artifacts clean. Build/test pip vendors are a separate affected, ephemeral trusted-input scope. |
| Go gateway | No Go package matches in the actual Linux binary; tzdata 2026b has one Unknown update record. Earlier native Mach-O scanning was unsupported; the Linux evidence is separate. |
| PostgreSQL 17.11 derivative | Server/entrypoint stay unchanged; signed zlib and same-source gosu/compiler dependencies are patched. One Unknown x/sys Windows `NewNTUnicodeString` record remains; the affected Windows package/function is absent from the actual Linux helper. |
| Redis 7.4.11 derivative | Same server/CLI/entrypoint; signed same-branch SSL/zlib patches. Zero findings at all severities. Alpine 3.21 main support ends 2026-11-01, requiring a publication-time support review; Redis retains RSALv2/SSPLv1. |
| Collector / Prometheus / Tempo / Loki derivatives | Exact unchanged upstream server source, frozen selected Go locks and linked-module notices/source retrieval; Go 1.26.9 (Prometheus upstream requires 1.27.2). The scoped Collector retains exactly the five configured components, not full Contrib parity. Both Prometheus UIs and JS notices were actually served. |
| Go sidecar residuals | OpenPGP records remain visible, but the affected package functions are absent in each exact binary. Tempo/Loki each retain 2 Medium and 4 Low OpenTelemetry records: affected functions can be linked. The two Medium log/TLS findings are conditionally mitigated by the current trace-only pipeline and actual environment without affected env-only log/TLS exporter configuration; this is not function absence. The four Low records share CVE-2026-81870, trace-exporter configuration logging: internal Info logger verbosity and diagnostic output have not been verified, so this scope remains **UNVERIFIED**. Future log/TLS configurations require the SDK fix first. Tempo additionally has a tzdata update record. |
| Grafana 12.4.13 derivative | Signed zlib revision fixed, all 11,551 UI files and server/CLI/config hashes unchanged. Two raw High Tempo version records remain: the exact embedded source already has the upstream fixes and only Tempo protobuf/client functions are linked; affected Tempo server/query/storage functions are absent. One OpenPGP record is similarly function-absent. This exact-binary disposition does not declare the package version generally clean. |

The current packaged Compose stack passed **39/39** checks, including real PG/Redis telemetry, pool failure/recovery, HTTP/SSE restart persistence, both Prometheus UIs, oversized Tempo query rejection, four Grafana external-update/analytics flags, actual container restrictions and allowed/denied browser origins. These runtime conditions bind only the proven configuration-dependent mitigations; they do not verify internal trace-exporter logger verbosity or close the Low configuration-logging finding. Two current Kind rollouts failed because Docker storage filled; no Kubernetes fault check ran, so these Compose-bound dispositions are not automatically Kubernetes acceptance.

The primary [Grafana Tempo query advisory](https://grafana.com/security/security-advisories/cve-2026-21728/) and [secret handling advisory](https://grafana.com/security/security-advisories/cve-2026-28377/) were compared against immutable embedded source and actual ELF functions. OpenTelemetry's [TLS configuration advisory](https://github.com/open-telemetry/opentelemetry-go/security/advisories/GHSA-w34q-cm8f-9c5x), [log backpressure advisory](https://github.com/open-telemetry/opentelemetry-go/security/advisories/GHSA-hjf4-fphr-2h65) and [diagnostics advisory](https://github.com/open-telemetry/opentelemetry-go/security/advisories/GHSA-8wmf-6v46-5gfg) remain explicit configuration conditions. No global suppression or zero-vulnerability claim is made.
