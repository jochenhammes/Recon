# Recon Studio auf eigenem Rechner oder Server betreiben

Recon Studio besteht nur aus statischen Dateien (HTML, JavaScript, WebAssembly, Modelle, Vorlagen, Atlanten). Jede
Einrichtung kann diese Dateien selbst ausliefern. Dann wird auch der **Programmcode** nicht mehr aus dem Internet
geladen, und die App läuft ohne Internetverbindung.

## Warum selbst hosten?

Die Bilddaten verlassen den Browser in keinem Fall (siehe [Handbuch, Abschnitt 18](../MANUAL.md#18-impressum-und-datenschutz)).
Wer die App über https://jochenhammes.github.io/Recon/ öffnet, lädt aber bei jedem Aufruf den aktuellen Programmcode von
GitHub Pages. Wäre dieser Server oder ein Update kompromittiert, könnte veränderter Code ausgeliefert werden. Beim
Selbst-Hosting:

- läuft eine **feste, geprüfte Version** (Release mit SHA-256-Prüfsumme), die sich nur ändert, wenn Sie sie austauschen;
- setzt Ihr Webserver die **Sicherheits-Header selbst** (Content Security Policy, Cross-Origin-Isolation), unabhängig
  vom Service Worker der App;
- ist **kein Internetzugang** nötig, auch nicht für Modelle, Vorlagen und Atlanten.

## 1. Release herunterladen und prüfen

Unter [Releases](https://github.com/jochenhammes/Recon/releases) liegt zu jeder Version eine Datei
`recon-studio-<version>.zip` und eine Datei `recon-studio-<version>.zip.sha256`.

```bash
sha256sum -c recon-studio-<version>.zip.sha256          # Linux
shasum -a 256 -c recon-studio-<version>.zip.sha256      # macOS
# Windows (PowerShell): Get-FileHash recon-studio-<version>.zip -Algorithm SHA256
unzip recon-studio-<version>.zip                         # entpackt den Ordner Recon/
```

Alternativ aus dem Quellcode: `npm ci && npm run build`; der Inhalt von `dist/` entspricht dem Ordner `Recon/`.

## 2a. Auf dem eigenen Rechner (localhost, offline)

Im Ordner, der `Recon/` enthält:

```bash
python3 -m http.server 8000 --bind 127.0.0.1
```

Dann im Browser `http://localhost:8000/Recon/` öffnen. Die Adresse ist nur auf diesem Rechner erreichbar. Beim ersten
Aufruf lädt die Seite einmal neu (der Service Worker setzt die Sicherheits-Header). Danach funktioniert alles ohne
Internet. Jeder andere einfache Webserver geht ebenso; die App muss unter dem Pfad `/Recon/` liegen.

## 2b. Auf einem Server der Einrichtung (Intranet)

Beispielkonfiguration für nginx: [self-hosting/nginx.conf](self-hosting/nginx.conf). Sie liefert den Ordner unter
`/Recon/` aus und setzt die Header direkt:

- `Content-Security-Policy`: Die App darf nur Verbindungen zum eigenen Server aufbauen; der Browser blockiert jede
  Verbindung zu anderen Adressen, auch für Worker und auch wenn eingeschleuster Code es versucht.
- `Cross-Origin-Opener-Policy` / `Cross-Origin-Embedder-Policy`: Cross-Origin-Isolation, nötig für mehrere
  Prozessorkerne bei der CT-Segmentierung. Sie schützt zugleich vor Spectre-artigen Seitenkanal-Angriffen anderer Seiten.

Für Apache oder IIS gelten dieselben Header (Wortlaut der Policy: `src/security/csp.ts`).

## 3. Browser

- **Eigenes Browserprofil ohne Erweiterungen** für die Arbeit mit Patientendaten. Erweiterungen mit dem Recht „Daten
  auf allen Websites lesen und ändern“ können jede Seite mitlesen; davor kann keine Webanwendung schützen.
- Aktuellen Browser verwenden (Chrome, Edge, Firefox, Safari); Sicherheitsupdates einspielen.
- Arbeitsspeicher: 8 GB genügen für einzelne PET/CT-Studien; große Projekte (mehrere Zeitpunkte, Dosimetrie) brauchen
  entsprechend mehr, da alle Datensätze im Arbeitsspeicher des Tabs liegen.

## Haftungsausschluss

Recon Studio ist ein Forschungswerkzeug und **kein Medizinprodukt**. Es wird ohne Gewähr bereitgestellt (Apache-2.0,
Abschnitte 7 und 8). Die Sicherheitsmaßnahmen verringern Risiken, eine absolute Sicherheit kann keine Software
garantieren. Für den datenschutzgerechten Einsatz mit Patientendaten (Gerät, Browser, Betriebssystem, Regeln der
Einrichtung) ist die nutzende Einrichtung verantwortlich.
