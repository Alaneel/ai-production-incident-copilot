FROM golang:1.26.9-alpine@sha256:3082400e369fa24d5fc60bca20edab3f6d604e0c5a690ec66b295eff4dd87ade AS build
ENV GOTOOLCHAIN=local CGO_ENABLED=0 GOWORK=off GOMAXPROCS=4 GOTELEMETRY=off
WORKDIR /src/collector
COPY generated/*.go ./
COPY go.mod go.sum LICENSE ./
RUN --mount=type=cache,id=opspilot-public-sidecar-modules-20261014,target=/go/pkg/mod --mount=type=cache,id=opspilot-public-sidecar-build-20261014,target=/root/.cache/go-build test "$(go env GOVERSION)" = go1.26.9 \
    && GOFLAGS=-mod=readonly go mod download && GOFLAGS=-mod=readonly go mod verify \
    && go build -p=2 -mod=readonly -buildvcs=false -trimpath -ldflags='-s -w' -o /out/otelcol-opspilot . \
    && echo 'bdb8011dbbfea6940663de40fc5e7740a4cc7d18990786048157eabbff07ea9e  go.mod' | sha256sum -c - && echo 'f6f70bd19c8ba81d4e494149a58a70e9007d81f8ff1649c01f3f088fb7bec895  go.sum' | sha256sum -c -
COPY collect-module-notices.go /tmp/collect-module-notices.go
RUN --mount=type=cache,id=opspilot-public-sidecar-modules-20261014,target=/go/pkg/mod --mount=type=cache,id=opspilot-public-sidecar-build-20261014,target=/root/.cache/go-build GOFLAGS=-mod=readonly go run /tmp/collect-module-notices.go /out/module-notices /out/otelcol-opspilot
FROM otel/opentelemetry-collector-contrib:0.162.0@sha256:39923a8e431bd1f57be82411999d389fcfe40857492e4365456d97a4c1f74be6
COPY --from=build /out/otelcol-opspilot /otelcol-contrib
COPY LICENSE /usr/share/doc/opspilot-sidecar/LICENSE
COPY --from=build /usr/local/go/LICENSE /usr/share/doc/opspilot-sidecar/Go-LICENSE
COPY --from=build /usr/local/go/PATENTS /usr/share/doc/opspilot-sidecar/Go-PATENTS
COPY --from=build /src/collector/go.mod /src/collector/go.sum /usr/share/doc/opspilot-sidecar/
COPY builder-config.yaml generated-source-manifest.json /usr/share/doc/opspilot-sidecar/
LABEL dev.opspilot.distribution="configured-five-component-pipeline" dev.opspilot.compiler="go1.26.9"
COPY --from=build /out/module-notices /usr/share/doc/opspilot-sidecar/module-notices
COPY Dockerfile builder-config.yaml generated-source-manifest.json /usr/share/doc/opspilot-sidecar/source/
COPY generated/*.go /usr/share/doc/opspilot-sidecar/source/generated/
