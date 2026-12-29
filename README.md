# Stand Check

A check-in and check-out board for hunting camp, with Mississippi and Alabama property lines.

It runs in the phone's browser and installs to the home screen on iPhone and Android. There is no app store step.

## Set it up (one person, once)

### 1. Make the free database

1. Go to https://console.firebase.google.com, sign in with a Google account and create a project. You can turn Google Analytics off. Stay on the free Spark plan; it needs no card.
2. Open **Authentication**, choose **Get started**, then under **Sign-in method** turn on **Anonymous**.
3. Open **Firestore Database** and create a database in production mode. Pick a US location.
4. On the database's **Rules** tab, replace everything with the contents of `firestore.rules`, then **Publish**. Don't skip this.
5. Open **Project settings**, and under **Your apps** add a web app (the `</>` icon). Firebase shows a block of settings: `apiKey`, `authDomain`, `projectId` and so on.
6. Paste those lines between the braces in `config.js`. These values are meant to be public. Your camp code is the secret.

Menu names in Firebase change now and then, so look for the closest match.

### 2. Put it online

GitHub Pages publishes this repo at https://kf5wzd.github.io/stand-check/ from the `main` branch. Any change to `main` goes live within a few minutes.

### 3. Set up the camp

1. Open https://kf5wzd.github.io/stand-check/ on your phone. On iPhone, use Share, then **Add to Home Screen**, and open it from there *before* going further.
2. Choose **Start a new camp** and make your tag.
3. **Camp** tab: use **Find land by owner** or the map to mark every property you may hunt.
4. **Stands** tab: tap **Add to the map**, pick stands, feeders or cameras, drop as many as you need, then save them together.
5. Send the invite. Then have everyone tap **Save our land to this phone** while on Wi-Fi.

## Good to know

- **No live tracking.** A location is stored only when someone checks in or adds a stand.
- **Checking in needs signal to reach the family.** Without it, the phone keeps the check-in, marks it "Not sent yet" and offers to text it instead.
- **More than one camp.** Tap the camp name at the top to switch, join or start another. Each phone keeps its own list, so keep your camp codes somewhere safe.
- **Alerts are a backup.** Each phone can turn on alerts for check-ins, check-outs, anyone 30 minutes late, and stand reservations. They need signal, so still look at the board.
- **Property lines are not a survey.** They come from the state's 2024 parcel release, built from county tax maps.
- Anyone with the camp code can see and change the board.

## Where the map comes from

- Property lines and owners: Mississippi statewide parcels, August 2024 (MDEQ, MARIS, county tax offices). When a newer year is posted, change `YEAR` and `SERVICE` in `src/parcels.js` and rebuild. Properties you already marked keep their saved outline.
- Aerial: USGS National Map, with 2025 USDA photos (30 cm) from MARIS up close. Topo: USGS National Map.
- Street: OpenStreetMap. Its rules don't allow saving areas for offline use, so the app saves the aerial photos instead.
- Forecast, wind and storm warnings: National Weather Service. Only a rounded location (about half a mile) is sent.
- Sun and moon: SunCalc, worked out on the phone.
- Google Earth can't be built into other apps. The app opens it at your spot, and can save your camp as a KML file for it.

### Alabama

Alabama has no statewide parcel map, so the app reads each county’s own public map. 40 of 67 counties work: 30 with owner names, and 10 with lines only (Autauga, Barbour, Cleburne, Coosa, Dallas, Monroe, Russell, Shelby, Sumter, Wilcox). The addresses are in `src/al-counties.js`. Counties move them now and then, so if one goes blank, look up its new address first. Close-up photos are USGS NAIP Plus.

### Public land (red outlines, Mississippi only)

`public-land.json` holds the outlines, so they work without signal. It was put together in December 2026 from:

- National forests, refuges, the Natchez Trace, Gulf Islands, coastal preserves and TVA land: USGS PAD-US 4.1, owned land only. Private tracts inside a forest are cut out.
- Wildlife management areas and state parks: MDWFP boundaries.
- Corps of Engineers land at Arkabutla, Sardis, Enid, Grenada and Okatibbee lakes and the Tenn-Tom: 2024 county tax parcels owned by the United States around each project, joined with the PAD-US lake outlines.

Left out: 16th section school land (mostly leased), military bases, city and county parks, and scattered federal farm tracts. Outlines are simplified to about 4 meters and aren’t a survey.

## Scouting, trails and private spots

**Check in to scout** covers anything besides hunting. It uses the same check-in record with `kind: 'scout'`, so late alerts work the same way. A recorded trail and any marked spots are kept in the phone’s own storage (`src/trail.js`) and are never sent to the database. Phones pause GPS for web apps when the screen is off, so the app holds the screen on and offers **Pocket** mode, a black screen that ignores taps. Any gap is drawn as a dashed line.

## No signal

The app opens from its saved copy and updates in the background. Changes made without signal are kept on the phone by Firestore and sent when the app is open with signal. iPhones don’t let a web app send anything while it’s closed.

## Logins

Logins use Firebase email and password (**Authentication**, **Sign-in method**, **Email/Password**). Email links and Google sign-in don’t come back to an iPhone home-screen app reliably. A phone without a login has an anonymous account, and making a login attaches to that same account, so reservations and admin rights stay put. The first login to use a name in a camp becomes its `owner`, and the rules stop anyone else from using or changing it. An admin can take a login off a name if someone gets locked out. `users/{login}` lists the camps a login belongs to and only that login can read it.

A check-in’s times can be fixed for a week by that person, whoever checked them in, or an admin. Each fix goes in the change log. The due time and late alerts aren’t affected.

## Blocking and approval

An admin can block a person from **Camp**, **People**, **Edit**. The camp record then holds `blocked` (never allowed in) and `crew` (the phones and logins that are), and the rules check both on every read and write. Someone not on the list can only leave a request, which admins see on the board. Without `crew`, anyone with the code gets in, as before. The alert helper’s own id has to be on `crew` too, and the app adds it. The helper drops blocked phones before it sends anything.

## Admins and the change log

Whoever starts a camp is its first admin. In a camp made before version 1.12, the person who runs it taps **I run this camp** on the Camp tab. A reservation can be canceled only by the person who made it, or by an admin. Everything else is open to the whole camp, and each change is listed under **Log**, then **Changes**. The database enforces the reservation, admin and log rules, so `firestore.rules` has to be published again after this update. If a camp loses its only admin phone, delete the `admins` field on the camp’s record in the Firebase console, then claim it again.

## Phone alerts

The `alerts` folder is a small Cloudflare Worker that sends the notices. To set it up: in Cloudflare, open **Workers & Pages**, create an application by importing this repo, set the root directory (or path) to `alerts`, keep the name `stand-check-alerts`, and deploy. Then put its `workers.dev` address in `STAND_CHECK_ALERTS` in `config.js`. It makes its own signing keys on first run, and any later change to `alerts` on `main` deploys by itself. To change the late time, edit `LATE_MINUTES` in `alerts/wrangler.jsonc` and the wording in `src/alerts.js`.

## Suggestion box

Suggestions go to the same Worker, which emails them through [Resend](https://resend.com). It needs two **secrets**, set in Cloudflare on the `stand-check-alerts` Worker and never kept in this repo: `RESEND_KEY` (a Resend API key with sending access) and `SUGGEST_TO` (the address your Resend account uses). Until both are set, suggestions wait safely in the Worker and go out later.

## Change the code

`npm install`, edit `src/`, then `npm run build`. The built files (`app.js`, `app.css`) sit at the top of the repo because GitHub Pages serves them from there. With each release, raise the number in `shell-v25` in `sw.js`.
