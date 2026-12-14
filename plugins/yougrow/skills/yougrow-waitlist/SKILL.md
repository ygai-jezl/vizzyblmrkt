---
name: yougrow-waitlist
description: >-
  Put a YouGrow idea's waitlist on a page that already exists in this project, styled to fit it. Use
  when the person asks to add the waitlist, the sign up form or the YouGrow form to a page.
---

# Add the waitlist to a page

1. Find the idea with `list_ideas`, and ask your person which one when there is more than one.
2. Read what the waitlist asks for with `get_waitlist`: email or phone, names, its questions, and
   the sites it takes sign ups from.
3. Get the code with `get_page_kit` for this project's stack. Load the script once a page, and put
   `yg-waitlist` where the form goes. In React and Next.js the page key goes in `page-key`.
4. Style it with the CSS variables on the part or a parent: `--yg-accent`, `--yg-accent-text`,
   `--yg-radius`, `--yg-button-radius`, `--yg-border`, `--yg-gap`, `--yg-field-bg` and `--yg-muted`.
   Never reach inside the part.
5. The other parts take the same page key: `yg-count`, `yg-leaderboard`, `yg-status` and `yg-share`.
6. When the page is live on a verified site, connect it with `connect_page`.
