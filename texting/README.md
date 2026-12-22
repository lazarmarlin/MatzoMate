# Text a product, get its verdict

Runs on your computer and answers texts through an Android phone that is plugged into it.
Text the phone a photo of a barcode, a photo of the front of a package, or a barcode number, and it texts back the result.
Matzo Mate does every lookup, so the answers and saved products are the same as in the app.

## Set up the phone

It needs Android 11 or later and a SIM that can text.

1. Open Settings, About phone, and tap **Build number** seven times. Then turn on **USB debugging** in Developer options.
2. In the Messages app, turn **RCS chats** off, because chat messages don't reach the place that this program reads. Turn on **automatic download** of picture messages (MMS).
3. Leave mobile data on. Picture messages usually need it.
4. Plug the phone in and accept the question about USB debugging.

## On Windows

1. Download the code as a [ZIP file](https://github.com/lazarmarlin/MatzoMate/archive/refs/heads/claude/project-thread-499x23.zip), right-click it and choose **Extract all**.
2. In the extracted folder, open `texting` and double-click `start.cmd`. If Windows warns about it, choose **More info**, then **Run anyway**.
3. The first time, it installs Node and adb, and asks you to open it again. Then Notepad opens the settings: paste the Vercel secret after `BYPASS_SECRET=` and save.
4. Choose what to do from the menu. Start with 1, then 2. Choose 5 to get a newer version later; your settings stay.

If the check says that there is no device, unlock the phone, accept the USB debugging question and try again. Some phones also need their maker's [USB driver](https://developer.android.com/studio/run/oem-usb).

## On a Mac or Linux

1. Install [Node](https://nodejs.org) 22.18 or later and [adb](https://developer.android.com/tools/releases/platform-tools) (on a Mac with Homebrew: `brew install android-platform-tools`).
2. In this repository, run `npm install`.
3. Copy `texting/.env.example` to `texting/.env` and fill in `BYPASS_SECRET`.

| Command | What it does |
| --- | --- |
| `npm run texting:check` | Checks the phone and the app. Sends nothing. |
| `npm run texting:practice` | Reads new texts and shows its replies on the screen. Sends nothing, but lookups are real and can cost money. |
| `npm run texting` | Answers texts. |

## While it runs

The computer has to stay awake and the program has to keep running. After a break it answers only texts from the last hour.

## Good to know

- A number gets replies only after it texts **start matzomate**. STOP ends that. In a practice run, start again each time.
- When a product was only matched by name, it answers with the best match first and then asks if that was right. After a NO it tries the next match, then a deeper search. You can also reply with the right name, such as "No, the grill flavor of Osem Bissli".
- Anyone who has the number can use it. `texting/.env` has daily limits, and a list of allowed numbers if you want one.
- A photo without a readable barcode goes to Claude (Anthropic's AI), which reads the product's name. The app doesn't keep it.
- It ignores group messages and short numbers. 
- It raises Android's limit on texts sent by a program from 30 to 200 in half an hour. Above the limit, the phone asks on its screen.
- Many identical-looking replies from an ordinary number can make a carrier block it as spam.
- What it remembers (daily counts, which texts it answered, and who started) is in `.matzo-mate-texting.json` in your home folder.
