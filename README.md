# quiz-app

A Quiz Website, similar to Kahoot but more simple:

* Functional Requirements
   * Admin Requirements
      * Authentication
         * Simple Login with just a password for admin access
      * Admin Features
         * Quiz Designer
         * Session Management
         * System Errors Logging
         * Users Feedback
      * Quiz Designer
         * Quizzes Template are saved locally in a txt file, with the file name as the title set by the Admin
         * Quiz Language can be set, either to German, English, or Arabic
         * The Admin can upload a special background for the quiz or if none is selected then the default one should be used
         * The Quizzes can have Multiple Choice questions and True or false questions, answering multiple choice can have partial credit
         * The Questions are edited from a rich text from the admin side, and viewed as normal text from User side, same thing for answers
         * A Preview window for the whole quiz can be opened to see the quiz from User Side without starting an actual session
         * Time Limit can be set for each question
         * The Weight of each question can be set, with default as 10
      * Session Management
         * View Previous Sessions
         * View all Quiz templates saved
         * Select a Quiz and open a session
         * Session shows a QR Code to scan for joining the quiz
         * Admin can click on start quiz after at least 1 User has scanned the QR Code and joined the session
         * Admin can move back and fourth between the questions in order
         * The question is displayed for 3 seconds (not counted towards question time limit) in bigger size before the answers
         * After Time Limit or after all the Users in the session have answered, the correct answer/s get marked, and an animation shows for the leader board change after the question
         * The Admin can then move to next question manually and not automatically
         * After all questions have been answered, the leader board shows for users that got the highest score, which is calculated by ((Each correct answer * the weight of its question) / the sum of the weights of all the questions)
         * Session result is saved in a txt file, with the name as the Quiz Template Name concatenated with the Date, including the Quiz Questions (Not the Quiz Template), each user answers per question, final users score, and date and time of session start and end.
         * System Errors Logging
            * View of Error Logs sorted by date, showing the error date, error message, error details which can be expanded, and stack trace that could be expanded
         * Users Feedback
            * View of Users Feedback sorted by date, showing the name the user entered in the session, the session name, and the feedback
   * User Requirements
      * Scan QR Code that shows when the admin starts a session, opening up a browser with the App Logo (will be manually added to the project), the Quiz Background, and the option to enter the Name that will be used in the session
      * After entering his Name he makes a Simple Connection with the session, then having in the header bar the Logo, option to give a Feedback, and exit session button. If he exits the session by clicking the exist button, he gets removed from the leader board
      * Stay in a Preview for all the Joined Users until the session starts
         * The Preview can contain a simple shadow profile image with a hat with different colors per user
         * Each User can select a different hat pattern and different colors
      * After the admin starts, the Users should have the questions and the answers displayed just like the admin, having the question looking bigger for the first 3 seconds, and then the answers show up. And being able to see the time limit
      * After all questions have been answered, the Leader board stays open, and the option for a feedback is move down being slightly bigger, the session can then end but the user can still give feedback that will include the name he was in the session with and the session name.
* Technical Requirements
   * Hosted Locally
   * Simple and efficient database for Quizzes and Quiz Templates
   * Unit Tests
   * Network Access through Cloudflared Tunnel

# Milestones
## Milestone 1: Foundation
- Create the project folder and run npm init -y.
- Install the packages: npm install express socket.io better-sqlite3 qrcode sanitize-html cookie-parser multer.
- Create the folders: server/routes, server/game, server/storage, public/admin, public/play, public/preview, public/shared, public/assets, data/templates, data/sessions, data/backgrounds.
- Create config.json with the port, the public host/IP override, a cookie secret, and the admin password hash. A small setup-password.js script generates the hash with crypto.scrypt, so no plaintext password is stored.
- Write server/storage: SQLite setup (tables error_log, feedback, session_index) and txt-file helpers with filename sanitizing.
- Write server/logger.js and hook it into the Express error handler and process.on('uncaughtException'/'unhandledRejection').
- Write server/auth.js with the login route, a signed httpOnly cookie, failed-login lockout, and middleware protecting /admin routes.
- Write server/index.js to boot Express and Socket.IO, and add a simple login page.
- Put your logo in public/assets/logo.png and a default background in public/assets/default-bg.jpg.
- Test: run npm start, log in with the right and wrong password, hit a protected route while logged out, and trigger a test error to see it in error_log.
## Milestone 2: Quiz Designer
- Add template CRUD routes (list, get, save, duplicate, delete) writing <Title>.txt as JSON.
- Add background upload with multer (image types only, size limit) and a "reset to default" option.
- Build the editor page with Quill (sanitized on save) and fields for title, language (Arabic/German/English), and background.
- Add question cards with an MCQ/True-False toggle, multiple correct answers, time limit, and weight (default 10).
- Add reordering and a preview window at /preview that plays the quiz in the player view.
- Test: create, edit, save, reload and delete a quiz, and try a bad title such as ../x.
## Milestone 3: Game engine
- Build the session state machine: lobby → intro (3s) → answering → reveal → leaderboard → finished.
- Add server-side timers, join flow by session code, and the QR code route with the LAN IP.
- Write the scoring function (partial credit, no speed bonus) with unit tests.
- Keep state in memory during a session, and handle admin Next/Previous.
- Add reconnect via a token and duplicate-name handling.
- Test with a small socket script before building any UI.
## Milestone 4: Player UI
- Build the join page with the logo, quiz background and name field.
- Build the lobby with the header (logo, Feedback, Exit) and the hat avatar picker (SVG layers, pattern and color).
- Build the question screen (3s large question, then answers and timer) and the waiting and reveal states.
- Build the leaderboard (top 10 plus own rank, FLIP animation) and the end-of-session feedback layout.
- Add the three language string files, RTL layout for Arabic, and bundled Latin and Arabic fonts.
## Milestone 5: Admin session UI
- Add the session list (previous sessions, templates) and the "Start session" button.
- Build the lobby view with the QR code and live joined-players list, and enable Start once one player has joined.
- Add the in-quiz controls: Next, Previous, answered-count, and the full leaderboard.
- On finish, write <Title>_<date>.txt (questions, answers per user, scores, start/end times) and insert the index row.
## Milestone 6: Logs and feedback
- Build the error log view, sorted by date, with expandable details and stack trace.
- Build the feedback view, sorted by date, showing name, session name and message.
- Polish the UI and fix small issues.
## Milestone 7: Testing
- Run the scoring unit tests.
- Run a bot script with 100 simulated players answering together.
- Check on a real phone: the QR join, Arabic RTL, and all three languages.
- Check error cases: disconnects, duplicate names, bad filenames, and Exit removing a player from the leaderboard.
- Write a README covering the firewall, Wi-Fi and admin password setup.

## Getting started

1. Install Node.js 20 or newer.
2. `npm install`
3. `npm run setup` to choose the admin password (creates `config.json`, which is not committed).
4. Put your logo at `public/assets/logo.png` and an optional default background at `public/assets/default-bg.jpg`.
5. `npm start`, then open `http://localhost:3000/admin/`.

Players join from phones on the same Wi-Fi, so the OS firewall must allow the chosen port. If the wrong network address is detected, set `publicHost` in `config.json`.

Admin login is rate limited: 5 wrong passwords lock the client out for 15 minutes.

## Tests

Run `npm test`. Tests use Node's built-in test runner and a throwaway data folder and config (see `support/env.js`), so they never touch your real quizzes, sessions or password. Every milestone adds its own tests in `test/`.

## Opening the quiz to players on any network (tunnel)

By default only devices on the same network can join. A tunnel gives your local app a public `https://` address, so players can scan the QR code from anywhere. The app keeps running on your computer, and the tunnel must run on the same computer.

### Quick start: Cloudflare quick tunnel (free, no account)

1. Install `cloudflared` (https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/).
2. Start the tunnel: `cloudflared tunnel --url http://localhost:3000`. It prints an address like `https://random-words.trycloudflare.com`.
3. Start the app with that address:
   - macOS/Linux: `PUBLIC_BASE_URL=https://random-words.trycloudflare.com npm start`
   - Windows PowerShell: `$env:PUBLIC_BASE_URL="https://random-words.trycloudflare.com"; npm start`
   - Windows cmd: `set PUBLIC_BASE_URL=https://random-words.trycloudflare.com && npm start`

The address changes every time you start the tunnel, so repeat step 2 and 3 before each quiz.

### Stable address: Cloudflare named tunnel (needs a free account and a domain)

Create the tunnel once (`cloudflared tunnel login`, `cloudflared tunnel create quiz`, `cloudflared tunnel route dns quiz quiz.yourdomain.com`), point its ingress at `http://localhost:3000`, run it with `cloudflared tunnel run quiz`, and set `"publicBaseUrl": "https://quiz.yourdomain.com"` in `config.json`. Then you only need `npm start`.

### ngrok

Run `ngrok http 3000`, then start the app with `PUBLIC_BASE_URL` set to the `https://` address ngrok shows (free addresses change each time).

### Security notes

- The admin pages, admin API and live admin connection only answer to this computer and your local network. Internet visitors get a "Not found" page, even with the right password. Open the admin at `http://localhost:3000/admin/` on the computer running the app. Setting `"adminLocalOnly": false` in `config.json` removes this protection, so only do that with a very strong admin password.
- Wrong-password lockouts are tracked per visitor, not per tunnel.
- The admin cookie is marked `Secure` automatically when the connection uses HTTPS.
- Stop the tunnel when the quiz is over; the app is only reachable from the internet while it runs.
