#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

API="http://localhost:${APP_HOST_PORT:-3000}"
PROGRAM="prg-usd-1"
INVOICE="inv-demo-$(date +%s)"

step() { printf '\n\033[1m%s\033[0m\n' "$1"; }

show() {
  if command -v python3 >/dev/null; then
    python3 -c 'import json,sys
data = json.load(sys.stdin)
keys = sys.argv[1].split(",")
for key in keys:
    value = data.get(key)
    if isinstance(value, dict) and "amount" in value:
        value = value["amount"] + " " + value["currency"]
    print("  " + key + ": " + str(value))' "$1"
  else
    cat
    echo
  fi
}

call() {
  local method=$1 path=$2 body=${3:-}
  local args=(-s -X "$method" "$API$path" -H "Authorization: Bearer $TOKEN")
  if [ -n "$body" ]; then args+=(-H "Content-Type: application/json" -d "$body"); fi
  curl "${args[@]}"
}

step "1. Start Postgres, Kafka and the service (first run takes a few minutes)"
docker compose up --build --wait

step "2. Get a test access token"
TOKEN=$(docker compose exec -T app node dist/cli/token.js)
echo "  done"

step "3. Program $PROGRAM before"
call GET "/v1/programs/$PROGRAM/availability" | show currency,limit,reserved,available

step "4. Reserve 1250.10 EUR for invoice $INVOICE (converted to USD)"
call POST "/v1/programs/$PROGRAM/reservations" \
  "{\"invoiceId\":\"$INVOICE\",\"amount\":\"1250.10\",\"currency\":\"EUR\"}" |
  show status,invoiceAmount,programAmount,remaining

step "5. Repay 250.10 EUR over HTTP"
call POST "/v1/programs/$PROGRAM/reservations/$INVOICE/releases" \
  "{\"releaseId\":\"rel-1\",\"amount\":\"250.10\",\"currency\":\"EUR\"}" |
  show releaseId,invoiceAmount,programAmount

step "6. The treasury repays the rest through Kafka"
docker compose exec -T app node dist/cli/kafka-produce.js --repay "$PROGRAM:$INVOICE" | sed 's/^/  /'
for _ in $(seq 1 30); do
  RESERVATION=$(call GET "/v1/programs/$PROGRAM/reservations/$INVOICE")
  [[ $RESERVATION == *'"status":"RELEASED"'* ]] && break
  sleep 1
done

step "7. Invoice $INVOICE after both repayments"
call GET "/v1/programs/$PROGRAM/reservations/$INVOICE" | show status,closeReason,remaining

step "8. Program $PROGRAM after"
call GET "/v1/programs/$PROGRAM/availability" | show currency,limit,reserved,available

step "Done"
echo "  Swagger: $API/docs  (user: any name, password: the token below)"
echo "  Token:   $TOKEN"
echo "  Stop:    docker compose down -v"
