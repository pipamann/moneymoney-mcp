# Changelog

## 0.6.0 (unveröffentlicht)

**Neu**
- `edit_transaction` setzt Kategorie, Kommentar und Häkchen eines Umsatzes. Es kommt nur mit dem neuen Schalter `--enable-editing` (`MONEYMONEY_ENABLE_EDITING=true`, in der Claude-Desktop-Erweiterung „Allow editing transactions") dazu, unabhängig von Überweisungen. Der Server prüft ID und Buchungsdatum vor dem Schreiben und gibt die vorherigen Werte zurück, weil MoneyMoney kein Rückgängig kennt.
- `create_bank_transfer` kann Überweisungen mit `target: "outbox"` ohne Fenster in den Ausgangskorb legen. Standard bleibt das Überweisungsfenster; gesendet wird weiterhin nur mit TAN in MoneyMoney.

## 0.5.1 (unveröffentlicht)

**Geändert**
- MoneyMoney 3.0.2 hat eine eigene Freigabe für AppleScript. Ist der Zugriff dort abgeschaltet, meldet der Server `APPLESCRIPT_DISABLED` und nennt die Einstellung, statt den Fehler als allgemeinen `APPLESCRIPT_ERROR` durchzureichen. `TIMEOUT` weist auch auf eine offene Freigabefrage von MoneyMoney hin.
- README: die neue AppleScript-Freigabe, ein Vergleich mit KI Connect, dem MCP-Server von MoneyMoney selbst, und was bei gleichem Servernamen `moneymoney` zu tun ist.

**Entwicklung**
- Biome formatiert und prüft den Code (`npm run lint`), auch in der CI. Beitrag von @bensen1, der dabei auch den gemeinsamen Ablauf der drei Umsatz-Tools zusammengefasst hat.

## 0.5.0 (2026-12-03)

**Geändert**
- Unbekannte Parameter werden abgelehnt statt still ignoriert. Vorher lieferte etwa `from_date` statt `fromDate` ohne Warnung die letzten 12 Monate.
- Konten löst der Server selbst auf: per Name, Bezeichnung aus den Ergebnissen, UUID, IBAN mit oder ohne Leerzeichen oder PayPal-Adresse. Heißen mehrere Konten oder Gruppen gleich, nennt die Fehlermeldung alle mit UUID; bisher nahm MoneyMoney stillschweigend das erste. Überweisungen gehen nur von Konten mit IBAN, also nicht von Gruppen, Depots, Kreditkarten, PayPal oder Bargeld, und ein unbekanntes Zahlungskonto ist ein Fehler.
- Kontonummern sind immer maskiert, solche unter acht Zeichen ganz. Bisher blieben Werte mit weniger als vier Ziffern lesbar, etwa „Bargeld", aber auch IBANs aus fast nur Buchstaben.
- `booked` fehlt in Umsätzen, wenn MoneyMoney keinen Buchungsstatus liefert, statt `true` zu raten.
- `create_bank_transfer` prüft direkte IBANs zusätzlich gegen die registrierte Länderlänge (ISO 13616) und gibt die vorausgefüllten Daten strukturiert zurück (Konto, Empfänger, maskierte IBAN, Betrag).

**Neu**
- `create_bank_transfer` unterstützt neben direkter Angabe von `iban` und `bic` jetzt auch `recipientFrom` (`id` und `date` einer beliebigen früheren, gebuchten Zahlung aus `search_transactions`), um Empfängername, IBAN und BIC direkt aus MoneyMoney zu übernehmen; optional lässt sich `recipientName` dabei anpassen (z. B. für Verification of Payee oder überlange gebuchte Namen).
- Umsätze zeigen die IBAN der Gegenseite (maskiert, mit `includeSensitive` vollständig samt BIC, wenn die Bank eine geliefert hat), End-to-End-Referenz, Mandatsreferenz und Gläubiger-ID.
- Die Suche ignoriert Groß- und Kleinschreibung, Akzente und Satzzeichen; ü und ue, ß und ss gelten als gleich. „Müller" findet jetzt auch „MUELLER", „E.ON" auch „E ON". Mehrere Wörter beginnen am Wortanfang, und Abkürzungen wie „C&A" müssen für sich stehen, damit „H&M" nicht „GmbH Markt" findet. Ab sechs Zeichen zählen auch Leerzeichen nicht, denn Banken brechen lange Verwendungszwecke mitten im Wort um („Apple Se rvices"); kürzere Suchtexte wie „1&1" oder „4711" bleiben genau, damit sie keine Datumsangaben und Beträge treffen.
- `direction` (`in` oder `out`) filtert in allen Umsatz-Tools nach Ein- oder Ausgang.
- `export_transactions_to_file` nimmt dieselben Filter wie die Suche.

**Behoben**
- Zeitüberschreitungen: MoneyMoney beantwortet Anfragen nacheinander, auch die anderer Programme, und 30 Sekunden reichten dafür oft nicht. Jetzt gelten 2 Minuten, und AppleScripts eigenes Zeitlimit (Fehler -1712) wird als `TIMEOUT` gemeldet.
- Das Einlesen braucht ein Zehntel der Zeit und einen Bruchteil des Speichers: ein Jahr mit 14.000 Umsätzen 0,1 s und 24 MB statt 1 s und 700 MB.
- Summen sind exakt. Vorher endeten Summen über viele Umsätze mitunter auf Rundungsreste wie 15709,04000002, und Bitcoin-Salden wurden auf Cent gerundet.
- Am 29. Februar fehlte im Standardzeitraum ein Tag.
- Abbrechen wirkt auch bei Konten, Kategorien und Depot und meldet einheitlich `CANCELLED`.
- Umsätze eines Kontos, das MoneyMoney nicht mehr listet, zeigen dessen UUID statt keines Kontos.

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
