# Notification Center

> **This Shard needs a companion app on the TV.** The app (an unsigned `.wgt`, id `NotifCtr01.NotifCenter`, with a background service
> `NotifCtr01.Svc`) cannot be part of the catalog. Get it from https://github.com/mclaudiopt/tv-notification-center/releases, sign it with your own
> certificate and install it (see "Install"). Without it, `notify` queues messages but nothing is shown.

Any device on your LAN (PC, phone, script, another Shard, any ntfy client) can `POST` a message to this Shard. By default the TV shows it as a
**native Samsung banner on top of whatever is running, without opening any app** (the companion app's background service posts it, and it also lands
in the TV's own notification history). Optionally the message is shown as a **full-screen card**, which brings the companion app to the foreground for
a few seconds, or as an **overlay bar** near the bottom of the screen, drawn over the running picture without interrupting it (rounded corners, adjustable transparency, an optional icon). Everything runs on the TV.

**Support the project:** if this Shard is useful to you, you can support its author at https://ko-fi.com/L5S82BTAEM

[![ko-fi](https://ko-fi.com/img/githubbutton_sm.svg)](https://ko-fi.com/L5S82BTAEM)

**API for other apps and Shards:** [API.md](API.md) documents every field, route, limit and example, and `GET /plugins/notification-center/api/api`
returns the same description as JSON. Apps that already publish to [ntfy](https://ntfy.sh) can point at `POST .../api/ntfy` instead (headers `Title`,
`Priority`, `Tags`).

**The hub for every Shard:** other Shards send here instead of showing things themselves. They name themselves (`source`) and the kind of news (`category`),
may use `ttl` and `replace`, and are told what happened (`status`, `reason`, `effective`, `GET notify-status`). What they have to follow is in
[Rules for other Shards](API.md#rules-for-other-shards).

**Senders and rules** (the routes `profiles`, `settings`, `hooks` in [API.md](API.md)): each sender can have its own defaults, on/off switch,
rate limit and key (`X-NC-Key`), set through the API; the panel tab **Senders** switches each sender on or off and shows what was sent; quiet hours hold back everything below a chosen level; identical repeats are counted instead of shown again; and **webhooks**
(`POST hook/<name>`) turn any JSON, such as a GitHub or Home Assistant payload, into a notification with `{{path}}` templates.

**Copy the setup to another TV** (API only): `GET export` gives the settings, senders, webhooks and, with `sounds=1`, your own sounds as one JSON file; `POST import` on another TV that has the Notification Center puts them there. The sender keys are left out unless the request has `keys=1`.

**Sounds** (optional): a request can ask for one of the TV's system sounds with `sound` (and `volume`); the default is silence. This Shard plays it with one fixed `paplay` command (see Permissions), at most one sound every 0.8 s, with a volume you set next to the selector (the system sounds are quiet, so 100 % is already boosted), and in time with the banner (the sound starts a delay after the request that you tune by ear, because the Shard cannot see when the banner appears). The **Try it** tab has one-click examples, a check that everything works, and the sound tests; the timing and your own sounds are in **Settings**.

The panel (tabs **Notices** (status and the full log), **Senders**, **Settings** and **System** (with the tests, backup and help)) is bilingual (English by default, Portuguese optional) and has a form, links to the
[request generator](https://mclaudiopt.github.io/tv-notification-center/gerador.html) and to the documentation, each with a button that copies its address, an icon
picker (a short built-in list of about 60 emoji, no network) and an
installation status card.

## Interface rules

The panel looks and behaves like the Vetro dashboard, and new controls must too. Source:
[Vetro's design system](https://github.com/andrearicci93/vetro/tree/main/app/design-system) (`DESIGN.md`, `tokens.css`) and, for the controls
themselves, the styles in `app/service/dashboard.js`.

- **No checkboxes:** an on/off option is Vetro's switch, a real `<input type="checkbox" role="switch">` styled as a pill, the name on the left and
  **On / Off** on the right.
- Dark only, solid surfaces, Vetro's colours; cards with a 16 px radius; controls at least 44 px high with an 8 px radius; a 2 px focus ring.
- One main button per view, the others quiet, delete buttons in the danger colour; underlined tabs; segmented views and filter chips that expose
  their pressed state; status chips with a dot.
- Vetro defines no slider: the native one, with the accent colour.
- Exception to the common preview rule: the Notification Center has no preview in its panel, because the result is seen on the TV (the examples send a
  real notification) and the space in the bundle is limited. Other Shards keep the rule.
- One card per group with a purpose icon; labels tied to their fields; success in a toast, errors
  in place; an inline confirmation before anything is deleted; an empty list is one sentence; long explanations behind a disclosure.

## Permissions

`exec`, for **two fixed commands**: playing a sound (one of the eight system sounds, or a WAV you uploaded to the Shard's own sound folder on the TV, chosen by a validated name) and showing the overlay bar (below). The first: `paplay --volume=<integer> /usr/share/feedback/sound/operation/<file>`, where `<file>` is one of eight fixed names of the TV's own system sounds (`chime soft reward success alert rotation open poweron`) and the volume is a clamped integer. A request can only pick a name from that list: no text from a request ever reaches the command, and there is no other use of `exec` in the code (a test checks this). Sounds are never played unless a request asks for one.

## Commands it runs

Two fixed commands: the sound below, and the scene helper after it.

| Command | Why |
| --- | --- |
| `paplay --volume=<integer> /usr/share/feedback/sound/operation/<file>.wav` | plays one of the TV's own system sounds when a notification asks for one (`sound`). `<file>` is one of 8 fixed names, the integer is 65536 times the volume you set (10-100 %) times the request's `volume` times 3 (the system sounds are quiet), and nothing else is ever run |

It runs only when a request has a `sound` (or calls `POST play`), at most once every 0.8 s, with an 8 second timeout. The tests check the exact shape of every command.

### The scene helper (overlay bar, panel and scenes)

`mode: overlay`, `glass` and `panel`, and every request with a `scene`, run the Shard's own helper: `dotnet <dir>/ncoverlay.dll --scenes <dir>/job.json`, with the TV's `dotnet`. `<dir>` is `/home/owner/share/tmp/ncoverlay`, where the Shard unpacks the helper from `overlay/ncoverlay.dll.b64` (source: `helpers/notification-center/src/` in the repository; rebuild with `node helpers/notification-center/pack.cjs` in the repository). **One process stays running** for the three lanes (`bar`, `corner`, `panel`), one transparent notification-level window per lane (the same kind the Vetro launcher uses), made when first needed. The Shard writes what each lane shows into `job.json` (a scene, the ids and paths of up to three PNG pictures it downloaded and, for its own looks, `fx`: the fade, slide, running light and swelling logo of `overlayMotion`) and the helper reads it again when it changes, so no request text is ever on a command line and nothing is killed and started for each notification. The helper checks the scene itself with the same strict rules as the Shard (`ncoverlay.dll --check <job>` does it without a screen) It decodes the PNG itself, sleeps (a wake-up every 0.5 s) when nothing moves and exits after about three hours without a request. The `glass` bar and the `panel` are scenes built by the Shard (graphics setup from [Vetro](https://github.com/andrearicci93/vetro), MIT, (c) 2026 Vetro contributors).

### Live video in a scene

A scene in the `corner` lane may hold one `video` element (see `API.md`, "Scenes"). For it the **helper** (not the Shard) starts one child process, the TV's own `/usr/bin/gst-launch-1.0`, with a **fixed** pipeline in which only the address (validated: `rtsp`, `http` or `https`, no spaces, quotes or `user:password@`) and the size come from the scene; it is started with an argument list, never through a shell. The child writes raw frames to its standard output and the helper shows them. It is killed when the scene goes, when its hold ends and when the helper exits, and a video that stops or never starts fails the request (status `failed`). The Shard's own `exec` use is unchanged (the sound command and the helper). It costs about a quarter of one core while it is on screen.

## Network

- **Incoming:** HTTP routes under `/plugins/notification-center/api/` (`notify`, `notify-status`, `ntfy`, `notifications`, `recent`, `img`, `status`,
  `service-report`, `lang`, `profiles`, `settings`, `hooks`, `hook/<name>`, `play`, `sounds`, `sound-upload`, `sound-delete`, `action`, `themes`, `apps`,
  `export`, `import`, `emoji`, `api`, `ui`, `nt.js`), open to every device that can reach Vetro (with pairing on, devices other than the TV need a Vetro key).
- **Outgoing, Vetro:** `POST 127.0.0.1:8099/apps/launch` with `{"appId": "..."}` to start the companion app or its service. The app id is fixed in the
  code, so no route can point the Shard at another app. Launches of the app screen are limited to one every 2 seconds; the banner service is launched for every notification in banner mode (limit a noisy sender with its per-minute rate in "Sources").
- **Outgoing, images:** no code is downloaded. The one exception is the optional `image`, `image2` and `wallpaper` fields: the Shard fetches that URL once (GET, up
  to 3 redirects, at most 2 downloads at once, 10 s in total each, at most 3 MB, only png/jpeg/gif/webp/bmp, kept in memory while queued) and serves it to the app from its own address, because the
  app may only load origins it declares. Whoever can send notifications can therefore make the TV fetch an image URL, including one on your LAN (that is
  how a doorbell snapshot works).
- The companion app's service reads the queue from a file the Shard writes (`/tmp/notification-center-queue.json`), and falls back to the TV's own LAN
  address, port 8099. Nothing leaves the TV.

## Data it keeps

In `ctx.config` (on the TV, kept across restarts and updates):
- the display language, and the list of the last 20 notifications sent (title, message, level, mode, icon, sound, picture and wallpaper URLs, time), so "Recently sent" and Resend survive a restart (an entry is deleted once it is an hour old);
- the **sources** (profiles): per sender its icon, level, mode, duration, sound, volume, rate limit and on/off switch, and its **key in plain text** if it has one (the API never returns a key, only `hasKey`; but it is stored as text in the Shard's settings);
- the **settings**: quiet hours, grouping window, strict mode, sound volume and delay, one sound for everything, banners as a bar, and the bar's opacity;
- the **webhooks** (their templates), your **wallpaper themes** (name and picture address), and the senders that have sent something, with their categories.

Your own sounds are WAV files in the Shard's sound folder on the TV.

The queue (up to 5 active notifications) and the grouping memory (at most 200 recent notifications, only those inside the grouping window) live in memory and are cleared when the Shard stops.
The queue file and the file of already shown ids (`/tmp/notification-center-seen.json`) are temporary files in `/tmp`.

**Grouping is on by default (60 s):** a notification identical to one sent in the last minute is counted instead of shown again (the answer says `merged`). The panel's Resend and test buttons send `group: false`, so they always show. Set `groupSeconds` to 0 to turn grouping off.
## Install

1. Vetro with root connected. If Vetro keeps restarting, set the TV's **Host PC IP to `127.0.0.1`** (Developer Mode), or it can end up in safe mode.
2. Install this Shard and switch it on. The catalog has an older version; for the newest, take the `.vplugin` from the releases linked above and load it with
   Vetro's **Developer mode**.
3. Install the companion app: download the unsigned `.wgt` from the releases linked above (or build it from the text files in [`app/`](app/) plus any
   512x512 `icon.png`), sign it with your own certificate and install it with Apps2Samsung, TV-Store or Tizen Studio (app version 0.2.5). It needs the privileges
   `notification`, `internet` and `systeminfo`. The app id must stay `NotifCtr01.NotifCenter` and the service id `NotifCtr01.Svc`.
4. Send a notification:

```
curl -X POST http://<TV-IP>:8099/plugins/notification-center/api/notify \
  -H "Content-Type: application/json" \
  -d '{"title":"Oven","message":"Dinner is ready","level":"ok"}'
```

With **pairing on** (Vetro's default) a request from another device needs `Authorization: Bearer <key>`: pair the script once (the TV shows a 6-digit
code) as described in Vetro's `SIGN-IN.md`. The companion app on the TV itself needs no key.

If the app shows "nt.js failed" (loopback does not answer on some TVs), build it with the TV's LAN address too: add it to `BASES` in `app/js/app.js`
and `nt.js`, and a matching `<access origin="...">` to `config.xml`.

## How it works

```
mode "banner" (default, native banner over the running app, no app switch):
any device --POST notify--> Shard (queue + queue file) --POST /apps/launch--> Vetro starts the app's background SERVICE
service --reads queue--> webapis.postPlainNotification(title, message, seconds) --> TV banner + notification history

modes "full" / "both" (full-screen card; the companion app comes to the foreground):
any device --POST notify--> Shard (queue) --POST /apps/launch--> Vetro launches the companion app
app --GET notifications--> Shard --> card on screen (+ native banner for "both") --> exits after `duration`
```

The full-screen app is a thin loader: its logic is `nt.js`, served by this Shard, so it can change without reinstalling the app. The background service is
self-contained.

## Compatibility

- **Vetro / Node:** the Shard is plain ES5 and uses only Node 4.4 APIs (request timeouts are set with `setTimeout`, because the `timeout` option only exists
  from Node 6.8). It was checked with an ES5-only parser, and the runtime lifecycle test (`npm run test:runtime`) plus a request/queue/icon test pass on a **real
  Node 4.9.1** (the last 4.x release). The Node 4.4.7 binary itself crashes at start on the Windows 11 machine used for the work, so 4.4.7 exactly has not been run.
- **Samsung TVs:** the app declares `required_version="6.0"`, so it needs **Tizen 6.0 or newer (2021 models and later)**. Used on a **Samsung Q70C (Tizen 9.0)**
  and a **Samsung LS43BM700 monitor** (see "Limitations"); other models are little or not tried.

## Limitations (all measured on a real TV)

- **On some screens the native banner does not appear** (seen on the LS43BM700 monitor: the service calls it without error and nothing is shown; cause unknown).
  Switch on **banners as a bottom toast** (setting `bannerAsOverlay`).
- If the banner service reports that it could not post a banner, that banner can go unshown.
- The native banner (`webapis.postPlainNotification`, which exists only inside a web *service*) takes plain text and a duration: **no icon, level or colour**.
  The Shard puts an emoji in front of the title instead (by level, or the icon you choose).
- Full-screen card / both: the companion app comes to the front, shows the card for `duration` seconds and exits, so what was playing is interrupted briefly.
  These modes still read the Shard over the network, so they need Vetro pairing off (or a TV where loopback answers). Banner mode works with pairing on.
- The service cannot reach Vetro over loopback on the TV tested (`EHOSTUNREACH`), which is why the queue is handed over as a file.
- The TV refuses to run unsigned script files; this Shard needs none.
- Native notification routes other than the web service (`notification_test`, `libnotification` sockets, D-Bus, writing the notification database) were dead
  ends; see the repository's `docs/NATIVE-NOTIFICATIONS.md`.
- Whether the previous screen returns cleanly was tested only from the launcher, not over every source (live TV, HDMI).
- With pairing off, any device that can reach Vetro's port can send notifications and make Vetro launch the companion app.

## Tested on

**0.26.0:** automated tests, the panel in a browser (computer and phone width), and installed on the Q70C and the LS43BM700 monitor. Its notifications have not
yet been checked by eye on a screen. The bottom bar was seen on the monitor with an earlier version.

**0.2.0:** Samsung Q70C (TQ55Q70CATXXC), Tizen 9.0, Vetro 0.7.0, Shard 0.2.0 installed from the bundle as a file (Developer mode), companion app 0.2.2.

- **Pairing off:** notifications sent with `curl` from a PC: native banner (`banner`), full-screen card (`full`) and both; English and Portuguese; the four
  levels with their icons; `duration`; Resend from "Recently sent"; the TV returned to the previous app each time.
- **Pairing on (Vetro 0.7.0 "Require pairing"):** banner mode tested (a notification sent with a Bearer key appeared as a native banner over the running
  app; an unpaired request got `401`). Full-screen modes not tested with pairing on.
- **Not tested:** live TV and HDMI as the "previous screen", other TV models, other Tizen versions.

Changes are listed in [CHANGELOG.md](CHANGELOG.md).
