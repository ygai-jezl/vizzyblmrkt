/**
 * The words people read about LinkedIn posts that stand on their own, their carousels and the
 * screenshots they show (CAROUSELS_ENABLED, Work task 90). Kept in one place so words.test.ts checks the house style of
 * them all. Client-safe.
 */

/** Create, the drafts list and the canvas, for a workflow that is one LinkedIn post. */
export const OWN_POST_WORDS = {
  /** Under Hub channel, once a LinkedIn post is one of the choices. */
  hubHint: "The comprehensive centerpiece, or one LinkedIn post on its own.",
  /** In the Scope step, where the hub's kind is chosen against an eBook. */
  kindHint: "A hub with social spokes, or one post on its own",
  /** Under the choice, in place of the spoke channels. */
  note: "You get one LinkedIn post, written from your knowledge base, with nothing else around it. Open it to change the words and give it a carousel.",
  /** On the canvas, where any other workflow says Generate hub. */
  generate: "Generate the post",
  written: "written",
  notWritten: "not written yet",
  notBuilt: "not built yet",
  notIncluded: "This brand can't make a LinkedIn post on its own yet.",
} as const;

/** Brand › Screenshots, and wherever a screenshot is added for a slide. */
export const SCREENSHOT_WORDS = {
  intro:
    "Screens of your product, or photos of what you sell, for your carousels and for image styles such as Product noir. PNG or JPG. Only people in your brand can open the ones you add now, and image styles only show those you say they may. Crop out customer names, emails and private numbers first.",
  empty: "Add screens of your product, or photos of what you sell (PNG or JPG). Your carousels are made from them, and image styles such as Product noir can show them. Crop out customer names, emails and private numbers first.",
  edit: "Edit details",
  name: "Name",
  shows: "What it shows",
  showsHint: "One sentence, such as: The People page, with five new sign-ups. It's read out to people who can't see the slide.",
  sayWhat: "Say what it shows",
  madeUp: "Its names and numbers are made up",
  madeUpHint: "Every slide that shows it will say so.",
  madeUpMark: "Made-up data",
  inImages: "Images such as Product noir may show it",
  inImagesHint: "They show all of it, with nothing covered. Leave this off when it has a customer's details on it.",
  inImagesMark: "Images may show it",
  /** When somebody makes an image in a style that shows a screenshot, and every one there is private. */
  noneForImages: (style: string) => `${style} is built from screens of your product, and yours are only for your carousels so far. In Brand › Screenshots, tick "Images such as Product noir may show it" on one. Or add another here, or make it without one.`,
  openLink: "Anyone with its link can open this one. To keep it private, add it again and delete this one.",
  save: "Save",
  cancel: "Cancel",
  notSaved: "Couldn't save that. Try again.",
  busy: "Lots of slides are being drawn right now. Try again in a minute.",
  /** Its brand couldn't be read just now, or may no longer make carousels. */
  notPrivate: "That picture wasn't added, because it couldn't be kept private. Reload the page and try again.",
  cantOpen: "That picture is too large for a slide, or damaged. Save it again as an ordinary PNG or JPG and add that.",
} as const;

/** What's left to do before a carousel can go out, as one or two sentences. */
export const saysLeft = ({ name, slides: numbers }: { name: boolean; slides: readonly number[] }) => [name ? CHECK_WORDS.name : "", numbers.length ? CHECK_WORDS.slides(numbers) : ""].filter(Boolean).join(" ");

const slides = (n: number) => `${n} ${n === 1 ? "slide" : "slides"}`;

/** The carousel editor, and the card on a LinkedIn post that opens it. */
export const EDITOR_WORDS = {
  card: "Carousel",
  /** What to do after "Not for this" under the carousel, and when the skills couldn't be checked. */
  cardWithout: "Noted. Ask Vizzy to make the carousel again to write it without this skill.",
  cardUnread: "YouGrow couldn't check your skills this time, so it wrote these slides without them. Ask Vizzy to make the carousel again to try again.",
  cardHint: "Slides that go with this post. LinkedIn shows them as a carousel people swipe through.",
  cardHas: (n: number) => `This post has a carousel of ${slides(n)}.`,
  cardPosting: "YouGrow can't post a carousel yet. If you schedule this post, only its words go out. Open the carousel, download the PDF and post it on LinkedIn yourself.",
  make: "Make a carousel",
  open: "Open the carousel",
  cardNotSaved: "Couldn't save your changes, so the carousel stays closed. Try again.",
  /** On the canvas, when somebody approves a post whose slides changed after the page was opened, or that comes back to LinkedIn in the same save. */
  slidesChanged: "Saved, but not approved: this post has slides you haven't seen as they are now. Open the carousel to look at them, then approve the post again.",

  back: "← Back to the post",
  name: "The carousel's name",
  namePlaceholder: "Name your carousel. LinkedIn shows this on it",
  undo: "Undo",
  redo: "Redo",
  saved: "Saved",
  notSavedYet: "Nothing to save yet",
  saving: "Saving…",
  approved: "This post is approved. Change its carousel and it needs approving again.",
  changed: "Someone else changed this carousel while you were working on it. Nothing more is saved until you choose which one to keep.",
  useTheirs: "Use theirs",
  keepMine: "Keep mine",
  tookTheirs: "This is their version. Undo brings yours back.",
  notSaved: "Couldn't save your last change. Check your connection and try again.",
  tooBig: "There's no room for more in this workflow. Take a slide away, or make this carousel in a workflow of its own.",
  notYours: "This post isn't here any more, or you can't change it. Go back to the post to check.",
  tryAgain: "Try again",
  leave: "Your last changes aren't saved. Leave without them?",

  slides: "Slides",
  slide: (n: number, of: number) => `Slide ${n} of ${of}`,
  add: "Add a slide",
  full: (most: number) => `A carousel can have up to ${slides(most)}.`,
  earlier: "Move it earlier",
  later: "Move it later",
  copy: "Copy this slide",
  remove: "Delete this slide",
  none: "This carousel has no slides.",
  drawing: "Drawing this slide…",

  /** Why the slide on screen may not be the one just written. */
  behind: "Couldn't show your last change. Trying again.",
  notShown: "Couldn't show your last change. Refresh this page to try again.",
  busy: "Lots of slides are being drawn right now. Yours will show in a moment.",
  font: "Your brand's font is too detailed to draw this slide. Choose another one in Brand › Fonts.",
} as const;

/** The checks beside every slide. */
export const CHECK_WORDS = {
  title: "Checks",
  /** A slide can't go out until these are done. */
  left: {
    headline: "Write a headline.",
    picture: "Choose a picture.",
    numbers: "Add a number, or a big word at the top.",
    number: "One of the numbers is empty. Fill it in, or take it away.",
    chart: "The bar chart is empty. Fill it in, or take it away.",
    bar: "One of the bars is empty. Fill it in, or take it away.",
    point: "One of the points is empty. Fill it in, or take it away.",
  },
  leftOut: (letters: string) => `Your fonts can't write ${letters}, so this slide leaves it out.`,
  pictureGone: "A picture on this slide is gone, or can't be opened. Choose another.",
  advice: {
    to_fill_in: "Something here in brackets looks left to fill in.",
    tiny_picture: "If this picture has words in it, they're too small to read on a phone. Crop it closer.",
    low_ring: "The ring is far down this picture, so the slide leaves out what's above it. Move the top of the blue box closer to the ring.",
    soft_picture: "This part is small, so it looks blurred at this size. Show more of the picture, or use a sharper one.",
    tiny_words: "There are a lot of words here, so they come out too small for a phone. Say less, or make it two slides.",
    say_made_up: "This picture's data is made up, and your small note takes the place of the words that say so. Say it there.",
    say_what_it_shows: "Nobody has said what this picture shows. Say it under What its pictures show, for people who can't see it.",
  },
  brand: {
    logo: "Your logo's file can't be opened, so slides give your name alone. Add it again in Brand › Logos.",
    small_words: "Your brand's font is too detailed for small words, so slides use another one for those.",
  },
  cutThrough: "An edge of this picture cuts through something. Pull that side a little and let go, and it moves to the nearest gap.",
  /** With nothing left to do, only what has been checked: how sure its size is, and whether all of its pictures shows. */
  good: ({ guessed, cut, madeUp }: { guessed?: boolean; cut: "nothing" | "past" | "through"; madeUp?: boolean }) =>
    [guessed ? "Should read on a phone." : "Reads on a phone.", cut === "nothing" ? "Nothing is cut off." : cut === "past" ? "Its picture goes on past the edge of the slide." : "", madeUp ? "Made-up data is labelled." : ""].filter(Boolean).join(" "),
  slideLeft: "Not finished yet",
  name: "Give your carousel a name first. LinkedIn shows it.",
  slides: (numbers: readonly number[]) => (numbers.length > 1 ? `Slides ${listed(numbers)} aren't finished yet. Each one says what's left under Checks.` : `Slide ${numbers[0]} isn't finished yet. It says what's left under Checks.`),
} as const;

/** What each kind of slide is called, and what it's for. */
export const KIND_WORDS = {
  cover: { name: "Cover", about: "The first slide. One line that makes people stop, and a picture that runs off the edge." },
  screens: { name: "Screens", about: "One to three pictures under your words: screens of your product, or photos of what you sell." },
  phone: { name: "Phone", about: "One picture inside a phone." },
  numbers: { name: "Numbers", about: "Up to four big numbers, a bar chart, or both." },
  words: { name: "Words", about: "Words on their own, with up to five points." },
  close: { name: "Close", about: "The last slide. The one thing you want people to do next." },
} as const;

/** What somebody writes on a slide. */
export const FIELD_WORDS = {
  kind: "Kind of slide",
  headline: "Headline",
  headlineHint: "Put *stars* around the words that should stand out.",
  line: "Line under it",
  note: "Small note",
  noteHint: "With a dot in front, such as: Acme Bakery is made up.",
  noteMadeUp: "Left empty, it says the data is made up, because Brand says so about this slide's picture.",
  big: "One big word or number",
  bigHint: "Such as: Day 1",
  point: (n: number) => `Point ${n}`,
  addPoint: "Add a point",
  figure: (n: number) => `Number ${n}`,
  value: "Number",
  valueHint: "As it should read, such as: £4.2k",
  counts: "What it counts",
  source: "Where it comes from",
  sourceHint: "This isn't on the slide. It's there for whoever checks the number.",
  addFigure: "Add a number",
  chart: "Bar chart",
  addChart: "Add a bar chart",
  removeChart: "Take the chart away",
  chartTitle: "What the chart shows",
  bar: (n: number) => `Bar ${n}`,
  barLabel: "Label",
  barValue: "Value",
  barDisplay: "Shown as",
  partial: "Still counting",
  addBar: "Add a bar",
  ask: "What to do next",
  askHint: "In your accent colour, such as: Order by Friday.",
  moreTitle: "One more thing",
  moreLine: "Line under that",
  footLeft: "Bottom left",
  footRight: "Bottom right",
  takeAway: (what: string) => `Take away ${what}`,

  extras: "Light or dark, the corner, and what its pictures show",
  tone: "Light or dark",
  usual: "Usual",
  light: "Light",
  dark: "Dark",
  corner: "Top corner",
  cornerHint: "Left empty, it shows the slide's number. On a cover, it asks people to swipe.",
  cornerNone: "Show nothing in the corner",
  alt: "What its pictures show",
  altHint: "Read out to people who can't see the slide. Left empty, it says what Brand says about each picture.",

  picture: (n: number, of: number, title: string) => `${of > 1 ? `Picture ${n} of ${of}` : "Picture"}${title ? `: ${title}` : ""}`,
  choose: "Choose a picture",
  addPicture: "Add another picture",
  change: "Change picture",
  takeOff: "Take it off",
  fade: "Fade it out at the bottom",
  side: "Line it up",
  left: "Left",
  right: "Right",
} as const;

/** Choosing the part of a picture that shows, ringing one thing in it and covering names. */
export const CROP_WORDS = {
  hint: "Drag the blue box or its sides to choose what the slide shows. A side you let go of moves to the nearest gap, so it doesn't cut through a word. The arrow keys put it exactly where you want it.",
  larger: "Open it larger",
  title: "Choose what the slide shows",
  done: "Done",
  part: "What the slide shows",
  ring: "The ring",
  ringOne: "Ring one part",
  coverNames: "Cover names",
  coverHint: "Drag across a name, an email or a private number to cover it. It stays covered on every slide here that shows this picture.",
  addCover: "Add a cover",
  coversDone: "Done covering",
  coversFull: "There's no room for more covers in this carousel. Crop the rest out instead.",
  cover: (n: number) => `Cover ${n}`,
  uncover: (n: number) => `Take away cover ${n}`,
  sides: { top: "top", bottom: "bottom", left: "left side", right: "right side" },
  madeUpNotSaved: "Couldn't save that this picture's data is made up. Try again.",
} as const;

/** Taking a picture of another tab or window. */
export const CAPTURE_WORDS = {
  open: "Capture a screen",
  hint: "Open the page you want in the tab or window you chose, then come back here and press Take it. Nothing is kept until you do.",
  live: "The screen you chose, as it looks now",
  take: "Take it",
  another: "Choose another screen",
  stopped: "That screen isn't shared any more. Choose it again.",
  blocked: "Your computer doesn't let this browser capture the screen. Allow it in your computer's privacy settings, or add a screenshot.",
  failed: "Couldn't capture that screen. Try again, or add a screenshot.",
} as const;

/** Choosing a picture for a slide. */
export const CHOOSE_WORDS = {
  title: "Choose a picture",
  screenshots: "Screenshots",
  graphics: "Graphics",
  noScreenshots: "No screenshots yet. Add a screen of your product, or a photo of what you sell.",
  noGraphics: "No graphics yet. Add them in Brand › Graphics.",
  add: "Add a screenshot",
  addHint: "PNG or JPG, up to 8 MB. It's kept in Brand › Screenshots, and only people in your brand can open it.",
  keep: "Add it and use it",
  adding: "Adding it…",
  cancel: "Cancel",
  opening: "Opening…",
  cantOpen: "That picture can't be opened. Choose another.",
  cantList: "Couldn't open your pictures. Refresh this page to try again.",
  notAdded: "Couldn't add that picture. Try again.",
} as const;

/** Looking at a finished carousel, and taking its files away. */
export const FILE_WORDS = {
  preview: "Preview",
  previous: "Previous slide",
  next: "Next slide",
  noPost: "This post has no words yet.",
  seeMore: "…see more",

  download: "Download",
  pdf: "Download the PDF",
  pdfHint: "This is the file for LinkedIn. Start a post there, choose Add a document, and pick this file.",
  pictures: "Download the pictures",
  picturesHint: "Every slide as a picture, in one .zip file.",
  making: "Making your files. This takes a second or two a slide.",
  done: "Downloaded.",
  failed: "Couldn't make your files. Try again in a minute.",
  busy: "Lots of slides are being drawn right now. Try again in a minute.",
  noSlides: "Add a slide first.",
  saveFirst: "Your last change isn't saved, so the files would miss it. Close this and save it first.",
  picturesGone: (numbers: readonly number[]) => `A picture is missing on ${numbers.length > 1 ? "slides" : "slide"} ${listed(numbers)}. Choose another one there, then try again.`,
} as const;

/** Asking Vizzy to change the slide on screen, and for the part of its picture that says the most. */
const GUESSED = "Vizzy couldn't tell what to show, so this is the largest part that reads on a phone.";
export const ASK_WORDS = {
  title: "Ask Vizzy to change this slide",
  /** What is asked of a slide that shows a picture. */
  what: { words: "Its words", picture: "What it shows" },
  placeholder: { words: "Such as: say it in fewer words", picture: "Such as: show the total too" },
  ask: "Ask",
  note: (credits: number) => `Only this slide changes, and Undo takes it back. A change costs ${credits === 1 ? "1 credit" : `${credits} credits`}.`,
  working: (number: number) => `Vizzy is changing slide ${number}. You can go on with the others.`,
  guessed: GUESSED,
  /** What came of it. Everything somebody should know is said, and not only the first of it. */
  made: ({ guessed, unseen, off = [], skills }: { guessed?: boolean; unseen?: boolean; off?: readonly string[]; skills?: { names: readonly string[]; unread: boolean } }) =>
    [
      guessed ? GUESSED : "Vizzy changed this slide.",
      ...(skills?.names.length ? [`Its words follow ${skillsNamed(skills.names)}.`] : skills?.unread ? ["It couldn't check your brand's skills this time, so it wrote this without them. Ask again to have them followed."] : []),
      ...(off.length ? [`It took off ${listed(off)}.`] : []),
      ...(unseen ? ["It couldn't look at all of the pictures here, so check them for anyone's name or details."] : []),
      "Undo takes it back.",
    ].join(" "),
  same: "Vizzy left this slide as it was.",
  /** Somebody went on with the same part of the slide. */
  meanwhile: "You changed this slide while Vizzy was working, so it stays as you have it. Ask again if you still want to.",
  gone: "That slide isn't here any more, so nothing changed.",
  suggest: "Suggest the crop",
  suggestHint: (credits: number) => `Vizzy picks the part that shows what your words say. ${credits === 1 ? "1 credit" : `${credits} credits`}, and Undo takes it back.`,
  failed: "Vizzy couldn't change this slide. Try again, or say it another way.",
  rateLimited: "That's a lot of changes at once. Try again in a few minutes.",
  notIncluded: "Your brand can't make carousels right now, so Vizzy can't change them.",
  tooLong: "That screenshot is too long for Vizzy to read, so nothing changed. Crop it by hand, or add one of the part you want.",
  nothingToShow: "Vizzy found no part of that screenshot to show that reads on a phone and has nobody's details on it, so nothing changed. Crop it by hand, and cover any names.",
  screenshotsUnread: "Your screenshots couldn't be opened just now, so nothing changed. Try again in a minute.",
  /** Somebody has gone on to another slide. */
  ofSlide: (number: number, says: string) => `Slide ${number}: ${says}`,
  /** An open editor, when Vizzy changed this carousel from the chat. */
  fromChat: "Vizzy changed this carousel. Undo takes it back.",
} as const;

/** What a slide hasn't any more after Vizzy changed it, as the middle of a sentence. */
export const OFF_WORDS = {
  picture: "a picture",
  part: (title: string) => `another part of ${title}`,
  ring: (title: string) => `the ring on ${title}`,
  phone: "the phone around it",
  line: "the line under the headline",
  ask: "what to do next",
  points: (many: number) => (many === 1 ? "1 point" : `${many} points`),
  figures: (many: number) => (many === 1 ? "1 number" : `${many} numbers`),
} as const;

/** What Vizzy says when it made or changed a carousel from the chat, and on the card under it. */
export const VIZZY_WORDS = {
  drafted: (title: string, numbers: number) => `Made “${title}”, a carousel of ${slides(numbers)}, and kept it as a draft on the post.`,
  again: (title: string, numbers: number) => `Made the carousel again as “${title}”, with ${slides(numbers)}, and kept it as a draft on the post.`,
  check: "Look through the slides before you approve the post, above all for anyone's name or details in a picture.",
  noScreens: "Your brand has no screenshots yet, so the slides are words and numbers. Add screens of your product, or photos of what you sell, in Brand › Screenshots, and ask me to show them.",
  unread: "I couldn't open your screenshots just now, so the slides are words and numbers.",
  guessed: (numbers: readonly number[]) => `I couldn't tell what to show on ${numbers.length > 1 ? "slides" : "slide"} ${listed(numbers)}, so ${numbers.length > 1 ? "they show" : "it shows"} the largest part of the screenshot that reads on a phone.`,
  bare: (numbers: readonly number[]) => `I left ${numbers.length > 1 ? "slides" : "slide"} ${listed(numbers)} without a picture, because no part of the screenshot I could use shows what ${numbers.length > 1 ? "they say" : "it says"}. I don't pick a part that is mostly people's names or details. If those are made up, tick "${SCREENSHOT_WORDS.madeUp}" on it in Brand › Screenshots, and ask me to show it.`,
  whole: (numbers: readonly number[]) => `I couldn't pick a part to show on ${numbers.length > 1 ? "slides" : "slide"} ${listed(numbers)}, so ${numbers.length > 1 ? "they show" : "it shows"} the whole screenshot. Crop ${numbers.length > 1 ? "them" : "it"} to the part you want.`,
  unseen: (numbers: readonly number[]) => `I couldn't look at the screenshot on ${numbers.length > 1 ? "slides" : "slide"} ${listed(numbers)}, so all of it shows and nothing on it is covered. Crop it, and cover anyone's name or details.`,
  leftOut: (figures: readonly string[]) => `I left out ${listed(figures)}, because I couldn't find ${figures.length > 1 ? "them" : "it"} in the post or your brand's facts.`,
  unlooked: "I couldn't look over the finished slides this time, so read each one.",
  follows: (names: readonly string[], number?: number) => `${number ? `Slide ${number}'s words follow` : "Its words follow"} ${skillsNamed(names)}.`,
  skillsUnread: "I couldn't check your brand's skills this time, so I wrote it without them. Ask me again to have them followed.",
  stopped: {
    changed: "Somebody changed it while I was working, so I stopped there and kept theirs.",
    post_locked: "Somebody approved or scheduled the post while I was working, so I stopped there. Open the slides to check they're finished.",
    too_big: "There was no room in its plan for my last changes, so the slides are as they were before those.",
  },
  changed: (number: number) => `Changed slide ${number}. The others are as they were.`,
  off: (things: readonly string[]) => `I took this off it: ${listed(things)}.`,
  stillUnseen: (number: number) => `I couldn't look at every picture on slide ${number}, so check it for anyone's name or details and cover them.`,
  added: (number: number) => `Added a slide. It's slide ${number} now.`,
  moved: (number: number) => `Moved it. It's slide ${number} now.`,
  removed: (number: number) => `Took slide ${number} out.`,
  same: (number: number) => `Slide ${number} came out just as it was, so nothing changed.`,
  noName: "A carousel with no name yet",
  cardNote: "Draft: nothing is posted. Look through it, then approve the post.",
  slides: "slides",
  slide: (number: number, kind: string) => `${number}. ${kind}`,
  /** A slide with no words, such as a screen on its own. */
  noWords: "No words",
} as const;

const skillsNamed = (names: readonly string[]) => `your brand's ${names.length > 1 ? "skills" : "skill"} ${listed(names.map((name) => `“${name}”`))}`;
/** 2, 4 and 5 */
const listed = (numbers: readonly (number | string)[]) => [numbers.slice(0, -1).join(", "), ...numbers.slice(-1)].filter(String).join(" and ");
