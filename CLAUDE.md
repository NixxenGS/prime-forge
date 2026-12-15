# Prime Forge (GitHub Pages site + source)

Prime Forge is a pair of single-file vanilla JS apps for **Cortex Prime**, built for NixxenGM, who runs and designs TTRPGs. GitHub Pages serves them from this repo:
- **GM app** at https://nixxengs.github.io/prime-forge/ (`index.html`). It holds the vault, designer, characters, GM table and the Online tab.
- **Player app** at https://nixxengs.github.io/prime-forge/play/ (`play/index.html`). Players sign in with Google or email and password, then join campaigns by room code. It has a dashboard of joined campaigns, plus Characters, Dice, Setting guide and Campaign pages. It has no vault and no designer.

Both apps are the same source built twice with `const APP_MODE = 'gm' | 'play'`.

## Layout
- `index.html` and `play/index.html` are the published apps. **Never edit them by hand.** They are written by `dev/build.py`.
- `firebase-config.js` holds the Firebase project settings (`prime-forge-15bde`). `firestore.rules` holds the security rules, which have to be pasted into the Firebase console by hand.
- `vendor/` contains the Firebase compat SDK 10.12.2 (app, auth, firestore), copied unchanged from npm.
- `dev/` is the source:
  - `src/index.html`, `src/styles.css` and `src/js/*.js`, concatenated in filename order
  - `fonts/`, inlined as base64

## Build and test
```
cd dev
python build.py        # writes dev/dist/prime-forge.html + play.html and refreshes ../index.html + ../play/index.html
python test/t1.py      # ... t8.py; each should end with "no errors"
```
- `t1`–`t4` test the offline app.
- `t5` runs the GM app and several player-app browsers over http against `test/fake/server.js`. It covers sign-up, Google, room codes, a second device, sign-out wipe and permissions. That fake mirrors Firebase Auth, Firestore and `firestore.rules`, so if you change the rules, change the fake to match.
- `t6` serves the site over http and checks that the real SDK loads from `vendor/` in both apps.
- Setup: `pip install playwright`, then `playwright install chromium`. `t5` also needs Node.

## Online layer (`src/js/19-online.js`, player shell in `20-play.js`)
- Accounts are Google or email and password only. Anonymous sessions are signed out, and the rules refuse them.
- On sign-out or account switch, the player app wipes its local copy (`netWipeLocal`). Its storage key is `primeforge.play.v1`.
- Room codes live at `codes/{CODE}` (new codes 8 chars from `CODE_AL`, shown `XXXX-XXXX`; legacy 6-char codes still join) → `{ table, gm, name, gmName, open, at }`. The code doc is the pre-join peek card, so it carries only name/GM/open. They are get-only, so codes can't be listed.
- The GM app only watches campaigns where the user is GM. The player app watches only campaigns where they are a player.
- A table is a normal setting plus characters in `DB`, marked with `S.table` / `c.table`, so every existing view keeps working.
- `save()` calls `netAfterSave()`. `netScan` then pushes changed JSON for the setting (GM only) and for characters the current user can write.
- Snapshots apply remote changes. Writes carry a server timestamp (`at`); ordering is by server arrival, and rules refuse numeric `at` more than 5 minutes in the future, so a future-dated client clock can't win forever. A dirty unsent local edit is never overwritten by a snapshot; it goes out on the next scan.
- Firestore docs:
  - `tables/{tid}` is metadata only (`gm`, `gmName`, `name`, `open`, `closed`, `created`, `at`, `v:2`) and is readable by members only. Knowing a tid grants nothing.
  - The setting JSON lives at `tables/{tid}/private/setting` (`json`, `updated`, `by`, `at`): members read, GM writes. Legacy tables with `settingJson` on the table doc are migrated by the GM client on load (copy to `private/setting`, delete the legacy fields). Cached old player builds keep their local setting copy after migration but stop receiving setting updates until refreshed; chars/rolls/checks keep syncing.
  - Its other subcollections are `members/{uid}`, `chars/{cid}` (`owner`, `hidden`, `json`), `rolls/{id}`, `checks/{id}` and `banned/{uid}` (`name`, `by`, `at`; GM-only — a banned uid can't recreate its member doc, so a kick sticks while joining is open; deleting the doc unbans).
  - `users/{uid}` holds `{ name, tables }`, which is how an account finds its campaigns on any device.
- Tables can't be listed. Players reach a table through its room code: join creates the member doc first (rules check `open`), then reads the members-only docs. Removed members lose read access to the table, setting, chars, rolls and checks.
- Character/setting IDs are scoped per campaign in sync bookkeeping (`c:{tid}:{cid}`); if the same character id exists in two campaigns, the second copy is aliased locally (`c.docId` keeps the Firestore doc id) instead of overwriting the first.
- Viewing another player's character renders read-only (`VIEW_RO` and `RO_OK` in `10-shell.js`).

## Dice room (`src/js/21-room.js`)
- Checks live at `tables/{tid}/checks/{id}`. Fields:
  - `type`: test, contest or other
  - `label`, `target` (player uid), `charId`
  - `turn` (gm or player), `status` (open, done or cancelled)
  - `rounds` as a map `r0, r1, …` with `n` = count (each round: side, total, effect, dice, giveIn), `winner`, `margin`, `heroic`. `netRoundsArr` turns it into an array on read.
- Only the GM creates checks or rolls opposition. The player app hides `oppPanel` and `outcomePanel`.
- Rules let the target player add exactly one round on their turn (`rounds.r<n>`, side `player`, and `n` + 1) using map `diff()`, so earlier rounds can't change. A player write may only touch `rounds`, `n`, `turn` (which must pass to `gm`) and `at` — never `status`/`winner`/`margin`/`heroic`. Both apps derive the verdict from the rounds (and each round's total from its dice) in `netOnChecks`; the GM app writes the derived verdict back to finalize it.
- The player app uses its own Firebase app name (`prime-forge-play`). Both apps share an origin, so without it, signing in on one tab switched the account in the other.
- A roll can be locked in only if it was made after this device saw the turn arrive. `NET.turnSeen` is local time, so clock skew between devices doesn't matter.
- `netResolve` applies the Cortex rules:
  - Test: the GM goes first, the player must beat, ties fail, heroic at +5.
  - Contest: alternate rolls until a side fails to beat or gives in. A player who gives in gets +1 PP.
  - Other: no automatic winner.
- `t7` covers the room end to end, with rigged `Math.random`.
- `t8` covers plain Powers, gear, split-specialty pool cost, passphrase hashes, members-only table docs, legacy migration/code join and ex-member lockout.

## Decisions the user made (keep these)
- No presets: settings are built from scratch and can be saved.
- Character creation tracks and warns about budgets but never blocks.
- There is a locked player mode.
- Online play is an always-on Firebase campaign hosted on GitHub Pages.
- There are separate GM and player apps. Players sign in with Google or email and password, and their characters stay with their account across devices.
- Rules text is short paraphrase with handbook page refs, never quotes.

## Conventions
- Light "Handbook" theme (white page, magenta, navy ink, mint sidebars) and dark "Handbook Dark" theme (navy cover-dark, pink, mint), both matching the Cortex Prime handbook, defined as CSS tokens. Dice are Nix's crimson faceted PNG icons (base64 in `src/js/00-dice-icons.js`, rendered by `dieSvg` with state filters and a rolled-value badge).
- Wrap every localStorage access in try/catch. The key is `primeforge.v1`.
- Breakpoints are 1080, 860 and 600px (960px for the online grid). There must be no horizontal scroll at 390px.
