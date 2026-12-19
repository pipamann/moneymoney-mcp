# MoneyMoney MCP Server

[![npm](https://img.shields.io/npm/v/moneymoney-mcp)](https://www.npmjs.com/package/moneymoney-mcp)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![macOS only](https://img.shields.io/badge/platform-macOS-lightgrey?logo=apple)](https://moneymoney.app/)

Lass deinen KI-Assistenten deine Finanzen aus [MoneyMoney](https://moneymoney.app/) auswerten: Kontostände, Umsätze, Kategorien, Budgets und Depot, per natürlicher Sprache. Der Server liest standardmäßig nur. Optional kann er Überweisungen vorbereiten und Umsätze kategorisieren, kommentieren und abhaken. Abschicken kannst nur du selbst, mit TAN in MoneyMoney.

**Mit oder ohne MoneyMoney-Abo?** Seit Version 3.0.1 bringt MoneyMoney mit [KI Connect](https://moneymoney.app/ki-connect/) einen eigenen MCP-Server mit, allerdings nur im Abo. Dieser Server braucht kein Abo, eine gekaufte Lizenz reicht. Hast du ein Abo, sieh dir zuerst KI Connect an: Es kann mehr und lässt dich Konten einzeln freigeben. [Zum Vergleich](#ki-connect-oder-dieser-server)

> **Inoffizielles Community-Projekt**, nicht von der [MRH applications GmbH](https://moneymoney.app/impressum/) entwickelt oder unterstützt. MoneyMoney ist eine eingetragene Marke der MRH applications GmbH.

---

## Was kann man damit machen?

| Du fragst | Was passiert |
|-----------|-------------|
| *„Zeig mir meine Kontostände"* | Listet alle Konten mit Saldo und Summe je Währung |
| *„Wie viel habe ich im März für Lebensmittel ausgegeben?"* | Summiert alle passenden Umsätze direkt auf deinem Mac |
| *„Erstelle eine Übersicht meiner Ausgaben nach Kategorie für Q1"* | Gruppiert Einnahmen und Ausgaben nach Kategorie, Monat, Empfänger oder Konto |
| *„Wurde die Rechnung 4711 bezahlt?"* | Durchsucht Verwendungszweck, Empfänger, IBAN und SEPA-Referenzen |
| *„Wie steht mein Depot?"* | Zeigt Positionen mit Kurs, Wert und Gewinn |
| *„Überweise 50 € an Max Mustermann, IBAN DE89…"* oder *„wie im Oktober an die Stadtwerke"* | Öffnet ein vorausgefülltes Überweisungsfenster in MoneyMoney oder legt die Überweisung in den Ausgangskorb, mit direkter IBAN oder aus einer früheren Buchung (nur wenn eingeschaltet, siehe unten) |
| *„Ordne die REWE-Umsätze vom November der Kategorie Lebensmittel zu"* | Setzt Kategorie, Kommentar oder Häkchen der Umsätze (nur wenn eingeschaltet, siehe unten) |

---

## Schnellstart

### Voraussetzungen

- macOS mit [MoneyMoney](https://moneymoney.app/), gestartet und entsperrt
- Node.js 20 oder neuer (`node --version`). Für die Claude-Desktop-Erweiterung nicht nötig, Claude Desktop bringt sein eigenes Node.js mit.

Beim ersten Zugriff fragt macOS, ob dein KI-Programm (z. B. Claude, Cursor oder das Terminal) MoneyMoney steuern darf. Erlaube das. Ändern kannst du es später unter Systemeinstellungen → Datenschutz & Sicherheit → Automation.

Seit Version 3.0.2 hat MoneyMoney zusätzlich eine eigene Freigabe für AppleScript, die Schnittstelle, über die dieser Server arbeitet. Fragt MoneyMoney „AppleScript-Zugriff erlauben?", klicke auf „Erlauben". Das Fenster nennt als Programm »osascript«, das macOS-Werkzeug, mit dem der Server MoneyMoney anspricht, und bis du antwortest, hängt die Abfrage. Ein- und ausschalten lässt sich der Zugriff in MoneyMoney unter Einstellungen → Sicherheit. Ist er aus, funktioniert dieser Server nicht.

### Einrichtung

In Claude Desktop installierst du den Server am einfachsten als Erweiterung. Alle anderen Clients starten ihn mit `npx -y moneymoney-mcp`, eine separate Installation ist nicht nötig.

<details open>
<summary><strong>Claude Code</strong></summary>

```bash
claude mcp add --scope user moneymoney -- npx -y moneymoney-mcp
```

`--scope user` macht den Server in allen Projekten verfügbar. Ohne die Option gilt er nur im aktuellen Ordner.

</details>

<details open>
<summary><strong>Claude Desktop</strong></summary>

**Als Erweiterung, ohne Node.js:**

1. [`moneymoney-mcp.mcpb`](https://github.com/pipamann/moneymoney-mcp/releases/latest/download/moneymoney-mcp.mcpb) herunterladen.
2. Die Datei per Doppelklick öffnen und in Claude Desktop auf „Installieren" klicken.

Danach steht die Erweiterung unter Einstellungen → Erweiterungen. Dort kannst du auch das Vorbereiten von Überweisungen und das Bearbeiten von Umsätzen einschalten (siehe unten). Neue Versionen gibt es unter demselben Link.

**Alternativ über die JSON-Konfiguration** (braucht Node.js): Einstellungen → Entwickler → „Konfiguration bearbeiten" öffnet `~/Library/Application Support/Claude/claude_desktop_config.json`. Dort eintragen:

```json
{
  "mcpServers": {
    "moneymoney": {
      "command": "npx",
      "args": ["-y", "moneymoney-mcp"]
    }
  }
}
```

Danach Claude Desktop ganz beenden (⌘Q) und neu starten.

</details>

<details>
<summary><strong>Cursor</strong></summary>

[![Install MCP Server](https://cursor.com/deeplink/mcp-install-dark.svg)](https://cursor.com/install-mcp?name=moneymoney&config=eyJjb21tYW5kIjoibnB4IiwiYXJncyI6WyIteSIsIm1vbmV5bW9uZXktbWNwIl19)

Oder von Hand in `~/.cursor/mcp.json`:

```json
{
  "mcpServers": {
    "moneymoney": {
      "command": "npx",
      "args": ["-y", "moneymoney-mcp"]
    }
  }
}
```

</details>

<details>
<summary><strong>VS Code (GitHub Copilot)</strong></summary>

```bash
code --add-mcp '{"name":"moneymoney","type":"stdio","command":"npx","args":["-y","moneymoney-mcp"]}'
```

Oder über die Befehlspalette: „MCP: Add Server…". Der frühere Eintrag `"mcp"` in der `settings.json` wird nicht mehr gelesen.

</details>

<details>
<summary><strong>OpenAI Codex (CLI und ChatGPT-Desktop-App)</strong></summary>

```bash
codex mcp add moneymoney -- npx -y moneymoney-mcp
```

Das schreibt in `~/.codex/config.toml`. Der erste Start über `npx` kann länger dauern als Codex' Standard-Wartezeit von 10 Sekunden. Falls der Server nicht startet, dort ergänzen:

```toml
[mcp_servers.moneymoney]
command = "npx"
args = ["-y", "moneymoney-mcp"]
startup_timeout_sec = 30
```

</details>

<details>
<summary><strong>Gemini CLI</strong></summary>

```bash
gemini mcp add -s user moneymoney npx -y moneymoney-mcp
```

</details>

<details>
<summary><strong>Windsurf / Devin Desktop, Zed, LM Studio und andere</strong></summary>

Die meisten Clients verstehen denselben Block wie Claude Desktop (`mcpServers` mit `command` und `args`):

- Windsurf: `~/.codeium/windsurf/mcp_config.json`, im Nachfolger Devin Desktop `~/.config/devin/mcp_config.json`
- LM Studio: Programm → Install → „Edit mcp.json"
- Zed: in `~/.config/zed/settings.json` unter `context_servers`:

```json
{
  "context_servers": {
    "moneymoney": { "command": "npx", "args": ["-y", "moneymoney-mcp"] }
  }
}
```

</details>

---

## Überweisungen vorbereiten (optional)

Ohne weitere Angabe ist der Server rein lesend. Das Tool `create_bank_transfer` kommt nur dazu, wenn du es einschaltest.

**Claude-Desktop-Erweiterung:** unter Einstellungen → Erweiterungen → MoneyMoney MCP den Schalter „Allow preparing transfers" einschalten.

**Andere Clients:** den Schalter `--enable-transfers` an die Argumente hängen:

```bash
claude mcp add --scope user moneymoney -- npx -y moneymoney-mcp --enable-transfers
```

In JSON-Konfigurationen sieht das so aus: `"args": ["-y", "moneymoney-mcp", "--enable-transfers"]`. Wo sich keine Argumente anhängen lassen, wirkt die Umgebungsvariable `MONEYMONEY_ENABLE_TRANSFERS=true` (oder `1`) genauso, in JSON `"env": { "MONEYMONEY_ENABLE_TRANSFERS": "true" }`. Jeder andere Wert lässt den Server rein lesend.

Standardmäßig öffnet das Tool in MoneyMoney ein vorausgefülltes Überweisungsfenster. Mit `target: "outbox"` legt es die Überweisung stattdessen ohne Fenster in den Ausgangskorb, etwa wenn du mehrere Rechnungen auf einmal vorbereiten lässt. **Es wird nichts gesendet**, bis du die Überweisung in MoneyMoney prüfst und mit TAN bestätigst. IBAN-Prüfsumme, BIC, Betrag und SEPA-Feldlängen werden vorher geprüft. Terminüberweisungen (`scheduledDate`) und Echtzeitüberweisungen (`instant`) gehen in beiden Fällen.

**Zwei Wege für den Empfänger:**
- **Direkt:** Empfängername (`recipientName`), `iban` und optional `bic` direkt angeben — praktisch für neue Empfänger oder Daten aus einer Rechnung.
- **Aus einer früheren Buchung (`recipientFrom`):** `id` und Datum einer beliebigen früheren, gebuchten Zahlung mit diesem Empfänger (Eingang oder Ausgang, per `search_transactions` gefunden) übergeben. Der Server übernimmt dann Name, IBAN und BIC direkt aus MoneyMoney; mit einem zusätzlichen `recipientName` lässt sich der Name bei Bedarf anpassen (z. B. bei überlangen Namen oder für Verification of Payee).

Bezahlt wird nur von einem Konto mit gültiger IBAN; Bargeldkonten haben keine. Gruppen, Depots, Kreditkarten, Festgeld- und PayPal-Konten lehnt der Server auch dann ab, wenn MoneyMoney zu ihnen eine IBAN führt (manche Kreditkarten haben eine Abrechnungs-IBAN), ebenso einen Kontonamen, den er nicht kennt. Ob die Bank von dort überweisen lässt, entscheidet am Ende MoneyMoney.

**Claude Code im Auto-Modus:** Der Classifier entscheidet selbst über Werkzeuge, für die keine Regel besteht, und kann das Vorbereiten einer Überweisung blockieren. Eine eigene Regel in `~/.claude/settings.json` entscheidet vorab: `"mcp__moneymoney__create_bank_transfer"` unter `permissions.allow` öffnet das Fenster ohne Rückfrage, unter `permissions.ask` fragt Claude Code jedes Mal nach. Gesendet wird in beiden Fällen erst mit deiner TAN in MoneyMoney.

---

## Umsätze bearbeiten (optional)

Das Tool `edit_transaction` setzt Kategorie, Kommentar und Häkchen eines Umsatzes. Es kommt nur dazu, wenn du es einschaltest, unabhängig vom Schalter für Überweisungen: in der Claude-Desktop-Erweiterung mit „Allow editing transactions", sonst mit `--enable-editing` oder `MONEYMONEY_ENABLE_EDITING=true` (oder `1`).

```bash
claude mcp add --scope user moneymoney -- npx -y moneymoney-mcp --enable-editing
```

Der Assistent übergibt ID und Buchungsdatum des Umsatzes aus der Suche. Der Server prüft beides, bevor er etwas ändert, damit eine vertippte ID nicht einen Umsatz von einem ganz anderen Tag trifft. Die Änderung wirkt sofort, und MoneyMoney kennt kein Rückgängig. Das Tool gibt deshalb die vorherigen Werte zurück, mit denen der Assistent eine Änderung wieder zurücknehmen kann. Ein neuer Kommentar ersetzt den alten.

---

## Tools

| Tool | Beschreibung |
|------|-------------|
| `export_accounts` | Alle Konten mit Typ, Gruppe, Saldo und Währung, dazu die Summe je Währung. IBANs und Kontonummern sind maskiert (`DE****3000`), außer mit `includeSensitive`. |
| `export_categories` | Kategorien als Baum, mit Budget, wo eins gesetzt ist. |
| `export_transactions` | Umsätze, neueste zuerst, mit Kategorie- und Kontonamen. Standard: die letzten 12 Monate, höchstens 100 Zeilen pro Abruf (`limit`, `offset`). Die Summen gelten immer für den ganzen Zeitraum. |
| `search_transactions` | Suche nach Text (Empfänger, Verwendungszweck, IBAN, SEPA-Referenzen, Notiz) und/oder Betrag. Groß- und Kleinschreibung, Akzente und Satzzeichen spielen keine Rolle, ü und ue sowie ß und ss gelten als gleich. Mehrere Wörter müssen am Wortanfang beginnen, Abkürzungen wie „C&A" für sich stehen: So findet „H&M" nicht „GmbH Markt" und „C&A" nicht „S.C.A.". Ab sechs Zeichen zählen auch Leerzeichen nicht, denn Banken brechen lange Verwendungszwecke mitten im Wort um („Apple Se rvices"), und IBANs stehen mal mit, mal ohne Leerzeichen da. Kürzere Suchtexte wie „1&1" oder „4711" bleiben genau, sonst träfen sie Datumsangaben und Beträge. |
| `summarize_transactions` | Einnahmen, Ausgaben und Saldo je Kategorie, Monat, Empfänger oder Konto, über alle passenden Umsätze. |
| `export_transactions_to_file` | Schreibt alle passenden Umsätze des Zeitraums in eine JSON-Datei im temporären Ordner und gibt nur den Pfad zurück. Nimmt dieselben Filter wie die Suche. Nützlich für Assistenten, die lokale Dateien lesen können, z. B. Claude Code. |
| `export_portfolio` | Depotpositionen mit Stückzahl, Kurs, Wert, Einstandskurs und Gewinn, dazu der Gesamtwert je Währung. |
| `create_bank_transfer` | Nur wenn eingeschaltet (siehe oben): bereitet eine Überweisung zur Prüfung in MoneyMoney vor, im Überweisungsfenster oder im Ausgangskorb (`target`), mit direkter IBAN oder aus einer früheren Buchung (`recipientFrom`). |
| `edit_transaction` | Nur wenn eingeschaltet (siehe oben): setzt Kategorie, Kommentar und Häkchen eines Umsatzes und gibt die vorherigen Werte zurück. |

Zeiträume über mehrere Jahre funktionieren. Der Server holt sie jahresweise ab, damit auch große Datenbanken nicht an Zeit- oder Speichergrenzen stoßen. Rechne mit einigen Sekunden pro Jahr.

Alle Umsatz-Tools filtern nach Konto, Kategorie, Zeitraum und mit `direction` nach Ein- (`in`) oder Ausgang (`out`). Ein Konto lässt sich per Name, UUID oder IBAN angeben, eine Kontogruppe per Name oder UUID. Heißen mehrere gleich, nennt die Fehlermeldung alle mit ihrer UUID, statt still das erste zu nehmen. Unbekannte Parameter lehnt der Server ab, damit ein Tippfehler wie `from_date` nicht unbemerkt den Standardzeitraum liefert.

---

## KI Connect oder dieser Server?

[KI Connect](https://moneymoney.app/ki-connect/) ist der MCP-Server von MoneyMoney selbst, seit Version 3.0.1 und derzeit als Beta (Stand Dezember 2026).

**Was KI Connect besser kann**
- Du gibst Konten einzeln frei, Lesen und Schreiben getrennt, und MoneyMoney protokolliert jeden Zugriff. Dieser Server sieht immer alle Konten.
- Es bereitet auch Sammelüberweisungen, Lastschriften und Daueraufträge vor. Dieser Server bereitet nur einzelne Überweisungen vor.
- Die KI kann mehr Daten in MoneyMoney pflegen: neben Kategorie und Kommentar eines Umsatzes auch die Kategorien selbst, Regeln, Budgets und Splitbuchungen.
- Es kommt vom Hersteller und wird mit MoneyMoney aktualisiert.

**Was für diesen Server spricht**
- Er braucht kein Abo.
- Er liest standardmäßig nur. Überweisungen und das Bearbeiten von Umsätzen schaltest du einzeln ein.
- Die Suche verzeiht Schreibweisen: „Müller" findet auch „MUELLER".
- Er exportiert Umsätze in eine Datei, zum Weiterverarbeiten.

| | KI Connect | Dieser Server |
|---|---|---|
| **MoneyMoney-Abo** | nötig (Basic oder Pro) | nicht nötig, eine gekaufte Lizenz reicht |
| **Zugriff** | je Konto freigegeben, Lesen und Schreiben getrennt, mit Protokoll in MoneyMoney | alle Konten, standardmäßig nur lesend |
| **Auswertung** | Umsätze, Kategorien und Depot mit Summen, dazu Daueraufträge, Ausgangskorb und Kontoauszüge | Umsätze, Kategorien und Depot mit Summen, dazu Export der Umsätze in eine JSON-Datei |
| **Daten pflegen** | Kategorien, Regeln, Budgets, Kommentare, Splitbuchungen | Kategorie, Kommentar und Häkchen eines Umsatzes, nur wenn eingeschaltet |
| **Zahlungen vorbereiten** | Überweisungen, Sammelüberweisungen, Lastschriften, Daueraufträge | einzelne Überweisungen, im Fenster oder Ausgangskorb, nur wenn eingeschaltet |

Gesendet wird bei beiden nur mit deiner TAN. Nimm KI Connect, wenn du ein Abo hast und einzelne Konten vor der KI verbergen willst oder mehr brauchst, als dieser Server kann. Dieser Server passt, wenn du kein Abo hast oder vor allem lesen und auswerten willst.

**Beide zugleich** geht, umgeht aber die Freigaben von KI Connect: Dieser Server sieht auch Konten, die du dort nicht freigegeben hast. MoneyMoney empfiehlt deshalb, AppleScript abzuschalten, wenn KI-Assistenten nur über KI Connect zugreifen sollen.

Außerdem heißen beide in den Einrichtungsbefehlen `moneymoney`. Claude Code lehnt den zweiten Eintrag im selben Scope ab; in verschiedenen Scopes verdeckt der lokale Eintrag den aus `--scope user`, ohne dass der Befehl darauf hinweist. In JSON- und TOML-Konfigurationen darf der Name ebenfalls nur einmal vorkommen. Gib einem der beiden einen anderen Namen, zum Beispiel:

```bash
claude mcp add --scope user moneymoney-ki -- /Applications/MoneyMoney.app/Contents/MacOS/MoneyMoney --mcp
```

Die Claude-Desktop-Erweiterungen kommen sich nicht in die Quere, sie heißen „MoneyMoney" (KI Connect) und „MoneyMoney MCP" (dieser Server).

---

## Sicherheit und Datenschutz

- **Nur lesend, solange du nichts anderes einschaltest.** Das Überweisungs-Tool gibt es nur mit dem Schalter in der Erweiterung, `--enable-transfers` oder `MONEYMONEY_ENABLE_TRANSFERS=true`, und auch dann schickt es nichts ab. Das Bearbeiten von Umsätzen hat einen eigenen Schalter (`--enable-editing`); diese Änderungen wirken sofort.
- **Der AppleScript-Zugriff reicht weiter als dieser Server.** Skripte können darüber alle Konten und Umsätze lesen und Zahlungen anlegen. Dass dieser Server nur liest, begrenzt ihn selbst, nicht AppleScript: Ein Assistent, der Terminal-Befehle ausführen darf, z. B. Claude Code, könnte MoneyMoney auch direkt ansprechen. Brauchst du den Zugriff nicht mehr, schalte ihn in MoneyMoney unter Einstellungen → Sicherheit ab (seit 3.0.2).
- **Deine Daten gehen an deinen KI-Anbieter.** Der Server selbst baut keine Netzwerkverbindung auf. Was ein Tool zurückgibt, landet aber im Chat und damit beim Anbieter des Modells (z. B. Anthropic, OpenAI, Google), außer du nutzt ein lokales Modell. Frag nur nach dem, was du teilen möchtest.
- **Deine Kontonummern sind maskiert.** In der Kontenliste und bei der Gegenseite eines Umsatzes bleiben nur Ländercode und die letzten vier Stellen sichtbar, von Nummern unter acht Zeichen gar nichts. Die vollen Nummern, bei Umsätzen auch die BIC, gibt es nur mit `includeSensitive`; solche Aufrufe zeigt dir dein Client an. Umsatztexte wie der Verwendungszweck kommen aber so, wie sie in MoneyMoney stehen, und können Namen, Adressen oder auch eine IBAN enthalten.
- **Umsatztexte stammen von Fremden.** Jeder, der dir Geld überweist, bestimmt den Verwendungszweck und könnte dort Anweisungen an KI-Assistenten verstecken. Der Server weist das Modell an, solche Texte nur als Daten zu behandeln und Überweisungen nur auf ausdrücklichen Wunsch vorzubereiten. Prüfe Empfänger, IBAN, Betrag und Zweck jeder vorgeschlagenen Überweisung im MoneyMoney-Fenster, bevor du sie mit TAN freigibst.
- **Keine Code-Einschleusung.** Alle Werte (Kontonamen, Suchtexte, IBANs) gehen als Argumente an AppleScript und nie als Teil des Skripts.
- **Export-Dateien** liegen in einem eigenen temporären Ordner, den nur dein Benutzer lesen kann. macOS räumt ihn nach einigen Tagen auf.
- **Open Source**, der gesamte Code ist einsehbar.

---

## Fehlerbehebung

| Meldung | Lösung |
|---------|--------|
| `DATABASE_LOCKED` | MoneyMoney mit deinem Passwort entsperren. |
| `AUTOMATION_DENIED` | Systemeinstellungen → Datenschutz & Sicherheit → Automation: bei deinem KI-Programm MoneyMoney erlauben. |
| `APPLESCRIPT_DISABLED` | Der AppleScript-Zugriff ist in MoneyMoney aus (seit 3.0.2). Unter Einstellungen → Sicherheit in MoneyMoney wieder erlauben. Hast du ihn wegen KI Connect abgeschaltet, nutze stattdessen [KI Connect](#ki-connect-oder-dieser-server). |
| `TIMEOUT` | MoneyMoney beantwortet eine Anfrage nach der anderen, auch die anderer Programme; kurz warten und neu versuchen. Wartet noch eine Freigabefrage von macOS oder MoneyMoney (dort für »osascript«) auf deine Antwort? Sonst den Zeitraum verkleinern. |
| `INVALID_INPUT` mit mehreren UUIDs | Mehrere Konten oder Gruppen heißen gleich. Die Meldung nennt alle; der Assistent fragt mit der passenden UUID neu. |
| `RESULT_TOO_LARGE` | Zeitraum verkleinern oder nach Konto filtern. |
| Server startet nicht, `spawn npx ENOENT` | Der Client findet Node nicht. Statt `npx` den vollen Pfad eintragen, den `which npx` im Terminal ausgibt. In Claude Desktop geht es mit der Erweiterung auch ohne Node.js. |

---

## Entwicklung

```bash
git clone https://github.com/pipamann/moneymoney-mcp.git
cd moneymoney-mcp
npm install
npm run build
npm test
```

Die Tests brauchen Node.js 22.18 oder neuer, weil Node die TypeScript-Dateien direkt ausführt. MoneyMoney wird dafür nicht benötigt. Die mitgelieferte `.mcp.json` bindet den lokalen Build in Claude Code ein.

`npm run pack:mcpb` baut, testet und packt die Claude-Desktop-Erweiterung `moneymoney-mcp.mcpb`, mit dem kompilierten Server und nur den Laufzeit-Abhängigkeiten. Die Datei gehört unter genau diesem Namen ins GitHub-Release, damit der Download-Link oben immer auf die neueste Version zeigt. Bei einer neuen Version auch `version` in `manifest.json` anpassen; ein Test prüft, dass sie zu `package.json` passt.

## Lizenz

MIT, siehe [LICENSE](LICENSE). Änderungen stehen im [CHANGELOG](CHANGELOG.md).

---

> Dieses Projekt ist ein unabhängiges Open-Source-Projekt und steht in keiner Verbindung zur MRH applications GmbH oder der Software MoneyMoney. Der Name „MoneyMoney" wird ausschließlich zur Beschreibung der Kompatibilität verwendet.
