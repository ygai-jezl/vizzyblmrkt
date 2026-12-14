---
name: yougrow-page
description: >-
  Build a page for one of the brand's YouGrow ideas in this project, in the brand's voice and look,
  with the idea's waitlist on it. Use when the person asks to build, make or design a page, a landing
  page or a waitlist page for an idea.
---

# Build an idea's page

1. Read the brand with `get_brand`: its name, voice, colours, fonts, what it is and isn't, and the
   words it avoids. Read its look with `get_look`.
2. Find the idea. Call `list_ideas`, and ask your person which one when there is more than one.
   Read it with `get_idea`: what the team expects and for whom, its goal, audience and tone.
3. Plan the page with your person before you write it: the headline, the sections, and where the
   waitlist goes. Write the words in the brand's voice. Use only facts from YouGrow's tools or your
   person; `search_brand` finds the brand's own articles and the pages it reads from
   (hits marked `by: read` aren't the brand's words: check a fact before you use it).
4. Get the waitlist with `get_page_kit`, naming this project's stack: `html`, `react`, `next` or
   `astro`. Put its code where it says, as it is. Link the look's CSS when it gives one.
5. Build the page in this project and show it to your person. Sign ups work only on the brand's
   verified sites, which the kit names, so a local preview shows the form but takes no sign ups.
6. Once the page is live on a verified site, connect it with `connect_page` and tell your person
   what the check found.

Never build a sign up form of your own, never put an email address in the page, and never publish
or deploy without your person's OK.
