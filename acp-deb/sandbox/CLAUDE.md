# Sandbox

Diese Session läuft in einem rootless Podman-Container (`zed-acp-sandbox`), gestartet aus Zed.

## Werkzeuge

Das Image enthält keine Toolchains, nur git, git-lfs, curl, jq, ripgrep, fd (`fdfind`), ssh und
Podman (mit `catatonit`, `podman run --init` funktioniert). `vis` führt den Befehl in der Sandbox
direkt aus, ein Terminalfenster gibt es hier nicht. Builds und Tests laufen über das
`Containerfile` des Projekts mit `podman build` und `podman run`. Fehlt im Projekt ein Containerfile, abbrechen und melden.

Ist für das Projekt `gpu` freigeschaltet, liegen Render-Nodes unter `/dev/dri/renderD*`. Innere
Container brauchen sie per `--device /dev/dri/renderD128`. Ein Fenster lässt sich damit nicht
darstellen, auch nicht unter Xvfb. Gerendert wird ohne Fenster in ein Bild.

## Netzwerk

Im Modus strict sind nur Anthropic, GitHub, npm, crates.io, `static.rust-lang.org`, Debian und die
Container-Registries (Docker Hub, Quay, GHCR) erreichbar. Andere Namen löst DNS gar nicht erst auf (`REFUSED`).
Innere Container teilen sich das Netz der Sandbox und damit die Firewall. Zusätzliche Domains
werden auf dem Host freigeschaltet, nicht im Projekt. Alle DNS-Anfragen stehen in
`/run/dnsmasq/dnsmasq.log`, abgewiesene haben keine `forwarded`-Zeile.

## Git

- Commits nur nach Conventional Commits, Englisch, kurz.
- `push`, `prune`, `reflog expire` und `gc --prune=now` sind gesperrt.
- `.git/hooks` und `.git/config` sind read-only, keine Hooks und keine Config-Änderungen.

## Dateisystem

- Das Projekt liegt unter seinem echten Host-Pfad.
- Außerhalb des Projekts ist nichts vom Host beschreibbar.
- Zusätzliche Host-Verzeichnisse (z. B. Assets außerhalb des Repos) sind nur sichtbar, wenn sie in
  der Host-Config unter `mounts` stehen, dann read-only unter ihrem Host-Pfad.
- `/tmp` ist noexec.
