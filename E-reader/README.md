# PageTurn

Read a PDF together with one other person, live. The host uploads a book and
shares a 6-character room code; the partner joins with it. Both readers see each
other's page, chat (with replies, reactions and a typing indicator), and can
listen to the same Spotify music while they read.

Built with React 19 and Vite 7, Firebase (Authentication and Cloud Firestore),
pdf.js for rendering, and the Spotify Web API and Web Playback SDK.

## Requirements

- Node.js 20.19 or newer (Vite 7's minimum), with npm
- A Firebase project (the Spark free plan is enough)
- For music: a Spotify developer app, and Spotify Premium for everyone who
  plays music in the app
- For the rules tests only: Java 21 or newer (see [Testing the Firestore rules](#testing-the-firestore-rules))

## Setup

```sh
npm install
```

### Firebase

The Firebase web config is in `src/config.js`. To use your own project,
replace the `firebaseConfig` object there with the one from
**Firebase console → Project settings → Your apps → Web app**.

In the Firebase console:

1. **Authentication → Sign-in method:** enable **Email/Password** and **Google**.
2. **Authentication → Settings → Authorized domains:** add every domain the app
   is served from (for example your hosting domain). `localhost` is there by default.
3. **Firestore Database:** create a database, then deploy this project's rules
   (see [Deploying the Firestore rules](#deploying-the-firestore-rules)). Until
   you do, the app will either be blocked or wide open, depending on the mode
   you created the database in.

Data model, for reference:

| Path | Contents |
| --- | --- |
| `users/{uid}` | `displayName`, `color`, `createdAt` |
| `rooms/{code}` | host and partner ids and names, book title, chunk count |
| `rooms/{code}/pdfChunks/{n}` | the PDF, base64, in ~600 KB pieces (books up to 30 MB) |
| `rooms/{code}/progress/{uid}` | each reader's page, typing indicator, room-open time |
| `rooms/{code}/messages/{id}` | chat messages, with each reader's reactions |
| `rooms/{code}/music/state` | the shared Spotify playback state |

Ending a room (host only) deletes the room and everything under it.

### Spotify (optional)

Music is optional. Without these settings the rest of the app works, and the
music panel shows that `VITE_SPOTIFY_CLIENT_ID` is not set.

1. Create an app at <https://developer.spotify.com/dashboard>. Under APIs used,
   select **Web API** and **Web Playback SDK**.
2. Add the redirect URIs you will use, matching exactly, trailing slash included:
   - local development: `http://127.0.0.1:5173/` (Spotify does not accept
     `localhost` redirect URIs; open the app at `127.0.0.1` too)
   - production: `https://<your-domain>/`
3. In **User Management**, add every Spotify account that will use the app.
   Apps in Development Mode are limited to 5 users, and the app owner's account
   must have Premium.
4. Create `E-reader/.env` (it is git-ignored):

   ```
   VITE_SPOTIFY_CLIENT_ID=<your app's Client ID>
   VITE_SPOTIFY_REDIRECT=http://127.0.0.1:5173/
   ```

   For a production build, set `VITE_SPOTIFY_REDIRECT` to the production URI.
   Vite builds these values into the bundle, so set them before `npm run build`.

The app uses PKCE, so there is no client secret. Playback needs Spotify Premium.
Adding a scope to `SCOPES` in `src/Usespotify.js` means every existing user
has to reconnect Spotify.

## Running

```sh
npm run dev        # development server on http://localhost:5173 (use 127.0.0.1 for Spotify)
npm run build      # production build into dist/
npm run preview    # serve the production build locally
npm run lint       # ESLint, expected to report no problems
```

To try a room with two readers on one computer, sign in with two different
accounts, one in a normal window and one in a private window.

To test on a phone on the same network, run `npm run dev -- --host` and open
the address it prints. Reading and chat work over plain `http`; Spotify
sign-in needs HTTPS or `127.0.0.1` and a registered redirect URI, so use
music from the computer.

The build tools (`vite`, `@vitejs/plugin-react`) are devDependencies. If your
host sets `NODE_ENV=production` before installing, install with
`npm ci --include=dev` so the build can run.

## Testing the Firestore rules

The rules in `firestore.rules` have tests in `tests/firestore.rules.test.js`.
They run against the Firestore emulator (no real project is touched):

```sh
npm run test:rules
```

This starts the emulator through `firebase-tools` (installed as a
devDependency), runs the tests with Node's test runner, and stops it again.

**The Firestore emulator needs Java 21 or newer.** Check with `java -version`.
If your default Java is older and you don't want to change it, put a Java 21
on the `PATH` for this one command only. For example, in Git Bash on Windows
with Android Studio installed (it ships a Java 21 runtime):

```sh
PATH="/c/Program Files/Android/Android Studio/jbr/bin:$PATH" npm run test:rules
```

## Deploying the Firestore rules

Deploy after any change to `firestore.rules`, once the tests pass. The app
relies on these rules: for example, chat reactions are rejected until the
rules that allow them are deployed.

```sh
npx firebase login
npx firebase deploy --only firestore:rules --project <your-project-id>
```

The project id is `projectId` in `src/config.js`. `firebase.json` points the
CLI at `firestore.rules`.

## Project layout

```
index.html               the page shell, global styles and fonts
firestore.rules          security rules; tests in tests/
src/
  index.jsx              entry point
  App.jsx                screens, session, loading and error screens
  AppContext.js          context shared with the screens (useApp)
  AuthContext.jsx        sign-in state and the user's profile (useAuth in UseAuth.js)
  config.js              Firebase config
  Db.js                  all Firestore reads and writes
  Useroom.js             live room state: pages, chat, typing, reactions
  Usespotify.js          Spotify sign-in, tokens, player and music sync
  screens/
    AuthScreen.jsx       sign in / sign up
    Homepage.jsx         upload a book, share or join a room
    ProfilePage.jsx      name and colour
    ReadPage.jsx         the reader, chat, contents, music panel (loaded on demand)
```
