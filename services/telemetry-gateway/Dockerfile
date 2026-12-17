FROM golang:1.26.12-alpine@sha256:d8fb4fff81351d1107e8cf6e1e542e556dcb78bb55e70631c65813e4a4e685dd AS build
ENV GOTOOLCHAIN=local
WORKDIR /src
COPY services/telemetry-gateway/go.mod .
COPY services/telemetry-gateway/cmd ./cmd
COPY services/telemetry-gateway/internal ./internal
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /gateway ./cmd/gateway

FROM gcr.io/distroless/static-debian12:nonroot@sha256:afa5c872c891853ca7fcf1f12c3edb23f7eeef36189728842dd51042ff57f7ab
COPY --from=build /gateway /gateway
# Presets selectable with TELEMETRY_SIGNAL_PROFILE=/etc/opspilot/signal-profiles/<name>.json
COPY deploy/signal-profiles /etc/opspilot/signal-profiles
COPY LICENSE THIRD_PARTY_NOTICES.md /usr/share/doc/opspilot/
EXPOSE 8081
ENTRYPOINT ["/gateway"]
