# kiosko-plugin-waiting-room

A call display for waiting rooms: the ticket or patient code called and where to go (a room, a desk, a box), huge and readable from across the room, with the last calls under it. Calls come from a queue system, a receptionist's script or Home Assistant, through Kiosko's push API, an MQTT topic or a JSON list. Identifiers only, never names unless you allow it; calls leave the screen on their own.

A plugin for [Kiosko](https://github.com/kiosko-lcd/kiosko), the widget mosaic for small screens: USB panels, ESP32s, and any browser, so a TV with a Fire TV Stick or an old tablet in a clinic's waiting room works too.

![Now calling, on a bar](docs/now-bar.png)

## Install

In Kiosko, **Plugins → Install from npm** → `kiosko-plugin-waiting-room`, then restart Kiosko. Or from a terminal:

```sh
npm install --prefix ~/.config/kiosko/plugins kiosko-plugin-waiting-room
```

(macOS: `~/Library/Application Support/Kiosko/plugins`, Windows: `%APPDATA%\Kiosko\plugins`.)

Then **New page → Waiting room**: the latest call big, the ones before it beside or under it.

## Requirements

Something that says who is called and where to go, in one of three ways (see [Sending calls](#sending-calls)):

- **Kiosko's push API**, on the computer where Kiosko runs: a push name made in **Settings → Push** (`waiting-room` by default). A receptionist's button, a script, a queue system or Home Assistant on that computer posts calls with one `curl`.
- **An MQTT broker** your network already has (Mosquitto, Home Assistant's, EMQX…): calls published as JSON to a topic, from any machine.
- **A queue system that lists its calls as JSON** at an address on your network: Kiosko asks it every few seconds.

No sound: screens have none (see [Sound](#sound)).

## What it does on your machine

**Internet**: contacts only the ones you set in its options: the MQTT broker and the queue list's address. Pushes come in through Kiosko itself.

Nothing is sent anywhere else. Calls live in memory (and in Kiosko's own `push.json`, for pushes) and leave the screen after **A call stays for** (30 min by default).

## Widgets

### Now calling — `waiting-room/now`

The latest call, huge and readable from across the room: the ticket or code, an arrow, and where to go. A new call pulses calmly (three soft pulses in three seconds, never a flash) and stays framed for a while (**A new call stands out for**, 20 s); a second call of the same ticket says so. With no calls, a calm word to whoever waits.

The identifier and the destination are **never cut**: they shrink, or the destination takes a second line. A cut `A-04…` sends someone to the wrong door. The service and the note are help, and give way first.

![Now calling](docs/now.png) ![A second call, with a note](docs/now-recall.png)

![On a TV](docs/now-tv.png)

![Square](docs/now-square.png) ![Small](docs/now-small.png)

![After it stood out](docs/now-settled.png) ![No calls](docs/now-waiting.png)

| Option | Type | Default | |
|---|---|---|---|
| `pushName` | text | `waiting-room` | The push name made in Settings → Push. |
| `zones` | filter | | Only calls to these destinations, for a screen by one corridor: `Room*`, `Desk 1`, `!Bay*`. Empty: all. |
| `services` | filter | | Only calls of these services (`Radiology`, `Lab*`). Empty: all. |
| `maxAgeMs` | duration | 30 min | Then a call leaves the screen. A call can say its own (`ttlMs`). |
| `highlightMs` | duration | 20 s | How long a new call stays framed and lit. |
| `showService` | yes/no | yes | |
| `showNotes` | yes/no | yes | |
| `showNames` | yes/no | **no** | Health data: only where the waiting room's rules allow it. Off, a name sent with a call is never shown. |
| `maskIds` | yes/no | no | For codes that say more than a ticket: `12345678Z` → `•••••678Z`. |
| `idChars` | number | 3 | Characters left visible when masked. |
| `secondLanguage` | choice | none | The fixed words (Now calling, Please go to…) also in English, Spanish, German, Traditional or Simplified Chinese. Destinations stay as sent. |
| `alertOnCall` | yes/no | no | Each new call also full screen, as one of Kiosko's alerts, over everything while it stands out. |

![Bilingual](docs/now-bilingual.png)

### Recent calls — `waiting-room/recent`

The last calls, one a row: the ticket or code, where to go and when, every row at the same size, the newest marked. The same filters, so a screen can show only its corridor's destinations or one service. **Leave out the latest call** (`hideLatest`) when a Now calling tile beside it already shows it, as the *Waiting room* page does: then no row is marked, since the first one is an earlier call. **Show the heading** (`showHeading`) puts *Recent calls* over the list, in the second language too if one is set. The *Waiting room* page has both on, with five rows.

![Recent calls](docs/recent.png) ![Beside a Now calling tile](docs/recent-bar.png) ![Small](docs/recent-small.png)

Rows, layout (one line or detailed) and "+N more" as in every Kiosko list.

## Sending calls

A call is a JSON object:

```json
{ "id": "A-042", "to": "Consulta 3", "service": "Análisis", "note": "Traiga la tarjeta sanitaria" }
```

| Field | | Also read as |
|---|---|---|
| `id` | the ticket or code, up to 24 characters | `ticket`, `turn`, `number`, `code`, `call` |
| `to` | where to go, up to 48 | `zone`, `room`, `desk`, `window`, `box`, `destination`, `where`, `place` |
| `service` | optional: the queue or department | `queue`, `department` |
| `note` | optional, up to 120 | `text`, `message` |
| `action` | `call` (default), `recall`, `cancel`, `clear` | `recall: true`, `cancel: true` |
| `ttlMs` | optional: how long this one stays, up to a day | |
| `name` | read only so that it can be left out: shown only with **Show names** | `patient`, `person` |

- **The same ticket again** (a `call` or a `recall`) is its second call: the screen says so and lights it up again. A recall may leave `to` out: it keeps the destination.
- **The same number in two services** (`17` at Admissions and `17` in Paediatrics) are two calls.
- **`cancel`** takes a call off the screens (`{"id": "A-042", "action": "cancel"}`); with a `service`, only in that one.
- **`clear`** empties the board at the end of the day, or one service's (`{"action": "clear", "service": "Radiology"}`).
- Several at once: `{"calls": [ … ]}` or an array.

### From the computer where Kiosko runs: a push

Make the push name `waiting-room` in **Settings → Push**; Kiosko shows its token.

```sh
curl -X POST -H 'Authorization: Bearer <token>' -H 'Content-Type: application/json' \
  -d '{"id": "A-042", "to": "Consulta 3"}' http://127.0.0.1:7420/api/push/waiting-room
```

A button on the reception PC, when Kiosko runs there and the TV shows it as a [browser screen](https://github.com/kiosko-lcd/kiosko/blob/main/docs/browser-screens.md): `llamar.bat A-042 "Consulta 3"` (`curl` comes with Windows 10 and 11):

```bat
@echo off
rem llamar.bat A-042 "Consulta 3": calls a ticket to a room on the waiting room's screens.
set TOKEN=<token>
curl -s -X POST -H "Authorization: Bearer %TOKEN%" -H "Content-Type: application/json" ^
  -d "{\"id\":\"%~1\",\"to\":\"%~2\"}" http://127.0.0.1:7420/api/push/waiting-room
```

Python, with nothing to install:

```python
import json, urllib.request

def call(ticket, where, service=None):
    body = json.dumps({"id": ticket, "to": where, **({"service": service} if service else {})}).encode()
    req = urllib.request.Request("http://127.0.0.1:7420/api/push/waiting-room", data=body, method="POST",
                                 headers={"Authorization": "Bearer <token>", "Content-Type": "application/json"})
    urllib.request.urlopen(req, timeout=5)

call("A-042", "Consulta 3", "Medicina general")
```

Home Assistant on the same computer, a `rest_command` you call from an automation or a dashboard button:

```yaml
rest_command:
  waiting_room_call:
    url: http://127.0.0.1:7420/api/push/waiting-room
    method: POST
    headers:
      authorization: "Bearer <token>"
    content_type: application/json
    payload: '{"id": "{{ id }}", "to": "{{ to }}"}'
```

Kiosko keeps the last 240 pushes of the name (in memory and in its `push.json`); `DELETE /api/push/waiting-room` with the token forgets them.

### From any machine: MQTT

Kiosko's push API only takes requests from its own computer (its editor must not be open to the network). From the reception desk, a queue system or a nurse's station elsewhere, publish to an MQTT broker instead. In **Settings → Data sources → Calls by MQTT**: the broker (`mqtt://192.168.1.10:1883`, or `mqtts://…:8883` with TLS), the topic (`waiting-room/calls`; `+` and `#` work) and a user and password if the broker asks.

```sh
mosquitto_pub -h 192.168.1.10 -t waiting-room/calls -m '{"id": "B-113", "to": "Ventanilla 2"}'
```

Home Assistant: the `mqtt.publish` action with that topic and payload. Node-RED: an *mqtt out* node. A retained message (a broker replays it on subscribing) shows, but quietly: it isn't announced as a new call.

### From any machine: a queue system's list

If your queue system can say which calls stand now as JSON, Kiosko can ask it every few seconds: **Settings → Data sources → Calls from a queue system**, its address, a token if it asks for one (sent as `Authorization: Bearer`), and where things are in its answer:

```json
{ "calls": [ { "id": "A-042", "to": "Consulta 3", "service": "Análisis", "at": "2026-11-05T10:41:52Z" } ] }
```

The path to the list (`calls`, `$.data.items`…) and the field of each part are options; the time may be epoch seconds or milliseconds or ISO, and when there is none, it is when Kiosko first saw the call. A call that leaves the list leaves the screen. When the list can't be reached, the screens keep what they had (and Kiosko's log says so, once).

Pushes, MQTT and a list can be used together: the screens show one board.

## Data sources

### Calls by MQTT — `waiting-room/mqtt`

| Option | | |
|---|---|---|
| `url` | broker | `mqtt://host:1883` or `mqtts://host:8883`. Empty: no MQTT. |
| `topic` | text | `waiting-room/calls` |
| `username`, `password` | text, secret | if the broker asks |
| `insecureTls` | yes/no | advanced: with `mqtts`, accept a self-signed certificate |

It keeps the connection open and comes back by itself (1 s, then longer, up to a minute; 5 minutes after a refused password). A broker that is down shows nothing new, and takes nothing off the screens.

### Calls from a queue system — `waiting-room/queue`

| Option | | |
|---|---|---|
| `url` | address | of the JSON list. Empty: not used. |
| `token` | secret | sent as `Authorization: Bearer` |
| `list`, `idField`, `toField`, `serviceField`, `noteField`, `timeField` | text | where things are in the answer |

Asked every 5 seconds (at least 2).

Both have profiles: two brokers or two queue systems, each screen choosing its own.

## Privacy

A waiting room is health care: whoever sits there can read the screen. The plugin is built for that:

- **Identifiers only.** A name sent with a call is kept with it and **never shown** unless a screen turns on **Show names**, which only the waiting room's own rules can allow. Better still: don't send names.
- **Masking** for codes that say more than a ticket (a patient number, a document number): **Hide most of the identifier**.
- **Calls leave** after **A call stays for**, or their own `ttlMs`; `clear` and `DELETE /api/push/…` empty everything at the end of the day.
- **Nothing leaves the machine**: no cloud, no account, no analytics. The broker and the queue list are yours.
- **No text is read as markup** and control and direction-changing characters are removed, so a payload can't make `A-042` show as something else.

## Sound

There is none. USB panels have no speaker, and Kiosko's browser screens don't play sound today. The plugin makes a new call visible instead: framed, lit, three calm pulses, and **Each new call full screen** if wanted. If the waiting room needs a chime or a spoken call, the queue system's own speaker does it.

## Tried for real

- **In Kiosko 0.2.23** (a sandbox, the plugin linked and running isolated in its own process), with two screens: a TV (1280×720, Now calling with English as second language and Recent calls) and a square panel by Radiology (Now calling, services `Radiología*`). Calls sent with `curl` to the push API and published to **a real MQTT broker** (Aedes): a call, a call to Radiology (shown on both screens, alone on the second), a call by MQTT, a recall with a note, a cancellation (gone from both), a call carrying a name (not shown), a call of 5 s (gone on time), a wrong token (401), plain text sent as JSON (400), and the end-of-day clear. `scripts/e2e/sandbox-run.sh` does it again.
- **The MQTT client** against a broker in the tests: subscribing, a retained message, a refused password, the broker dropping the connection.
- **The queue list** against an HTTP server in the tests: the token, a server that fails (the calls stay), no address.
- **Every size and language**: a test paints both widgets at 8 sizes from 200×100 to 1880×440 in the five languages, with long identifiers and destinations, and checks that none is cut.
- Not tried: a real queue system's list (the format is yours to map), Mosquitto (its 2.x images couldn't read their configuration in this machine's rootless Docker; Aedes speaks the same MQTT 3.1.1), a real TV.

## Development

```sh
npm test            # call logic, MQTT, the queue list, widgets at every size and language
npm run check       # TypeScript
npm run build       # dist/index.js
node --conditions=source scripts/screenshots.ts            # docs/*.png
```

## License

MIT. See [NOTICE](NOTICE).
