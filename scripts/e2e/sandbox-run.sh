#!/usr/bin/env bash
# The call display in a real Kiosko: calls by push (curl) and by MQTT (a real broker, Aedes),
# frames of two screens after each step. Expects a Kiosko sandbox on $PORT with the plugin
# linked, the push name `waiting-room` with the token in $TOKEN_FILE, an MQTT source on
# 127.0.0.1:$MQTT_PORT topic clinica/llamadas/#, a screen `tv` (Now calling + Recent calls)
# and a screen `rx` (Now calling, services Radiología*). See the README's "Tried for real".
#
#   PORT=37495 MQTT_PORT=18883 TOKEN_FILE=… OUT=… scripts/e2e/sandbox-run.sh
set -euo pipefail
cd "$(dirname "$0")/../.."
: "${PORT:?}" "${MQTT_PORT:?}" "${TOKEN_FILE:?}" "${OUT:?}"
mkdir -p "$OUT"
API="http://127.0.0.1:$PORT"
push() { curl -s -o /dev/null -w "%{http_code}" -X POST -H "Authorization: Bearer $(cat "$TOKEN_FILE")" -H 'Content-Type: application/json' -d "$1" "$API/api/push/waiting-room"; }
mqtt() { node --conditions=source scripts/e2e/publish.ts 127.0.0.1 "$MQTT_PORT" "$1" "$2"; }
shot() { sleep "${2:-2}"; for s in tv rx; do curl -s -o "$OUT/$1-$s.png" "$API/api/screens/$s/frame.png"; done; echo "  → $OUT/$1-{tv,rx}.png"; }

echo "01 a call by push";            echo "   $(push '{"id":"A-041","to":"Consulta 3","service":"Medicina general"}')"; shot 01
echo "02 a Radiology call by push";  echo "   $(push '{"id":"C-007","to":"Radiología, sala 2","service":"Radiología"}')"; shot 02
echo "03 a call by MQTT";            mqtt clinica/llamadas/admision '{"id":"B-113","to":"Ventanilla 2","service":"Admisión"}'; shot 03
echo "04 a recall with a note";      echo "   $(push '{"id":"A-041","action":"recall","note":"Traiga su tarjeta sanitaria"}')"; shot 04
echo "05 the Radiology call cancelled"; echo "   $(push '{"id":"C-007","action":"cancel"}')"; shot 05
echo "06 a call that carries a name"; echo "   $(push '{"id":"A-042","to":"Box 2","service":"Enfermería","name":"Juan Pérez García"}')"; shot 06
echo "07 a call of 5 s (ttlMs), and after"; echo "   $(push '{"id":"X-1","to":"Box 9","ttlMs":5000}')"; shot 07a 1; shot 07b 7
echo "08 a wrong token: $(curl -s -o /dev/null -w '%{http_code}' -X POST -H 'Authorization: Bearer nope-nope-nope-nope' -d '{"id":"Z","to":"x"}' "$API/api/push/waiting-room")"
echo "09 plain text is not a call: $(push 'A-099 a consulta 9')"; shot 09
echo "10 the end of the day: clear"; echo "   $(push '{"action":"clear"}')"; mqtt clinica/llamadas/admision '{"action":"clear"}'; shot 10
