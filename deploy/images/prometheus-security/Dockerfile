# Same upstream server source; only reviewed compiler/security module updates.
FROM golang:1.27.5-alpine@sha256:116c17d8c68fa18fe4d06e6701246279c4640780f2b45d91282fa33b3bc8e3b1 AS build
ENV GOTOOLCHAIN=local GOWORK=off CGO_ENABLED=0 GOMAXPROCS=4 GOTELEMETRY=off
WORKDIR /src
RUN test "$(go env GOVERSION)" = go1.27.5 \
    && wget -O /tmp/upstream.tar.gz https://api.github.com/repos/prometheus/prometheus/tarball/5241a27fe3c6983549fccc32f6e65917408c63cd \
    && echo '86915195a800d177ed905100e1e9da642ca625dcecbd7d9806f34ba94485ab3b  /tmp/upstream.tar.gz' | sha256sum -c - \
    && tar -xzf /tmp/upstream.tar.gz --strip-components=1 -C /src \
    && rm /tmp/upstream.tar.gz
RUN wget -O /tmp/upstream-ui.tar.gz https://github.com/prometheus/prometheus/releases/download/v3.15.0/prometheus-web-ui-3.15.0.tar.gz \
    && echo 'fa8c918ed05e3f89e232e9b69eccd6ed074602cd9e8a2cab7a92bec9651974ae  /tmp/upstream-ui.tar.gz' | sha256sum -c - \
    && tar -xzf /tmp/upstream-ui.tar.gz -C /src/web/ui \
    && rm /tmp/upstream-ui.tar.gz
COPY prepare-ui.sh /tmp/prepare-ui.sh
RUN sh /tmp/prepare-ui.sh
# Apply upstream OTel semantic-convention fix (prometheus/prometheus@b541432).
# Refuse unexpected source rather than silently patching a different version.
RUN test "$(grep -c 'semconv/v1.43.0' tracing/tracing.go)" = 1 \
    && sed -i 's|semconv/v1.43.0|semconv/v1.45.0|' tracing/tracing.go
COPY go.mod go.sum ./
RUN --mount=type=cache,id=opspilot-public-sidecar-modules-20261014,target=/go/pkg/mod --mount=type=cache,id=opspilot-public-sidecar-build-20261014,target=/root/.cache/go-build GOFLAGS=-mod=readonly go mod download && GOFLAGS=-mod=readonly go mod verify
COPY tracing_compat_test.go /src/tracing/otel_upgrade_integration_test.go
RUN --mount=type=cache,id=opspilot-public-sidecar-modules-20261014,target=/go/pkg/mod --mount=type=cache,id=opspilot-public-sidecar-build-20261014,target=/root/.cache/go-build GOFLAGS=-mod=readonly go test -count=1 -run 'TestExporterUpgradeEndToEnd|TestInstallingNewTracerProvider|TestTracerProviderShutdown' ./tracing
RUN --mount=type=cache,id=opspilot-public-sidecar-modules-20261014,target=/go/pkg/mod --mount=type=cache,id=opspilot-public-sidecar-build-20261014,target=/root/.cache/go-build GOWORK=off CGO_ENABLED=0 go build -p=2 -mod=readonly -buildvcs=false -trimpath -tags=netgo,builtinassets -ldflags="-s -w -X github.com/prometheus/common/version.Version=3.15.0 -X github.com/prometheus/common/version.Revision=5241a27fe3c6983549fccc32f6e65917408c63cd" -o /out/prometheus ./cmd/prometheus \
    && GOWORK=off CGO_ENABLED=0 go build -p=2 -mod=readonly -buildvcs=false -trimpath -ldflags="-s -w -X github.com/prometheus/common/version.Version=3.15.0 -X github.com/prometheus/common/version.Revision=5241a27fe3c6983549fccc32f6e65917408c63cd" -o /out/promtool ./cmd/promtool
RUN echo '54458b31f2e70ee03bb1e3ea25d4fe89b7cd93798145a5e0f91e4c9a3d15766f  go.mod' | sha256sum -c - && echo 'e112058e212b796c5b431e72377abee803f41ac694c8f90a52664ba42c1c4af5  go.sum' | sha256sum -c -
RUN cp go.mod /out/go.mod && cp go.sum /out/go.sum
COPY collect-module-notices.go /tmp/collect-module-notices.go
RUN --mount=type=cache,id=opspilot-public-sidecar-modules-20261014,target=/go/pkg/mod --mount=type=cache,id=opspilot-public-sidecar-build-20261014,target=/root/.cache/go-build GOFLAGS=-mod=readonly go run /tmp/collect-module-notices.go /out/module-notices /out/prometheus /out/promtool
FROM prom/prometheus:v3.15.0@sha256:efd719c99d83b060d9daefdcf00360461adf279f45ef5391f8d111892118753e
COPY --from=build /out/prometheus /bin/prometheus
COPY --from=build /out/promtool /bin/promtool
COPY LICENSE /usr/share/doc/opspilot-sidecar/LICENSE
COPY NOTICE /usr/share/doc/opspilot-sidecar/NOTICE
COPY --from=build /src/web/ui/static/react-app/static/js/main.5b2d3908.js.LICENSE.txt /usr/share/doc/opspilot-sidecar/UI-LICENSE.txt
COPY --from=build /src/web/ui/static/mantine-ui/assets/third-party-licenses.txt /usr/share/doc/opspilot-sidecar/UI-Mantine-LICENSES.txt
COPY --from=build /usr/local/go/LICENSE /usr/share/doc/opspilot-sidecar/Go-LICENSE
COPY --from=build /usr/local/go/PATENTS /usr/share/doc/opspilot-sidecar/Go-PATENTS
COPY --from=build /out/go.mod /out/go.sum /usr/share/doc/opspilot-sidecar/
LABEL dev.opspilot.upstream.commit="5241a27fe3c6983549fccc32f6e65917408c63cd" dev.opspilot.compiler="go1.27.5"
COPY --from=build /out/module-notices /usr/share/doc/opspilot-sidecar/module-notices
COPY Dockerfile source-lock.json /usr/share/doc/opspilot-sidecar/source/
