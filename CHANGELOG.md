# Changelog

## 0.4.0 (2026-10-20)

Auf npm war bisher nur 0.1.0 veröffentlicht. 0.2.0 und 0.3.0 gab es nur auf GitHub; ihre Änderungen sind hier enthalten.

**Behoben**
- `export_portfolio` lieferte immer eine leere Liste, weil MoneyMoney die Positionen anders verpackt und benennt als angenommen.
- In 0.1.0 scheiterte `export_transactions` ohne Startdatum mit einem AppleScript-Fehler, weil MoneyMoney das Startdatum verlangt.
- 0.3.0 holte bei Abfragen ohne Startdatum alle Umsätze seit 2000 auf einmal. Bei großen Datenbanken dauerte das länger als das Zeitlimit, die Abfrage scheiterte. Jetzt gelten standardmäßig die letzten 12 Monate, längere Zeiträume werden jahresweise geholt.
- Zwischen Mitternacht und 2 Uhr fehlten die heutigen Umsätze (Datum in UTC statt Ortszeit).
- Fehlermeldungen: Ein Konto mit „Locked" im Namen galt als gesperrte Datenbank, fehlende macOS-Freigabe wurde nicht erkannt.
- IBANs waren nur in vier Stellen in der Mitte maskiert. Jetzt bleiben nur Ländercode und die letzten vier Stellen sichtbar.

**Geändert**
- Standardmäßig nur lesend: `create_bank_transfer` gibt es nur noch mit `--enable-transfers` oder `MONEYMONEY_ENABLE_TRANSFERS=true`. Eingaben werden vorher geprüft (IBAN-Prüfsumme, Cent-Beträge, SEPA-Längen).
- Alle Werte gehen als Argumente an AppleScript statt in den Skripttext.
- Umsätze enthalten Kategorie- und Kontonamen statt UUIDs, sind nach Datum sortiert (neueste zuerst) und bringen Summen für den ganzen Zeitraum mit. `limit` (Standard 100) und `offset` zum Blättern.
- `toFile` ist jetzt das eigene Tool `export_transactions_to_file`. Die Datei ist nur für den eigenen Benutzer lesbar.
- Konten zeigen Typ, Gruppe, alle Salden bei Fremdwährungskonten und die Summe je Währung. Konten mit gleichem Namen (z. B. zwei „Girokonto") bekommen in Umsätzen und Auswertungen die maskierte Kontonummer dazu.
- Umstieg auf das MCP-SDK v2 (Spezifikation 2026-07-28, ältere Clients funktionieren weiter), strukturierte Ausgaben mit Schema, Node.js 20 oder neuer.

**Neu**
- Claude-Desktop-Erweiterung `moneymoney-mcp.mcpb`: Installation per Doppelklick, ohne Node.js. Überweisungen lassen sich in den Einstellungen der Erweiterung einschalten, standardmäßig ist sie nur lesend.
- `summarize_transactions`: Einnahmen, Ausgaben und Saldo je Kategorie, Monat, Empfänger oder Konto.
- `search_transactions` (aus 0.3.0) durchsucht zusätzlich Notizen, Mandatsreferenz und Gläubiger-ID und findet IBANs auch mit Leerzeichen.
- Budgets in `export_categories`, Fortschrittsmeldungen bei langen Abfragen, Tests.

## 0.3.0 (2026-03-31, nur GitHub)

- `search_transactions` und `toFile` für `export_transactions`
- Datumsparameter werden immer gesendet, verständliche Meldung bei zu großen Ergebnissen

## 0.2.0 (2026-03-29, nur GitHub)

- `create_bank_transfer`: vorausgefüllte Überweisung in MoneyMoney öffnen

## 0.1.0 (2026-03-28)

- Erste Version: Konten, Kategorien, Umsätze und Depot lesen
