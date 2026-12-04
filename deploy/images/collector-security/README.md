# OpsPilot release collector 0.162.0

The official Collector Builder 0.162.0 produces exactly the five configured components: OTLP receiver (HTTP and gRPC), batch and memory limiter processors, debug and OTLP HTTP exporters. Environment/file/YAML providers retain local config loading. The existing trace pipeline config is unchanged. The distribution includes this configured feature set; it is not the complete upstream Contrib catalog.

Go 1.26.9, x/net 0.60.0 and gRPC 1.83.2 close known active HTTP/2 transport findings. All component/provider versions match the official 0.162 manifest; the generated module lock overrides OpenTelemetry SDK, trace, and log dependencies to 1.47.0 for GHSA-q7gw-24fr-5p69. The four official OCB-generated Go source files and actual `go.mod`/`go.sum` are frozen in this context; the final build performs no OCB generation or live dependency selection and uses readonly locks with SHA256 checks. Runtime covered-source notices retain exact versioned module ZIP URLs/hashes, collected license/NOTICE/COPYRIGHT/AUTHORS text and the frozen generated main-module source. Apache/MPL and all other upstream terms remain separate from first-party MIT.

Actual local binary/lock/version readback, image scans and full configured ingestion/query acceptance are recorded in the main release verification. This scoped distribution does not promise optional upstream Contrib components.


## Security updates

- **2026-12-03.** The module lock selects configgrpc and confighttp 1.71.0 for GHSA-vf52-ppm4-c35w.
- **2026-12-04.** The lock also selects exporterhelper 0.165.0, the release paired with 1.71.0, for GHSA-cx3c-rmcx-ff35. That raises the 16 other collector modules it requires from 0.162/1.68 to 0.165/1.71, plus `cenkalti/backoff/v7` 7.0.3. The five components stay at their OCB 0.162.0 versions.

The image was built natively on linux/arm64 as `opspilot-collector:0.162.0-security-20261204`, and the following were checked:

- the binary's embedded module versions;
- that the shipped `go.mod` matches the recipe;
- the component list: the OTLP receiver, batch and memory-limiter processors, and debug and OTLP/HTTP exporters;
- a test span sent over OTLP/HTTP through the fault-lab pipeline configuration, which reached a second instance standing in for Tempo. Both containers ran read-only, with all capabilities dropped, as uid 10001.

OTLP over gRPC was not exercised beyond the server starting. The image was not scanned, linux/amd64 was not built, and the fault-lab and Kubernetes acceptance were not repeated.

The Tempo image is still affected by both advisories. Its upstream source does not compile against the fixed collector modules, so it waits for a Tempo release that includes them.
