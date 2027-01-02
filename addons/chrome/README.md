# The Chrome add-on

It takes a picture of a page of your own product, for your posts. Open the page, press the YouGrow
button in Chrome, then **Take this page**. Emails and phone numbers are covered first. The picture goes to
the YouGrow tab where you opened **Show Vizzy your product**, and you keep it or bin it there.

It's plain JavaScript, with no build step of its own and nothing to install. It needs
`PRODUCT_SCREENS_ENABLED` and `CAROUSELS_ENABLED` on in your copy of YouGrow.

## What it can and can't do

- It can see one page: the one you're on when you press its button. Chrome gives it nothing else
  (`activeTab`), so it asks for no site when you add it, and never knows which pages you visit.
- It can't change or press anything on that page. The covers are drawn on a layer on top, for about as
  long as the picture takes, and the page is left as it was.
- A picture goes to one place, the YouGrow tab you opened, for the brand the add-on named when you pressed
  the button. The add-on sends nothing anywhere else and keeps nothing. YouGrow stores a picture only once
  you keep it, and only in that brand.
- It covers emails and phone numbers, and all of any part of the page that comes from another site. When
  it can't tell, it covers, so a long order number can be covered too. It doesn't know a person's name from
  any other word. It can miss a short phone number, of eight digits or fewer with no spaces, when nothing
  on the page says phone, and a phone number split over separate boxes. It can't read words inside a
  drawing or a photo, or words the page mirrors or throws a shadow of far away. So look at each picture
  before you keep it.
- If the page won't hold still, or a cover isn't plain to see in the picture, there is no picture, and
  it says so.

## Try it on your computer

1. In the repo, run `npm run addon:build`. Add `-- --app https://app.example.com` for a copy that isn't
   the one from `npm run local`. It makes a folder, `.local/chrome-addon`, and prints an id.
2. Put the id in that copy's settings as `CHROME_ADDON_ID`: `.env.local` on your computer, or the
   environment file of a deployment. Start YouGrow again.
3. In Chrome, open `chrome://extensions`, turn on **Developer mode**, press **Load unpacked** and pick
   the folder.
4. In YouGrow, open **Brand › Screenshots** and **Show Vizzy your product**.

The id stays the same each time you build. Its key is a public one and no secret.

## Put it in the Chrome Web Store

Each copy of YouGrow needs its own, as an add-on names the one address that may speak to it.

1. Build it for that copy's own address: `npm run addon:build -- --app https://app.example.com`. Without
   `--app` it only works with `npm run local`.
2. Upload `.local/chrome-addon.zip` at the Chrome Web Store's developer dashboard. It needs a developer
   account, with a fee you pay once.
3. On its **Privacy practices** page, give the address of your privacy policy. Chrome needs one from an
   add-on that takes a picture of a page, and a line in it saying you keep to the Chrome Web Store User
   Data Policy, including the Limited Use requirements. Say why it asks for its two rights: `activeTab`
   to see the page somebody pressed the button on, and `scripting` to find and cover emails and phone
   numbers there.
4. Copy the public key from the add-on's **Package** page, and run
   `npm run addon:build -- --app https://app.example.com --key "<the key>"` to see the store's id for it.
5. Set that id as `CHROME_ADDON_ID`. YouGrow's **Add to Chrome** button then opens its page in the store.
6. For a later version, raise `version` in `manifest.json`, build again with the same `--app` and upload
   the new zip.

## The files

| File | What it does |
| --- | --- |
| `panel.html`, `panel.js`, `panel.css` | The small panel the button opens |
| `worker.js` | Does the work, as the panel closes when you click anywhere else |
| `panels.js` | The lines to the YouGrow tabs (their side: `src/lib/productScreens/addon.ts`) |
| `take.js` | One picture, and the checks that it shows nothing it shouldn't |
| `find.js`, `cover.js` | Put in the page: what is an email or a phone number, and the covers |
| `words.js` | Every word it says |
| `app.js` | The address of its copy of YouGrow, written by the build |

## When you change it

- Keep `takes` in `words.js` true. It's what somebody agrees to by pressing the button, so it has to say
  what is taken and where it goes (Chrome's rule for add-ons that handle people's data).
- Ask for no more rights. `scripts/lib/addon-pack.test.ts` fails on any but `activeTab` and `scripting`.
- Where it can't be sure, it covers, and where it can't cover, it takes no picture.
- `npm test` runs the tests beside the code. Then run `node addons/chrome/check/run.mjs`, which uses the
  add-on in a real Chrome on a made-up app and looks at the pictures. It takes about half a minute, and
  says at its top what it needs. CI doesn't run it. A new way for a page to show something private goes in
  `check/stillpoint.mjs`, in magenta, and that check fails until it's covered.
