# WeGetMadRespect.com: website setup

About 30–45 minutes on a computer. Everything is free except the domain name, which has a yearly fee.

## 1. Make the free database (Firebase)

1. Go to https://console.firebase.google.com and sign in with your Google account.
2. Click **Create a project**, name it (e.g. `wgmr`), and turn Google Analytics off. Click Create.
3. In the left menu open **Build > Firestore Database > Create database**. Pick a US location, choose **Start in production mode**, and click Create.
4. Open the **Rules** tab, delete what's there, and paste in everything from `firestore.rules`. Change `you@gmail.com` to your Google email and `cocommish@gmail.com` to your co-commissioner's Gmail, then click **Publish**.
5. In the left menu open **Build > Authentication > Get started**. Under Sign-in method, enable **Google** and save.

## 2. Connect the site to it

1. Click the gear icon next to Project Overview, then **Project settings**.
2. Under "Your apps", click the web icon `</>`, give it a nickname, and register it. (Skip Firebase Hosting.)
3. Firebase shows a `firebaseConfig` block. Copy the six values (apiKey, authDomain, projectId, storageBucket, messagingSenderId, appId).
4. Open `index.html` in Notepad. At the top, in **YOUR SETTINGS**, paste each value in place of `PASTE_HERE`.
5. In `commishEmails`, put your Google email and your co-commissioner's, the same two you used in the rules. Save the file.

## 3. Put the site online (Netlify)

1. Go to https://app.netlify.com/drop and make a free account.
2. Drag the whole `wgmr-site` folder onto the page. In a few seconds you get a web address like `something.netlify.app`.
3. In Site configuration, use **Change site name** to set it to something like `wgmr.netlify.app`. It works right away, and you keep it as a backup address.
4. Back in Firebase, open **Authentication > Settings > Authorized domains**, click **Add domain**, and add your Netlify address (e.g. `something.netlify.app`). Without this step, your sign-in button won't work.

## 4. Get WeGetMadRespect.com

1. Buy `wegetmadrespect.com` from a registrar such as Cloudflare, Porkbun or Namecheap, or straight from Netlify (**Domain management > Add a domain > Register**). Buying through Netlify is the easiest, because it handles the DNS for you.
2. In Netlify, open your site's **Domain management > Add a domain**, enter `wegetmadrespect.com`, and follow the prompts. If you bought it elsewhere, Netlify tells you exactly which DNS records or nameservers to set at your registrar.
3. Wait for Netlify to show the domain as verified and HTTPS as active. This can take from a few minutes to a day.
4. In Firebase, go to **Authentication > Settings > Authorized domains** and add both `wegetmadrespect.com` and `www.wegetmadrespect.com`.

## 5. Run it

- Either commissioner can open the site and tap **Commish sign in** with your Google account. The Setup tab and the edit buttons appear only for you.
- **Newsletter tab:** Tap **Write a new issue**, then add a title and the text. Leave a blank line between paragraphs, and links starting with https:// become clickable. You can edit or delete any issue later.
- **Playoff Challenge > Setup:** The league name is already WGMR Playoff Challenge. Add your managers and tap the 14 playoff teams. Save, then press **Randomize draft order**.
- **Draft night (in person):** Open Playoff Challenge > Draft on a laptop or tablet, signed in. Managers are on the left and NFL teams are on the right. When someone picks, tap that player's NFL team, then drag the player onto the manager who took him. You can also tap the player, then tap the manager. The manager who's up has a yellow outline. The site blocks a second player from the same NFL team, a player who's already taken, and a full roster. "Undo last pick" fixes mistakes. If someone isn't in the list, use "Player not listed?" (his points won't pull from Sleeper, so you type them in).
- **Points:** After each round, open that round and press **Pull points from Sleeper**. Check anyone listed as missing, then mark the losing teams **Lost**.
- **Share:** Text your friends WeGetMadRespect.com (or the netlify.app address until the domain is live). They can view everything without an account, but they can't change anything.

## Updating the site later

If you change `index.html`, drag the folder onto Netlify's **Deploys** page for your site. Your league data lives in Firebase, so nothing is lost.

## 6. Turn on the robot (automatic projections, points and eliminations)

The robot is a free GitHub job that runs every 5 minutes during the playoffs. For each game, it saves Sleeper's projections until 15 minutes before kickoff and then locks them. When the game ends, it fills in every drafted player's PPR points and marks the loser as eliminated. Points you typed in by hand are never overwritten.

1. Make a free account at https://github.com. Click **New repository**, name it `wgmr`, set it to **Public** (this keeps the robot free; your secret key stays hidden), and create it.
2. Click **uploading an existing file** and drag in everything inside the `wgmr-site` folder. Commit.
3. Check that the file `.github/workflows/robot.yml` made it in. Windows sometimes skips folders that start with a dot. If it's missing, click **Add file > Create new file**, type the name `.github/workflows/robot.yml`, paste in that file's contents, and commit.
4. In Firebase: gear icon > **Project settings > Service accounts > Generate new private key**. A .json file downloads. Treat it like a password and don't share it.
5. In GitHub: your repo > **Settings > Secrets and variables > Actions > New repository secret**. For the name, use `FIREBASE_SERVICE_ACCOUNT`. For the value, open the .json file in Notepad and paste in all of it. Save.
6. Test it: **Actions** tab > **WGMR robot** > **Run workflow**. After about a minute, open the run. It should end with `Done.` Before the playoffs it says "No league set up yet" or skips every round, and that's normal.
7. Optional but handy: in Netlify, choose **Add new site > Import an existing project > GitHub** and pick the `wgmr` repo. From then on, any change you make in GitHub goes live by itself, with no more dragging folders.

Notes: The robot only runs in January and February. GitHub sometimes starts scheduled jobs a few minutes late, so the lock happens about 15 minutes before kickoff, give or take. Sleeper may not post projections for every playoff game. If it doesn't, that round's Underdog and Disappointment awards are skipped and everything else still works.

## Your logo and icons

The WGMR shield is already built in: `logo.svg` is the browser tab icon, `apple-touch-icon.png` is the iPhone home-screen icon, and `og.png` is the preview card that shows when you text the link. The preview card is set up for https://wegetmadrespect.com, so it starts working once the domain is live. To put the site on a phone's home screen like an app: open it in Safari, tap Share, then **Add to Home Screen**.

## Next season

The league data is stored under the season year. Next year, change `sleeperSeason` at the top of `index.html` and `SEASON` in `.github/workflows/robot.yml` to `2027`. You get a fresh league, and the newsletter stays.
