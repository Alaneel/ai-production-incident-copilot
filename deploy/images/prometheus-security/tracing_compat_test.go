package tracing

import (
	"context"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/prometheus/common/promslog"
	"github.com/prometheus/prometheus/config"
	"go.opentelemetry.io/otel"
	collector "go.opentelemetry.io/proto/otlp/collector/trace/v1"
	"google.golang.org/grpc"
	"google.golang.org/protobuf/proto"
)

type traceReceiver struct {
	collector.UnimplementedTraceServiceServer
	received chan struct{}
}

func (s *traceReceiver) Export(ctx context.Context, req *collector.ExportTraceServiceRequest) (*collector.ExportTraceServiceResponse, error) {
	if len(req.ResourceSpans) > 0 {
		select {
		case s.received <- struct{}{}:
		default:
		}
	}
	return &collector.ExportTraceServiceResponse{}, nil
}
func TestExporterUpgradeEndToEnd(t *testing.T) {
	for _, kind := range []string{"http", "grpc"} {
		t.Run(kind, func(t *testing.T) {
			got := make(chan struct{}, 1)
			var endpoint string
			if kind == "http" {
				s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
					if r.URL.Path != "/v1/traces" {
						t.Errorf("unexpected path: %s", r.URL.Path)
					}
					body, err := io.ReadAll(r.Body)
					if err != nil {
						t.Errorf("read OTLP request: %v", err)
						return
					}
					var request collector.ExportTraceServiceRequest
					if err := proto.Unmarshal(body, &request); err != nil || len(request.ResourceSpans) == 0 {
						t.Errorf("invalid or empty OTLP request: %v", err)
						return
					}
					select {
					case got <- struct{}{}:
					default:
					}
					w.Header().Set("Content-Type", "application/x-protobuf")
					w.WriteHeader(http.StatusOK)
				}))
				defer s.Close()
				endpoint = strings.TrimPrefix(s.URL, "http://")
			} else {
				l, err := net.Listen("tcp", "127.0.0.1:0")
				if err != nil {
					t.Fatal(err)
				}
				g := grpc.NewServer()
				collector.RegisterTraceServiceServer(g, &traceReceiver{received: got})
				go g.Serve(l)
				defer g.Stop()
				endpoint = l.Addr().String()
			}
			client := config.TracingClientHTTP
			if kind == "grpc" {
				client = config.TracingClientGRPC
			}
			m := NewManager(promslog.NewNopLogger())
			err := m.ApplyConfig(&config.Config{TracingConfig: config.TracingConfig{Endpoint: endpoint, ClientType: client, Insecure: true, SamplingFraction: 1}})
			if err != nil {
				t.Fatal(err)
			}
			_, span := otel.Tracer("integration").Start(context.Background(), "upgrade-test")
			span.End()
			m.Stop()
			select {
			case <-got:
			case <-time.After(5 * time.Second):
				t.Fatal("no OTLP request received")
			}
		})
	}
}
