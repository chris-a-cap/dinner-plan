# Dinner Plan

A small shared 7-day dinner planner. Plain HTML/CSS/JavaScript, no build step.
Phase 1 + grocery list: weekly planner, drag and drop (also across weeks), autocomplete from past meals, recipe link/photo/text,
"night off" tags, favorites, ingredient lists and a combined grocery list (check-offs, pantry staples), undo, export, light/dark mode, works offline.

Until Firebase is connected the app runs in **demo mode** (saves only in the browser you are using).

## Try it on your computer
From this folder run any simple web server, e.g. `npx http-server -p 8765`, then open http://localhost:8765.

## Connect the shared database (Firebase, free, no credit card)
1. Go to https://console.firebase.google.com and click **Add project** (turn Google Analytics off).
2. **Build > Firestore Database > Create database**. Pick a location near you, start in **production mode**.
3. **Build > Authentication > Get started > Sign-in method > Anonymous > Enable**. (This is just a silent
   sign-in so the app can talk to the database; nobody types a password.)
4. **Firestore > Rules** tab: paste the contents of `firestore.rules` and **Publish**.
5. **Project settings (gear) > Your apps > Web (`</>`)**: register an app, then copy the `firebaseConfig`
   values (`apiKey`, `authDomain`, `projectId`, `appId`) into `firebase-config.js`.
6. **Authentication > Settings > Authorized domains**: add `YOURNAME.github.io` once you publish (step below).

## Publish on GitHub Pages
1. Create a GitHub repository and upload these files (not the `.claude` folder).
2. Repo **Settings > Pages**: deploy from branch `main`, folder `/ (root)`.
3. Your link will be `https://YOURNAME.github.io/REPO/`.

## Your private link
Open the published page once. The address gets a long random ending like `#h=abc123…`: that is your household key.
In the app go to **Favorites > Copy private link** and send it to your wife. Anyone with the link can see and
edit the plan, so don't post it publicly.

## Add it to your home screen
- **iPhone (Safari)**: open the link in Safari, tap Share, then **Add to Home Screen**. Needed for full-screen and offline use.
  Open it from the new icon (it keeps the private link).
- **Galaxy (Chrome)**: open the link, tap the menu (⋮), then **Install app** / **Add to Home screen**.

## Using it
- Tap **＋** on a day to add dinner; start typing to reuse a past meal (its link, text and photo come along).
- Hold a card (touch) or click-drag (mouse) to move it. Hold near the screen edge to flip weeks. Dropping on a taken day swaps.
- Tap the circle on a card once you've cooked it; **Favorites** ranks meals by how often you cooked them.
- Every change shows an **Undo** button for a few seconds.
- **Favorites > Export my data** downloads a backup file.
