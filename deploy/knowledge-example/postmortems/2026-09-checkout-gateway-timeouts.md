---
services: [checkout-api, payment-service]
tags: [timeout, retries, card-gateway]
updated: 2026-09-21
---

# 2026-09-18 checkout failures from card gateway timeouts

## Summary

For 37 minutes, 12% of checkouts failed. The card gateway slowed down, and checkout-api retried each call three times with no backoff, which tripled the load on payment-service.

## Root cause

A config change removed the retry budget from checkout-api. Retries amplified a partial gateway slowdown into a payment-service outage.

## What fixed it

Restoring the retry budget (one retry, 200 ms jittered backoff) and opening the circuit breaker to the card gateway.

## Follow-ups

- Alert on retry rate per downstream, not only on error rate.
- Keep the retry budget in the shared client library, not per-service config.
