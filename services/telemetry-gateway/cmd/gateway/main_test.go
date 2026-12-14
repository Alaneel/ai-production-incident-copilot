package main

import "testing"

func TestGatewayTokenRequiresExplicitNonBlankValue(t *testing.T) {
	for _, value := range []string{"", "  \t"} {
		t.Setenv("TELEMETRY_GATEWAY_TOKEN", value)
		if _, err := gatewayToken(); err == nil {
			t.Fatal("missing or blank token must fail")
		}
	}
	t.Setenv("TELEMETRY_GATEWAY_TOKEN", "unit-test-token-value")
	got, err := gatewayToken()
	if err != nil || got != "unit-test-token-value" {
		t.Fatal("explicit token was not accepted unchanged")
	}
}
