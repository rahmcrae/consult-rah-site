# Beat Lab inbox: setup

Clips that visitors send from Beat Lab (`/drum-machine.html`) go to a Google Apps Script web app
that runs under your Google account and saves each clip into one Drive folder. Visitors don't
sign in, and nothing is shown on the site until you review it. It's free on a personal Google account.

Until you finish these steps, the page shows Record and Download only. The Send form stays hidden
while `data-send-url` is empty.

## 1. Make the Drive folder (2 minutes)

1. Open Google Drive and create a folder, for example **Beat Lab inbox**.
2. Open the folder. The address ends in `/folders/` followed by a long ID. Copy that ID.

## 2. Create the script (5 minutes)

1. Go to script.google.com and choose **New project**.
2. Rename it **Beat Lab inbox** (click "Untitled project" at the top).
3. Delete the sample code in `Code.gs` and paste in the whole of `tools/beat-inbox/Code.gs` from this repo.
4. Click the gear icon (**Project Settings**), scroll to **Script properties**, choose **Add script property**,
   enter `FOLDER_ID` as the property and paste the folder ID as the value. Save.

## 3. Deploy it as a web app (3 minutes)

1. Click **Deploy**, then **New deployment**.
2. Click the gear next to "Select type" and choose **Web app**.
3. Set **Execute as** to **Me** and **Who has access** to **Anyone**. ("Anyone" lets the page send
   clips without a sign-in. It can only add files to that one folder.)
4. Click **Deploy**, then **Authorize access** and pick your account. Google warns that it hasn't
   verified the app because it's your own script: choose **Advanced**, then **Go to Beat Lab inbox**, then **Allow**.
5. Copy the **Web app URL**. It ends in `/exec`.

## 4. Connect the page

Paste the URL into `drum-machine.html`, in `data-send-url=""` on the `<section class="studio">` tag,
or send it to Claude and it will open a small PR. Once that's merged, the Send form appears under
each finished clip.

## 5. Test it

Record a short beat, tick the consent box and press **Send your beat**. A file named
`beat-<date>-<time>-<code>.webm` (or `.mp4` from Safari) should appear in the folder within a few seconds.

## Reviewing and featuring clips

- New files carry the description "Not reviewed yet". Watch each one before using it.
- Move the ones you like into a subfolder such as **Approved**, and delete anything off-topic.
- Featuring clips on the site is a later step (for example, a "From the community" strip in the Lab).

## Limits and spam checks

- Clips are capped at 20 seconds in the browser and 8 MB on both sides.
- Only WebM and MP4 video is accepted, and the file's first bytes must match.
- A hidden "website" field catches simple bots.
- At most 30 uploads an hour in total and 3 per browser. Change `MAX_PER_HOUR` and
  `MAX_PER_CLIENT_PER_HOUR` in the script if you need to, then deploy a new version.
- The page asks a browser to wait a minute between sends.

## Updating or turning it off

- After changing the code: **Deploy > Manage deployments**, edit the deployment, choose **New version**, Deploy.
  The URL stays the same.
- To stop uploads: **Deploy > Manage deployments > Archive**, and empty `data-send-url` on the page.
