# Changelog

## 0.34.1

- **Smaller package:** the C# sources of the screen helper are no longer copied into the Shard; they are in `helpers/notification-center/src/`.

- **Even steps:** a marquee moves the same whole number of pixels every frame of the display (3 px at 50 Hz for 150 px/s), whatever the callback jitter; the speed is rounded up to a whole step.

- **High priority waits for high priority:** a new `high` notice no longer takes the lane from another `high` one (its text was cut); it comes next and does not expire in the queue for 3 minutes. It still takes the lane from a normal one.
- **Ticker line:** the 8 px bar in the level colour is now a thin soft grey line.

- **Closes when the text ends:** the helper, which knows the real width, takes a ticker off just after its text has gone (the hub's longer estimate stays as the upper bound).
- **Frame timing:** `GET status` `helper` now counts late frames (`late`, `veryLate`).
- **Ticker no longer leaves too early:** the hub kept a ticker on screen for `duration` (8 s by default) although its text takes longer to run. A scene with a `marquee` now stays until the run is over (estimated generously, at most 60 s), even if the sender asked for less; `hold` 0 still means until dismissed.

## 0.34.0

- **Symbol library:** `image`, `image2` and `image3` also take `symbol:<name>`, a picture shipped with the Shard (`assets.json`, 80x80, original drawings: weather, alerts, sport, neutral crests; no brand, club or channel logo). It is read from disk, not downloaded, so it works with no network and counts as a picture of the scene (at most 3). `GET symbols` lists the names; `GET api` lists the feature `symbol`. Logos of brands, channels and clubs stay with the Shard that owns the subject, which sends its own URL as before. The pack is drawn by `scripts/nc-make-symbols.cjs`. **Your own symbols:** a new **Symbols** tab in the panel shows the library, copies `symbol:<name>`, adds a PNG (16-512 px, 256 KB, up to 40) and deletes your own; the API is `POST symbol-upload`, `POST symbol-delete` and `GET symbol`. They are kept outside the Shard, so an update does not remove them.

## 0.33.0

- **Marquee (prototype):** a scene `text` can have `anim` `{t:'marquee', v, gap, n, at}`: the text runs from the right to the left inside its own strip (the helper clips it to `x,y,w,h`), like a news ticker. Text up to 300 characters, at most 1 marquee per scene, at most 60 s, no endless loop. The Shard and the helper check the same rules; the hub still knows no subject. Tried on the Sala TV: smooth, cut by the strip.

## 0.32.5

- **Smoother helper (test build):** the screen helper draws smooth animations with `ecore_animator`, looks at the job file every 0.1 s, starts with the Shard at lower priority, and reports job-to-frame time and fps in `GET status` (`helper`).

## 0.32.4

- **Hidden scrollbar everywhere:** the senders list on the System tab no longer has a height or a wide scrollbar of its own (the page scrolls, with the mouse wheel and the keyboard, and no visible bar). The tabs wrap instead of sliding sideways. Only the side drawer of the icon picker scrolls by itself, with its bar hidden.

## 0.32.3

- **Log:** a little space between the resend buttons.

## 0.32.2

- **Log:** the resend and Refresh buttons are more compact (32 px, exception accepted).

## 0.32.1

- **Panel:** the status list on the Notices tab (Shard, App, Service, Drawing, Pairing, Senders) is gone; the chips on the System tab stay.
- **sourceTime:** the time of the source is shown as its age ("🕒 há 3 h", "há 12 min", "agora", "há 2 d") instead of the clock; a bare date or a time in the future keeps the old form.

## 0.32.0

- **Scenes: live video.** A scene in the `corner` lane may hold one `video` element, `{"t":"video","x","y","w","h","src"}` (`src` an `rtsp://`, `http://` or `https://` address, `w` 64-640, `h` 36-360), for example the picture of a door camera over the broadcast. The helper starts the TV's own `gst-launch-1.0` as a child process (fixed pipeline: only the address and the size come from the scene) and shows its frames, silent, about 10 a second; the child is killed when the scene goes, when its `hold` ends and when the helper exits. If the video does not start, stops or gives no frame for 12 seconds, the request gets the status `failed` ("the video did not play or stopped") and the scene is taken off. It uses about a quarter of one core while it is on screen. `GET api` lists the feature `video` and its limits in `scene.limits.video`. A scene with a `video` anywhere but the corner lane, a second `video`, an unsafe address (spaces, quotes, `#`, `user:password@`, any other scheme) or a size outside the limits is refused with 400. Tried on the living-room TV with an `rtsp://` camera; `http(s)` addresses use a generic decoder that was not tried on a TV yet.
- **Helper restart:** a screen helper that is still running from before an update of `ncoverlay.dll` is replaced the next time a scene is shown (it would not know the new elements, such as `video`, and would ignore them without a word).
- **Panel:** a second button "Camera video test (HD, with date and time)" uses the camera's stream 0 (1280x720, 25 frames a second), the one that has the camera's own date and time in the picture. A button "Camera video test" (System tab, with the other tests) sends a 30 s `video` scene of the door camera in the bottom right corner (480x270), to repeat whenever wanted; the automatic removal of test scenes now waits for the scene's `hold`.
- **Package:** the description in the manifest is shorter (the Vetro limit is 160 characters; the Ko-fi line stays).

## 0.31.4

- **Scenes:** a wide picture in an `img` element (for example a camera photo) now has nearly straight corners (radius up to 6 px); a logo, which is about square, keeps its rounded corners.

## 0.31.3

- **Scenes:** the picture of an `img` element now fills its rectangle, keeping its shape (before it was fitted into a square of the shorter side, so a photo came out small). Logos in a square element look the same as before.

## 0.31.2

- **Panel:** a scene sent from "Try" (for example the scoreboard bar) is removed from the screen by itself after 20 seconds, and a new button "Remove from screen" removes the test scenes at once (`POST dismiss`).

## 0.31.1

- **Fix:** the glass bar, the panel and `overlay` move again when `overlayMotion` is on, as with the old helper: they come in after 0.6 s over 0.6 s (the bar also slides 90 px from its edge, bottom or top), leave over the last 0.4 s, a light runs along the bottom and the highlighted logo swells every 2.5 s. With `overlayMotion` off the bar is simply there and then gone. The scene format for Shards is unchanged: the motion belongs to the Shard's own looks and travels in the helper's job file (`fx`), which a sender's scene cannot set.

## 0.31.0

- **Scenes:** `POST notify` accepts `scene`, a limited drawing (boxes, texts, up to three pictures: `image`, `image2`, new `image3`) that the sender builds and the hub only checks and draws; an invalid scene is refused with 400 and the reason. New field `lane` (`bar`, `corner`, `panel`). New routes `POST show`, `POST dismiss` and `GET examples`. `GET api` lists the features `scene`, `show` and `dismiss` and describes the format.
- **One helper, three lanes:** the overlay helper stays running with one window per lane (no kill and launch for each notification); one scene at a time per lane, `priority: high` first, a panel puts the bar and the corner aside.
- **Change inside:** `glass`, `panel` and `overlay` are now scenes built by the hub and drawn by the same helper; the look is meant to be the same, but it was not seen on a TV yet. `overlay/Overlay.cs` is gone.
- **Removed:** the "Surprise" tunes. `POST play` takes only `{sound, volume?}` (`song` now answers 400) and `GET sounds` has no `songs`.
- **Smaller package:** `emoji.json` (the full Unicode list) is gone; `GET emoji` answers a short built-in list of about 60 common emoji in the same shape.
- The Shard's button in the Vetro list now says "Notification Center" (`ui.label`).
- **New panel** (4 tabs: Notices with the status and the log, one line per message, Senders, Settings, System with the tests; the version Marcelo saw on the TV): it replaces the old one and uses only routes the hub already had, plus `GET examples` for the test scenes. The icon picker is gone from it. Requests without `scene` work as before.

## 0.30.22

- Smaller panel. Removed the TV preview, the "Request for other apps and Shards" block, the documentation list and the webhook editor.
- Instead, a card "Help on GitHub" links to a request generator (English and Portuguese, also creates and deletes webhooks) and to the documentation, each with a button that copies the address.
- Saved webhooks keep working and every API route is unchanged. "Repeats and unknown senders" stays.

## 0.30.21

- New field `sourceTime`: the time the source published the news, shown before the message.

Older versions (0.30.20 and before): see the git history of this folder.
