# Spool button: print the label on the SpoolmanScale

The label printing of Spoolman, FilaMan and BamBuddy renders in the browser and
cannot send anything to a Bluetooth printer. This userscript adds a button next
to their own print button that asks the SpoolmanScale (bridge firmware, see
`FORK.md`) to print the spool's label on its Bluetooth label printer.

The script is `spoolman-print-label.user.js`. It talks to the scale directly,
there is no server in between. It picks the backend by the port of the page:

| Port | Backend | Tested against | Where the button appears |
|------|---------|----------------|--------------------------|
| 7912 | Spoolman | 0.27.1 (SvelteKit interface), German or English UI | behind "Beschriftung drucken" / "Print labels" on the selected spool |
| 8002 | FilaMan | v2.9.0, structure checked against the served pages (not clicked through) | behind "Print Label" on the spool page `/spools/<id>` |
| 8000 | BamBuddy | 1.3.1, structure checked against the source (not clicked through) | behind the printer icon of every spool in the inventory, table and card view |

The scale looks the spool up by ID in the backend it is set to. The button must
therefore be used on the page of the backend the scale currently points to,
otherwise the ID belongs to another inventory.

## What you need

- The fork firmware with the bridge on the scale (`FORK.md`)
- On the scale: a label printer chosen, Bluetooth on, the web interface enabled
  for configuration and a numeric password set (the "PIN")
- A browser with a userscript manager. This guide uses Tampermonkey in Chrome.
  Violentmonkey works the same way; for Safari use the "Userscripts" app.

## Install Tampermonkey (Chrome)

1. Open the Chrome Web Store, search for "Tampermonkey" and choose "Add to Chrome".
2. Open `chrome://extensions`, pick "Details" on Tampermonkey and switch on
   "Allow user scripts" (older Chrome: switch on "Developer mode" at the top
   right). Without this Chrome does not run any userscript.
3. Pin the extension (puzzle icon, pin) to see its icon and badge.

## Install the script

1. Click the Tampermonkey icon, then "Create a new script".
2. Replace the whole template with the content of `spoolman-print-label.user.js`
   (on macOS: `pbcopy < userscripts/spoolman-print-label.user.js`, then paste).
3. Save with `Cmd+S` (`Ctrl+S`). The script now shows in the Tampermonkey list
   as enabled.
4. Reload the backend page and pick a spool. In Spoolman and FilaMan the button
   "Auf Waage drucken (#ID)" appears right behind the print button, in BamBuddy a
   small "Waage" button appears behind each printer icon.
   If an older version of the script is installed, paste the new content over
   it: the name stays the same, so Tampermonkey treats it as an update.
5. The first click asks for the PIN of the scale and stores it in Tampermonkey
   (not in the script). Tampermonkey also asks once whether the script may
   contact the scale: allow it, preferably "Always".

## Set it to your network

At the top of the file:

- The `// @match` lines are the addresses you open the backends under (a
  Spoolman on `10.0.0.8:7912` and the three backends of a test server by name
  and by IP). Another host name needs its own `@match` line per port. The port
  decides which backend the script expects: 7912 Spoolman, 8002 FilaMan,
  8000 BamBuddy (`BACKEND_BY_PORT` in the script).
- `// @connect 10.0.20.250` and `const SCALE = 'http://10.0.20.250'` are the
  address of the scale.

## Workflow

```
Spoolman (browser)                       SpoolmanScale                      Printer
------------------                       -------------                      -------
1. select a spool
   URL: /?sel=spool:49
2. button appears behind
   "Beschriftung drucken"
3. click
   POST /api/label/print?spool=49  --->  4. checks: printer chosen,
   (Basic Auth with the PIN)                Bluetooth on, no tag on the
                                            reader, no job queued
   <--- 202 queued                          (else 400 / 401 / 403 / 409)
                                         5. main loop fetches spool 49
                                            from Spoolman (like "Spool by ID"),
                                            draws the label with the scale's
                                            own layout                  ---> 6. prints,
                                                                               about 9 s
6. the button polls
   GET /api/label                 --->  7. "lastPrint" is empty until the
   until "lastPrint" is set               print is through
   and shows the verdict
```

While the label prints, the spool shows on the scale's display (as with "Spool
by ID") until the idle timeout of two minutes or until it is cleared by hand.

## What the button says

| Button text | Meaning |
|-------------|---------|
| Auf Waage drucken (#49) | ready |
| Sende ... | request on its way |
| Waage: The label was sent to the printer. | done, the text is the scale's own verdict |
| An Waage geschickt (#49) | accepted, but no verdict within 30 s |
| PIN falsch | the stored PIN is dropped, the next click asks again |
| Web-Konfiguration der Waage ist aus | enable the web interface for configuration on the scale |
| Waage belegt (Tag auf dem Reader oder Auftrag läuft) | a tag is on the reader (a spool being weighed is never replaced) or a job is queued |
| Waage nicht erreichbar (Tiefschlaf? Display antippen) | see below |

## Deep sleep

In deep sleep the scale's ESP32 is off and not on the network, so the button
shows "Waage nicht erreichbar". Touch the display to wake it. For a bridge that
should always answer, set "Tiefschlaf nach (Min.)" to the last value (never) in
the scale's display settings. The scale then stays awake and draws power
continuously.

## Limits

- One label at a time (all buttons wait a few seconds after each print).
- Spoolman and FilaMan: one button for the selected spool. If the print button
  is not found (changed text or markup), the button floats at the bottom right
  of the page instead. Spoolman's button is found by the text "Beschriftung
  drucken" (or "Print labels"), FilaMan's by the element id `btn-print-label`.
- BamBuddy: the button sits behind the printer icon whose tooltip reads "Print
  label for this spool" (or the German "Etikett für diese Spule drucken"). The ID
  comes from the "#" badge on a card or from the "#" column of the table, so keep
  that column visible in the column settings. Other languages need their tooltip
  in the `titles` list of the script. Results appear as a short message at the
  bottom right, because the button itself is small.
- The scale fetches the spool from whichever backend it is set to, with the
  lookup of "Spool by ID". Tested end to end with Spoolman only.
- Spoolman and the scale must be reachable from the browser. The script does not
  work from a phone browser without a userscript manager.
