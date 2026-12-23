# Matzo Mate

Scan a product's barcode and see whether its ingredients include chametz.

A result is one of three things: **Contains chametz**, **No chametz found**, or **Unknown**.
Ingredients can't prove that a product is kosher for Passover, so the app never says that it is.

## Change the ingredient list

[`data/ingredients.txt`](data/ingredients.txt) decides every verdict. The notes at the top explain its four headings.
If a line is under no heading, or under two, the build stops with the line number, so a broken list never goes live.

## Run it

Needs Node 22 or later.

```
npm install
npm run dev
```

Phones only allow the camera on `https` pages, so test scanning on a deployed copy.

| Command | What it does |
| --- | --- |
| `npm test` | Runs the tests |
| `npm run typecheck` | Checks the types |
| `npm run build` | Makes a production build |

## Settings

All three are optional. Set them in Vercel, or in `.env.local` on your computer. See [`.env.example`](.env.example).

- `DATABASE_URL`: a Postgres database on Neon, which remembers products between lookups and counts searches. The app creates its own tables. On Vercel, nothing that costs money runs without it.
- `USDA_API_KEY`: a free key. Without it, USDA allows only a few lookups an hour.
- `TAVILY_API_KEY`: a free key from [Tavily](https://app.tavily.com). It turns on web search for products that neither database has.
- `ANTHROPIC_API_KEY`: a key from the [Claude Console](https://platform.claude.com/settings/keys). It turns on the AI search, which costs money each time it runs. `AI_MODEL` picks another model than Claude Haiku 5.5.

## Browse page

`/browse` lists the saved products with no chametz found, by category. It holds what people looked up before, so it grows with use.
[`lib/browse.ts`](lib/browse.ts) decides what is left out: products that were only matched by name, products with a chametz word in their name, and products that name wheat, barley, rye, oats or spelt, whatever the ingredient list says.
Claude sorts new products into categories in the background.

## Limits

Anyone can open the app, so [`lib/limits.ts`](lib/limits.ts) limits each visitor, and all visitors together, to a number of searches a day.
AI searches are the only ones that cost real money: at most 40 a day for everyone, about $2. Change the numbers there.
Products that were found before don't count. The counts are kept in the database for two days, under a code instead of the visitor's address.
The texting program isn't limited here, because it sends the project's Protection Bypass secret and has limits of its own.

## How it works

1. The browser reads the barcode with its own reader, if it has one, and a bundled one. Two frames must agree, because a blurry one can give a wrong number.
2. The server asks Open Food Facts and USDA FoodData Central at the same time and accepts only an exact barcode match.
3. The ingredients are compared with the list. If the two sources disagree, the one that found chametz wins.
4. If neither database has the ingredients, the server searches the web by the product's name, first everywhere and then on sites that list ingredients. If that finds nothing, it asks UPCitemdb for another name and tries once more. A page that shows the same barcode and one complete ingredient list is enough. Most shops don't show the barcode, so otherwise the brand and the name must match.
5. If that isn't enough either, Claude searches the web and opens pages. It only points at a page: the app checks that the page really has that list, complete, and that the brand is right. Finds are saved, so each product costs money once. This runs as a second request (`?deep`), so the first answer isn't held up.
6. If nothing has the ingredients, you can photograph the front of the package or type its name, and the app searches for it. The photo goes to Claude (Anthropic's AI), which only reads the name; the app doesn't keep it. If the normal search finds none for that name, the AI looks too.
7. When a product was matched by name, the app shows the best match with its verdict and ingredients, and asks if it is the right one. On a no it shows the next match, and after the last one it lets the AI look, if that hasn't happened yet. The answer stays on the device, because a wrong one would mislead everyone else. What the search found is saved under the name, so the same name in the app or in a text costs nothing the next time. It never changes what a barcode shows, except when the page has that barcode on it.
8. You can also photograph or type the label. Photos of the ingredients are read on the device and never uploaded.
