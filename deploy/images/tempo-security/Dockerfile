# Same upstream server source; only reviewed compiler/security module updates.
FROM golang:1.26.12-alpine@sha256:d8fb4fff81351d1107e8cf6e1e542e556dcb78bb55e70631c65813e4a4e685dd AS build
ENV GOTOOLCHAIN=local GOWORK=off CGO_ENABLED=0 GOMAXPROCS=4 GOTELEMETRY=off
WORKDIR /src
RUN test "$(go env GOVERSION)" = go1.26.12 \
    && wget -O /tmp/upstream.tar.gz https://api.github.com/repos/grafana/tempo/tarball/f0f3ed59197bfe9f54f3b0f8015ccca112f9e544 \
    && echo '129c0cae5964ce9f02391157ab096a9b68c9bc3185257f6d82d622cbd298d9ba  /tmp/upstream.tar.gz' | sha256sum -c - \
    && tar -xzf /tmp/upstream.tar.gz --strip-components=1 -C /src \
    && rm /tmp/upstream.tar.gz
COPY go.mod go.sum ./
RUN --mount=type=cache,id=opspilot-public-sidecar-modules-20261014,target=/go/pkg/mod --mount=type=cache,id=opspilot-public-sidecar-build-20261014,target=/root/.cache/go-build GOFLAGS=-mod=readonly go mod download && GOFLAGS=-mod=readonly go mod verify
RUN --mount=type=cache,id=opspilot-public-sidecar-modules-20261014,target=/go/pkg/mod --mount=type=cache,id=opspilot-public-sidecar-build-20261014,target=/root/.cache/go-build GOWORK=off CGO_ENABLED=0 go build -p=2 -mod=readonly -buildvcs=false -trimpath -tags=netgo -ldflags="-s -w -X main.Version=2.10.8 -X main.Revision=f0f3ed59197bfe9f54f3b0f8015ccca112f9e544 -X main.Branch=opspilot-security" -o /out/tempo ./cmd/tempo
RUN echo 'a33c5508d2bc4551651ec4539de47bbf096615c274d2465939ec143816a175a2  go.mod' | sha256sum -c - && echo '4d9bbe771c5eb1c60f3b42204514513e71167cf1cf5fc1a7cf92941d3353aec2  go.sum' | sha256sum -c -
RUN cp go.mod /out/go.mod && cp go.sum /out/go.sum
COPY collect-module-notices.go /tmp/collect-module-notices.go
RUN --mount=type=cache,id=opspilot-public-sidecar-modules-20261014,target=/go/pkg/mod --mount=type=cache,id=opspilot-public-sidecar-build-20261014,target=/root/.cache/go-build GOFLAGS=-mod=readonly go run /tmp/collect-module-notices.go /out/module-notices /out/tempo
FROM grafana/tempo:2.10.8@sha256:f0561deb1c68ec44d6e6e7e4487f30106c4e5e768642077695b37958b105812a
COPY --from=build /out/tempo /tempo
COPY LICENSE /usr/share/doc/opspilot-sidecar/LICENSE
COPY --from=build /usr/local/go/LICENSE /usr/share/doc/opspilot-sidecar/Go-LICENSE
COPY --from=build /usr/local/go/PATENTS /usr/share/doc/opspilot-sidecar/Go-PATENTS
COPY --from=build /out/go.mod /out/go.sum /usr/share/doc/opspilot-sidecar/
LABEL dev.opspilot.upstream.commit="f0f3ed59197bfe9f54f3b0f8015ccca112f9e544" dev.opspilot.compiler="go1.26.12"
COPY --from=build /out/module-notices /usr/share/doc/opspilot-sidecar/module-notices
COPY Dockerfile source-lock.json /usr/share/doc/opspilot-sidecar/source/
