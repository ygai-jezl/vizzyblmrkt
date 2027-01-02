/** Every word the add-on says. words.test.ts checks the house style of them all. */
export const WORDS = {
  name: "YouGrow",
  for: (brand) => `For ${brand}`,
  take: "Take this page",
  // Chrome asks an add-on to say what it takes, and what for, beside the button that agrees to it.
  takes: "Takes a picture of this page and puts it in your open YouGrow tab, for your posts. Emails and phone numbers are covered first.",
  taking: "Taking it…",
  taken: "Got it. It's in YouGrow, for you to keep or bin.",
  see: "See it in YouGrow",
  again: "Take it again",
  noPanel: "Open Show Vizzy your product in YouGrow, and leave that tab open. Your pictures go there.",
  openYouGrow: "Open YouGrow",
  thisTab: "Your pictures go to this tab. Open a page of your product in another one, then press this button there.",
  notAllowed: "Chrome doesn't let add-ons take a picture of this page. Open a page of your product and try there.",
  moved: "You went to another page or tab, so no picture was taken. Go back and try again.",
  keepsMoving: "This page keeps moving, so it's not sure that every email and phone number was covered. No picture was taken. Wait until it stops, then try again.",
  lost: "YouGrow was closed before the picture got there. Open it, then take the picture again.",
  failed: "That didn't work, and no picture was taken. Load the page again and try once more.",
  /** What goes with a picture, to read before it's kept. */
  notes: {
    frame: "Part of this page comes from another site, so it's covered.",
    turned: "Part of this page is turned at an angle, so it's covered.",
    drawing: "Words inside a drawing or a chart can't be covered. Check them before you keep it.",
  },
};
