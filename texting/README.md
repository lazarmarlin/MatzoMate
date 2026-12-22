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

## Set up the computer

1. Install [Node](https://nodejs.org) 22.18 or later and [adb](https://developer.android.com/tools/releases/platform-tools) (on a Mac with Homebrew: `brew install android-platform-tools`).
2. In this repository, run `npm install`.
3. Copy `texting/.env.example` to `texting/.env` and fill in `BYPASS_SECRET`.

## Run it

| Command | What it does |
| --- | --- |
| `npm run texting -- --check` | Checks the phone and the app. Sends nothing. |
| `npm run texting -- --dry-run` | Reads new texts and shows its replies on the screen. Sends nothing, but lookups are real and can cost money. |
| `npm run texting` | Answers texts. |

The computer has to stay awake and the program has to keep running. After a break it answers only texts from the last hour.

## Good to know

- Anyone who has the number can use it. `texting/.env` has daily limits, and a list of allowed numbers if you want one.
- A photo without a readable barcode goes to Claude (Anthropic's AI), which reads the product's name. The app doesn't keep it.
- It ignores group messages and short numbers. People can text STOP and START.
- It raises Android's limit on texts sent by a program from 30 to 200 in half an hour. Above the limit, the phone asks on its screen.
- Many identical-looking replies from an ordinary number can make a carrier block it as spam.
- What it remembers (daily counts, which texts it answered, and who texted STOP) is in `.matzo-mate-texting.json` in your home folder.
