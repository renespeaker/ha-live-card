# Wer ist wo (ha-live-card)

Die Familien-Livekarte für Home Assistant, gebaut für ein Wall Panel (1280 × 1024, quer): alle auf einer echten Landkarte, in Worten, wo jemand ist und seit wann, wann jemand zu Hause ist und wer am schnellsten an Schule oder KiTa ist.

![Vorschau mit Beispieldaten, hell](docs/vorschau.png)

![Vorschau mit Beispieldaten, dunkel](docs/vorschau-dunkel.png)

![Antippen einer Person: Detailansicht](docs/vorschau-detail.png)

*Vorschau mit Beispieldaten (echte Zonen, ausgedachter Tag).*

Gleiches Aussehen wie die anderen Wall-Panel-Karten, hell und dunkel, siehe [docs/design-system.md](docs/design-system.md).

## Was die Karte zeigt

- **Kopf:** das Wichtigste in einem Satz, zum Beispiel „Tom kommt in 9 Minuten nach Hause“, „Anna ist gerade bei KiTa angekommen“ oder „Alle sind zu Hause“.
- **Landkarte (OpenStreetMap):** jede Person als runder Punkt in ihrer Farbe (oder mit ihrem Bild aus Home Assistant), mit kleinem Pfeil in Fahrtrichtung. Wer unterwegs ist, zieht eine **Spur der letzten Stunde** hinter sich her. Deine Zonen erscheinen als gestrichelte Kreise mit Namen. Der Ausschnitt stellt sich von selbst so ein, dass alle zu sehen sind. Mit dem Finger verschieben und mit + / − zoomen geht auch; nach zwei Minuten oder mit „Alle“ springt die Karte zurück.
- **Zuletzt** (oben rechts auf der Karte): die letzten Ankünfte und Abfahrten von heute, zum Beispiel „16:52 Anna ist bei Innenstadt angekommen“.
- **Brücken** (unten links, nur wenn jemand auf dem Heimweg ist): Lage auf deinen Brücken oder Engstellen aus deinen Waze-Strecken (frei, zäh, Stau gegenüber den letzten 24 Stunden), dazu optional ein Webcam-Standbild und wer gerade wo drüber fährt. Überschrift per `bridges_title` änderbar.
- **Rechts eine Kachel pro Person:** Ort oder Zone, seit wann, Entfernung von zu Hause, auf dem Heimweg „kommt in 9 Min.“, der nächste Termin von heute aus dem Kalender, Akku (rot unter 20 %) und ob der Standort vom iPhone oder iPad kommt.
- **Antippen einer Person** (Kachel oder Punkt): die Karte zoomt auf sie, links stehen Entfernung, Heimweg, Akku, Termin und der ganze Tag als Liste. Schließt sich nach 90 Sekunden von selbst.
- **Heute** (unten): wer von 6 bis 22 Uhr wann wo war, unterwegs schraffiert.
- **Wer holt ab** (unten rechts): für Schule und KiTa, wer von den Fahrern gerade am schnellsten dort ist. Ab zu Hause mit deiner Waze-Zeit, von unterwegs aus der Luftlinie geschätzt („ca.“).

## Einbau über HACS

1. HACS → Menü oben rechts → **Benutzerdefinierte Repositories**.
2. `https://github.com/renespeaker/ha-live-card` eintragen, Typ **Dashboard**.
3. „Wer ist wo“ herunterladen und den Browser neu laden.

Ohne HACS: `dist/ha-live-card.js` nach `/config/www/` kopieren und unter Einstellungen → Dashboards → Ressourcen als `/local/ha-live-card.js` (JavaScript-Modul) eintragen.

## Ansicht anlegen

Die Karte braucht eine Ansicht vom Typ **Panel (eine Karte)**. Die fertige Ansicht für unser Haus steht in [examples/wandpanel.yaml](examples/wandpanel.yaml). Das Wichtigste:

```yaml
type: custom:ha-live-card
theme: auto
persons:
  - person: person.tom
    name: Tom
    battery: sensor.iphone_tom_battery_level
    waze: sensor.waze_heimweg_tom
    calendar: calendar.tom
  - person: person.mia
    tracker: device_tracker.ipad_mia
    home_only: true
```

### Einstellungen je Person

| Feld | Pflicht | Bedeutung |
|---|---|---|
| `person` | ja | Die Person aus Home Assistant (Einstellungen → Personen) |
| `name` | nein | Anzeigename, sonst der erste Name aus Home Assistant |
| `color` | nein | Farbe, sonst der Reihe nach Violett, Braun, Grün, Terrakotta, … wie in `ha-cal-card` |
| `tracker` | nein | Ein bestimmtes Gerät statt der Person nehmen. Sinnvoll, wenn der Person mehrere alte Tracker zugeordnet sind, die sich gegenseitig überholen |
| `home_only` | nein | `true` für Geräte, die meist zu Hause bleiben (iPads der Kinder): nur „Zuhause“ oder „nicht zu Hause“, kein Punkt unterwegs |
| `battery` | nein | Akku-Sensor in Prozent |
| `waze` | nein | Waze-Strecke von der Person nach Hause (siehe unten). Ohne schätzt die Karte aus der Luftlinie |
| `calendar` | nein | Kalender, dessen nächster Termin von heute unter dem Namen steht |
| `address` | nein | Sensor mit Adresse (z. B. „Geocodierter Standort“ der App) für unterwegs außerhalb von Zonen |
| `device` | nein | Wort für die Quelle, Standard „iPhone“ bzw. bei `home_only` „iPad“ |
| `picture` | nein | Bild-URL, `false` für den Buchstaben statt des Bilds aus Home Assistant |

### Weitere Einstellungen

| Feld | Standard | Bedeutung |
|---|---|---|
| `title` | Wer ist wo | Titel im Kopf |
| `theme` | light | `light`, `dark` oder `auto` (folgt Home Assistant) |
| `zones` | alle | Nur diese Zonen zeigen |
| `hide_zones` | – | Diese Zonen ausblenden. Alarmzonen (Name mit „Alarm“) und Zonen über `max_zone_radius` (1500 m, z. B. ganze Städte) sind schon aus |
| `zone_names` | – | Andere Namen für Zonen, z. B. `zone.bnlw: Büro` |
| `transit_zones` | – | Zonen, in denen man nur durchfährt (Brücken): zählen als „unterwegs“, nicht als Ankunft |
| `always_show` | – | Zonen, die immer im Ausschnitt liegen sollen |
| `pickup` | – | Orte für „Wer holt ab“: `name`, `zone`, `child`, `from_home` (Waze-Sensor ab Zuhause), `drivers` |
| `bridges` | – | Brücken: `name`, `zone`, `sensor` (eine Waze-Strecke, die darüber führt), optional `image` |
| `show_bridges` | auto | `always`, sonst nur wenn jemand auf dem Heimweg ist |
| `bridges_title` | Brücken | Überschrift des Brücken-Felds |
| `bridges_image` | shown | `hidden`: Webcam-Bild anfangs aus. Antippen von „Bild an/aus“ im Brücken-Feld schaltet es um, der Browser merkt sich die Wahl |
| `events` | 3 | Wie viele Ankünfte/Abfahrten oben rechts stehen |
| `track_minutes` | 60 | Länge der Spur |
| `day_start` / `day_end` | 6 / 22 | Zeitraum der Leiste „Heute“ |
| `max_zoom` | 16 | Wie nah die Karte höchstens heranzoomt |
| `tiles` | OpenStreetMap | Eigene Kachel-Adresse mit `{z}`, `{x}`, `{y}` |
| `attribution` | © OpenStreetMap-Mitwirkende | Quellenhinweis zur Kachel-Adresse |
| `dark_filter` | – | CSS-Filter für die Karte im dunklen Thema |

## Heimweg mit Waze

Für „kommt in 9 Min.“ braucht jede Person eine eigene Waze-Strecke **von der Person nach Hause**. Waze nimmt eine Person direkt als Start und fährt bei jeder Abfrage von ihrem aktuellen Standort los:

1. Einstellungen → Geräte & Dienste → Integration hinzufügen → **Waze Travel Time**.
2. Name `Waze Heimweg Tom`, Start `person.tom`, Ziel `zone.home`, Region **Europa**.
3. Dasselbe für Anna (`person.anna`).
4. Bei beiden Einträgen ⋮ → **Systemoptionen** → „Abfragen nach Änderungen“ ausschalten.
5. Die Automation „Heimweg aktualisieren“ aus [examples/automationen.yaml](examples/automationen.yaml) anlegen. Sie fragt nur, solange jemand unterwegs ist, alle 5 Minuten und versetzt zu den anderen Waze-Strecken. So läuft Waze nicht ins Abfragelimit (Fehler 429).

In der Kartenkonfiguration dann `waze: sensor.waze_heimweg_tom` eintragen (die genaue ID steht nach dem Anlegen in der Entitätsliste).

## Mitteilung bei Ankunft und Abfahrt

Die Karte zeigt Ankünfte und Abfahrten selbst. Eine Mitteilung aufs iPhone schickt Home Assistant mit der zweiten Automation aus [examples/automationen.yaml](examples/automationen.yaml) („Anna ist bei KiTa angekommen“). Brücken lässt sie aus.

## Gut zu wissen

- **Woher die Standorte kommen:** von der Home-Assistant-App auf iPhone und iPad, wenn der Standort auf „Immer“ steht. Die Karte speichert nichts selbst, sie liest den Verlauf von Home Assistant (seit Mitternacht).
- **Mehrere Tracker pro Person:** Hat eine Person mehrere Geräte (alte App-Installationen, iPad, AirPods), springt `person.…` manchmal zwischen ihnen. Dann mit `tracker:` das eine Gerät nennen, das zuverlässig meldet. Welche Tracker sich wann zuletzt gemeldet haben, zeigt dieses Template (Entwicklerwerkzeuge → Template):

  ```
  {% for s in states.device_tracker | sort(attribute='last_updated', reverse=true) %}{{ s.entity_id }} | {{ s.state }} | {{ s.last_updated.strftime('%d.%m. %H:%M') }}
  {% endfor %}
  ```
- **iPads der Kinder:** Die Karte zeigt, wo das **iPad** ist. Bleibt es zu Hause, steht dort „Zuhause“, auch wenn das Kind in der Schule ist. Meldet sich ein iPad nicht (Mia: „nicht verfügbar“), steht „Unbekannt, zuletzt Zuhause, 07:20“. Abhilfe: auf dem iPad die App öffnen und den Standort auf „Immer“ erlauben.
- **„Wer holt ab“ von unterwegs** ist eine Schätzung aus der Luftlinie (Umweg 1,35, Stadttempo 28 km/h). Ab zu Hause nimmt die Karte die Waze-Zeit.
- **Karte:** Kacheln von OpenStreetMap, im dunklen Thema per Farbfilter abgedunkelt. Bei sehr vielen Panels lieber einen eigenen Kacheldienst unter `tiles` eintragen.

## Entwickeln

```bash
npm test            # Logik-Tests
npm run build       # dist/ha-live-card.js
node test/preview.mjs   # Vorschaubilder mit Beispieldaten (braucht Playwright)
```

Später auf der Roadmap: das Auto (BMW) als eigener Punkt, AirTags.
