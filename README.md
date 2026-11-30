# Program Capacity Service

A financing program has a credit limit. An approved invoice reserves part of it, a repayment releases it.
This service keeps that balance up to date, from an HTTP API and from treasury messages in Kafka.

## How to run

You need Docker, git and curl. Ports 3000, 5432 and 29092 must be free
(or set `APP_HOST_PORT`, `POSTGRES_HOST_PORT`, `KAFKA_HOST_PORT` before `./demo.sh`).

```bash
git clone https://github.com/wood-bison/program-capacity-service.git
cd program-capacity-service
./demo.sh
```

`demo.sh` starts Postgres, Kafka and the service in Docker, then shows a short scenario step by step:
an invoice reserves money, part is repaid over HTTP, the rest is repaid through a Kafka message,
and the program balance is back where it started.

Stop everything: `docker compose down -v`.

## Try the API yourself

Open Swagger at <http://localhost:3000/docs>. The browser asks for a login: type any user name
and paste an access token (a JWT) as the password. Swagger then sends this token with every request.

`demo.sh` prints a token at the end, or get a new one:

```bash
docker compose exec -T app node dist/cli/token.js
```

Demo programs: `prg-usd-1`, `prg-eur-1`, `prg-jpy-1`.

## Test

You need Node 26 (see `.nvmrc`) and Docker.

```bash
npm ci
npm run lint && npm run typecheck
npm test            # unit tests
npm run test:e2e    # API and Kafka tests with real Postgres and Kafka in Docker
```

## API

Every route needs `Authorization: Bearer <token>`. Amounts are strings: `{"amount": "1250.10", "currency": "EUR"}`.

| Route                                                           | What it does                                                    |
| --------------------------------------------------------------- | --------------------------------------------------------------- |
| `POST /v1/programs/:programId/reservations`                     | reserve capacity for an invoice (`201`, or `200` if sent again) |
| `POST /v1/programs/:programId/reservations/:invoiceId/releases` | release all or part of it (`201`, or `200` if sent again)       |
| `GET /v1/programs/:programId/reservations/:invoiceId`           | a reservation and its releases                                  |
| `GET /v1/programs/:programId/availability`                      | limit, reserved, available                                      |
| `GET /health/live`, `/health/ready`, `/metrics`                 | health checks and Prometheus metrics                            |

Errors look like `{code, message, details, requestId}`: `400` broken JSON, `401` no valid token,
`404` not found, `409` not enough capacity or the same id with other data, `422` invalid data,
`503` database not available.

## Kafka

| Topic               | Direction | What                                                                               |
| ------------------- | --------- | ---------------------------------------------------------------------------------- |
| `treasury.capacity` | in        | `PROGRAM_UPSERTED`, `INVOICE_REPAID`, `PROGRAM_RECONCILIATION` (key = `programId`) |
| `capacity.events`   | out       | reservations created, released, adjusted; program updated                          |
| `capacity.dlq`      | out       | messages that cannot be processed, with the reason in the headers                  |

An incoming message, key `prg-usd-1` (`version` is required for the two program messages):

```json
{
  "messageId": "5f0c6a52-1d1e-4c47-9a57-0f6b8a1d2c11",
  "type": "INVOICE_REPAID",
  "programId": "prg-usd-1",
  "occurredAt": "2026-11-30T10:00:00Z",
  "payload": { "invoiceId": "inv-1", "releaseId": "repay-1" }
}
```

- A message is processed once: its `messageId` is saved in the same database transaction, and the offset is committed after it.
- Events go out through an outbox table, so none is lost. One can be sent twice; consumers skip repeats by `eventId`.
- A repayment that arrives before its reservation goes to the DLQ. Send it again later:
  `docker compose exec -T app node dist/cli/dlq-replay.js --reason RESERVATION_NOT_FOUND`.

## Assumptions

- Programs come only from the treasury (Kafka). There is no endpoint to create them.
- Money is stored in minor units. A reservation in another currency is converted at the stored rate, rounded up.
- A partial release frees the same share of the reserved program amount, rounded down. The last release frees the rest.
- Parallel reservations never go over the limit: each one changes the program row with
  `UPDATE ... WHERE limit - reserved >= amount`.
- A reconciliation snapshot updates limits and amounts, but does not create or delete reservations.
- Any valid token can call any route. There are no roles.
- Health checks and metrics also need a token, because the task asks for all endpoints to be authenticated.

Settings are in `.env.example`. To see traces in Jaeger, start with
`OTEL_EXPORTER_OTLP_ENDPOINT=http://jaeger:4318 docker compose --profile tracing up -d` and open <http://localhost:16686>.

## Project layout

```
src/capacity/     reservations, releases, reconciliation (api, application, domain, database access)
src/messaging/    Kafka consumer, outbox, dead letters
src/fx/           currency conversion
src/common/       errors, logging, money, shutdown
test/             API and Kafka tests
```
