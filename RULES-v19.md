# Firebase rules v19 (regular items and run-out dates)

One paste, and it includes everything from v18, so it doesn't matter whether v18 was ever published.

1. Open `firestore.rules` on GitHub, tap **Copy raw file** (the copy icon above the code).
2. Firebase console → Firestore Database → **Rules** → click in the editor → select all (Ctrl+A) → paste.
3. Tap **Publish**.
4. In the app: **Family tab → Run security check**. It should show rules **v19**, and "Your regular items and run-out dates work" should pass.

What v19 adds to v18:
- `households/{h}/regulars`: the things you never want to run out of. For each one: when it was bought and how many, when it ran out, the last "still have it", the last count, and how long one lasts. Shared only within the household, and every field is checked.
- `done` on calendar events: when a planned meal was marked as made, so nobody in the house is asked twice.

Until it's published, regulars work on one phone only. They upload themselves the next time the app opens after publishing.

Cost: free tier. One write each time a regular is checked off, runs out or is answered in the weekly check, and one read per regular when the app opens.
