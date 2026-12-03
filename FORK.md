# Fork notes: the label bridge

This is a fork of [SpoolmanScale](https://github.com/Niko11111/SpoolmanScale),
based on the pre-release `v0.9.0-beta.1`. It adds one thing that is not in the
upstream release: the print-by-id bridge. Everything else is unchanged and keeps
the upstream license (GPL-3.0-or-later).

The NIIMBOT B1 Pro support, which this fork carried before, went upstream as
[issue #98](https://github.com/Niko11111/SpoolmanScale/issues/98) and
[pull request #99](https://github.com/Niko11111/SpoolmanScale/pull/99). The pull
request was merged on 2026-11-27 and ships in `v0.9.0-beta.1`, so this branch no
longer contains its own B1 Pro code.

## Branches

| Branch | Base | Content |
|--------|------|---------|
| `bridge/print-by-id-v0.9` | upstream `v0.9.0-beta.1` | the print-by-id bridge, the userscript for Spoolman, FilaMan and BamBuddy, this file |
| `bridge/print-by-id` | `feature/niimbot-b1-pro` (v0.8.3) | the same bridge on the old base, with the B1 Pro patch of the fork. For firmware based on v0.8.3 |
| `feature/niimbot-b1-pro` | upstream `main` (v0.8.3) | NIIMBOT B1 Pro as a label printer, as sent upstream first |

## Bridge: print a spool's label over HTTP

The scale already holds the Bluetooth link to the printer. The bridge lets
something else ask for a label, for example a home automation, when the server
has no Bluetooth of its own.

```
POST /api/label/print?spool=42            label of spool 42
POST /api/label/print?spool=42&kind=1     the filament's label instead
GET  /api/label                           field "lastPrint": the last result,
                                          null until it is in; "canPrint"
```

- **Access:** the same gate as the label page: the web interface must be
  enabled for configuration, and the numeric password of the scale is sent as
  HTTP Basic Auth (any user name).
- **Answers:** `202` queued. `400` bad id (1 to 999999). `409` no printer
  chosen, Bluetooth off or stuck, a tag on the reader, or a job already queued.
  A tag on the reader is a spool being weighed, so it is never replaced.
- **Flow:** the handler only parks the id. The main loop fetches the spool from
  the backend like "Spool by ID" does, prints, and keeps the verdict for
  `lastPrint`. The spool shows on the display until the idle timeout of two
  minutes, or until it is cleared.
- **Backend:** whichever backend the scale is set to. The lookup is the one behind
  "Spool by ID", which asks Spoolman, FilaMan or BamBuddy as set. Tested with
  Spoolman only.
- **Deep sleep:** in deep sleep the scale is off the network and does not answer.
  Touch the display to wake it, or set "Tiefschlaf nach (Min.)" to never in the
  display settings for a bridge that should always be there.
- **Reverse proxy:** the scale checks the `Host` header and, on POST, the
  `Origin` header, and refuses names that are not its own. Behind a reverse proxy
  the proxy has to send the scale's IP as `Host` and rewrite its own `Origin` to
  the scale's address.

Example:

```
curl -u scale:<password> -X POST "http://<scale>/api/label/print?spool=42"
curl -u scale:<password> http://<scale>/api/label
```

## Userscript

`userscripts/spoolman-print-label.user.js` adds a button "Auf Waage drucken" next
to the print button of Spoolman, FilaMan and BamBuddy. It calls the bridge
directly from the browser. Installation with Tampermonkey, configuration and the
workflow are in `userscripts/README.md`.

## Build and install

PlatformIO Core 6.2.0 or newer, environment `wt32-sc01-plus`:

```
pio run
```

The image is `.pio/build/wt32-sc01-plus/firmware.bin`. Upload it on the scale's
web interface under Firmware (`/ota`). The version number stays
`v0.9.0-beta.1`, so the image is told apart by its checksum and by the bridge
answering `POST /api/label/print?spool=N`. "Check for updates" installs the
upstream release again and removes the bridge.

After a firmware switch the stored printer model may be unknown to the new image
and the scale falls back to its default printer. Choose the printer again in the
printer settings.
