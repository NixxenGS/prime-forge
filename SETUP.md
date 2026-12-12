# Setup

## GitHub Pages
In the repo, go to **Settings → Pages**. Set Source to **Deploy from a branch**, the branch to **main** and the folder to **/ (root)**, then click **Save**. Both apps go live a minute or two later.

## Firebase
The free **Spark** plan is enough; no billing account is needed.

1. **Create a project** at https://console.firebase.google.com.
2. **Authentication → Get started → Sign-in method**:
   - Enable **Google**.
   - Enable **Email/Password**. Leave "Email link" off.
   - Anonymous sign-in isn't used any more, so you can turn it off.
3. **Authentication → Settings → Authorized domains → Add domain:** `nixxengs.github.io`
4. **Firestore Database → Create database.** Choose production mode and a location near your group.
5. **Firestore Database → Rules:** replace everything with [`firestore.rules`](firestore.rules), then press **Publish**. Do this again whenever that file changes.
6. **Project settings (gear) → General → Your apps → Web (`</>`):** register an app, then copy its `firebaseConfig` values into `firebase-config.js`. This is already done for this site.

Optional: **Authentication → Templates → Password reset** lets you change the wording of reset emails.

## Optional: App Check (quota-abuse hardening)

App Check makes Firebase refuse requests that don't come from the real app. It needs console setup **and** a small code change, in this order — do not turn on enforcement before the code change ships, or the live app will be locked out:

1. In [Google reCAPTCHA](https://www.google.com/recaptcha/admin), create a **reCAPTCHA v3** key for the domain `nixxengs.github.io`. Note the site key.
2. Firebase console → **App Check** → **Apps** → register the web app with the **reCAPTCHA v3** provider and paste the site key. Leave enforcement **off** (monitor mode) for now.
3. Add the App Check SDK to the app and initialize it with that site key (ask ECHO to do this step; it is a code change in `dev/src` plus the vendored SDK), then deploy.
4. Watch App Check metrics for a few days of real play. When legitimate traffic shows as verified, turn on enforcement for **Cloud Firestore** and **Authentication** under App Check → APIs.

## Free plan limits

The Spark plan includes 50,000 document reads and 20,000 writes a day, plus 1 GiB of storage. A group of five playing for an evening uses a small fraction of that.

## Troubleshooting

| You see | Fix |
| - | - |
| "That sign-in method is turned off" | Step 2 |
| "This site isn't an authorized domain" (Google sign-in) | Step 3 |
| "Firebase refused it. Did you publish the security rules?" | Step 5. Press **Publish**. |
| "No campaign has that room code" | Check the code with the GM. If the GM pressed **New code**, the old one stops working. |
| "Your GM has closed this campaign to new players" | The GM ticks **Let new players join** |
