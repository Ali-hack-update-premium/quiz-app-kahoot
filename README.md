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
      * After all questions have been answered, the Leader board stays open, and the option for a feedback is move down being slightly bigger, the session can then end but the user can still give feedback that will include the name he was in the session with and the session name. The User have the option to download the quiz questions, his answers, and the right answers, in a PDF Format with the logo, his name, and his score.
* Technical Requirements
   * Hosted Locally
   * Simple and efficient database for Quizzes and Quiz Templates
   * Unit Tests
   * Network Access through Cloudflared Tunnel
   * Quick start single command (npm run public)
   * App Branding is controlled from one file (eg. App Name, Logo, Fonts, Colors, etc.)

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
- Player report data for the PDF download: after the quiz ends, each player can fetch their own questions, picks, right answers and score (`report` socket event). The PDF itself is part of milestone 4.
## Milestone 4: Player UI
- Build the join page with the logo, quiz background and name field.
- Build the lobby with the header (logo, Feedback, Exit) and the hat avatar picker (SVG layers, pattern and color).
- Build the question screen (3s large question, then answers and timer) and the waiting and reveal states.
- Build the leaderboard (top 10 plus own rank, FLIP animation) and the end-of-session feedback layout.
- Add the three language string files, RTL layout for Arabic, and bundled Latin and Arabic fonts.
- **PDF report download** on the final screen (see "Player PDF report" below): button, report page, PDF with logo, name and score (real text, built on the server), the report is saved on the phone so it still works after the session is closed.
## Milestone 5: Admin session UI (done)
- Add the session list (previous sessions, templates) and the "Start session" button.
- Build the lobby view with the QR code and live joined-players list, and enable Start once one player has joined.
- Add the in-quiz controls: Next, Previous, answered-count, and the full leaderboard.
- On finish, write <Title>_<date>.txt (questions, answers per user, scores, start/end times) and insert the index row.
## Milestone 6: Logs and feedback (done)
- Build the error log view, sorted by date, with expandable details and stack trace.
- Build the feedback view, sorted by date, showing name, session name and message.
- Polish the UI and fix small issues.
## Milestone 7: Testing (done)
- Run the scoring unit tests.
- Run a bot script with 150 simulated players answering together.
- Check on a real phone: the QR join, Arabic RTL, and all three languages.
- Check error cases: disconnects, duplicate names, bad filenames, and Exit removing a player from the leaderboard.
- Write a README covering the firewall, Wi-Fi and admin password setup.

## Milestone 8: More kinds of questions (done)
- Multiple select, typed answers, number slider, poll, pictures, put in order, match pairs, fill in the blanks, information slides: designer, preview, live screens, player phones, result files and the PDF report. See "Kinds of questions" below.

## Getting started

1. Install Node.js 20 or newer (https://nodejs.org).
2. In this folder run `npm install`.
3. Run `npm run setup` and choose the admin password (at least 8 characters). This creates `config.json`, which is not committed to git.
4. Put your logo at `public/assets/logo.png` and an optional default background at `public/assets/default-bg.jpg`. Colors, fonts and the app name are in `branding.json`.
5. Run `npm start`. The address the admin opens (`http://localhost:3000/admin/`) and the address players use are printed in the console.
6. Open `/admin/`, log in, make a quiz in **Quizzes**, then click **▶ Start session** beside it.

### Network: same Wi-Fi, firewall, other networks

Players must be able to reach your computer. There are three situations:

| Players are... | What to do |
|---|---|
| on the same Wi-Fi or LAN as your computer | Nothing, if the firewall lets them in (below). The QR code contains your computer's local address. |
| on another network, or on mobile data | Use the tunnel: `npm run public` (see "Opening the quiz to players on any network"). |
| on a Wi-Fi where phones cannot see each other | Use the tunnel, or let your phone/computer create a hotspot and connect everybody to it. |

**Firewall.** The computer that runs the app must accept incoming connections on the app's port (3000 unless you changed `port` in `config.json` or set `PORT`).
- *Windows*: when Windows asks "Allow Node.js to communicate on these networks?" the first time, tick **Private networks** and Allow. To add it later (command prompt as administrator): `netsh advfirewall firewall add rule name="Quiz app" dir=in action=allow protocol=TCP localport=3000 profile=private`. Make sure your Wi-Fi is set to a *Private* network.
- *macOS*: System Settings → Network → Firewall. Either leave the firewall off, or click **Options** and allow incoming connections for `node`.
- *Linux*: with ufw `sudo ufw allow 3000/tcp`; with firewalld `sudo firewall-cmd --add-port=3000/tcp --permanent && sudo firewall-cmd --reload`.

**Wi-Fi problems.** If the QR code opens nothing on the phones:
- The phone must be on the same Wi-Fi as the computer (not on mobile data). Guest networks, hotels, schools and offices often have *client isolation*, which blocks phone-to-computer traffic. Use the tunnel or a hotspot there.
- If the link shows the wrong address (for example from a VPN or a virtual network card), set it in `config.json`: `"publicHost": "192.168.1.20"`.
- Test from a phone first: open `http://<computer address>:3000/play/` in the phone's browser.

### Kahoot-style look (this fork)

The interface was redesigned to feel like Kahoot:

- Deep purple game shell, gold accents and bold rounded "pop" buttons (`branding.json`, `public/shared/base.css`).
- Answer tiles in the four Kahoot colors (red ▲, blue ◆, yellow ●, green ■), with a gold countdown ring and a gradient time bar (`public/shared/question-view.css`).
- Player phones get a purple-washed background, a playful white join card, emoji results banner and gold/highlighted leaderboard rows (`public/play/play.css`).
- The host big screen and admin pages use the same purple/gold theme (`public/admin/admin.css`, `public/admin/session.css`).
- A new default background image (`public/assets/default-bg.jpg`).

On this Windows PC `better-sqlite3` has no prebuilt binary for Node 24 and no C++ compiler is installed, so a portable Node 22 runtime is bundled one folder up (`../node22-runtime`) together with a matching `node_modules/better-sqlite3` build. Double-click `run-kahoot.cmd` (or put `..\node22-runtime` first in `PATH` and run `npm start` with Node 22) to start the app.

### Admin password

- Chosen with `npm run setup`; only a salted hash is stored in `config.json`. To change it, run `npm run setup` again (your quizzes and results stay).
- Five wrong passwords in a row lock that computer out for 15 minutes.
- The admin pages and the admin API are only reachable from your local network, not through the tunnel (`adminLocalOnly`, default on). Only set `"adminLocalOnly": false` if you accept that anyone who can reach the tunnel address can try to log in.
- Never share or commit `config.json` and the `data/` folder.

### Your data

Everything is in the `data/` folder next to the app (not in git): quizzes in `data/templates/`, uploaded backgrounds in `data/backgrounds/`, finished sessions in `data/sessions/`, and `data/app.db` (error log, feedback, session index) plus `data/report.key`. Back up by copying the whole folder while the app is stopped.

### Troubleshooting

| Problem | Likely cause |
|---|---|
| "config.json not found" | Run `npm run setup`. |
| The quiz editor boxes are empty | `npm install` did not finish (the editor library is missing); run it again. |
| Phones cannot open the link | Firewall, different network, or client isolation (see above). |
| The link shows `localhost` or a strange address | Set `publicHost` (same Wi-Fi) or use `npm run public`. |
| "Too many open sessions" | Close old ones on the **Sessions** page (limit 10 at a time). |
| A player lost the page | Reopening the link puts them back in the same place; if the session is closed they still get the PDF and Feedback. |
| Errors you do not understand | Look at **Error log** in the admin menu. |

## Quiz Designer

Open `/admin/` and choose **New quiz**.

- **Title** is also the file name: `data/templates/<Title>.txt` (plain JSON, easy to back up or copy to another computer).
- **Quiz language** (English, German, Arabic) decides the language of the player screens. Arabic switches players to right-to-left.
- **Questions** come in nine kinds (see "Kinds of questions" below). Time limit is 5 to 300 seconds (default 20); weight is 1 to 1000 (default 10). Question and answer text can be formatted in the admin editor; players see plain text.
- **Pictures**: every question can have a picture, and multiple choice answers and poll options can be pictures (JPG, PNG or WebP, max 5 MB). Pictures nobody uses any more are deleted when the quiz is saved or removed.
- **Video**: every question (including information slides) can have a video: MP4 or WebM, max 40 MB, uploaded in the designer. It plays on the phones and on the big screen next to the question, starts by itself (muted, the sound is one tap away) and keeps playing when the screen changes from question to answer. Videos are stored with the pictures and are deleted the same way when no quiz uses them. Keep clips short: every player downloads the file from your computer, so 30 players watching a 40 MB clip means about 1.2 GB through your connection (more when you use the public tunnel). Smaller files (a few MB, 720p or lower) are much safer.
- **Ready-made quizzes** live in `quizzes/` (copy a file into `data/templates/` to use it).
- **Background**: upload a JPG, PNG or WebP (max 5 MB), or use the default.
- **Answers PDF** (in the quiz list) downloads all questions with their correct answers. No session is needed, and only the admin can get it. On the cloud site the PDF is made in the admin's browser.
- **Save and preview** opens the quiz as players will see it (3 second big question, then answers with a countdown, then the correct answers). No session is needed. Use Previous, Replay and Next to move around.
- Ctrl+S saves. Leaving with unsaved changes asks first.

### Kinds of questions

| Kind | What players do | Scoring |
|---|---|---|
| **Multiple choice** | Tap one answer. If you tick more than one correct answer in the designer, it becomes "select all that apply" and players press Submit. | `max(0, (right picks - wrong picks) / right answers)` |
| **True / False** | Tap True or False (shown in the quiz language). | All or nothing |
| **Type the answer** | Type a short text. You list the accepted answers. Capital letters, extra spaces, punctuation at the ends, Arabic vowel marks and Arabic-Indic digits are ignored. | All or nothing |
| **Number (slider)** | Move a slider or type a number between your smallest and largest number. | Full points within your tolerance, then falling in a straight line to 0 at three times the tolerance. With tolerance 0 only the exact number counts. |
| **Put in order** | Arrange 2 to 6 items with the arrow buttons. You enter them in the correct order; players get them mixed up (never already solved). | Share of items at the right place |
| **Match pairs** | Choose the matching right side for each left side (2 to 6 pairs). | Share of pairs that are right |
| **Fill in the blanks** | Fill in the missing words of a sentence, typed or picked from a word list. Write the sentence in the designer and click **Insert blank** (it puts `[[1]]`, `[[2]]` ... in the text). Each blank has its own accepted answers. | Share of blanks that are right |
| **Poll (no score)** | Vote. There is no right answer; the results show how many chose each option. | No points, not part of the maximum score |
| **Information slide** | Nothing. The text and picture stay on the screens until the admin clicks Next. Good for introducing a round. | No points |

Polls and information slides always have weight 0, so they never change anyone's percentage: the final score is still the points earned divided by the sum of the weights of the scored questions. Typed answers, numbers, orders and so on are checked on the server; the phones never receive the solutions before the question is closed.

On the admin screen, the big screen shows the same mixed-up items the phones show. After a question it shows the right answer, and for typed answers the most common things players typed, how many were right, and the average number. The player PDF lists the player's answer and the right answer for every kind.

## Live sessions (how the game works)

### Starting a session (admin)

1. Open `/admin/` (**Quizzes**) and click **▶ Start session** beside the quiz.
2. The session page opens with a big QR code, the 6 character code and the join link (with a Copy button). Players who join appear in the list on the right, live.
3. **Start quiz** unlocks as soon as the first player has joined. Then the buttons at the bottom move the quiz: **Next** (its label says what it does: *Skip intro*, *Close question*, *Next question*, *Finish quiz*), **Previous**, **End quiz now** and **Close session**.
4. During a question you see the countdown and how many players have answered (a ✓ in the player list). After it, the correct answers are marked with the number of players who picked each one, and the leaderboard shows the movement. After the last question the final leaderboard stays on screen and the result file is saved.
5. **Close session** sends the players away and removes the session from the open list. (A running session that is closed is saved with the results so far.)

The **Sessions** page lists the open sessions (Open / Close) and the saved ones, with a results page for each (final ranking, how each question went, download of the file). The question is shown in the quiz language (right-to-left for Arabic), so the page can be shown on a projector; the admin controls stay in English. The page also works from the API: `POST /api/admin/sessions {"quiz": "<title>"}`, the QR code at `/api/admin/sessions/<code>/qr.svg`, and `start`, `next`, `previous`, `end`.

Players join with the 6 character code, so the QR code and the link both work from any network once the tunnel is on.

Each question goes through these steps, all timed by the server:

1. **Intro** (3 seconds): the question is shown big, the answers are hidden. This time is not part of the time limit.
2. **Answering**: the answers appear and the time limit runs. It ends when time is up or when everyone who is connected has answered.
3. **Reveal**: the correct answers are marked and the leaderboard updates (with the previous rank, for the animation).

`next` moves one step (skip the intro, end the question now, go to the next question, finish after the last). `previous` goes back one question and shows its results; a question that was cut short is played again from the start. Players cannot change an answer once it is sent.

**Scoring**: a multiple choice question gives `max(0, (correct picked - wrong picked) / correct answers)` of its weight (the other kinds are described in the table above). The final score is the sum of those points divided by the sum of all weights (shown as points and as a percentage). By default speed does not matter. In the designer, **Speed counts (0 to 50 %)** makes that share of every question's weight depend on how fast the player answered: an instant answer keeps all of the weight, an answer at the last second keeps `100 - share` percent (linear in between), and wrong answers still get 0. The maximum score stays the sum of the weights, so a percentage never goes above 100. Players with the same points share a rank.

**Safety**: players never receive the correct answers before the reveal, names are cleaned (1 to 20 characters, no hidden direction characters), join attempts are limited per address, sockets only accept pages from this server or the public tunnel address, and the admin socket needs the admin login.

**Players and reconnecting**: the join answer contains a secret token. If the phone locks or the page reloads, the player resumes with the token and keeps their place. The Exit button removes the player from the leaderboard. The limit is 150 players per quiz (up to 500); change it with `maxPlayers` in `config.json`.

**Dates and times** are shown everywhere as `dd/mm/yyyy - hh:mm` (24 hours, the time zone of the computer that shows them; in the PDF, the time zone of the server). Only the result file names keep the sortable form `<QuizName>_2026-12-19_16-53-52.txt`, because `/` and `:` are not allowed in file names.

**Results**: when the quiz ends (or the admin closes a running session) the result is saved as `data/sessions/<QuizName>_<date and time>.txt` (JSON: the quiz as it was, every player's answers, times and scores, start and end time) and listed in the session history (`/api/admin/sessions/history`). Sessions run in memory while people play, so restarting the app during a quiz ends it without a result.

## Player pages (how players use it)

Players open `/play/?s=CODE` (the QR code) or `/play/` and type the code. They enter a name, pick a hat (shape, pattern, colors; it can be changed in the lobby), and wait for the host. Each question shows large for 3 seconds, then the answers with a countdown; after the question the right answers, the points and the leaderboard (top 10 plus the player's own row, with the movement animation) appear. At the end the leaderboard stays, with a big Feedback button and the PDF download. Reloading the page or losing Wi-Fi puts the player back in the same place. Exit removes the player from the leaderboard. Texts, fonts and direction follow the quiz language (English, German, Arabic).

Add your own `public/assets/logo.png` and `public/assets/default-bg.jpg` (see `branding.json`); until then the browser shows harmless 404s for them.

## Player PDF report

After the quiz, every player can download a PDF with their own results. Requested after the first plan, so it was built over two milestones (both done).

**What the PDF contains**
- The app logo (from `branding.json`), the quiz title, the player's name, the date, and the score (points, percentage and rank).
- Every question with all its answers. For each answer it shows whether the player picked it and whether it is a right answer, and for each question the points the player got (partial credit included). Questions that were never played (the admin ended the quiz early) are marked as not played.
- The text is in the quiz language (English, German or Arabic, right-to-left for Arabic).

**How it works**
- *Data (milestone 3).* After the quiz has finished, a player's connection can ask for `report` and receives only their own report: `{ quiz, player: { name, rank, points, maxPoints, percent }, questions: [{ text, answers: [{ text, correct, selected }], points, fraction, answered, played }] }`, plus a signature. It is refused with `not_finished` while the quiz is running, so nobody can use it to see answers early. It contains no other player's data, no ids and no tokens.
- *PDF (milestone 4).* The phone keeps the report and its signature, and sends them to `POST /api/report/pdf`; the **server** builds the PDF with PDFKit and sends it back as a download. This way it also works after the admin closed the session. The signature (an HMAC with a secret key in `data/report.key`, created on first start) means the server only makes PDFs from genuine results, so nobody can invent a result and get an official-looking PDF with your logo.
- The PDF contains **real text** (selectable, searchable). Fonts (Inter, Noto Naskh Arabic) are embedded from the bundled font packages; Arabic letters are shaped and mixed right-to-left / left-to-right lines are ordered on the server. The check marks are drawn as shapes.
- Known limits: characters that none of the bundled fonts have (emoji, Chinese, Cyrillic) print as `?`. Copying Arabic text out of a PDF works best in Adobe Reader and browsers that honor the stored reading-order text; some viewers (for example Poppler's `pdftotext`) return Arabic letters in visual order. What you see on the page is always correct.

## Error log and feedback (admin)

- **Error log** (`/admin/errors.html`): every error the server catches (web requests, socket events, saving results, crashes, errors reported by the player pages) is stored in the database. The list is sorted newest first; click an entry to see its details and stack trace. Search looks in the message, source, details and stack. Entries are shown as plain text, never as HTML.
- **Feedback** (`/admin/feedback.html`): what players sent from the Feedback button, newest first, with the player's name, the session (quiz title and start time) and the message.
- Both lists load 50 at a time (**Load more**), and the API is `GET /api/admin/logs/errors` and `/api/admin/logs/feedback` (`limit`, `offset`, `q`).

## Tests

- `npm test` runs all unit and integration tests (about 400). They use Node's built-in test runner and a throwaway data folder, config and branding (see `support/env.js`), so they never touch your real quizzes, sessions or password.
- Tests that drive a real browser (`ui`, `player-ui`, `admin-sessions-ui`, `layout`, `logs`, `report-pdf` partly) need Chrome or Edge installed and skip themselves otherwise; set `CHROME_PATH` to use a specific browser. Some PDF checks need `pdftotext`/`pdfinfo` (poppler) and also skip without them.
- `test/layout.test.js` plays a quiz on a 320 px phone in English, German and Arabic and checks that nothing sticks out of the screen and that Arabic is mirrored; it also checks the admin pages in a narrow window.
- **Load test** with simulated players: start the app, then run `npm run loadtest -- --password "<admin password>"`. 150 bots join, play a 3 question quiz, fetch their reports, and 10 of them download the PDF at the same time. It prints how long each step took (median, 95th percentile, slowest) and fails if one is slower than 3 seconds (`--max-ms`). Other options: `--url http://192.168.1.20:3000`, `--players` (default 150, up to 500), `--questions`, `--time`, `--pdfs`. It uses a temporary quiz that it deletes again. Example result on a laptop: every step under 100 ms and 10 PDFs at once in about 0.35 s.

### Check on real phones (manual)

Automated tests cannot replace a quick look on real devices before an event:
1. Start a session, scan the QR code with an iPhone and an Android phone (same Wi-Fi, and once through the tunnel on mobile data).
2. Join, change the hat, lock the phone for 20 seconds, unlock: you should still be in the lobby.
3. Play a question: the big question for 3 seconds, then the answers with a running countdown. Answer, check "Answer sent", see the right answers and the leaderboard.
4. Repeat once with an Arabic quiz (everything mirrored) and once with a German quiz.
5. At the end: download the PDF, send feedback, press Exit with another phone and see it disappear from the leaderboard.

## Opening the quiz to players on any network (tunnel)

By default only devices on the same network can join. A tunnel gives your local app a public `https://` address, so players can scan the QR code from anywhere. The app keeps running on your computer, and the tunnel must run on the same computer.

### One command: `npm run public`

1. Install `cloudflared` once (https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/). Quick tunnels are free and need no account.
2. Run `npm run public`.

The script starts the tunnel, reads the public address it gets, starts the app with that address, and prints the link players can use. Press Ctrl+C to stop the app and the tunnel together. If one of them stops, the other is shut down too.

With a quick tunnel the address changes every time you start it, so the QR code always matches the current run.

**"This site can't be reached" / `DNS_PROBE_FINISHED_NXDOMAIN` on a `trycloudflare.com` address.** NXDOMAIN means the address does not exist (yet). The usual causes:

1. *Opened too early.* A quick tunnel prints its address before it is published on the internet. The script now waits until the tunnel is connected and the app answers through the address (`/healthz`) before it prints "Players can join". Do not open the link before that line appears. If a computer or router asked too early, it remembers "does not exist" for a few minutes: wait, or run `ipconfig /flushdns` on Windows.
2. *Old address.* The address is new on every start. A QR code, link or browser tab from an earlier run points to a tunnel that no longer exists. Use the current link only, and open a new session (or reload the admin page) after restarting.
3. *The tunnel is not running.* If the window with `npm run public` was closed or the computer went to sleep, the address stops working. Start it again.
4. *The network blocks it.* Some school, company or filtered DNS (Pi-hole, "family" DNS) refuse `trycloudflare.com`. Try mobile data, or set the device's DNS to 1.1.1.1. A named tunnel on your own domain avoids this.

**Find the cause automatically:** with the tunnel running, open a second terminal in the project folder and run `npm run check-public -- https://your-address.trycloudflare.com`. It checks the app on this computer, the address in your computer's DNS, the address in public DNS (1.1.1.1 / 8.8.8.8) and an HTTPS request through the address, then prints which of the causes above applies and what to do.

If the script prints "not reachable yet", it also says whether the internet already knows the address (then only this computer's DNS is behind) or not (give it a minute, or restart).

### Stable address: Cloudflare named tunnel (needs a free account and a domain)

Create the tunnel once:

1. `cloudflared tunnel login`
2. `cloudflared tunnel create quiz`
3. `cloudflared tunnel route dns quiz quiz.yourdomain.com`
4. Create the tunnel's `config.yml` (in your `.cloudflared` folder) with an ingress rule that sends `quiz.yourdomain.com` to `http://localhost:3000`.

Then add these two lines to this app's `config.json`:

```json
"tunnelName": "quiz",
"publicBaseUrl": "https://quiz.yourdomain.com"
```

From then on `npm run public` runs your named tunnel instead of a quick one, and the address never changes.

### Manual alternative

Run the tunnel yourself and pass its address to the app: `cloudflared tunnel --url http://localhost:3000`, then start the app with the `PUBLIC_BASE_URL` environment variable set to the `https://` address it prints (macOS/Linux: `PUBLIC_BASE_URL=https://... npm start`; PowerShell: `$env:PUBLIC_BASE_URL="https://..."; npm start`; cmd: `set PUBLIC_BASE_URL=https://... && npm start`).

### ngrok

Run `ngrok http 3000`, then start the app with `PUBLIC_BASE_URL` set to the `https://` address ngrok shows (free addresses change each time).

### Security notes

- The admin pages, admin API and live admin connection only answer to this computer and your local network. Internet visitors get a "Not found" page, even with the right password. Open the admin at `http://localhost:3000/admin/` on the computer running the app. Setting `"adminLocalOnly": false` in `config.json` removes this protection, so only do that with a very strong admin password.
- Wrong-password lockouts are tracked per visitor, not per tunnel.
- The admin cookie is marked `Secure` automatically when the connection uses HTTPS.
- Stop the tunnel when the quiz is over; the app is only reachable from the internet while it runs.

## Theme and branding

Everything visual is controlled from one file: `branding.json` in the project root. It ships with the Korani look (navy and gold, the Korani logo, the ornament pattern as the default background); the picture files are in `public/assets/` (`logo.png`, `favicon.png`, `ornament.png`, `default-bg.jpg`). Edit it, save, and refresh the browser. No restart is needed. If you make a mistake (bad JSON, an invalid color), the app keeps the last good settings or the default for that value, and logs a warning in the error log.

| Key | What it does |
|---|---|
| `appName`, `tagline` | Name shown in headers and page titles, and an optional line under it |
| `logo`, `favicon` | Paths such as `/assets/logo.png` (put the file in `public/assets/`). `null` hides them |
| `defaultBackground` | Quiz background used when a quiz has none of its own. `null` for a plain color |
| `theme` | `light` (default), `dark`, or `auto` (follows the device light/dark setting) |
| `colors.light`, `colors.dark` | `bg`, `card`, `text`, `muted`, `border`, `accent`, `accentText`, `gold` (the accent line under headers and on cards), `error`, `success`, `overlay` (hex, `rgb()`, `hsl()` or a color name) |
| `answerColors` | 2 to 8 colors for the answer buttons |
| `radius` | Corner roundness, e.g. `14px` |
| `fonts.latin`, `fonts.arabic` | Font stacks for Latin/German and Arabic text |
| `fontFaces` | Your own font files, e.g. `{ "family": "Cairo", "src": "/assets/fonts/cairo.woff2", "weight": "400 700" }`. Works offline |

How it works: the server turns `branding.json` into `/theme.css` (CSS variables) and `/api/branding`. Every page loads `/theme.css`, `/shared/base.css` and `/shared/brand.js`, and uses the variables (`var(--accent)`, `var(--bg)`, ...) instead of fixed colors. New pages must do the same; a test fails if the shared styles contain fixed colors.
