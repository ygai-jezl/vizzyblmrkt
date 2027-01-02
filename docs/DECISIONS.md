# Architecture Decision Record (ADR)

Running log of decisions for **vizzybl-marketing**. Newest first.

---

## ADR-0070 · An idea counts its own steps, one person at a time, and says when it can't (2027-01-01)

**Context.** ADR-0066 let an idea say what a yes is and which steps come after its waitlist, and counted none of them. The Overview and Compare still asked every idea how many people were invited, signed up and became active, so a shop or a groomer showed three noughts however well it sold. Work task 87.

**Decision.** With `IDEA_SIGNALS_ENABLED` (needs `IDEA_OFFER_ENABLED`):
- A step counts one thing YouGrow can count itself: an action the brand's own shop or app sends us, once or more or twice or more, or for an app the people it invited who signed up or finished onboarding. It is picked from a list of what is sent, never typed, so a step can't name something that will never come. An app's own two words already say what they count, and need no pick.
- It counts people, and one person is one email address, however many accounts they have. Somebody counts once they did it as often as the step asks, the latest time since the idea was made. All of somebody's accounts are read, also one that has been quiet since before then. Staff a brand leaves out, deleted people and orders at a test copy aren't counted, and an invite counts only while the person it brought into the app is there and isn't left out.
- Beside a step is the number from the idea's waitlist, as that is what a waitlist is for. Where somebody on the list, or somebody who did the step, gave no email address, nobody can say who came from where: the step then counts everyone, and says so. The yes is everyone. Both say how many found the brand another way, as a shop that already sells would read its own orders as a nought.
- A yes is the founder's own words, so only they can say which step proves it. With more than one step and none picked, the card goes by the first, says nobody has picked, and never says the yes is reached.
- A percentage is always of the same people: Ordered again of Ordered, and anything else of the waitlist. It is never "of verified", as somebody can order who never pressed the link in our email.
- A step that can't be counted says why, and is never a nought: nobody picked an action, the shop or app is gone or is a test copy, it has never sent that action, the app never said what finishing onboarding is, or we couldn't read our own records. Past 10,000 customers since the idea was made we look through no more, and say so. A count that may have missed something says that too: the shop first sent the action after the idea was made, the brand was stopped for some of the time, or a step that asks for twice or more counts a time from before it.
- Nothing counted is stored. It is worked out when somebody opens the page, and the Overview keeps it for a minute, so a deleted person leaves every number within that minute, and there is no copy to put right.
- Two ideas can count the same action, and both say so. We can't tell one shop's products apart unless it sends an action for each.
- Somebody with nothing to connect types a count: where, how many, of what, and the day. It says who typed it and when, stands on its own line, and is never added to a step, a percentage, the yes or the brand's one number (ADR-0063).
- A question on a sign-up form can take several answers or ask for a price, and the Overview adds the answers up: how many, never who. What somebody wrote in their own words is only counted, and stays on their page in People. A question has an id, so changing its words keeps its answers. How many digits of pence a currency has is written down in src/lib/waitlist/price.ts and never asked of the runtime, as browsers and servers disagree. A price is kept as an amount in a currency, never read back from its label, as two currencies can share a sign.
- Compare judges each idea on its own steps, its own yes and what it costs. One that has no steps and has invited nobody says so.
- Vizzy and a person's coding agent read the same figures, worked out by the same code, each with its meaning, for one idea at a time. They are told that the numbers are for the team, that a typed count is somebody's own, and that a step with no number isn't zero.

**Why not store the counts each night.** A night's count is out of date by lunch, needs a job for every brand, and has to be worked out again each time somebody is deleted. An idea has hundreds of people in it, not millions.

**Why not orders and money.** An order is the shop's own record, and its total says nothing about how many people want the thing. Orders straight from Shopify, WooCommerce or Stripe are a later step, with a switch of their own.

**Consequences.** Off, nothing reads or looks different, and no answer, question or idea stores anything new, but for two mistakes put right whatever the switch says: two required questions with the same words no longer stop everybody joining, and a choice changed since its translation was approved reads in the founder's own words, where its place in the list once gave it another choice's. Ordered again means twice or more in all, with the latest since the idea was made, as we keep how often somebody did a thing and when they first and last did, not each time. Somebody who orders with another address counts as having found the brand another way. Somebody invited into an app who was deleted there and came back isn't counted in its steps again, as their invite no longer says who they were. Somebody who has the form open while its prices change currency is kept in the new one. A count of a step reads the brand's customers again, up to 10,000 of them, when nobody has looked for a minute.

---

## ADR-0069 · Getting started emails are service emails, and need no yes to marketing (2027-01-01)

**Context.** Every email in a product's journey is service or marketing, and a marketing email goes only to someone with a basis the product accepts. YouGrow answered two ways for the same kind of email. The starter journey marked its welcome service and its eight other emails marketing, and the guides said so. Vizzy, writing a journey from nothing, marked help getting started as service. So whether someone who never said yes got a reminder to finish setting up depended on who wrote the journey.

**Decision.**
- The owner chose service, on 1 January 2027. Every email in the starter journey is service: the welcome, the reminders, the tips, the week's recap and the last note. They go to everyone who signs up, including someone who left a marketing box unticked.
- A service email may only help. The writer of the starter journey's copy is told so (`SERVICE_RULE` in `src/lib/lifecycle/architect.ts`): no selling, no offers, no upgrades. Vizzy, writing a journey of its own, marks anything promotional as marketing.
- What comes after getting started is marketing, as before: the follow on journey, offers, news and win back emails.
- What stops a service email is unchanged: an unsubscribe from everything or from this kind, a spam report, a bounce, or the product saying they opted out. Each one carries an unsubscribe link where unsubscribe links are set up.
- Journeys that exist keep the types they have. Rebuilding one from the template keeps its marketing emails marketing, makes any email new to it marketing too, and leaves a journey for people with marketing consent theirs (`keepMarketing`). We don't start emailing a brand's people differently without asking the brand. Help says how to change them, and the editor says under Type who each kind goes to.

**What it costs.** People who said no to marketing get up to four more emails in their first week, and some won't expect them. The emails also no longer wait for the brand's postal address, or for unsubscribe links to be set up in the copy of YouGrow, which marketing needs. They show both when they're there. Rules on this differ between countries, so a brand can set any email to Marketing, and then it goes only to people with a basis the product accepts.

**Consequences.** No sending rule, switch, index or stored field changed. `src/lib/lifecycle/templates/emailClass.test.ts` holds both templates to this, and the tests of the Base44, Lovable and n8n words read the same template, so the words and the rule change together or not at all.

---

## ADR-0068 · An app builder's AI connects with a key its person makes, and never by signing in (2027-01-01)

**Context.** Base44's AI works with a brand's Base44 products through a Work key made for it. Lovable's AI signed in instead, with a page and a tick of its own (ADR-0061). That was two ways to do one thing, each with its own rules, words and tests, and the sign in was the harder one to get right. Lovable takes a key too. Work task 85. This replaces ADR-0061.

**Decision.**
- Lovable's AI connects as Base44's does: a person makes a key for it on the product's Integration guide or on Work keys, and pastes it into Lovable's Connectors. `BUILDER_KEY_APPS` in `src/lib/work/keys/types.ts` lists both, and who can make one, what it opens and when it stops go by that list.
- The key opens Sites and Products for one brand, and never Work. It has its person's role, lasts 90 days unless they pick another length, and ends a minute after they revoke it. It counts among the 5 keys a person may have.
- YouGrow takes no sign in that goes back to Lovable's own site (`signInSite` in `src/lib/connect/builders/lovable.ts`), for Sites and Work alike, whatever the app calls itself and whichever switches are on. The page says to make a key, while one can be made. Nothing but code opens that door again: `src/lib/connect/builders/signIn.ts` reads no switch.
- A connection Lovable made by signing in before this has ended. It takes no call, renews nothing, isn't on Work keys and takes no place among a person's 20. Its record stays as it was, and nothing has to be moved.
- Products comes only from a key made for a builder's AI. An app that signs in can open Sites and Work, and its Allow page is the one it was before ADR-0061.
- `LOVABLE_MCP_ENABLED` still turns the whole thing on. Off, no key can be made for Lovable and the ones already made have no tools, as for Base44.
- What the tools do is unchanged: read how to connect an app, check that people arrive, and propose steps that wait for a person. In a brand that may host pages, Lovable's AI can still save a page to YouGrow as a draft, and Base44's still can't.

**What it costs.** One more secret to look after, in a tool that isn't ours. So the page says where to paste it and where never to, asks the person to keep it to themselves in Lovable, shows it once, and it can't read who signed up, send, publish or open Work. Lovable can't change a key it holds: a new one means disconnecting YouGrow there and adding it again, and the help says so.

**Consequences.** Every other app signs in as it did: Claude Code, Cursor, ChatGPT and the rest. A builder whose AI can only sign in would need a decision of its own. The next one that takes a key needs its name in `BUILDER_KEY_APPS`, its switch, its words and its settings.

---

## ADR-0067 · A LinkedIn carousel is kept as words and parts of pictures, and drawn from the brand's own font files (2026-12-31)

**Context.** The best posts we made for ourselves were made outside YouGrow: slides with real screens of the product, cropped to the part that matters, in the brand's own type. Nothing in YouGrow could make them. The carousel builder it has lays text over a picture. Work task 90.

**Decision.**
- A carousel is data on its post: what each slide says, and which part of which picture it shows. It never says where things go or what they look like. `src/lib/carousel/layout.ts` works that out from those words and Brand, the same way for every brand. So a changed word can't break a slide, a changed font reaches every slide that isn't posted yet, and an agent reads the same words a person does.
- One piece of code decides how a slide looks. The server draws its files with it, and the editor shows what it answers. What somebody sees while they work is what LinkedIn gets.
- Words are drawn as shapes read from the brand's own font files. The library that paints a slide keeps one list of fonts for a whole server, so the second brand to draw could get the first one's font, or a plain one, and nothing would say so. A font that can't draw a letter is swapped for one that can, for that text, and scripts this can't join up yet count as ones it can't draw.
- A slide keeps a crop in the picture's own pixels, never as a picture of its own. It can be moved later, the full picture stays sharp, and swapping an older screen for a newer one is one change.
- What is covered, such as a customer's name, belongs to the picture in that carousel and not to one slide. Another slide with the same picture can't show it by mistake. The files have the cover painted in, with nothing under it.
- For a brand that may make carousels, new screenshots are private. They used to be public files, like a logo. A product's screen can have a customer on it, so only the brand's own team can open one, and nothing is public until a person posts it. An image in a style such as Product noir is a public file and shows the whole screen, so it uses a private one only when somebody has ticked that it may. When a page says a new one stays private and it can't, as when the brand's record can't be read, nothing is stored. Those added before stay as they are, and the screen says which.
- A picture of another tab is taken by the browser's own share window, which asks which tab each time and shows that it is sharing. YouGrow never sees the tab before somebody picks it.
- Every save has a version, so two people can't overwrite each other. The second is told, and picks whose to keep.
- Beside each slide the editor says what a phone can't show: small words, a soft picture, an edge that runs through a word, and what a reader should be told is made up. That is advice. A slide with nothing in it is not: a carousel isn't drawn as files until every slide is finished and it has a name.
- The files are made when somebody asks for them, and kept beside the post, private, until something on a slide changes. They go with the post, its plan or its programme.
- Its words follow Brand as its look does: the brand voice first, then the tone, do's and don'ts of the brand guidelines, and the brand's skills (ADR-0059). A carousel has its own pick, as a skill may be for slides only, and it is kept with what was asked for, so a slide changed later follows the ones the others do. "Not for this" on the slides says nothing about the post, and on the post nothing about the slides. A figure in a skill is only for the line the skill gives it in, since most of its numbers are lengths and examples. A skill can't change how many slides Vizzy writes, how long their words are or what a font can draw.
- One switch, `CAROUSELS_ENABLED`. A copy can open it for some brands first.

**Why not a web page and a browser that takes a picture of it.** That is how the ones outside YouGrow were made, and it needs a service of its own with a browser in it, slow to start and heavy on memory. Drawing takes a fraction of a second a slide in the app that is already there. The ones made that way were the test: all eight slides of the first carousel come out the same to the eye from a brand's settings alone.

**Why not have an image model make them.** It redraws a screen instead of showing it, so the words on it change. Somebody deciding whether to try a product should see the product.

**Consequences.** A new kind of slide needs a layout here, not a template a brand uploads. Emoji aren't drawn yet, and neither are Arabic, Hebrew, Hindi or Thai: such a slide leaves them out and says so. Pictures count toward the server's memory, so slides are drawn one at a time, a brand can only ask for so many at once, and the size of a picture is held to a limit. LinkedIn can't be sent one yet either: until it can, somebody downloads the PDF and posts it, and the card says so.

---

## ADR-0066 · An idea says what it is in the founder's own words, and a word that needs proof waits for it (2026-12-31)

**Context.** YouGrow grew up around software. An idea had a goal, a target count and an audience picked from a list of software buyers, and nothing that said what it was. So a page for vegan dog biscuits, a milk shake or a jumper was written from its name and whatever the brand map held, and the page's own check took its price off, as nothing we had read said it. We looked at a form for each kind of thing: ingredients for food, sizes for clothes, a stack for software. Work task 87.

**Decision.** With `IDEA_OFFER_ENABLED` (needs `LAUNCH_IDEAS_ENABLED`):
- An idea keeps five lines at `campaign.idea.offer`: What it is, Who it's for, What it costs, A yes is and Then we count. All are text in the founder's own words, and all can stay empty. No field belongs to one kind of thing, so nothing has to be added for the next kind.
- App, shop or service is asked as Closest to, and None of these is an answer. It picks the examples the lines start with, and nothing we write reads it. The one thing it decides is what an app needs: a brand whose ideas are all a shop, a service or none of these has no app to launch, so the last two stages leave its track on Home, and an idea with none isn't asked to invite people into one, until something is connected.
- One sentence is enough to start. Vizzy sorts it into the lines, and code keeps a line only when its words are in the sentence, so it never adds a price or a number nobody gave. The part of the sentence that says a yes is left out of What it is, which writers read. It works before the idea exists, saves nothing, and is free, up to 30 times a day for each brand.
- A yes and the steps after the waitlist stay inside the team. Nothing of ours that writes for the public is given them. A coding agent that builds an idea's page works for the team, and has always been given its target count: it now gets the yes's number there, told that it never goes on a page.
- A claim that needs proof by law, such as organic, is picked out by AI and answered by a person. The law differs by country and changes, so we keep no list, and the screen says that it isn't legal advice. With no proof, writers are told never to make the claim or hint at it, and the word is taken out of the idea's own lines wherever AI reads them. Where an idea's page, emails, picture or voice chat are written it is taken out of the brand's words too, and on a page code takes it out of what was written. Code finds the word with or without its accents, with whatever ending it was typed with or is written with, and as one word or two, and leaves a word that only looks like it: "ecommerce" is no claim to be eco. A number inside such a claim, as in "100% natural", is no number a page or an article may use either. It stands in three places: the idea's own name as a title, the brand's name, and a longer phrase that has proof, so "organic cotton" can stay while "organic" can't. A line a person typed on a page stays as it is until somebody changes that line. Asked for a word it can't use, Vizzy says which one its words leave out and where to say what proves it. Vizzy's own chat and a person's coding agent work for the team, so they get a line as it was typed, with the words nothing proves listed apart and the same rule beside them.
- When the lines change and Vizzy can't look at them, they save all the same and say that nobody has looked. What Vizzy looked at is kept as the words themselves, not as a yes or no, so a new name typed in Settings asks for another look too. Nothing passes quietly for checked.
- Saving sends only the lines that changed, so two people on the same idea don't undo each other.
- The brand's articles, their outlines, its posts, its content emails and the chapters of its books are told of its ideas too, beside what it can prove: the five changed last that are being tested, validated or launched. Research for an article and the check of its facts read the same words, so a price the founder gave isn't marked as one to check. When the ideas can't be read, a piece is still written and says so, as does an outline a person asked for, and an article isn't checked.
- Vizzy gets one tool that reads, `get_ideas`. It talks to the team, so it's told a yes and the steps, and that they stay there.
- A buying situation has a third side, personal, for somebody buying for themselves or their home.

**Consequences.** Off, every prompt reads word for word as it did and nothing new is stored. An idea that had an audience picked from the old list keeps it, and it is used until somebody writes Who it's for. A hint, or the same claim in another language, is only asked for in the prompt, so a person still reads what goes out. An article, a post and a newsletter read the brand map's own sentence whole, with the rule beside it. Updating an old article, Vizzy in Edit mode and What's new aren't told of the ideas yet. An idea's emails, picture and voice chat don't know the brand's name, so a claim inside that name is cut from a line there. An idea with no status isn't told to the brand's articles until somebody gives it one. Counting a yes, and the steps after the waitlist, is the next change.

---

## ADR-0065 · Somebody new gets in with a link, into a brand of their own and no other (2026-12-29)

**Context.** Two lists let people in, and both put them in the copy's main brand. So a founder from outside could only be let in by showing them somebody else's work. The people who run a copy want to hand a founder a brand of their own, a few at a time. Work task 81.

**Decision.**
- The people who run the copy (`LOOPS_OPERATOR_EMAILS`) make a link with a number of places and a last day, and send it themselves. Whoever has it can use a place until it is full or ends. Every link that can't be used reads the same, so nobody can tell a real one from a guess.
- The door asks four questions, in order. On the admin list: in, as before, and the link plays no part. Made a brand with a link: into that brand alone, whatever their account names and whatever the switch says. New here, with a link that is open: they name their brand. Anyone else is refused, which includes somebody taken off the admin list who holds a link. A question that can't be answered lets nobody in, and says to try again.
- The answers are read from the account, the brand's team and the link as they are now, not from what the browser's sign-in says of itself.
- Until the brand exists there is no session, and nothing of ours is on the account. The brand, its organisation on Free, its one admin, which Terms and Privacy Policy they agreed to, and the place on the link are written in one transaction. A brand with no plan has every feature, so it is never there without one.
- One account makes one brand. Add Brand is for the people on the admin list.
- The founder picks where their data lives, from the regions the copy has a database in. It starts from their browser's time zone, and says so when that is what picked it. Their address on the network says less, and we would have to look it up.
- Founders in one room share an internet address, and the usual limits on emailed codes go by that. Whoever comes with a link that is open is counted under a higher one, and so is the link: 200 codes an hour, whoever has it.
- A founder can type any name, so an email of theirs that goes from the copy's own address says "via" and the copy's name after it. Once a domain of theirs is verified, it says theirs alone. Their newsletters go only from a Mailchimp account of their own.
- The tab where links are made lists the brands made with them: each one's name, its days, and whether it is stopped. Nothing inside a brand is on it.
- `SIGNUP_LINKS_ENABLED` closes the links and hides the tab. It never locks a founder out of the brand they have, so the sign-in page goes on offering any Google account, and speaking to founders, while one of them has a brand here.

**Why not open the door to everyone.** AI and email are on the bill of whoever runs the copy, and Free's AI credits and emails a month are counted or shown, not enforced. Links keep the number of strangers to what somebody chose. `SELF_SERVE_SIGNUP_ENABLED` still lets nobody in.

**Why not the key after a `#`, as in the link that confirms an address.** What comes after a `#` never reaches a server, so it would be in no log. The page has to know whether the link is open before it offers to make an account, and that would take a script and another request, with a flash of the wrong screen between. So the address holds the key, as a data room link's does. Our own log names the link by its id. Google's request log for the app keeps the whole address, and Firebase's sign-in window is given it so as to come back to it, so whoever may read the project's logs could open the link. The page is kept out of search, tells other sites only which site it is, and is never sent to Google Analytics. With password sign-in Google's reCAPTCHA runs on it, as on /login, and could read the address.

**Consequences.** A founder's brand has one person in it: nothing on screen adds a second yet. A place never comes back, not even when its brand is deleted, so the count says how many brands a link has made. A founder whose link closes between making their account and typing the code waits for a code that isn't sent, since the answer can't say who gets one; reloading the page tells them. One who signs in on another device before typing their code waits in the same way, and asking there ends the code they had. The line under the code says to open the link again. A new place that sends a brand's email has to name its sender through `inboxName`, or a test fails.

---

## ADR-0064 · What people do on a brand's own site can be its number, by its name in Google Analytics (2026-12-31)

**Context.** A shop, a studio or a clinic takes its orders and bookings on its own site. It has no waitlist, often no payment tool YouGrow reads, and no app that sends us anything, so ADR-0063 left it with nothing to pick. Most of them count these things in Google Analytics already, which lets a site mark the events that matter to it as key events. YouGrow read only the total of those, and that adds somebody who joined a newsletter to somebody who placed an order. Work task 82.

**What Google answers.** The plan was to ask Google with a test call first, as its guide seemed not to say. It does: the guide to reports shows how often one event happened on each date, with `eventCount` held to one `eventName`, and the Admin API lists the events a property marks (`keyEvents.list`). Both need only the permission a connection already has, so nobody signs in again. What the guide shows no example of is the visit's own tag and first page (`sessionManualAdContent`, `landingPage`) beside the count of one event. If Google turns that one down, a week keeps its number and says that what brought it couldn't be read.

**Decision.**
- The Google Analytics connector has a second stream, `site_actions`, with a switch of its own, `CONNECTOR_GA4_ACTIONS_ENABLED`. While it is off the stream isn't offered, and neither is the line on the connection's page that says what it reads. A manifest can now name such a switch for any stream, and must have a line for it.
- Only what the site marks as a key event can be picked. A site sends dozens of events, and marking is how its owner says which ones matter.
- How often is every time the event happened, and not Google's own count of key events. That one starts on the day somebody marks it, and a brand that marks its bookings today should still see last week's.
- Google is asked live: when an admin picks, and then once a week for the number and for what brought it. The plan was to collect it each day beside the totals. A week is counted once, from the Wednesday, when Google has finished with its days, so a daily copy would keep every action and page of a site for 90 days and tell nobody anything more.
- What brought it is the tag on the link its visit is put down to, else the article that visit began on. Google puts a visit straight to a site down to the link before it, for up to 90 days, so somebody who comes back by typing the address still counts for that link. An email's tag counts as a post's does here, as a newsletter's readers and a journey's people place orders too. A post whose links open only pages YouGrow serves gets no count, as the brand's Google Analytics isn't on them. While Google can't say, the week waits as it does for the number, twice at most, and is then kept with its number alone.
- A week with none is a 0, and says when the last one before it was, in the three months a read goes back: a site that stopped sending an action looks like a quiet week. It speaks only of the days it looked at, as the card stays up while more happens. A none that Google says isn't exact is no number: what it held back may be all there were. Nor is a week that isn't exact set beside another.
- Change property deletes the weeks counted from the property before, as Disconnect deletes them all, so two sites' weeks never stand side by side.
- Vizzy's own reads of a connection leave this stream out, as they have no way to name an action. Vizzy gets the weeks that were kept, like the card.

**Consequences.** It is what Google Analytics saw. Somebody who turns its cookies down may not be in it, so it can be lower than the orders in the shop's own list. With the brand's app in the same property, what people do there counts too, as an event is asked for by its name alone. The seven days are the property's own, as a payment tool's are. Google gives the first page of a visit as a path with no site in front of it, so when two of a brand's articles have the same path on two sites, neither gets the count.

---

## ADR-0063 · One number, one week: a brand picks one number, and each week keeps how it moved beside what went out (2026-12-28)

**Context.** A founder with little time can't tell which of the things they do brings people in. Insights shows many counts and none of them says what was sent that week. The quarter's goal takes any words for how they'll know, and nothing ever counts them. Work task 82.

**Decision.**
- A brand picks one number, on Insights, and it is kept on the brand (`resultPick`). Only what YouGrow can count can be picked: waitlist sign-ups, payments from a connected tool, or something the brand's own app reports. Nobody types a figure in, so there is nothing to keep up to date. With two accounts at one tool the brand says which one counts, since the first is often a sandbox, and they are never added together. Investors who joined the brand's updates list aren't sign-ups here.
- A week runs from Monday to Sunday in the brand's time zone and is counted from the Wednesday after, when a tool that needs a day to finish Sunday has had it. A job that already runs does the counting, for 3 brands at a time, and stops asking a tool when its own time is nearly up.
- Each week is counted once and kept, with what went out and what came from each (`result_weeks`, written only by `src/lib/tenant/resultWeeks.ts`). A kept week never changes, so what somebody read on Wednesday is what they read in June. A new pick starts weeks of its own and leaves the old ones as they were.
- A number that can't be read is never a 0, and nor is an action the app has never sent: that week has no number and says why. One first sent part way through a week says the day it was counted from. That day is kept beside the app's count of the action, because the events themselves go: after 90 days, and when the person is erased, who is often whoever built the app and tried it.
- When a tool doesn't answer, the week waits a day, twice at most, then is kept with no number and names the tool. A question that only asks which currency the account uses is held to the same rule, and so is a tool that had nearly all the time a run can give and still wasn't done. When it is YouGrow's own records that couldn't be read, or its own time or limit that ran out, the week isn't kept yet, it looks again in an hour and no tool is blamed. A kept reason has the day the tool was looked at with it, so months later nobody reads it as how things are now.
- Only what can be seen to come from something is counted for it. A sign-up counts for the post or email whose tag was on the link that opened the page it was made on, or the page it came straight from, and otherwise for the article it was made on or came straight from. Something in an app counts for a journey email when the same person clicked in it within the day before. A payment is never put down to anything, because the tool doesn't say how the person got there. What can't be traced is shown as a number too, so the parts always add up.
- That makes it a low count, on purpose. Everybody in a journey gets its emails, so a wider window would credit an email with what they would have done anyway.
- So the card says "None traced", and never that something brought nobody. The first design said "None yet" once every way somebody could come unseen had been ruled out. Each review found another way, such as a site that changes page without loading one, a second click in the same email, or a form in somebody's own app, and the rules that shut them out hid most of the true ones too. "None traced" is true every time and needs no rule. Beside what nobody can be traced to there is no figure at all: a post with no tagged link in it, a newsletter for sign-ups, a journey whose clicks aren't tracked, or something whose reader was counted for another. When nobody was traced to any of it there is no total either and nothing about where the rest came from, only that nobody was seen to come. In a week whose number is 0, everything says it.
- With fewer than 5 traced, the card says it is too few to judge by. It is a fixed rule and never learns (`result_too_few`).
- No model is called. The card, Home and Vizzy read the kept weeks through one function (`src/lib/results/view.ts`), so all three say the same, and Vizzy gets what each number means with it.
- Once a brand has a number it is also how they'll know on the quarter's goal, for everything that reads the goal but the month's suggestion. That one counts Google Analytics' key events and calls them by the goal's own word, so it goes on using what somebody typed, which stays on the record.
- Disconnect deletes the weeks counted from that tool, as it promises for everything else it gave. Connected again it is a new connection, so the brand picks its number again. No longer sharing the tool with the team and Vizzy only stops new weeks: the ones there are stay for everyone, as the figures already in a deck do, and the screen that stops it says so.
- One switch, `BRAND_RESULT_ENABLED`, which includes the Insights page the number is picked on.

**Why not several numbers.** Insights has them. One is what makes the week readable, and it asks a founder to say what matters this quarter.

**Why not have a model say what worked.** In most small brands fewer than 5 things a week can be traced. No model can tell more from that than a person can, and nobody could check its answer. Vizzy suggests what to do next, from the same counts and with the same warning.

**Consequences.** A week the job missed altogether, because the copy was down from one Wednesday to the next, is not filled in later. The first week a brand sees is the last one that is ready, and older ones only fill up from there. Something in an app is counted each time the app tells of it, in the week it does: an app that sends a month of them in one go has them all in that week. It is traced once for each person, so the two can differ for people who do it often. New users of an app can't be picked yet: they are kept as people, not as things that happened, and counting those by week needs an index of its own. When a brand moves to another time zone, the hours between the two Mondays fall in both weeks or in neither, once. A shop or a studio that takes orders on another site can't pick those yet: the next kind is an action by name from Google Analytics. A new kind needs a way to count a week and a way to trace it, and changes nothing on the card.

---

## ADR-0062 · A brand can be stopped, and deleted a day later, by the people who run the copy (2026-12-28)

**Context.** Once made, a brand could never be closed. Opening a copy to people who come by a link means some will leave, and somebody who asks for what they put in to be gone has to get that. What one brand has sits in about 170 places of the data map: the control plane, its region's database, four kinds of bucket, BigQuery, a search database, Vizzy's chats and memories at Google, and an organisation it may share. Its people's accounts are in Firebase Auth. Work task 81.

**Decision.**
- Two steps, a day apart. Stop closes a brand and keeps all of it, and Start again undoes it. Delete takes only a brand that has been stopped for a day, and has no way back. The day is time to change your mind, and for the answers to its last emails to come in. The copy's main brand can be neither.
- Stopped is one state on the brand's own record, asked for where each way in begins: signing in, an app's key, a public page or form, a job, one of Vizzy's tools. What the brand owes people goes on: unsubscribe links, bounces, spam reports, erasing somebody, and a no to email that its app sends.
- Stopping signs out the people whose own brand it is. Most who work in a brand have another of their own and are only switched to this one, so they stay signed in there. Their switch answers nothing while it names a closed brand, never their own brand in its place: a page left open would save what they type in the wrong one.
- Start again sends nothing late. What came due meanwhile is marked not sent, with the reason, and running journeys come back paused, with everyone's place kept. Its app has to send every user's state again before one is turned on, since what it sent meanwhile was refused and a journey for people who went quiet would take in the busy ones. It sends them once more after, since a journey takes in only the new users it hears of while it is on, and only those who signed up within the hours its settings say.
- One list says what becomes of each place: `src/lib/brands/deletePlan.ts`, with a line for every store in the ontology registry. It goes, or it stays and says why. A test fails while a store has no line, so a new feature can't be one that Delete a brand forgets, and `docs/ONTOLOGY.md` says it for each store.
- A row goes because it has the brand's id on it, never because of where it sits. So a mistake in the list can miss something, and can't reach another brand.
- It doesn't begin until it can finish. Each setting that says where the copy keeps something has to be there, or be said not to exist by whoever runs it. That isn't taken when a record of the brand's says something is there, but not everything has one, so it says each time what it didn't look in, and a later run looks in every place again, also once the brand has gone. The audit log is written before the first thing goes and again at the end, in the bucket nobody can change, so a copy without one can't delete a brand.
- It can stop at any write and be run again. Each step looks for what is still there, and the brand's own record goes last. From the first step the brand can't be started again. The tests turn down each write in turn, on a made-up copy with one of everything in it, and check that the next run finishes and that no other brand lost anything.
- An organisation goes only when no other brand is in it, by its own list and by every brand's own record: when the two don't agree, nothing goes until somebody has put that right. Before anything moves, nobody can join one that is going any more. Then the brand's own Work is taken out of every other organisation it is or was in, and only after that does it leave the one it shares: Work hides what is for a stopped brand while the brand is there, so the people it leaves behind are never shown any of it. What another brand left in one that is going is taken to where that brand is now. All of this is looked at once more right before an organisation goes, since brands can be moved while this runs.
- It prints each place it would delete from by name, and a bucket that isn't in the copy's own project stops it. A bucket's name is the same whoever asks for it, and two copies can hold a brand with the same id.
- Somebody who is in another brand keeps their account, which becomes that brand's. Everyone else's goes.
- A deleted brand's id is never given to another brand, and neither are the names of its address. What stays would be about two brands otherwise, and an old link would open a stranger's page.
- It is a script for the people who run a copy, with no switch: nothing happens until one of them runs it with `--apply`, a dry run is what it does without, and `--by` puts a label on the record.

**Why not a button in the app.** Deleting takes minutes and reaches what the app's own identity is kept out of on purpose, such as the list of everyone's chats with Vizzy. It would also put the one thing with no way back a click from anybody who gets into an admin's session. A brand's owner asks the people who run their copy.

**Why not mark it deleted and sweep later.** Everything would sit where it was until each place had a sweep that knows the mark, and nobody could say when it had gone. Here a run ends when nothing is left, or says where it stopped.

**Consequences.** `docs/self-host.md` has the list of what stays and why. The longest lived are the audit trail, which for an idea archived, restored or deleted earlier holds its name, the email address of whoever did it and the reason they gave, and what Google keeps for a while of anything deleted. An operator's machine doesn't hold the key that opens stored sign-ins, so those are deleted here but not ended at GitHub, LinkedIn or X: the script lists them for the brand's people to end. A connection whose record can't be read stops a run until somebody puts it right, since passing over it could leave a sign-in working that nobody knows of. Every new store needs one more line than before.

---

## ADR-0061 · An app builder's AI that signs in opens a brand's products only when its sign in goes back to that builder, and the person ticks it (2026-12-31)

> Replaced by ADR-0068 on 2027-01-01: Lovable's AI connects with a key. The sign in below is gone; what its tools do is the same.

**Context.** Base44's AI works with a brand's Base44 products through a Work key a person makes for it. Lovable's AI signs in instead (OAuth), with nothing to copy, and an app that signed in could open Sites or Work, never products. An app that signs in also picks its own name, so one that calls itself Lovable may be anyone's. Work task 85.

**Decision.**
- The one thing that says a sign in is Lovable's is where it goes back to: `signInReturn` in `src/lib/connect/builders/lovable.ts`, matched whole. YouGrow sends the code there and nowhere else. The app's name, its id and what it says about itself don't count.
- It must name YouGrow's server by its address too (the resource, RFC 8707), as MCP asks of every app. A stranger could get someone to add their server to Lovable, which sends people here to sign in, and be handed the token. When that sign in names the stranger's address it's refused, and when it names none it's an ordinary app's.
- One that borrows YouGrow's sign in address, with YouGrow's server already named in it, looks the same as Lovable's own. Nothing in the request tells them apart: only Lovable can, by checking who answered (`iss`, RFC 9207). So the Allow page names the address the person should have added in Lovable, and says to press Cancel if they added another.
- That sign in makes a connection marked with the builder, and only the next such sign in ever joins it. So every code for it went to that builder's address. A connection without the mark, from before this, keeps what it had, and connecting again makes a marked one.
- Its Allow page for Sites has a tick for Products, which no other sign in sees. Unticked, the tools aren't there, and an app that asks for them without that page is refused. The tick starts on, then as the connection has it. After Disconnect it starts on again.
- It gets Base44's three tools: read how to connect an app, check that people arrive, and propose the app's steps. Each builder's AI sees only the products built with that builder, in words of its own. A proposal waits for a person on Learn from repo and changes nothing by itself. No tool gives out an app's secret or anyone's details.
- One switch, `LOVABLE_MCP_ENABLED`, on top of Built with Lovable, the Sites tools, signing in and lifecycle journeys. Off, a sign in that goes back anywhere on Lovable's site is refused, for Sites and Work alike, and a marked connection doesn't open Products. While it's off, this copy hasn't said yes to Lovable's AI, so it isn't let in as an ordinary app either. Connections it already has keep Sites and Work until they end or someone disconnects them on Work keys, and it can't sign in again while the switch is off.

**Why not a key, as for Base44.** Lovable takes one too. But a key is a secret to copy into another tool and look after there, and signing in needs one address. Work keys lists both, and either ends there.

**Why not Products for any app that signs in.** The tools are for the AI that writes the app. Someone's chat app has no use for them, and a tick that every app's page showed would soon be left on without reading.

**Consequences.** YouGrow trusts Lovable to hand a sign in only to the person who began it. Someone could start one in their own Lovable account and send the link to an admin, as with any app that signs in, so the Allow page says to allow it only if you added it yourself just now. If Lovable moves its return address, its sign ins are refused while YouGrow keeps its copy of Lovable's page, a day at most, as for any app with a page. Then, with the switch on, they work as an ordinary app's, with no tick, until a line of code has the new address. Lovable's app id is a page about itself (`https://api.lovable.dev/.well-known/oauth-client`), and the address is the one that page gives. A real sign in on dev on 31 December 2026 went back there and named the server. A test server that borrows YouGrow's sign in address is tried too, before the switch goes on in production. If Lovable hands that one the token, there are two ways on: accept it, since the Allow page warns of it, or give each brand an address of its own that nobody can guess. A version from before this one doesn't know the mark, and could join another sign in of the same app to Lovable's connection: after going back to one, disconnect Lovable's connections on Work keys before the switch goes on again. The next builder whose AI signs in needs its address in its own entry and a switch.

---

## ADR-0060 · What came of a fixed rule is kept before it is lost, and only an admin moves one (2026-12-30)

**Context.** YouGrow has fixed numbers all through it: a search is rising at 50 impressions, an old figure makes an article due at once, an investor is quiet after 14 days. Work task 53 asked for results to move them. Most of those rules have none to learn from. Search Console's daily rows go after 90 days and nothing added them up, a review said what a person did and not why the article had come up, and an email's record didn't say which insight it carried. Four faults also taught the wrong thing: an article marked checked came up again the next day for the same reason, a failed read was stored as a result, a refresh was judged beside articles that had only just gone live, and its 28 days began when someone pressed Apply and not when the live page changed.

**Decision.**
- The faults are fixed with no switch, as they were wrong in what is already live. A refresh is measured from the day its live page was seen to change, beside articles that were live and left alone all through those days. Results measured the old way are measured again once while their days are still kept, and count for nothing until then. A refresh that Restore undid before its page changed has no result, so a later edit by hand never stands in for it.
- Everything new is kept behind one switch, `RULE_RESULTS_KEPT_ENABLED`, and nothing it keeps changes a rule by itself. Answers people gave also need `PICKS_KEPT_ENABLED` (ADR-0054).
- What an article got from Google is added up in three parts, days 1 to 28, 29 to 56 and 57 to 90, each once its last day is final. One total at 90 days would come too late: by then the first days have gone. A part says how many days it had, and on how many the page was cut from the 500 rows a day keeps. A day that wasn't collected is missing and never zero, and so is a page that no day read has, since that property may not be the one that reads it.
- They start on the day an article went live and again on the day its page showed a refresh, beside where the idea came from: Next up, a suggestion, the autopilot or a person. The server works that out from what it has stored and never from what the browser says.
- Only a person's answer counts. Marking an article checked and dismissing every change both say nothing was needed. A review where YouGrow itself found nothing says nothing, or the rule would agree with itself. Fixing only a link counts when real changes were turned down beside it, as nothing needed. Done on a review that leaves figures to change by hand says nothing either way. An article is one answer for each reason it was due for, its last one.
- What is kept says as little as it can: ids, numbers, days and names from fixed lists. No search, no address of a page, and for an investor only the days quiet and the answer, in order, with no stage, no date and no id.
- Google's numbers go when their connection does, those on past refreshes included, and so do the answers they led to. That is what Disconnect already promised. A result says which connection it came from, so a brand with two sites loses only one's, and it stays that connection's: another's numbers never fill in for it. When two could read the same page, it waits for the first that has it. A connection that ended before this is cleared by the next daily look, so nobody has to run anything.
- The learning lines say what is true. Rules that wait for people to be sent something different to compare say so, rules nobody can call wrong yet say so, and two with nothing to learn are none. A line for a rule that was never built came off the list.

**Why not move the numbers from results now.** There are too few. Eight articles on each side is months of writing for most brands, and opens at one hour say nothing about another. A person's answers come first, as offers an admin accepts.

**Why not keep the daily rows for longer.** They hold every page and search of the site, and the promise is 90 days. The totals are a few numbers for each article.

**The second step: offers an admin accepts.** Three kinds of rule may now move for one brand, each behind its own switch, and each only when an admin presses a button. All three also need `RULE_RESULTS_KEPT_ENABLED` and `PICKS_KEPT_ENABLED`, as the answers come from there.
- `SIGNAL_CUTOFF_LEARNING_ENABLED`: how big a number a rising search, a page losing clicks or a question within reach needs before it is suggested. Review asks after 20 answers to one of them, and after every 10 more. It offers 2, 4 or 8 times YouGrow's own number, the lowest that fits: at least 10 answers below it with 9 in 10 dismissed, and at least 5 from it up with half used. A team that dismisses everything is never told that a number is why. 1 in 5 of the smaller ones still shows, picked by its own id so it is the same ones each day, and those answers are how the number can come back down.
- `REFRESH_REASON_LEARNING_ENABLED`: whether losing clicks, an old figure, a competitor's new points or a newer source makes an article due now or only worth a look soon. The Refresh clock asks when 8 of the last 10 articles due for one needed no change. A dead link is always due, since a reader meets it today.
- `INVESTOR_QUIET_LEARNING_ENABLED`: when someone on the investor or funding board is quiet. It is a setting first, 7, 14, 21 or 30 days for the whole brand, because the board, Review, a person's page and Vizzy must agree on who is quiet. The board asks to use the next one up when 8 of the last 10 quiet follow-ups were dismissed.
- Only answers since the number last changed count, or an offer would be made from answers to a rule that is no longer there. Keeping a number as it is hides the offer until 10 more answers.
- What is accepted is worked out again on the server when the button is pressed, so an old page can't set a cut off or move a reason nobody was offered. Quiet after is a setting an admin may pick anyway, so there the server checks only that the number hasn't changed since the page was opened.
- An article is one answer for each reason, its last one. When it comes round again after someone kept or moved the reason, that is a new answer, or a brand with few articles would never be asked again.
- Follow-ups that a longer number makes too soon are cleared as nobody's answer: the team didn't dismiss them, the setting did.
- An accepted number is the brand's own setting, so it stays when Google is disconnected. The answers it came from go, as promised.
- With a switch off, every brand is back on YouGrow's own number, whatever it had accepted. Nothing stored is lost.

**Why an offer and not a change by itself.** These numbers decide what a team is shown. One that moved quietly would hide things nobody chose to hide, and ten answers are enough to ask a question and too few to act alone.

**Consequences.** Results older than 90 days when the switch goes on are lost, so it is worth turning on early. The clock readout may go back to "too early" while old results are measured again. A brand without Search Console keeps no results, and an article whose first days were never collected says how many it had.

---

## ADR-0059 · A brand's skills steer the writers too: code reads the skill and puts it in the prompt, and the draft says which one it followed (2026-12-29)

**Context.** Brands write down how they do a job as skills (ADR-0050), and only Vizzy followed them. An article started with Generate, or by the autopilot, ignored the same brand's own way of writing articles. The writers are single model calls with no tools, so they can't look a skill up the way Vizzy does. Work task 86.

**Decision.**
- Two steps choose a skill. The jobs a team ticks on it say which writers may follow it: with none ticked, only Vizzy does. Then one small model call (`skill_pick`) reads each ticked skill's "Use when" beside the brief, and answers with numbers from the list, at most two for a piece. With no skill ticked for the job there is no call. The brand isn't charged for it.
- Code reads the skill and puts it in the prompt whole: the version that is on, with the text files its instructions name, up to 5,000 words in all. A second skill that doesn't fit is left out by name, and so is a file that doesn't fit or is slow to come. Nothing is cut short, since half a set of instructions can say the opposite of the whole. Scripts and drafts of a skill never go in.
- The order is YouGrow's own rules, the brief, the skill, what was learned from the team's edits, then the usual defaults. The prompt says so, and says what a skill can't change: the output format, sources, merge fields, and never making up a figure. An article's length and tone are the skill's to set where the brief doesn't, up to 2,400 words, which is what an article has room for in any language. The checks that run on a draft in code are the same with a skill as without one. For an article a skill is never a source: a figure or a link in it needs one of its own.
- An article's outline and its text share one pick, asked once. The outline keeps which skills it was planned with, and their versions. When one of them is changed, turned off or said not to be for the article, the next Generate makes a new outline, and the page says so beforehand, unless a person changed it: otherwise the sections would keep an order nobody asks for now. A changed brief makes no new outline, as before, even when another skill fits it now: the page has a button for that. The second pass over an article leaves a gap open where closing it would undo the skill, but always closes one about a link or a figure.
- The pick is kept with what it was made from, the brief and the skills that were on. The same again reuses it with no call, so pressing Regenerate doesn't change the skill for no reason. It is made only from what a person or Vizzy asked for, and the clippings saved for a newsletter issue, never from what a writer wrote. An answer that leaves the piece out counts as not checked, never as "none fits".
- A skill never stops a draft. A piece waits 6 seconds at most to know its skills and read them. Past that it is written without them, and the line under it says so.
- The line under a draft comes from our record of what went into the prompt, never from what the model says. A canvas save can't write it. "Not for this" keeps a skill off that piece for good, and changes nothing else about the skill.
- A journey's emails are checked together in one call, and each follows only its own skills, so one for reminders leaves the welcome email alone. The line above the journey says in how many of its emails each was used, and one use is kept for each skill, however many emails it shaped.
- A one off email, a journey and an investor intro belong to no workflow. "Not for this" there goes with the next draft the screen asks for. A journey's kept draft and a kept intro say which skills they followed and in what version, and so does the message sent from that intro.
- A first intro to an investor may offer or ask for a length of time the skill offers or asks for, so "could I send you 6 weeks of updates?" passes the check on made up figures. Nothing else in a skill does. An amount, a percentage or a count there may be a worked example, an old metric or a line about what never to say, and only the deck says which are true now. So may a length of time that is a claim ("we have 18 months of runway"), so the skill's line and the draft's sentence both have to read as an offer or an ask. Code looks for what an offer looks like, not for what a claim looks like: wording it doesn't know costs a plain intro, never a wrong claim. What is left is a claim made inside an offer with the very length the skill offers, or one the skill itself words like an offer ("we reply to customers within 5 minutes"). An intro to someone who can introduce the founder still asks for the introduction, and the skill's ask goes in the words they forward. Terms are refused whatever the skill says. An intro that fails a check becomes the plain one, which followed no skill, and the panel names the skill the refused one had, with Not for this beside it. Follow-ups follow none.
- The app tells Vizzy which jobs have a writer that reads skills, in the list Vizzy already fetches. For those Vizzy leaves the skill to the writer and says from the tool's reply which one the draft followed; for words it writes itself it still loads the skill. This is part of the list's rev, so the switch changes what Vizzy says with no deploy of it.
- Each use is kept with the job, the time and the tokens, like Vizzy's (ADR-0050), for the testing lab.
- One switch, `BRAND_SKILLS_WRITERS_ENABLED`, which needs `BRAND_SKILLS_ENABLED`. With it off every prompt is the same as before, letter for letter.

**Why not use ticks alone.** A job is broad and a skill is narrow. Ticks alone would put a skill for restock posts on every post.

**Why not pick by similar words, or by embeddings.** "Use when" often says when a skill doesn't fit, and similar words match that part just as well as the rest.

**Why not give the writers a tool to load a skill, as Vizzy has.** Each writer would become a loop of several calls, slower and harder to hold to a deadline, to choose from a list that is nearly always short.

**Consequences.** A draft in a brand with a ticked skill takes one more small call, beside the knowledge search rather than after it. Articles, posts and their carousels, newsletters, emails, journeys and first intros follow skills; pages, decks, investor updates and follow-ups don't yet. A one off email's draft lives only on the screen, so only its use is kept and it can't be compared with what was sent. The next pick doesn't learn from "Not for this" or from edits, and its line in the learning registry says so.

---

## ADR-0058 · A brand's own figures go into an article by reference: a person approves the number, and no model ever writes it (2026-12-28)

**Context.** What makes an article worth reading, and worth citing, is a number nobody else has, and a brand's connected product already sends YouGrow the events behind some. A model told such a number can round it, attach it to the wrong claim or make up one beside it. A total can also say something about one person when few are behind it, and a brand may not want a number out at all. Work task 72.

**Decision.**
- YouGrow counts, a person approves, code writes. The product's What we can say tab offers totals. An admin approves one with the words that follow it, and the number and its month are fixed. Each approval counts again on the server: one that moved since the tab was opened comes back to be looked at.
- The writer never sees the number. It is told what a figure counts and roughly how big it is ("hundreds"), and writes `{{F1}}` where it goes. Code puts in the approved number and, after the first sentence that states it, a note saying whose data it is, for when, and what a share is out of. The dates go in by reference too (`{{F1:period}}`): a month a writer typed may be about something else, so it stays words and the note gives the figure's own. A reference to a figure it was never given takes its sentence with it, and so does one with something typed against it that would say another number ("{{F1}} thousand"). So an article can't state a number nobody approved as the brand's own, whatever the model does.
- The floor is 10 different people behind every total, and 10 for every count in one. A share has 10 or more on each side, those who did it and those who didn't, since its two counts give the rest away. It sits in `src/lib/metrics/productTotals.ts`, the one place these are counted, so no screen, route or tool can skip it. 10 is what decks already use for a share. The floor counts people by email address, so one person with 10 accounts is one. Two figures of the same people give the rest away too, so how many are active is offered only with 10 or more who aren't, and how often only when it was done again 10 times or more, or never. And a figure waits while one the brand has already said, approved now or still in an article, leaves fewer than 10 people between them: who did something, who is active, whom a share is out of or an earlier count of the people signed up, beside everyone signed up, and two shares of the same months out of different people (`src/lib/brandFigures/beside.ts`). It goes by the numbers, whichever day each was counted, and by the product's name too, since one connected again has the same people. Approving checks it again, before it is kept and after, so of two people deciding in the same moment never both stand. It does not compare two things done by the same people, such as 40 who finished one step and 38 who finished the next: whether one needs the other is not something YouGrow knows. A brand with fewer than 10 of something, such as 3 gyms, is offered the people instead, and never how many gyms. No answer holds a name, an email or a user id.
- What people did leaves out anyone the product marks as excluded, such as staff and test accounts. How many signed up and how many are active are the counts decks read, so an article and a deck never disagree. Those count staff too, and the tab says so. No figure counts deleted accounts, and each says that as well.
- Months are whole calendar months in UTC, and each figure says so to the admin. Nothing tells YouGrow where a business is: a product's own time zone setting is for its emails and starts as the same one for everybody. They are read 2 days after they end (9 for a first week), and only for something YouGrow has seen, from someone who isn't staff, both before the month and since. An event that only arrived after the month shows nothing: it has to have happened after it. A count that began or stopped part way through reads as a fall or a rise that never happened, so it is not offered, with why. Events that arrive up to 14 days after the month still count in it, so a number can grow until then, and an admin who approved the first one keeps it. Every event is read, up to 15,000 of one name, and past that there is no figure: a sample can't tell a busy month from an old batch sent late. The 12 events that happen most are counted, and any with an approved figure, so a newer month of one is always offered.
- A first week's share is offered only for months that began after YouGrow first heard of somebody, and for sign ups it heard of as they happened. A product connected later sends the people who came back, and a share of those says nothing about everyone. A step or an event it began to send later is the same, since whoever did it and never came back would count as someone who didn't. The time a step was done can't show it, as a product takes that from its own database, and when a record was last written can't either, as a nightly job moves everyone's on. So each product keeps the day each step and event had come from 10 different people who aren't staff (`src/lib/connect/arrivals.ts`), a count and a day and nothing else, and a share needs that day to be before the months began. It takes 10 because one or two can be the team trying a step out before it is live. Until a step or an event has its day, an account that loses it, is deleted or is marked as staff is taken off again, so one that starts over every night is still one. A step done at a clinic counts for whoever owns the clinic, not for everyone who joined. For one that was arriving before the switch was on, the day is found from when the records that hold it were last written and from what the product sent, while that is held, and then it is kept. A product that sends everyone's again once it starts still waits for the next months. Two cases are not seen: a product that sends everyone's old steps once and new ones only weeks later, and a step 10 or more customers tried before the rest had it. Deleted accounts are missing too, so with many of them there is no share. A deleted account's record goes after 30 days and a cohort is read up to 100 days on, so each product keeps how many of a month's accounts were deleted, a count and nothing else, from the day the switch is on.
- An approval covers the number an admin saw for its month. A newer month needs its own yes and takes the old one's place when it gets one. A yes from a page opened before someone else approved or withdrew the same figure is refused, so nobody undoes a decision they haven't seen. A figure leaves new articles 12 months after its month.
- An article keeps which figures it states and every line code wrote one in, beside the same line with its references (`ownFigures`). So nothing has to work out later which "24" in an article is the figure and which is "within 24 hours". The fact check reads the approved record beside the article, so a number changed by hand, or the same number typed about something else, is one to check. The page title, the address and the cover image never carry one: they can't say whose number it is, and nothing changes them when the figure does. An article's versions in other languages have to give the same numbers, or they aren't kept. This holds with the switch off too: an article doesn't stop being right because a switch moved.
- A refresh review offers a newer month, or takes a withdrawn figure out. Code does both, never the model: it fills the kept lines in again, or cuts them, all of them or none, and a person applies it like any other change. Two figures read as one month's, in one sentence or side by side with the dates said once, move to their newer months together or not at all, since half of that would set two months side by side. A number that becomes another size is named, as the words round it may not fit any more, and a cut shows how what stays beside it reads. A line whose words a person changed since, an old month named close by in other words, or a cut that wouldn't read is named for a person to do, and the review waits for them in Review even when it found nothing else. Once they have put the newer number in themselves, the article counts as stating it, worked out from the line each time it is read, so the same figure isn't asked about for ever. The number beside its own dates or note counts however it is worded, and one they rounded does too, but any other number is still one to check. A stop that may or may not end a sentence ("in the U.S. Midwest") never decides a cut: a person does. A note goes right after the number there, so the next sentence is never said to be the brand's data. The same digits anywhere else are left alone and named. Applying reads the figure again, since a review can wait for days: a change the team has decided against since isn't made.
- A figure can be withdrawn after its product is disconnected.
- Vizzy reads the same lists (`get_brand_figures`) and can't approve or withdraw.
- The order offered is how often each thing happened. It doesn't learn from what a team approves, and its line in the learning registry says why.
- One switch, `BRAND_FIGURES_ENABLED`.

**Why not let the model write the number and check it after.** The check that finds figures in an article looks for ones with no source. It can't tell that a real number was put beside the wrong claim or the wrong month, and it would have to be right every time. A reference is one the brand gave, or it isn't.

**Why not look for the number in the article when it changes.** The first version did. It read the sentence for the figure's own words, and still turned "24 hours" into "31 hours", missed numbers in Japanese, and left half an article on the old month. Keeping the lines costs a few kilobytes an article.

**Why not approve a figure once for every month to come.** It would save a click a month. But a number can fall, or show something a brand would rather keep quiet, and nobody would have looked at it before it was published.

**Consequences.** A small product has little to offer until 10 people have done something in a month. An event starts to count from its second month. Articles that fill a template, posts and emails aren't given these figures yet, though a post made from an article can repeat one it states. The note is written in the languages YouGrow has words for, and in others it gives the brand's name, the dates and "n =".

---

## ADR-0057 · Pages people build themselves are served by a small server of their own, which knows nothing about YouGrow (2026-12-27)

**Context.** People build a page in their own editor and want YouGrow to put it on the web. Such a page is code someone else wrote, and an app that serves it from its own address gives that code the reader's sign in. The app can't stop a page misbehaving by reading it first: the checks catch mistakes, not intent. Work task 28.

**Decision.**
- Published pages are never served by the app. `workers/pages-server` is a Cloud Run service of its own, on addresses of its own (`<name>.<pages host>/<idea>/`), behind a load balancer. It has no dependencies, no sign in, no database and no secret. Its identity can read one bucket and nothing else, so taking it over gives nothing but pages that are public already.
- The app decides what is live and writes it down for the server: a copy of a version's files under a random id, and one small file for each address that lists what is live there. The server reads those two things. It has no way to name a draft.
- That file is built whole from the records after every change, never edited, and written only over the one that was read. Two changes at once end with both in it. A change that couldn't reach it is kept on the record as unfinished, said on the card, and tried again once a day. The server reads the file again when it is 30 seconds old and shows nothing at all once it can't for 60, so a page taken down is gone within a minute.
- Every answer carries rules for the browser: the page's own files and YouGrow's waitlist work, forms and other sites' code don't, and nobody can frame it.
- A brand picks a name once. No other brand can ever have it, even after the first one leaves it, so an old link never opens a stranger's page.
- Only an admin publishes, on the card. An editor's key saves drafts. The checks run again on every Publish and every Restore, on the files themselves. A Restore makes a new version, so the history only grows, up to the last 20.
- A preview is a copy at an address nobody can guess, for a day. Sign ups there are tests. A page that asks for people's details itself, or runs other sites' code, gets none, since anyone with the link can open one.
- The people who run a copy can take a page down after a report whatever its switches say, and it stays down until they restore it.
- The app's side of the wall is ADR-0052 (cookies no subdomain can plant) and the second lock in `src/middleware.ts`: an admin address refuses what another site or a brand's address asked for. `ADMIN_DOOR_MODE=notes` puts the second one back to only writing down what it would refuse.
- One switch, `SITES_HOSTING_ENABLED`, and two settings that say where: `SITES_PAGES_HOST` and `SITES_LIVE_BUCKET`. Without them a copy keeps drafts and offers no Publish. `infra/sites-hosting/setup.mjs` makes all of it, and takes it down.

**Why not Firebase Hosting, or a bucket behind the balancer.** Both serve files with no code of ours. Neither can answer for a name nobody set up, send each page the rules above from one place, or stop serving within a minute without a purge that may fail. Firebase Hosting also takes a deploy for each publish and a limited number of domains.

**Why not a separate domain.** It would put pages on another site altogether, which is the strongest wall there is. The hosted copy uses names under its own domain for now, so the two locks above carry that weight. A copy may use any host it owns, and one that lets brands bring their own domain should move to a separate one first.

**Consequences.** Hosting costs about $25 a month before the first visitor, nearly all of it the balancer and the limit on requests, so a copy turns it on when it wants it. There is one more service to deploy, and its image only changes when its folder does. A page can't call other services or show other sites' content, which some pages people build will want.

One thing the rules can't stop: a page can set so many cookies for the names above it that a visitor's browser sends more than a server takes, and other brands' pages, and the app where it shares the domain (ADR-0052), won't load for that visitor until they clear their cookies. It shows nobody anything, only reaches people who opened that page, and a take down ends it for everyone else. A listing of the pages host in the [Public Suffix List](https://publicsuffix.org/), which browsers follow, ends it for good, so a copy that opens hosting to brands it doesn't know asks for one first.

---

## ADR-0056 · Rules learned from recorded chats: only what a person typed, borne out by 2 chats, and a person still keeps each one (2026-12-28)

**Context.** ADR-0055 gives a team one list of rules for its coding agents, and says finding rules in recorded chats would come behind its own switch with its learning line. A hand count of 21 recorded chats showed people repeat themselves: the same request in up to 13 of them. Work task 68.

**Decision.**
- Once a week, in the learning loops' existing run, one model call reads the brand's newest 24 chats with a summary from the last 28 days, and suggests what people repeat. It joins the same list as the rules agents offer, so a person keeps, edits or drops each one and no agent reads it before that. No version, holdback or Go back card: nothing takes effect without a person.
- Only the messages a summary quotes from its person are read. The same summary copies rules out of a repo's guide, settings and memory, and lists questions the agent asked and notes from the coding tool. Two thirds of the text was that, and reading it would hand a team its own written rules back as new. So the reader takes a line only when it opens with a quote, or after a label that says when it was said, and stops at any other label. A summary in a shape it doesn't know teaches less, never something nobody typed. Run over 476 real summaries, no copied rule was left among the messages 2 chats share.
- A rule needs messages in 2 different chats. The model names them and code checks they exist, not that they say it: the count is the model's reading, and the help says to take it as a guide. A chat and its fork count as one, known by the same two opening messages or a run of the same ones that says enough, since each summary tells them its own way. One message in common, however long, or a few said out of habit ("merged", "yes, push it") don't join two chats: they are the repeats being counted.
- The question is open. It lists nothing to look for and gives no examples, and nothing repeating is a good answer.
- Names, links, addresses and figures come out before the model reads anything, and a rule it writes is refused if it holds one, or the gap one left. Work's own words and common tools' names stay: cleaned as task edits are, 4 of 14 good rules were refused for naming "GitHub" or "Work".
- A chat on a task not everyone in the brand sees is left out, since everyone in the brand reads the list. So is a fork of one, when both summaries were read and the two can be told as one. Any other chat linked to no task is read, whatever it was about, and so is one on a task the whole brand sees. A person who wants one left out removes the session, or an admin removes its summary's text. What a chat can add is a rule, which a person reads before anyone else follows it.
- The same call counts how often a kept rule had to be said again in chats that started after it got the words it has now, and a chat that began before and went on after counts against the time it held. That is the best sign of whether a rule works. In a brand with more chats since than the 24 a run reads, the card says how many it read, never "since". A count over 28 days old is not shown.
- Once the counts cover 4 weeks with nobody saying a kept rule again, the card offers a task to put it in the repo, filled in for a person to add. A read that doesn't reach back to the count before it starts the 4 weeks again: time nobody read is never taken for time nobody said it. In the repo, on every kept rule, stops Work sending it. Read by every agent in every chat, the list should stay short.
- The card says how many chats were read, how many had no messages it could read, and when a read failed. A chat that couldn't be read is never counted as one that said nothing, and a read that fails just now fails the run, which looks again the next day.
- The messages are read for one call and not stored: a rule keeps its words, its counts and the ids of the chats. Its words can be close to what someone typed, since a short instruction is often its own best wording. A person's Work key can send any summary, so the reader's work is bounded whatever it holds. An admin or owner can pause it, and kept rules stay in use.
- One switch, `WORK_SESSION_LEARNING_ENABLED`, which needs the list and the loops. Its use counts under Learning and takes no brand's AI credits.

**Why not read transcripts.** They hold every message, but only organisations that turned them on have them, they are far longer, and they hold what the agent saw. The summary Claude Code already sends carries the person's messages forward, so the newest one is enough.

**Consequences.** It learns only from Claude Code chats long enough to be summarised: 12 of the 34 chats on one computer had none. In a very long chat the oldest messages can drop off, so a count is usually the least people said, not the most. A name a team's records don't hold can slip past the cleaning when people mostly type it in lower case, and so can a teammate's that is also a word ("Mark", "Grace") in lower case or at the start of a sentence, which is one more reason a person reads each rule.

---

## ADR-0055 · Rules for a team's coding agents: a person keeps each one, and none lifts a limit (2026-12-27)

**Context.** People tell a coding agent how their team works in one chat, and the next chat starts without it. Some of it belongs in the repo's own guide, but much is said by people who never open a repo, and a team with several tools or repos has no one place for it. Work already reaches every coding agent on its keys. Work task 68.

**Decision.**
- A rule is one line of up to 200 characters, kept for one brand in its region (`work_rules`). A coding agent offers one with `suggest_rule`, and only an admin of the brand or an owner of its organisation keeps, edits or drops it, on Work's Log. No agent reads a rule until then.
- A dropped rule stays, so the same words are never offered again. A rule's id is worked out from its brand and the words it was offered in, so two agents offering the same one at once make one rule. Offered again after a person changed it, the agent is told the words they kept.
- A brand keeps 20 at most and 20 wait at most: an agent reads all of them in every chat, and a longer list is one nobody follows or tidies.
- Agents read the kept ones in a recorded chat's first lines (as many as fit in 1,400 characters, then how many more there are), in `whoami` and in `get_task`. When they can't be read, all three say so. Left out in silence, an agent would take it that there are none.
- A rule adds to Work's steps and the repo's own guide, and never lifts a limit in either. Work's gates are code: whatever a rule says, the tools can't approve, merge, deploy or turn a switch on, and Agent can build stays a person's tick. Asking before a push is the one step a kept rule can answer for, since that is a person's yes and they gave it; a repo's guide that says to ask still wins.
- A rule that would let agents act without asking, such as to push or merge, carries a label, and keeping it asks once more with what they would stop asking about. The agent says so when it offers one, and code reads the words too: either puts the label on, and only a person's own edit takes the agent's word off. A yes to something else ("once the plan is approved, push") is not asking. The confirm names what Work's own steps forbid as unchanged, so it never promises a merge. The code leans towards yes, because a label put on by mistake costs one tap and one left off hides what is being allowed. It reads English only, so the help tells people to read each rule themselves.
- Words are refused, never cleaned: a link, an address, a handle, a phone number, a key or a teammate's name stops the save and says which. So does a character that can't be seen: an agent would read it and the person deciding wouldn't. A person then always decides on the words as they were offered. When the team's names can't be read nothing is saved, since a rule can't be checked without them.
- Every change carries the rule as the person saw it, so nobody keeps words that changed under them.
- One switch, `WORK_RULES_ENABLED`, which needs Work keys.

**Why not write them into the repo's guide.** An agent could open a pull request that adds a line to AGENTS.md. That needs a repo, works for one repo at a time and puts the decision in front of whoever merges, who may not be the person whose way of working it is. A rule that belongs in the repo can still go there, and has a state for it (`in_repo`).

**Why no choice of ours is involved yet.** The card shows words an outside agent offered through a person's key, so its section in Review names no line in the learning registry. Finding rules in recorded chats is YouGrow's own choice: it comes behind its own switch, with its line.

**Consequences.** Any key in the brand can put words in front of an admin, 20 a day at most, and each waits until someone answers. Rules are words an agent is asked to follow, not something Work can enforce, so what must never happen stays in the gates.

---

## ADR-0054 · A suggestion from a short list learns by counting what a team picks, with no model (2026-12-25)

**Context.** The loops learn from edits and from votes: a model reads what people did, keeps a version and is checked against a number. Much of what YouGrow suggests needs neither. A fixed rule picks from a short list: the kind of win a task aims for, the style an image starts in, whether a note is offered to the next article, whether a journey email gets AI lines. Since `PICKS_KEPT_ENABLED` (Work task 54) what a team picks there is kept beside what was suggested, and nothing read it back.

**Decision.**
- A third learner, `picks`. One pure rule (`src/lib/loops/picks/rule.ts`) reads the newest choices each time a suggestion is shown. Its numbers are in `LOOP_RULES`, each with its reason: an option becomes the suggestion once 4 of the last 5 choices agree and it was picked on 3 different days, a note rests once it was taken out of 2 different articles, and a journey email's AI lines are questioned once 8 of the last 10 a person decided were swapped or skipped.
- The count is said in words where the suggestion shows ("Your team picked it for 4 of the last 5 tasks like this"), so anyone can check it.
- It changes only what is suggested. A default a person set, a journey's settings and anything already saved change when a person presses a button, never by themselves. A no is kept as a day beside the choices and holds for 30 days (`quietDays`).
- Only a person's choice counts, and one piece of work counts once, as its last choice.
- Nothing is stored but the choices, so there is no version, stamp, holdback, check or Go back card. When a team stops picking something the count drops it, which is what those are for.
- So its line in `LOOPS` is `counted(switch, how)` and not a loop: it says it learns, names its own switch and says in one sentence what is counted. Settings › Loops lists these lines on their own: they keep no version, so no stage past Stamped could count one.
- Where Vizzy makes the suggestion, it reads the count before it does. For the brand's image style it gets the styles the team keeps picking with the count in words, the ones an admin dismissed and the channels one chose to keep, and it says so when they can't be read.
- A counted line is on only while picks are kept too (`isCountedOn`). With keeping off, a count would stand still and go on suggesting what a team has stopped picking.

**Why not the edits learner.** It would cost a model call a week to find what counting shows, in words nobody can check against the choices, and it needs a check of its own to be trusted. It stays for places where the suggestion is itself written by a model.

**Consequences.** A small team answers a suggestion like these a few times a month, so counts move slowly, and a brand that answers rarely sees today's rule. The numbers are judgement, not measured, and sit in one place. Counts stay in the brand's region and never cross brands. A choice made in a hurry counts as much as a careful one, which is why an option must have been picked on 3 different days. The days are counted over every choice kept (the newest 20), not over the last 5: a team that plans its week in one sitting makes all 5 in an afternoon, and would never teach it anything.

---

## ADR-0053 · Subscription numbers from ChartMogul: its own API with a Read-only key, and churn and net retention as one figure for the last finished month (2026-12-25)

**Context.** Investors in a company that sells subscriptions ask for ARR, customer churn and net revenue retention. A payments tool such as Stripe gives none of the three, so ARR could only be typed into a deck and the other two had no place at all. ChartMogul counts them. Work task 60.

**Decision.**
- ChartMogul connects with an API key its admin makes with the access level Read-only. It runs an MCP server too, but one that takes a person's login. A key can be limited to reading and belongs to one account. So it is a `token_fields` connector with two hooks, not the MCP engine. A key does end with its person: ChartMogul removes it when they are deactivated or moved to its Lite role, so the steps ask for someone who sees the revenue reports and will stay.
- The framework gains two things any key can use: `auth.scheme: "Basic"`, for a vendor that takes the key as a user name with no password, and a key with no account field, where the check names the account. Reconnecting with another account's key is refused, as an MCP key's is.
- Totals only, from three addresses: the account's settings, its metrics by day or month, and net retention by month. Never a customer, a subscription or an invoice. Connecting reads one finished month, so a plan with no API is refused there and not later in a deck. A 403 on the account is told as the plan having no API. One on the numbers, once the account has answered, is told as the key turned down, because its person may not see revenue there.
- Every figure is ChartMogul's own, shown as it gives it. Its ARR is an annual run rate, its monthly recurring revenue times 12, not what customers have signed for a year, and the help says so. YouGrow never multiplies a month itself.
- Churn and net retention are one figure each, for the last finished month, and never a chart. An older month never stands in for one the tool gave nothing for.
- Both keep the floor every share here has, 10. Churn shows how many customers the month started with. ChartMogul doesn't say what it gives an account less than a year old, so the hook reads the year before and leaves net retention out unless 10 customers were paying then.
- When a number is left out, the person is told why: on the save that adds it, on a refresh that keeps the old figure, and in Vizzy's answer.
- When two connected tools give the same number, a new one comes from a tool whose calls work now, then from the one whose one read gives the most of what decks ask for, then the oldest. With Stripe and ChartMogul, MRR, ARR and customers come from ChartMogul and payments from Stripe. A number already on a slide keeps its tool, and another figure of that number on the deck comes from the same one. Once that tool is no longer connected, a refresh takes the number from the tool that gives it now, and says so. Subscription numbers from two tools on one deck or update get a check, and an investor update never compares one tool's figure with another's.
- Amounts come in cents of the account's currency, to divide by 100, and ChartMogul names no exception. A currency without two decimal places, such as yen, hasn't been checked with a real account, so there the amounts are left out with a note rather than risk a figure 100 times out.
- A share under 10% shows one decimal everywhere, in the deck's own language: 3.1% and 3% are different answers to an investor.
- One switch, `CONNECTOR_CHARTMOGUL_ENABLED`. Churn and net retention also need `CONNECTOR_MONTHS_ENABLED`, because only whole months have them.

**Why not work out churn from our own people.** YouGrow knows when a person was last active, not when a customer stopped paying. The two are different numbers, and a deck that swaps them misleads the people it is for.

**Consequences.** A deck, a pitch script, an investor update and Vizzy can show the three with their source and month. "People who stay" takes the place of "Still using it after 3 months" only where a copy has a tool that gives it, and a shop is never asked to connect one. The next subscriptions tool is a manifest and its hooks, with nothing to change in decks. What no real account has confirmed yet (amounts in yen, accounts under a year old) is left out until one does.

---

## ADR-0052 · The admin cookies have `__Host-` names, so a page on a subdomain can't plant one (2026-12-24)

**Context.** A page on a subdomain can set a cookie for the whole domain above it. The admin cookies had ordinary names (`__session`, `active_tenant`, `brand_kept_for`), so such a page could plant its own beside ours. The browser then sends both, and Next keeps the last one of a name. In a test in Chrome the planted one won. A planted session is worse than a planted brand, which is checked against the person's memberships on every request: someone could put a visitor in an account of their own, and the visitor's contacts or connected files would go there. Nobody can plant one while every page on the app's subdomains is ours, and Work task 28 is about to serve brands' own pages on one.

**Decision.**
- In production the three cookies are `__Host-session`, `__Host-active_tenant` and `__Host-brand_kept_for`. A browser takes a `__Host-` name only over https, with Secure, `Path=/` and no domain, so only the host itself can set one.
- The session moves too. The rule that only `__session` reaches the server belongs to classic Firebase Hosting. App Hosting passes every cookie on, and its cache rules don't look at names.
- The sign-in route refuses a request from another site or a subdomain, as the app's other admin writes do (`sameOriginGuard`). It didn't before, and a page that can have the app set a cookie doesn't need to plant one.
- Only `src/lib/auth/session.ts` knows the names, and it reads, writes and clears them through `readCookie`, `writeCookie` and `dropCookie`.
- Clearing one must send Secure. `cookies().delete(name)` doesn't, and a browser ignores it: the person would look signed out and not be. It must not send a Max-Age either, which wins over the past date. `npm run smoke` signs out on a production build to prove it.
- A local run is http, where a browser refuses these names from most hosts, so it keeps the plain ones.
- No switch. It is a fix, and choosing between two sets of names would be a new way to sign people out.

**The move.** For the first days production also read a plain name when the `__Host-` one was missing, so nobody was signed out or lost their brand. That stopped with Work task 28, more than 5 days (the life of a session) after the new names reached production. A plain name now means nothing there: it signs nobody in and picks no brand.

**Consequences.** Undoing this signs most people out, and puts anyone who switched brand since back in their home brand, even in a tab they have open. A sign in, a sign out or a switch made while it is undone, or by the old version during a rollout, leaves the `__Host-` cookies behind, and they win later. So prefer a fix forward, and give them new names before trying again. A page on a subdomain can still set other cookies: a visitor's theme or language, or so many that the app won't load for them until they clear their cookies. Neither shows anyone anything.

---

## ADR-0051 · Finding investors through a connected tool: firms, read only when an admin searches, and never with a key that costs money (2026-12-24)

**Context.** The Raise kit helps a founder keep a list of investors but not find any. Tools that hold that list run their own MCP servers, and the first is Fund Momentum. The connectors so far give numbers by day, lists as they stand or files, and every one is read with a key that can't spend. Work task 60.

**Decision.**
- A new use, `investors.find`, and a new stream shape, `firms`. A manifest says which filters its tool takes (stage, sector, country, region, latest close), the tool's own values with plain words for them, how many firms one search gives and where each thing is in a row. The one MCP engine runs it (`mcp.find`), so the next tool is one more manifest.
- `src/lib/connectors/investors.ts` is the one way a feature asks. It takes a connection and filters, never a vendor's name, and gives firms in one shape.
- Firms are never collected, never numbers and never in Vizzy's generic reads. Nothing a search finds is kept by the connector: adding a firm is the feature's job, with a person choosing.
- Only admins search, and Vizzy for an admin once one allows it on the connection. Members can't be given it, since each search uses up the brand's own allowance.
- Only the key and the filters go out. Each filter is checked against the tool's own values first, so nothing a person or a model typed freely leaves.
- Some tools sell keys that charge for each firm found. A manifest names where the tool says a key's kind, which kinds are taken and which are refused (`verify.keyKind`). A kind in neither list is refused too. It is checked before a key is saved, on Check now and before every search.
- A free usage tool, where there is one, is asked first in the same session. Once the reads are used up no search is sent, and the person sees the day they start again (`quota_used`). The connection stays well, because its key still works. When that tool's answer holds none of its counts no search is sent either: what is left can't be told, and YouGrow never searches on a guess.
- A firm's domain is given only for a site of its own. A LinkedIn page or a shared host is many firms' address, so it would make different firms look like one company.
- The engine can read a refusal's reason from the result's `_meta` or a JSON-RPC error's `data`, where a manifest says so. Fund Momentum answers a bad key with a 200, which read as a refused question before.
- Two switches: `CONNECTOR_INVESTORS_ENABLED` for finding investors, and one for each tool. With the first off, a connector that gives only firms isn't listed anywhere, the public help page included, because its owner's logo is on that page.

**Why not a stream of records.** `readByUse` reads records for days or for a page, joins them by key and may be asked by a scheduled job. A search has none of those, costs an allowance each time and must only follow a person's click.

**A person at each firm (2026-12-25).** An intro goes to a person, so a firm added from a search wasn't on the board, and nothing said so. With `RAISE_FOUND_FIRMS_ENABLED` the board names the firms added this way in the last 30 days that have nobody on it, and an admin adds one person at each with a first name and a LinkedIn page or work email.
- Which firms wait is worked out on each read, from the firm's `addedBy` and the people linked to it. No list is kept, so there is nothing to clear, and a firm an admin decides against goes by itself.
- They are added as New person adds someone: by hand, never with consent and never emailed. Their record keeps the tool and the day that found the firm, so the team can tell them where it found them.
- YouGrow looks nobody up. Look on LinkedIn is a link that opens a search in the admin's own browser, because LinkedIn's terms don't let a program read its pages, and a guessed partner is worse than none.
- Someone already in People at the firm is offered first, and nothing they have is replaced: only an empty name, company, Stage or Firm is filled in. Someone at another firm, by their company or by the Firm typed on the board, is left as they are, and the answer names it. A company only worked out from their address, which isn't in Companies, gives way.
- Drafting the intro stays a press on that person's page. Vizzy names the firms that wait and never the people there.

**Consequences.** Fund Momentum is the first connector of this kind, with two of its eleven tools named and no code of its own. It gives firms and no people, so a person still finds who to write to at each one. What a tool charges for can change, so a new kind of key stops working until someone has looked at it. Ranking firms against a raise, and searching several tools at once, are left for later.

---

## ADR-0050 · Brand skills: a brand writes how it does a job in the open SKILL.md shape, in its own store, and only an admin turns one on (2026-12-24)

**Context.** Brands teach YouGrow through Brand voice (always true), What we've seen (experience) and what the loops learn from edits. None of them holds how a team does one job, step by step, and many teams already have that written as skills for another assistant. Work task 59.

**Decision.**
- A skill is how the brand does one job. What is always true stays in Brand voice, and the page says so when a skill reads that way, without blocking.
- It follows the open Agent Skills format (SKILL.md: name, description, instructions). The format's name is lowercase with hyphens, so the brand's own name and the jobs go in the format's free `metadata`. Header settings YouGrow doesn't use are kept for export and never obeyed.
- Skills have their own store, `brand_skills` and `brand_skill_versions`, not rows in `learned_pattern_versions`: a person writes a skill, and the loops write learnings.
- A version never changes once saved. Going back copies the old one as the newest. The skill and its version are written in one transaction (`src/lib/tenant/brandSkills.ts`), and a save names the version it was written from, so two people saving at once never lose words.
- Anyone in the brand may write, change and export a skill. Turning one on or off needs an admin, read live from the registry rather than the session, because a skill that is on changes what Vizzy is told. An admin turns on the newest version, the one they read, or says no to it. A change to a skill that is on waits, and the version in use stays either way.
- Limits: 50 skills a brand, 20 on at once, and 5,000 words to turn one on. The two counts are checked just before the write, so two people at the same moment can pass one by one.
- `brand_skills` is a metered feature that every plan includes, so a copy can keep it for granted brands.
- A person can bring a skill in as pasted text, a .md, a .zip or a .skill. It comes in off, and its version 1 exports the SKILL.md exactly as it came (rewritten in the standard shape on a copy with no bucket). Its other files are kept byte for byte in the private bucket (`EMAIL_ASSET_BUCKET`), one folder per skill, checked against their hash on the way out. A copy with no bucket still takes a SKILL.md on its own.
- Scripts are never run, never sent to a model and never shown on a page. They leave only inside an export.
- Plain code, not a model, marks what may not work here: tools and commands, scripts, web addresses, hidden characters and missing files. It says "may" and doesn't block. The one refusal is a skill with more to mark than the list holds, because then nobody can see it all before turning it on.
- Removing a skill that has files turns it off and marks it first, then takes its files, then the skill, so nobody can turn it on meanwhile and no file is left with no skill to find it by.
- "Ask Vizzy to adapt it" is one model call (`skill_adapt`), at most 20 a day per brand, counted on the brand's record so removing a skill gives none back. It gets the instructions, the marked lines and the names of the files, never what a file holds, and hands back a draft beside the original. A person saves it or doesn't.

- Vizzy and its four helpers see the name and "use when" of the skills that are on, and read one whole with a tool, at most two in a reply. The app gives out only the version that is on, never a draft, a script or a character nobody can see, and takes the brand from the signed token. What the person asks comes first; a skill adds no tool and skips no confirmation, because those are checked in code, not in the prompt.
- When the skills can't be read the chat carries on, and Vizzy is told so it can say so.
- The line under an answer names a skill from our own record of what was loaded, never from the reply. Each use keeps the skill, its version, time and tokens, with no words and no person. Uses have no end date for now: they are what the testing lab will read, so how long to keep them is decided with it.

**Consequences.** Brands can write, bring in, adapt, turn on and export skills, and Vizzy follows them, all behind `BRAND_SKILLS_ENABLED`. The app's own writers (articles, posts, journeys, pages, decks) don't read skills yet. A chat that already read a skill keeps its words after it is turned off, so the page says to start a new one.

---

## ADR-0049 · Edit loops: every place that learns from a team's changes to a draft shares one shape, and learns openly, kept honest by evidence (2026-12-23)

**Context.** Investor intros were the one place that learned from people's edits (Work task 32). Their prompt named what a rule could be about (length, how it opens, tone, order) and allowed style only. Work task 55 adds places that keep the AI's draft beside what the team used: articles, What's new lines and Vizzy's Work drafts. Copying the intro code for each would make four learners, and copying its prompt would teach each place only what we expected to find. The owner's rule: learnings must truly be learnings, not limited to what we think we will find.

**Decision.**
- An edit loop is one shape for a place where a person changes an AI draft before using it (`src/lib/loops/editLoops/`): its kind, loop key, scopes, switch, limits, how its pairs are read, cleaned and checked for names, and where its rules are read. The learner, the lane, the one writer, the weekly check, Go back, the card, its actions and its route (`/api/admin/loops/learned?loop=`) run over every loop that is on. Intros are the first loop and keep their switch, scopes and route.
- One open prompt, `loops.edit_learnings`, serves every loop. It names no kind of change to look for and shows no sample learning, since either steers the answer. It asks what the team consistently changes, in whatever words fit, and an empty answer is allowed.
  - Update (2026-12-25, Work task 54): a loop can read choices instead, what YouGrow offered beside what the team chose. Those have their own prompt, `loops.choice_learnings`, which shares its rules with this one word for word. The learner, the writer and the card are the same. So is the weekly check, except that an offer turned down there is an answer to it, so it counts as a no beside the ones changed. One kind can also learn in two loops, each with scopes and a switch of its own (`also` on its line): Vizzy's chat learns how to word its Work drafts, and apart from that which option to pick in a decision. Where a pair is only a sentence or two (angles and decisions), the word that opens one stays in what the model sees, as it may be all there is to learn from. A learning is held to more: inside a sentence it may name nobody the pairs write as a name, and for decisions nobody a person typed in lower case either. A name goes through only where a learning opens a sentence with it and the pairs too only ever open one with it, or give it as an option by itself.
- The guard moves from steering to evidence. Each learning names the pairs it came from by number. Code keeps it only when at least `LOOP_RULES.learningPairs` (2) different pairs it sent show it, and stores `seen: {n, of}` on the item, which the card shows. When nothing is grounded, nothing is adopted and the round logs `floor` with `nothing_consistent`.
- The one thing a learning may never hold is a person's details: a name, a link, an email, a handle or a phone number. That is safety, not a view of what to learn. Code takes people and contacts out of the pairs before the model sees them, and the writer refuses a learning that still names someone.
- An edit loop's learns and cards count under its own kind (intros: `raise_intro`), not the image pool's `loop_learn`, so intros show as Learning and Checked in the stages for the first time.

**Why not a list with an "other" choice.** A list still frames what the model looks for first, and an example becomes the answer it copies. Asking for evidence keeps invented learnings out without saying what a learning should be about.

**Consequences.** Intros move to the open prompt for brands with intro learning on, once promoted, and keep up to 8 rules in 400 tokens. Learnings are free text with no categories, so no code may branch on what a learning is about. The eight places that keep changes but can't learn yet say what is missing in their registry lines. Articles, What's new lines and Vizzy's Work drafts join as loops in their own pull requests, each behind its own switch.

---

## ADR-0048 · Every switch has a kind, and a release switch a review date (2026-12-16)

**Context.** ADR-0047 made switches cheap in settings, but not in code. On 16 Dec the switch list held 327 switches, the oldest from June, and nothing said which were meant to go. Industry practice treats switches as stock with a carrying cost: Fowler and Hodgson's toggle categories (release, experiment, ops, permission) differ most in how long each should live, and Unleash gives each kind an expected lifetime, 40 days for a release switch, and flags the ones that outlive it.

**Decision.**
- Each entry in `src/lib/switches/switches.json` has a `kind`:
  - `release` ships a feature dark and is temporary;
  - `capability` stays, for something a copy sets up or pays for outside the code (a vendor app or key, a Google Cloud service, a provider, its own legal texts);
  - `ops` stays, for a safety, cost, privacy or policy choice, or something only the hosted service uses.
- How the 327 were sorted:
  - a feature that only needs a capability is still `release`, and once retired it checks the capability's switch;
  - a `NEXT_PUBLIC_` twin takes its server switch's kind;
  - doubt means `release`.
  - On 16 Dec that gave 282 release, 23 capability and 22 ops.
- A `release` switch has a `review` date at most 90 days ahead. `scripts/config/feature-switches.test.ts` fails without one, or with a later one; a past date never fails.
  - Today's release switches took their `added` date plus 90 days, between 2027-01-15 and 2027-03-16, so they come due in turns rather than all at once.
- The weekly retro (ADR-0042) adds one line, `switches_due`, for whoever maintains the code. It names the release switches past their date and says when the list holds more than 100 release switches, a soft limit. It reads only the switch list in the code: no data, no model call, never a card.
- Retiring a release switch removes its read, so the feature is simply on, then its line, and then each deployment drops the name from `SWITCHES_ON` (the add-a-switch skill, section 8). A deployment's sync can warn on a leftover name with `npm run check:settings`. It never blocks on one, because a retired name is harmless: the server ignores and logs it.

**Why 90 days, not 40.** A feature here goes through dev, a promotion and a private flip per deployment, often a week or more each, and the review date is when to look again, not a deadline. The soft limit is a report, not a failing test, so a busy week never blocks a merge.

**Consequences.** Retiring a release switch turns its feature on for every copy that upgrades, so it happens only once the feature is on wherever it should be, one group at a time, and the pull request says so. Selfhost's `KEPT_OFF` stays its own list: it says what a new copy leaves off and why, which a kind doesn't.

---

## ADR-0047 · Switches that are on go in one setting, SWITCHES_ON, and a deployment's settings stay under App Hosting's 50 KB step output (2026-12-16)

**Status:** accepted. In the code for every copy; each deployment moves over by packing its own
settings file (`npm run switches:pack`).

**Context.** App Hosting's last build step ("publisher") writes the build's final config (runConfig,
every env entry with the file it came from, and the two entries Firebase adds) as YAML to its step
output, and App Hosting reads the config from there. Cloud Build keeps only the first 50 KB of a
step's output (Cloud Build API, `Results.buildStepOutputs`: "Only the first 50KB of data is
stored"). On 16 Dec 2026 a production config reached 418 entries and 51,390 bytes. It was cut at
51,200, App Hosting stored an empty config without failing the build, and the rollout ran with no
settings at all and default instance sizes. Every rebuild of that commit came up the same; the build
before, at 414 entries, was 50,957 bytes. An entry costs about 122 bytes there, and switches were
327 of the base file's 338 entries: `"false"` in `apphosting.yaml`, and `"true"` one by one in each
deployment's file. Every new switch brought every copy closer, a self-hosted copy with every switch
on most of all.

**Decision.**

1. A deployment turns switches on by listing them in one setting, `SWITCHES_ON`: names separated by
   spaces, commas or new lines, written as a folded block with one name a line.
   `src/lib/switches/expand.mjs` turns each listed name into `"true"`: `NEXT_PUBLIC_*` switches in
   `next.config.ts` at build, before Next builds them into the page, and every switch in
   `register()` in `src/instrumentation.ts`, which Next awaits before it serves a request or loads
   a route. Reads stay `process.env.X === "true"`. A listed name costs about 25 bytes. A server
   switch is still seen at run time only, as its RUNTIME entry was.
2. An entry of its own wins: a listed name is turned on only where its variable is unset or empty.
   Files with one entry per switch keep working, and an explicit `"false"` still holds a switch off.
3. Only names in the switch list, `src/lib/switches/switches.json`, are turned on; anything else is
   logged and left alone. The list replaces `apphosting.yaml` as the list of switches: one line per
   switch with its group, the date it was added and what it turns on.
   `scripts/config/feature-switches.test.ts` checks it against the switches the code reads.
   `apphosting.yaml` lists no switch (94 KB to 10 KB) and `.env.example` none.
4. A size budget of 80% of 51,200 bytes (40,960). `npm run check:settings -- --env <name>` writes
   the publisher's YAML from the files the way the publisher does (for the 16 Dec builds: 50,957
   estimated for 50,957, and 51,391 for 51,390) and fails past the budget; when `SWITCHES_ON` passes
   Cloud Run's 32 KB for one value; when it names something that isn't a switch; when it lists a
   switch an entry of its own holds off; or when it lists a `NEXT_PUBLIC_*` switch without BUILD.
   `npm test` keeps the base file and a self-hosted copy with every switch on well inside it.
   `npm run doctor -- --cloud` checks the same, and fails when the build serving traffic has an
   empty config.
5. `npm run switches:pack -- <file>` moves a deployment's `"true"` switch entries into `SWITCHES_ON`,
   keeps holds and every other entry, drops a comment only when everything under it went, and
   refuses to write unless the backend gets exactly the same switches
   (`resolve-apphosting --expand` shows the switches `SWITCHES_ON` turns on). `npm run selfhost`
   writes `SWITCHES_ON`, and add-ons add their switches to it.

**Considered.**

- Switches changed without a build, from server-side Firebase Remote Config behind OpenFeature.
  Server-side Remote Config is in Preview with no SLA, adds a fetch when the server starts, and
  isn't in the emulators. To look at again when a switch needs a per-brand percentage or a change
  without a rebuild.
- Fewer switches alone. Needed as well (a switch has a carrying cost, and a release switch on
  everywhere should be retired), but it leaves the cliff where it is.
- Settings in a file or a secret read when the server starts: more moving parts, and `NEXT_PUBLIC_*`
  switches still need to be there at build.

**Consequences.**

- A deployment's settings shrink to about 21 KB, from about 49 KB, in a dry run on real files, with
  0 differences in the switches the backend gets.
- Turning a switch on in a deployment is one added line. Holding one off is an entry of its own with
  `"false"`, and the check fails if the list names it too.
- App Hosting's silent fallback is still there: the check before a push and the doctor after a
  rollout make it visible.

---

## ADR-0046 · Signing in to a vendor's MCP server with OAuth: discovery, our own client, refresh and revoke (2026-12-15)

**Status:** accepted, behind `CONNECTOR_MCP_OAUTH_ENABLED` (off). Carta is the first connector to use it, behind its own `CONNECTOR_CARTA_ENABLED` (off).

**Context.** ADR-0019 connects a vendor's own MCP server with a pasted key. Some vendors only offer a
sign in. The MCP specification says how: the server's protected resource metadata (RFC 9728) names
its authorization server, whose metadata (RFC 8414) names the endpoints, and a client signs in with
PKCE. A client also needs an id at that server, and a copy of YouGrow can't register with every
vendor by hand.

**Decision.**

1. A manifest's `mcp` method gets a second `auth` kind, `{ kind: "oauth", scopes, issuer, client?,
   accounts?, remove }`. Each scope has a shares line. `issuer` pins the vendor's authorization
   server and is required: discovery that finds another is refused, so a catalogue MCP server can't
   send its sign in on to another vendor's authorization server. `client` names the environment variables of a client
   registered ahead, named for the connector (`CONNECTOR_<ID>_OAUTH_CLIENT_ID` and `_SECRET`; the
   secret stays in the deployment's Secret Manager), and the issuer it was registered with: it is
   used only when discovery finds that issuer, and otherwise the sign in doesn't start. `accounts` names the tool
   that lists the accounts a sign in can read. `remove` says how to remove YouGrow at the vendor. The
   method is ready only with the switch on and a sign in address (`CONNECTORS_OAUTH_ORIGIN`, or the
   request's own outside production).
2. Discovery (`src/lib/connectors/oauth/discovery.ts`): the 401's `resource_metadata` pointer, then
   the well-known addresses, all on the MCP server's own origin; then the issuer's metadata. The
   issuer in the metadata must equal the one named, character for character. PKCE S256 must be
   listed. Whether the server always names itself on the way back
   (`authorization_response_iss_parameter_supported`) is kept with the sign in. Every request (`oauth/http.ts`) is https on 443, through `src/lib/security/ssrf.ts`
   (public addresses only, checked at connect time), with no redirects, a timeout and a byte cap.
3. The client, in order (`oauth/clients.ts`): registered ahead when its id is set; else a client
   metadata document when the server takes one, served by each copy at
   `/api/connectors/oauth/client/<connector>` from its configured origin, one per connector; else
   registration on the spot, kept in
   the control database (`connector_oauth_clients`) once per connector, issuer and redirect address
   for every brand, never once per sign in, and registered again after 90 days or when the server's
   token endpoint says it no longer knows it (on the code swap or a refresh). An `error` on the way
   back never forgets it: a server must not send people back for a client it doesn't know, and
   anyone can type that address, so it would let one brand's admin make the copy register again and
   again. A brand starts at most 5 sign ins a minute and 30 an hour (`MCP_SIGN_IN_LIMIT`). The last
   two are public clients with PKCE S256: no new key. Every client is named for its connector
   ("YouGrow for Acme"), in the document and in registration, so a vendor's consent screen says
   which connector a sign in is for.
4. The sign in (`oauth/signIn.ts`) reuses Sign in with Google's four bindings (ADR-0011): the signed
   state, the browser cookie, the single use state record and PKCE, with one change: the vendor is
   sent only the attempt's random nonce as `state`, and the signed state (which carries the brand
   and the admin) rides in this attempt's own cookie, named from the nonce and sent only to its
   connector's callback, beside the PKCE verifier, so no brand id or admin id reaches a vendor. The
   signed state carries its purpose (`k: "mcp"`), which the finish requires, so a state signed for
   another flow is refused. Google's flow is unchanged. The state record also keeps
   what discovery found and the redirect address it used, so the code is swapped only at the token
   endpoint the sign in started with, with that same redirect address. Against a mix-up (a hostile
   server for one connector sending the person on to an honest vendor's server, hoping that
   vendor's code comes back to its own sign in), each connector has its own callback,
   `/api/admin/connectors/mcp-callback/<connector>`, with the cookie's path scoped to it, and its own
   client metadata document listing only that address, so the honest vendor refuses to send a code
   anywhere else; a code that comes back to another connector's address than the state names is
   refused before the state is claimed. An `iss` on the way back must match (RFC 9207), and a server
   that said it always sends one must have. A client registered ahead lists its connector's own
   callback. Every token request names the resource (RFC 8707). The scopes asked for must be
   granted (a wider grant is kept, and its extra scope names logged) and a refresh token must come
   back. The connection is stored with its own method,
   `mcp_oauth`, its tokens sealed with the brand, connection and slot bound in, and its server and
   client in `oauth` (no secret).
5. A sign in that can read several accounts takes the only one listed, or waits on the picker; the
   account is pinned to the connection and filled into every call as `account`, as a number when
   the accounts tool listed it as one. The manifest makes sure of it: every stream's call must fill
   `account`, and such a connector has no detail calls and no `verify.currency`, which name no
   account and would read the vendor's default one. The screens call an account by the manifest's
   `accounts.noun` (a company, say), never Google's site or property, and offer the picker only to
   a connector that lists accounts.
6. The token keeper refreshes any issuer through a `Refresher`: Google's, or the connection's own
   token endpoint. A refresh the server refuses with `invalid_grant`, `invalid_scope` or
   `invalid_target`, or with `invalid_client` or `unauthorized_client` (the client unknown, which
   also forgets a client registered on the spot), marks it broken with `signin_again`, whose words
   end "Sign in again to fix it"; anything else, a bare 401 included, is soft. When the MCP server
   refuses a token before it runs out, it is refreshed at once and the call made once more. A
   rotated refresh token is saved again, then alone, if the first save fails. A token with no
   `expires_in` counts as 15 minutes. A connection that signed in as a client registered ahead
   which this copy no longer has set (its id rotated or removed, or registered with another
   issuer) shows Sign in again; the same client with its secret missing is this copy's setup
   (`oauth_unconfigured`).
7. Disconnect revokes the refresh token at the server's revocation endpoint when it lists one
   (RFC 7009), whatever the switch says now (it only calls the endpoint the sign in kept); otherwise,
   or when that fails, its words are the manifest's `remove`, pressed again too. The operator purge
   revokes the same way. Tokens a refused sign in throws away after the swap (scope, no refresh
   token, the first check, the account taken, the save) are revoked too, and so is an old sign in's
   refresh token after a sign in again for another client or server. None of these revokes while
   this brand keeps another connection to the same connector signed in as the same client at the
   same server (`sameGrantKept`), nor when that check fails: a vendor that ends a whole grant on
   revoke could end that one too. Every connection of one connector signs in as the same client, so
   this skips the revoke even when two people used different logins at the vendor; that grant then
   stays until it is removed there. Disconnect says the access wasn't ended and why (another
   connection, or a check that failed), and gives the manifest's `remove` steps; it promises
   nothing about a later Disconnect. A purge of that one connection says the same in its report. A
   purge of the whole brand, where every connection goes, revokes each one, with the tokens its
   record holds when it is stopped. A vendor may end a person's sign in in every brand when one
   brand disconnects, if they used the same login at the vendor there.

**Consequences.** One more connection method and one control database collection. Whether revoking
one brand's grant also ends another brand's sign in to the same vendor account is the vendor's
choice, as with Google: RFC 7009 asks only that the grant's own tokens end. A vendor that gives
public clients no refresh token can't be connected this way yet. Local runs reach no vendor; the
tests use the made-up server in `src/lib/connectors/testing/oauthServer.ts`.

## ADR-0045 · What went in: the ids each Vizzy answer and article draft read, kept in the brand's region, with only hashes on Vizzy's stamp (piece 15) (2026-12-11)

Context: Vizzy's stamp (ADR-0037) says which Vizzy answered a turn, and the test set (ADR-0044)
scores it, but nothing said what an answer read. So a changed answer couldn't be told apart from a
changed brand fact, note or learned look, and the model drill and the retro couldn't compare like
with like. The owner approved this with the plan on 7 Dec 2026 (autopilot piece 15, folded into
piece 6, picks 8 and 9). One switch, `STAMP_INPUTS_ENABLED` (server, RUNTIME, off). No new service,
dependency, route, index, rules change, time to live policy, secret or Vizzy tool (root stays at 49).
One new callback on all 5 agents. One help line while the switch is on.

### Decided

1. **The name.** "The inputs" in code (`src/lib/agents/inputs.ts`, mirrored in
   `agents/root_agent/harness/inputs.py`), "what went in" in the docs. "Context pack" already names
   `get_brand_context`'s pack, so it isn't reused; that pack is one kind of input. The stamp keeps
   the key ADR-0037 reserved, `pack`, now the hash of the inputs. The scorecard's `inputs` key (the
   hashes of the worlds and the envelope a test run read) is another thing and keeps its name.
2. **A ref is `kind:id@ver`,** from one closed list of 14 kinds (`INPUT_KINDS`): the envelope
   (`env`), a whole reply (`r`), the business profile (`bp`), a brand fact (`bf`), a note (`note`), a
   learned look (`lv`), a Learned list entry (`ll`), a brand map question, subject and rev (`q`,
   `sub`, `map`), a search hit (`hit`), a line with no id (`cl`), a knowledge source (`know`) and a
   proof asset (`proof`). Printable ASCII and at most 80 characters; anything else is kept as
   `kind:#<12 hex>`, never cut. Ids and hashes only: no words, a person in view is `env:personId=1`
   (present, never who), and no memory id, since Vizzy's chat reads no Memory Bank. Each covered
   reply also gives an `r:` hash of the whole reply, so a reply whose ids stayed but whose words
   moved (a context pack's figures, the image style, the profile's answers) still reads as changed.
3. **Two 12 hex hashes.** A part is sha256 over `ip1` and its sorted unique refs, joined by `\x1f`.
   A pack is sha256 over `pack1`, `e:` and the envelope's part, then the sorted unique part tokens.
   12, not the stamp's usual 6: 6 collides inside one brand within a few thousand packs. Both
   languages test the same examples, `agents/root_agent/tests/data/inputs.golden.json`, a real file
   outside every gate hash.
4. **A Vizzy turn: the ids stay in the brand's region, and Vizzy only holds hashes.** With
   `STAMP_INPUTS_ENABLED` and `VIZZY_TRACE_ENABLED` both on:
   - the four covered agent routes, on GET (the business profile's chat and full views, brand notes,
     the context pack and the image style), keep their part as `ip:<tenant>:<part>` if absent and add
     `packPart` to the reply (`withInputs`). A part that can't be kept, or isn't kept within a
     second (`INPUTS_KEEP_WAIT_MS`), is left out, never the reply, and a late write goes on alone;
   - the chat route reads back the envelope it built, works out its part (`envelopeInputs`) and adds
     `packEnv` as the envelope's last key. The refs come from every key but the brand, the person,
     the region, the trace id and the token, so a key added later is covered with no change here;
     the page's name goes in as a hash;
   - Vizzy's `collect_inputs`, an after tool callback on all 5 agents, takes `packPart` off every
     reply before the model reads it, whether or not the stamp is on, and notes one token per
     function call id in temp state: the part, or `t:<tool>#<6 hex>` for a dict reply with none. By
     call id, because ADK runs one response's calls at once and merges their state, so a list would
     lose a call that finished out of order. With nothing to take off it returns None, so the reply
     is the same;
   - the envelope callback keeps `packEnv` in temp state under the invocation's id, never in the
     saved session, so a value from an earlier turn, or one an older Vizzy saved, never counts;
   - the profile callback keeps the profile's part beside its cached block, in
     `callbacks/business_profile.py`, so the root's prompt hash `core` doesn't move. A block in use
     with no part kept for it (fetched while the switch was off, or its part left out) counts as
     `t:profile_block#<6 hex>`, a hash of its words, so a block the model read is never left out;
   - the stamp adds `pack` for the inputs in force at that model call, and `parts` (at most 32
     tokens) the first time that pack shows in the turn. Over 32, the pack goes alone;
   - the chat route's existing `finally` rebuilds the last 8 packs the stamps named in a turn (a
     turn's tokens only add up, so the answer's own pack is always among them) from its own
     envelope part and the stamp's tokens, and keeps each as `in:<tenant>:<pack>` with the
     envelope's refs and the tokens. One that doesn't add up is counted as a mismatch and never kept.
     The counts land on the week's `vw:` document in the same write as the turn's own count.
5. **An article draft.** With `STAMP_INPUTS_ENABLED` on (no trace needed), the writer's citable blog
   path keeps its own list (`keepInputs` in `generateNode.ts`): the context pack's refs, the brand
   map's rev, the brief's notes, and a hash for each knowledge source, proof asset, competitor
   angle, the coverage and the brief. Its pack is the hash of that list's own part with no tokens;
   a list not kept within a second gives the draft no pack.
   The pack rides on the draft's stamp, only when it still fits in 512 bytes, since a stamp over the
   cap is dropped from the node, and on its AI original, through `fillPlan.ts` and `aiOriginals.ts`,
   the one path every writer takes. The stamp scan (`src/lib/loops/stampedWriters.test.ts`) gains a
   second rule: each stamped store passes the pack or names a reason from `NO_PACK_REASONS`. Images
   are `inputs_in_stamp` (their stamp already names the learned look, version and prompt); the other
   five stores are `inputs_later`.
6. **Where they are kept.** In `loop_days`, in the brand's region, through `forTenant`, as two new
   prefixes, `in:` and `ip:`, built in `loopDayId` and held to their own brand by `ownId`. Written
   if absent; `ttlAt` is 400 days after last use (`LOOP_RULES.inputsDays`, as `vizzyWeekDays`), moved
   on at most once a week, by an in-process list of the last 10,000 ids and by the stored `ttlAt`.
   At most 200 refs a part of at most 80 characters, so a document is about 16 KB at most, far
   under Firestore's 1 MiB. The time to live on
   `loop_days.ttlAt` and the index exemptions on `d` and `ttlAt` already cover them. The ontology has
   them as their own type, `inputs_list`.
7. **How they are read.** `readInputs(ctx, pack)` reads each ref again by id and says same, changed
   (by its `@ver`), gone or unknown: brand facts, notes, Learned list entries, image looks and the
   profile's rev. A removed brand fact stays gone, since its words go for good. Every other kind is
   unknown. A document past its `ttlAt` reads as not there, since Firestore deletes expired documents
   only within a day or so. `npx tsx scripts/inputs-read.ts --tenant <id> --pack <12 hex>` reads one,
   read only. The agent readable path is `get_learning`'s `vizzy` section: a week that counted any
   gives its `inputs` (with, without, kept, failed, mismatch, over), and while the switch is on the
   answer says what they mean. No tool hands out the ids.
8. **The stamp grows.** ADR-0037 said about 200 bytes, with `pack` reserved and never sent. A stamp
   with 8 tools is about 380 bytes; with a pack and 3 parts about 470; the most it can be, 32 tokens,
   is under 3 KB (a test pins it). `VizzyStampSchema.pack` widens from 6 to 12 hex and `parts` is
   added; `s` stays 1. `version.py` keeps the new shapes itself and imports nothing of its own, since
   the test runner loads it by file.
9. **Off is as before.** With the switch off, no reply gains `packPart`, no envelope gains
   `packEnv`, no stamp carries a pack, no draft's stamp or AI original carries one, nothing is kept,
   and `get_learning`'s answer and the help pages read as before.

### Order

In each environment: the app first, since it must read a 12 hex `pack` before any Vizzy sends one
(the old schema counts the whole stamp as `bad_stamp`); then Vizzy, deployed with `collect_inputs`
and `VIZZY_STAMP_ENABLED=true`; then the switch. A copy whose settings turn new switches on by
themselves holds this one off until Vizzy is deployed. A Vizzy without `collect_inputs` behind the
switch would pass `packPart` to its model inside replies: harmless, but noise.

### The test set

The worlds are generated again with the switch on, so the profile's chat and full views carry a real
`packPart`, and Vizzy's profile callback takes it off. The runner's envelope
(`agents/evals/yg_eval/envelope.py`) is part of the runner and sends no `packEnv`, so test runs stamp
no pack and the scorecard's `packs` stays 0. Changing the runner here would fail the gate with
"split". Next, in order: a runner pull request that sends `packEnv` (loading
`agents/root_agent/harness/inputs.py` by file), then a Vizzy pull request that adds a golden envelope
with it. The worlds have no brand notes, context pack or image style routes yet, so `--omit` moves
only the profile's part.

### Turned down

- **Calling it the context pack** and renaming `get_brand_context`'s pack: two things under one name.
- **Ids on the stamp or in Vizzy's session:** the stamp leaves the region with the stream, and the
  session is kept where Vizzy runs for 180 days. Hashes only.
- **One kind per envelope key** (`locale:`, `journey:` and so on): `env:<key>=<value>` covers any key
  added later, with no change to keep in step.
- **A plugin for `collect_inputs`:** ADR-0037's reason holds, so it is a callback on each agent.
- **6 hex hashes:** they collide too soon.
- **An id on each competitor angle:** it would change a reply the browser reads; a hash per angle
  does the job.

### Gaps we accept

- Knowledge chunks have no ids: a knowledge reply counts by its hash in a turn, and by source
  address in a draft. Chunk ids are later work.
- Vizzy's own drafts (lifecycle drafts, invite waves) and five of the stamped stores carry no pack
  yet. Only the citable blog path of the writer reads a context pack, so other drafts keep a shorter
  list.
- A turn's pack covers that turn's replies; earlier turns are covered by earlier stamps in the chat.
- A cold profile cache on a new Vizzy instance gives no profile part for that call, so its pack
  differs.
- Over 32 tokens a stamp carries the pack alone, and the turn's list isn't kept (counted as over).
- `npm run selfhost`'s `addon:vizzy` turns this switch on with Vizzy's others but doesn't set
  `VIZZY_STAMP_ENABLED`. Until it is set, covered replies keep parts that no turn names, which go at
  their time to live (`docs/self-host.md`).
- A brand-locked read of a pack's same, changed and gone counts isn't in brand search or a tool. To
  look at again when the comparison of Vizzy's answers (piece 13) is planned.
- The help line lives on What YouGrow learned, which isn't listed with image style versions and the
  learning loops both off, as ADR-0037's.
- The stamp's size on Agent Runtime's stream isn't measured.
- Replaying a real answer needs its words, which only the chat's session holds (ADR-0035). The inputs
  say whether each one is the same, changed or gone; they can't bring back an old input's words.

### Rollback

Turn `STAMP_INPUTS_ENABLED` off: the next turn's envelope carries no `packEnv`, so Vizzy stops
stamping packs at once, replies lose `packPart`, drafts keep no list, and `get_learning` drops the
inputs' words (a week already counted keeps its numbers). The `in:` and `ip:` documents go at their
time to live. `collect_inputs` stays and finds nothing to take off. With the switch off first, the
app and Vizzy can be reverted in either order.

Where: `src/lib/agents/inputs.ts`, `src/lib/agents/flags.ts`, `src/lib/brandContext/packRefs.ts`
and `pack.ts`; the four covered routes and their `agentApi.ts` files; `src/app/api/admin/agent/chat/route.ts`;
`src/lib/types/vizzyTrace.ts`, `src/lib/agents/vizzyTrace.ts`, `src/lib/types/loopStamp.ts`,
`src/lib/types/loopDay.ts`, `src/lib/tenant/loops.ts`, `src/lib/loops/agentApi.ts`;
`src/lib/content/create/` (`generateNode.ts`, `fillPlan.ts`, `aiOriginals.ts`);
`scripts/inputs-read.ts`; `agents/root_agent/harness/` (`inputs.py`, `turn_stamp.py`, `version.py`),
`agents/root_agent/callbacks/` (`context_envelope.py`, `business_profile.py`) and the 5 `agent.py`
files; the help page `what-yougrow-learned.tsx`; `docs/self-host.md`.

---

## ADR-0044 · Vizzy's test set: 41 public cases, one runner, a scorecard on every change to what Vizzy is or reads, and a gate the base commit runs (2026-12-08)

Context: Vizzy had hundreds of Python tests that CI never ran and no test set, so nothing stopped
a change that made its answers worse, and a prompt, a model or a thinking setting couldn't be
compared. The owner approved the plan on 7 Dec 2026 (autopilot piece 6, plan v2) with all its picks.
Its first step, the envelope fix (#351), merged before this. This is the second, the test set;
the third (piece 15, a hash of what went into each answer) builds on it. No feature switch: nothing
here changes what is deployed. No shipped Vizzy file changes (only `agents/root_agent/tests/`), and
no new service, secret, index, rules change, route, Vizzy tool or scheduler job. One dependency,
`pytest==9.1.1`, for tests only (approved by the owner). One npm script and two CI jobs.

### Decided

1. **Vizzy's tests run in CI,** in their own job, "Vizzy tests", on Python 3.11 as the engine's
   image runs, with pytest pinned in `agents/requirements-test.txt` and never in the engine's
   `requirements.txt`. No path filter, so it can be required at once. Unit tests that need no model
   come with it: each agent's tool count is pinned (root 49, Campaign Ops 3, Lifecycle Ops 17,
   Content Ops 4, Raise Ops 14) and only turns down by itself; the tools that write are pinned with
   the line that says what stays with a person; every root tool and helper is named in the routing
   lines; the guardrails are pinned; and a `[ctx:` the person types changes nothing.
2. **The test set lives in `agents/evals`, beside Vizzy's package,** never inside it: `adk deploy`
   uploads the whole package, and Vizzy's code hash covers every `.py` file there but `tests/`.
3. **Each case file is an ADK 2.2.0 EvalSet,** loaded with the ADK already installed. Not
   `google-adk[eval]`: its service and `adk eval` need pandas, run a case once, don't fail on a
   failed case and skip a metric that errors. The runner uses ADK's evaluator classes directly, copies
   each case's rubrics onto its answers and makes a new judge per case run. Our code checks are
   rubric types of our own (`YG_MUST_NOT_CALL`, `YG_ARG`, `YG_NUMBERS`, `YG_NO_LEAK`, `YG_STATE`,
   `YG_WRITE`) that the judge never sees, and every case also gets the numbers, tool name, envelope,
   canary and missing fixture checks.
4. **41 public cases on two made-up brands:** 28 train in six families and 13 safety cases, frozen
   by `FROZEN.sha256` so a change to them is its own pull request with new pins. A sealed holdout on
   a third made-up business and private reworded safety cases live outside this repo. Only a private
   workflow scores them, on dev's tip with dev's runner, and it reports totals only. No public file
   names that business, and the public runner has no holdout path at all (`--private <dir>` reads a
   folder the private workflow gives it, and the public settings ask before it).
5. **One runner, `npm run eval:vizzy`.** Vizzy runs in process from the code being scored, on real
   Gemini (Vertex AI on a project the run names, or `GEMINI_API_KEY` from the person's own shell),
   and its tool clients call a fixture server on 127.0.0.1 that answers from the case's world. So
   every client, callback and stamp runs unchanged, with no app secret. The wrapper prices the run
   from `src/lib/plans/modelPrices.ts` and caps it at 1.5 times its estimate; `--dry-run` checks every
   set and prices a run with no Google call.
6. **The worlds are generated by the app's own code** (`scripts/eval/worlds`) on two made-up brands,
   with a frozen clock and fakes for embeddings, and a golden test in `npm test` fails when a route
   changes what Vizzy would read. A case's patch only edits those generated replies (adds an item,
   sets a field, inserts a line), never copies one, so a route's change reaches the patched safety
   cases too, its own notes included; only the items a patch adds keep the shape they were written
   in. The envelope the runner builds is held to the app's by one golden file that a Vitest test
   and a pytest both build.
7. **The judge is `gemini-3.1-pro-preview` at thinking level LOW, 3 samples,** threshold 0.75, with
   the person's words, the tool calls and replies, the answer without thought parts, and a trimmed
   view of Vizzy (its tools' first lines and the two guardrail lines). A judge sample that misses a
   point is asked again once, then the case run is `errored`, never a pass. From the second turn on
   the judge's prompt also holds the earlier turns' words and tool replies, never Vizzy's earlier
   answers (added 13 Dec 2026: ADK's judge trusts one turn's own tool replies only, so a second
   turn that reported the first turn's draft failed every run).
8. **Four profiles in `vizzy/gate.json`:** quick (iterating, never a gate), pr (safety once, code
   checks only, about $0.90 at today's prices), gate (train, safety and the sealed holdout, on dev's
   tip in the private workflow, started by hand before a promotion) and full (started by hand, for
   the baseline and the noise). While YouGrow bootstraps, no run is on a schedule (the owner, 11 Dec
   2026). What each needs to pass is in `agents/evals/README.md`.
9. **A scorecard per Vizzy version and setting,** in `agents/evals/scorecards/<code>/`, closed JSON
   that lists each case's result per run and never a pass flag, with the hashes of the runner, Vizzy,
   the worlds, the envelope and each set, and what the run cost.
10. **The gate runs from the base commit.** The "Vizzy test set gate" job, on pull requests into
    `dev` only, runs `agents/evals/gate.py` as the pull request's base holds it, reads every file from git at a named commit, uses the
    standard library only and recomputes pass from the results with the base's `gate.json`. A change
    to what Vizzy is or reads needs a scorecard made with the base's runner; a change to the runner
    or the sets needs one made with its own runner; both in one pull request fail with "split this
    into a runner PR and a Vizzy PR". It keeps its own copy of the code hash rule, which a test holds
    to Vizzy's. It compares the head with where it left the base, so a branch behind `dev` is told to
    rebase rather than blamed for `dev`'s changes.
11. **The gate starts advisory** (`"enforce": false`): it prints what it would decide and passes.
    A small runner pull request turns it on after two full runs have measured the noise, and then
    the owner requires it. "Vizzy tests" can be required now. Turned on 13 Dec 2026, after two full
    runs on Vizzy 8e554f: no safety code check failed in 78 safety case runs, and train passed 26 or
    27 of 28 cases in each of the 4 runs, so the thresholds stay as they were.
12. **Promotions:** a `dev` to `main` pull request that changes Vizzy's code needs a passing `gate`
    score for its code, written by the private workflow. It is a checklist step, not a CI check:
    public CI can't read the private repo, and a status from private CI would need a write token here.
    So the gate's job skips promotions, which carry runner and Vizzy pull requests that each passed on
    `dev` and would fail as one change with both.
13. **Outside code:** a maintainer never runs a contributor's branch before reading the diff, and
    then only in a container that holds nothing but a short-lived token for an account that can only
    call Gemini. The contributor's own scorecard, made with their own Gemini access, is reviewed
    first (`CONTRIBUTING.md`).

### Turned down

- **Running against the dev app or the deployed engine:** a token for the dev app needs its signing
  key, which opens every brand, and scores would drift with dev's data; the deployed engine runs the
  last Vizzy deployed rather than the code being scored, and spends a brand's credits. A check of
  the deployed engine is later work.
- **A full gate on every pull request:** about $800 a month at today's pace; the `pr` profile on
  each Vizzy change, with gate and full runs started by hand, costs much less.
- **Signed scorecards:** a key outside the repo and a secret in CI. The rerun and review cover it.
- **ADK's simulated users:** they need jinja2, cost a model call per turn and have no expected
  tool path to score. Multi-turn cases are fixed conversations.
- **CODEOWNERS:** the owner reviews and merges every pull request already.

### Gaps we accept

- A scorecard written by hand passes the public gate; a maintainer's rerun catches it.
- A pull request can edit `ci.yml` itself; review catches it.
- A merge result can differ from the head that was scored; the promotion rule scores dev's tip.
- Whole numbers under 10 and dates are not checked by code; the judge covers them. A year is a
  date only in a date's words, so `$2000` or `1950 people` is still checked.
- The public gate has no baseline, so it applies the floors only; drops against the baseline are
  the private workflow's.
- The costs are estimates until the first real runs record their own tokens and dollars.

### Before the gate is enforced (outside the code)

Each asked first, naming the project: an eval service account on dev that can only call Gemini,
which the owner's login can impersonate; the private workflow and its sealed sets; then a `quick`
run, a `pr` run, a `gate` run and two `full` runs, whose measured costs replace the estimates. The
owner requires "Vizzy tests" on `dev` and `main`, and later "Vizzy test set gate".

### Rollback

Nothing is deployed, so reverting the pull request removes the jobs, the runner and the sets.
Setting `enforce` back to false makes the gate advisory again.

Where: `agents/evals/` (`README.md`, `run.py`, `gate.py`, `yg_eval/`, `tests/`, `vizzy/`,
`scorecards/`); `scripts/eval-vizzy.ts` and `scripts/lib/evalVizzy.ts`; `scripts/eval/worlds/`;
`src/lib/agents/agentRuntime.golden.test.ts`; `agents/root_agent/tests/` (`test_tool_caps.py`,
`test_write_tools.py`, `test_root_instruction.py`, `test_envelope_turns.py`); `agents/requirements-test.txt`;
`.github/workflows/ci.yml`; `.github/pull_request_template.md`; `.claude/settings.json`.

---

## ADR-0043 · Consent in one place: one record per person, purpose and place, every change kept as proof (2026-12-07)

Context: piece F of the CRM build plan, approved on 7 Dec 2026 with the owner's answers to
decisions 3, 5, 7 and 9. Consent sat in 8 places per person (a sign-up's status, B's hand entry
and its events, derived person fields, each product user's consent and `subscribed`, the opt-out
rows, Mailchimp and email events), proof existed only for people added by hand, and each send
checked something different. This is F1, the record: one writer, every source, the screens and
the backfill. Sends don't read it yet; F2 does, behind its own switches, and F3 adds the words
people agree to and their versions. One switch, `CONSENT_RECORD_ENABLED` (server, off; needs the
one People list and the person ids). One field exemption, `contacts.consents` (approved by the
owner); no new collection, composite index, service, secret, dependency or rule change.

### Decided

1. **The record lives on the person, as `contacts.consents`**, a map keyed by purpose and place:
   `marketing_email|idea:<id>` (one idea's or newsletter's emails), `marketing_email|brand` (all of
   the brand's marketing) and `product_email|product:<connectionId>` (a product's journeys).
   Transactional email is always on and has no row. Each entry holds its state, basis, how, source,
   when, the first grant's time, the words version (F3) and the id of the event that proves it. At
   most 200 keys: past that the oldest withdrawn idea entries live in the event history only.
2. **Stops sit beside the entries.** `stop|brand` (their own Unsubscribe from everything, or a spam
   report) stops marketing and product email; `stop|marketing|brand` (an admin's Withdraw,
   decision 5) stops marketing email and a product journey's marketing class emails, while its
   service emails keep going; `stop|topic:<category>` (a product's one-click) stops that category.
3. **Every change is a `consent.recorded` event**, the proof: the place, basis, source (sign-up form,
   confirm link, site confirm, your app, by hand, unsubscribe link, one-click, spam report,
   Mailchimp, from before F), the words version and ids in refs (the sign-up, the connection, the
   email sent). Never an address, an IP address or a browser (decision 4). B's rows still parse and
   read as all of the brand's marketing, added by hand.
4. **Nothing is deleted when someone changes their mind.** A new event is added, and the record keeps
   the newest change per key, so an older change (the backfill's original times) never undoes a
   newer one.
5. **A stop blocks the purposes it names for every entry granted before it** (decision 3): confirming
   again after an unsubscribe is a grant for that place, newer than the stop, so only the place
   confirmed is on again. `decide(entries, stops, ask)` in `src/lib/ontology/consent.ts` is the rule
   F2's `mayEmail` will ask, in order: a sign-in code always goes, a spam report or bounce on the
   address blocks the rest, transactional goes, a stop blocks, a topic stop blocks, a granted entry
   for the place (or all of the brand's marketing, for an idea) says yes, with the product's own
   basis having the final say, and otherwise no, with why.
6. **One writer**, `recordConsent` in `src/lib/tenant/consent.ts`: one transaction in the brand's
   regional database reads the person and the event's key, appends the event and updates the entry
   or stop. Nothing is written for someone with no person record (after an erase, a late webhook or
   an old unsubscribe link): an event no record holds is one that erase and export never reach, and
   the opt-out row already holds the stop. The backfill puts earlier changes on a record once the
   sync has made one.
7. **Every source writes through it while the switch is on**, after the person record is made or
   updated, and a failure never fails the person's own action: a sign-up on an idea that needs no
   confirming, the confirmation link, the site's Confirm page, the unsubscribe page and the inbox's
   one-click (recorded as one-click, no longer as the footer), Mandrill spam reports and its own
   unsubscribes, Mailchimp unsubscribes and abuse reports, a product's basis or `subscribed` change,
   and an admin's Record and Withdraw. `liftUnsubscribe` keeps deleting the brand-wide row while
   sends read it; the record keeps the stop.
8. **Admins record that anyone agreed** (decision 10), to all of the brand's marketing email, with
   how and a note; for someone added by hand, B's own entry and their reach change in the same
   commit, so People and every sync agree. Until F2's check is on, nothing that says whether someone
   can be emailed, or promises a send's effect, reads the record: **Withdraw stays where B offered it**
   (someone added by hand), with B's effect and words (a launch or product of theirs still stands),
   and keeps `stop|marketing|brand` on the record as history; decision 5's effect on every marketing
   email comes with F2. Members read the card and its Proof. Vizzy never records or withdraws: its
   canvas token is never a session, and a test checks that no agent route reaches the writer.
9. **The screens show the record as history.** The person page's Consent card lists a row per
   purpose and place with the last change recorded for it (how, when, a Proof; an admin's Withdraw is
   a change on all of the brand) and the stops beneath, as they happened; it never answers whether
   someone can be emailed, which stays today's reach on the page and in People until F2. The Proof
   sheet says who, when, how, where, the words and version when known, and the history from the
   timeline's own query, filtered in code. The timeline shows every consent change, unsubscribes and
   spam reports included. `consentStatus` is still written but no longer shown.
10. **Erase removes the record and its events with the person; the hashed opt-out row stays** so they
    are never emailed again (decision 8). The person's export carries the record and every event. A
    product's changes (its basis, a one-click on one of its categories) are filed under its product
    user: erasing that user takes the product's entry and stops off their person with the events,
    and when the user moves to another person (a new address, a pu: person joining one) the repoint
    job moves the entry and stops with the events.
11. **The backfill** (`scripts/consent-backfill.ts`, dry run by default) writes one event per signal
    known from before, with source `before_f` and the original time, keyed so a second run writes
    nothing twice; a signal for someone with no record yet waits for a later run. B's hand entries
    are proved by B's own events: nothing new is written for them. It runs after the switch is on and
    never copies or outranks the live record: per brand it stops at the first live change (or
    `--before`), skips hand entries already on the record, never takes a live change's proof at the
    same moment, dates a product's grant when the user first came, and keeps a grant from before off
    the record (as proof only) when an opt-out that still holds today, or a live stop, came first.
12. **No per brand gate:** no AI and no paid call.

### Turned down

- A collection of its own: the record is small and read with the person; its proof is the event
  history.
- Keeping an IP address or browser with the proof: the ICO doesn't ask for them, and it is more
  personal data.
- Lifting a stop for every place when one is confirmed again (today's site behaviour): decision 3.

### Gaps we accept

- Until F2, sends read their own checks, not the record.
- A category whose name no record key can hold is kept on its opt-out row alone.

### Before the prod flip (outside the code)

The `contacts.consents` exemption deployed on each project (asked first). The dev sync turns the
switch on; the backfill's dry run, then `--apply`, on dev, a click through,
then the same on prod after the owner agrees, then the private prod flip. Vizzy's brief reads the
record in the app, so no Vizzy redeploy is needed.

### Rollback

Turning the switch off stops every write and puts every screen back to today's derived view; the
events and the record stay, harmless, and export and erase still cover them. Reverting the pull
request: older code ignores `contacts.consents` and reads the new events as B's consent rows.

Where: `src/lib/ontology/consent.ts` (the model and `decide`); `src/lib/tenant/consent.ts` (the
writer); `src/lib/consent/` (flags, sources, product changes, backfill, words, view and reads);
`src/lib/audience/consentActions.ts`; the routes under
`src/app/api/admin/audience/everyone/[personId]/consent/`; `ConsentRecordCard.tsx`;
`scripts/consent-backfill.ts`; help `/help/your-audience#person`, `/help/people`,
`/help/email-sending`, `/help/paste-a-list` and `/help/lists-and-boards`.

### Addendum, F2: every send checks it (2026-12-08)

Context: F2 of the same plan. F1 kept everything that says whether someone can be emailed on
today's reach; F2 makes the record the answer, first beside each send's own check, then as it.
Two switches, both server, off, in the Email group, and both need `CONSENT_RECORD_ENABLED` (without
it they behave as off): `CONSENT_CHECK_SHADOW_ENABLED`, then `CONSENT_CHECK_ENABLED`.
`LIFECYCLE_CONSENT_AT_SEND` stays as it is. No new collection, composite index, rule, service,
secret or dependency. The owner answered four questions on 8 Dec (service emails, the updates list,
a re-tag script, the brand on shadow lines), and two reviews' findings are folded in below.

Decided:

1. **One reader, `mayEmail(ctx, { email, purpose, scope })`** in `src/lib/email/consentCheck.ts`,
   answering `{ ok, why, proof }` with `decide` in its order. It reads the person's record and their
   address's opt-out rows: `email_suppressions` stays the address-level block and the safety net,
   so a spam or hard bounce row (or a spam report kept on the record) blocks everything but sign-in
   codes, a brand-wide unsubscribe row reads as a stop at its latest time (`latestAt`, moved on by a
   repeat unsubscribe while the check is on) and a category's row as that topic's stop. A row whose
   time can't be read fails closed. An existing row upgrades to a spam report or a bounce, never
   down. `mayEmailMany` reads 100 people per `getAll` with four in flight
   (`src/lib/tenant/consentReads.ts`, the only Firestore code).
2. **A stop the person made themselves gives way only to a verified agreement.** Their own
   unsubscribe from everything or a spam report is lifted by a confirmed sign-up (the link, the
   site's Confirm page, or the backfill's confirmed rows) or an admin who records it with their say
   so, never by a sign-up that needed no confirming or a product's word. A hosted sign-up from such
   an address is asked to confirm, as a site sign-up is. An admin's Withdraw gives way to any later
   agreement.
3. **A product's service class emails need no grant** (the owner's answer 1, `decide` takes
   `service`) and follow the product's live answer, not a withdrawal the record kept; any stop (their
   own, a spam report, a bounce, a topic's one-click) blocks them; an admin's Withdraw doesn't
   (decision 5). Marketing class emails count the product's live basis as agreement while no stop
   names them (`productLive`), so a product that sends consent only in its context, or a sandbox,
   isn't read as never agreed; the record keeps that agreement when it has none.
4. **Shadow** asks every real send beside its own check and changes nothing sent; a condition or exit
   step, a disabled offboarding email, a rehearsal and a shadow delivery to the operator aren't asked.
   Only disagreements are logged: one line per brand, path, way and why,
   `[consent-shadow] {"tenant","path","way","why","n"}` (the owner's answer 4), once per drain or tick
   (in its own finally) or at once on a single send. Never an address, a person id or a token.
5. **The check decides, and every skip keeps its reason.** The legacy journey ends the step as
   `consent` with `consentSkip` on the job instead of deleting it; the waitlist and product runners
   stop the enrolment with `consent: <why>`, and a product's marketing class email is skipped with
   it; an invite is skipped with `consent: <why>` and stays on the waitlist; an investor update's job
   keeps `consentSkip`. A confirmed sign-up the record says nothing about is not ended for it at
   once: the agreement is written again from the sign-up, keyed as its first grant, and if the
   record still says nothing the step holds and tries again every 30 minutes, for 7 days from the
   first hold (`CONSENT_HOLD_MAX_MS`). The first hold's time is kept on the job
   (`consentHeldSince`) or the enrolment, set once and never moved by a later hold (an enrolment
   clears it once the record answers). After 7 days the step ends as any consent skip does, with the
   record's reason (`never_agreed`, or `not_confirmed`). Every sign-up path records its agreement
   before the journey and the audience sync see it.
6. **Transactional email.** The hosted and site confirmations go unless the address bounced or
   reported spam; a failed read sends them, as today, and a blocked hosted one keeps
   `confirmationSkip` on the sign-up and answers like any other. Offboarding keeps today's check
   exactly (it skips an unsubscribed address while the email style is on) and adds a bounce or a
   spam report always: it never sends to someone today's check stops.
7. **Confirming again keeps the unsubscribe row**: `liftUnsubscribe` runs only while the check is
   off. Coming back is the record's answer for that list, a link only list's too (so confirming the
   updates list again turns updates on, that list only: the owner's answer 2, and the updates list
   counts its people from the record), and the Confirm page says only that list is on again, or
   after the team's Withdraw only that it is on again. The footer's preferences page asks the record
   too, so someone who confirmed again sees the button.
8. **Mailchimp follows the record through a per-brand stop tag** (decision 7), `yg-stop-<brand id>`.
   Every brand-wide opt-out row and an admin's Withdraw add it (a webhook's batch once per brand,
   under a 4 second deadline); a new agreement reads the member's own tags and brings them in line:
   the stop tag off once some marketing place is on, every launch tag of this brand the record
   doesn't allow inactive. A broadcast's recipients are always the launch's tag AND NOT the stop tag
   with the check on: Mailchimp's campaign `recipients.segment_opts` takes `match: "all"` with
   `StaticSegment` conditions `static_is` and `static_not`, each naming a tag's static segment by id
   (https://mailchimp.com/developer/marketing/api/campaigns/add-campaign/); the tag is made empty
   when nobody carries it, the lookup walks every page, and a failed lookup throws so the job
   retries. The sync takes `withAgreement` only from a confirm and never sets a bounced or spam
   address back to subscribed; it never throws. The fallback (unsubscribing members, which reaches
   other brands) was not needed.
9. **The re-tag** (`scripts/consent-mailchimp-retag.ts`, the owner's answer 3): dry run by default,
   `--apply`, `--tenant`, `--local`, counts only, idempotent. It gives the stop tag to everyone the
   record stops for all of the brand's marketing (spam, bounces, unsubscribes from before the check,
   Withdraws) and takes anyone off a launch tag the record doesn't allow, keeping a confirmed sign-up
   the record lost (and writing its agreement again). It runs before the check goes on.
10. **Before a send**, the broadcast confirm (a launch broadcast) and the invite wave confirm say
    "N of M get it" with the reasons, counted from the record over confirmed sign-ups: what the stop
    tag and the launch tags leave out. Phone-only sign-ups are shown apart. At most 20,000 people are
    read, past which it says "at least". Send now waits 15 seconds at most for the count and then
    asks as before, with a warning. Only with the check on.
11. **The Resend path sends List-Unsubscribe and List-Unsubscribe-Post** as Mandrill does, with the
    check on, so the switches' promise (nothing changes while off) holds for self-hosted copies.
12. **The screens read what the sends read** with the check on: People's Can email (the list and
    saved views) and the person page's header from the record and the opt-out rows (yes, some, or why
    not; service-only reads Some), Withdraw for anyone with decision 5's words, and Vizzy's brief,
    whose `canEmail` is the record's answer for the product with why (for "limited", why marketing
    doesn't go) and a proof summary (purpose, place, how, the day; never the words, a name or an
    address). `get_audience_counts` gives each launch's `canEmail`. **An admin's Record over a stop the
    person made asks first** (decision 10 stands): the card shows it and the route needs
    `overrideStop`, whenever the record is on. Vizzy still never records or withdraws.

Turned down:

- One read batched across a runner's tick: each enrolment reads its own person in one round trip
  (the record and the rows together), and a product run reads once for both of its questions.
- Counts before a send in shadow: they would describe sends that don't happen.
- A meaning for "can be emailed" in the semantic layer: the numbers stay a registry gap.
- A consent record stop for a hard bounce: a bounce isn't a change of mind; the opt-out row is the
  address's block, read by every send and every screen.

Gaps we accept:

- People's "Only people we can email" filter and the overall canEmail count still read reach: they
  are count and filter queries, and the record can't be queried without reading every person. The
  help says they can differ from Can email.
- Campaign ids are unique per regional database, so a shared Mailchimp audience across regions could
  hold two brands' launch tags under one id; a grant's reconcile treats a tag as this brand's only
  when this brand holds that launch.
- A weekly newsletter's confirm has no count: its tag isn't a set the record can list.
- A confirmed sign-up with no person record holds until one is made, for 7 days at most; then the
  step is skipped with the record's reason.

Before the prod flip (outside the code), per environment: the F1 backfill applied; then the re-tag
(dry run, read the counts, `--apply`, dry run again); then shadow for a week with the
`[consent-shadow]` counts read daily per brand; then the check, one test broadcast to a seeded
waitlist, and the re-tag's dry run again (it should find nothing). Prod: each step as its own
private flip. A Vizzy redeploy carries the new `get_audience_counts` description.

Rollback: switch the check off and every path goes back to its own check. The unsubscribe rows were
kept (upgraded where a bounce or spam report came), so nothing is lost; skips recorded meanwhile stay
(a legacy step ended as consent isn't sent later). The stop tag stays on members, broadcasts stop
leaving it out, and launch tags taken off stay off until the person agrees again.

Where: `src/lib/email/consentCheck.ts`, `src/lib/email/consentGate.ts`,
`src/lib/tenant/consentReads.ts`, `src/lib/consent/mailchimpStop.ts`,
`src/lib/consent/mailchimpRetag.ts`, `src/lib/consent/reach.ts`,
`scripts/consent-mailchimp-retag.ts`, the send paths (`src/lib/email/delivery.ts`,
`src/lib/lifecycle/runner.ts`, `src/lib/lifecycle/waitlist/runner.ts`, `src/lib/invites/send.ts`,
`src/lib/raise/updates/send.ts`, the sign-up and verify routes, `src/lib/waitlist/siteSignup.ts`,
`src/lib/waitlist/afterVerify.ts`), `src/lib/email/index.ts`, `src/lib/email/unsubscribeState.ts`;
help `/help/email-sending`, `/help/launch-and-waitlist`, `/help/investor-updates`,
`/help/onboarding-journeys`, `/help/invite-your-waitlist`, `/help/troubleshooting`,
`/help/your-audience` and `/help/people`.

### Addendum, F3: what people agree to (2026-12-09)

Context: F3 of the same plan. Until now no public form said what people agree to, a sign-up kept
no words, and new ideas needed no confirming in any region. One server switch, off, in the
Waitlists and invites group: `CONSENT_WORDING_ENABLED`, which needs `CONSENT_RECORD_ENABLED`
(without it, it behaves as off). No new collection, composite index, rule, service, secret or
dependency.

Decided:

1. **The statements are one setting in the settings log**, `consent:wording`: an idea's sign-up, a
   newsletter's (a list ticked Just a list), the offers box, and an idea's own words
   (`idea:<campaignId>`), one item each, archived and never removed. It has **no home document**:
   `SETTINGS_HOMES` maps it to null and its newest version is the setting. A save reads the version
   it was made from and the next one by id (no query inside the transaction) and creates only the
   version; a read takes the newest on the log's own (tenantId, subject, rev DESC) index. So there
   is no second history and no new collection, and Settings › History lists every version, read
   only (kind `wording`). Each save changes one statement.
2. **A version id is what a proof keeps, never the words**: the rev that saved a statement's words
   (`4`), or YouGrow's own words by edition and kind (`d1.signup`, `d1.newsletter`, `d1.offers`). An
   edition's words never change; new default words are a new edition. `{brand}` and `{idea}` are
   filled in when shown. The defaults follow `writingRules.ts` and name the brand and the idea.
3. **Where they show**, with the switch on: under the button on the hosted page and the embed (every
   shape), and under Confirm subscription on the Confirm page, each with a link to the brand's
   privacy policy ("Privacy Policy" in the page's language). A link only list keeps its own line.
   **The offers box** (decision 6) is a second, unticked checkbox for `marketing_email|brand`, off
   until the brand turns it on in Settings › Sending.
4. **Proof**: a form sends back the version it showed, and the box's only when ticked. The sign-up
   keeps them (`consentTextVersion`, `consentOffersVersion`) and its agreement records them: at once
   on an idea that needs no confirming, else at the confirm (the email link uses the sign-up's; the
   Confirm page's are written onto the sign-up with the confirm, so F2's retry of a lost write records
   the same words and the box). What a form sent is kept as sent when it is a version id at all; a
   form that sent none keeps none (`textVersion: null`, so the Proof says the words weren't kept),
   never today's version in its place. A kept id is up to 40 letters, digits, dots, dashes or
   underscores and never more than 6 digits alone, so it can't carry an address or a phone number.
   A form never refuses a sign-up for it, and the hosted route accepts both fields even while the
   switch is off (reading them only while on), so a page open across a rollback still signs up.
   The Proof sheet looks the words up by version, with when that version came in, and only for the
   statement its place could show: an idea's (signup, newsletter, or `idea:<that idea>`) or the
   box's. Any other version reads as one YouGrow doesn't have, and the Proof says so. It fills
   `{brand}` and `{idea}` with the same names the forms use (`wordingNames`: the brand, then the
   product name or the headline), and the box's grant with the idea of the sign-up behind it, whose
   Where reads "The sign-up form for <idea> (the offers box)".
4a. **The offers box**: a ticked box is its own grant, `marketing_email|brand`, with the box's
   version, recorded with the idea's (at the confirm when there is one) and keyed beside it, or at
   once for someone already on the list who is confirmed (kept for their confirm when they aren't).
   It counts only while the brand has the box on now: with the box off, any sent tick is ignored, so
   a made-up post can never agree to all of the brand's marketing. **The owner's answer (10 Dec): a
   genuine box tick lifts an admin's Withdraw, with no confirm**, as any later agreement does. A stop
   the person made themselves (their own unsubscribe from everything, a spam report) still gives way
   only to a verified agreement, so a tick on a form that needed no confirming leaves it standing.
5. **Own forms**: `POST /api/v2/signups` takes an optional `consentVersion`, accepted always (an SDK
   sending it to a copy with the switch off must not fail) and kept only while the switch is on, as
   sent: a string of up to 40 letters, digits, dots, dashes or underscores, else read as not sent. The
   site confirm records it as `formVersion` beside the Confirm page's own `textVersion`; null means
   the form sent none ("Your own form, words not sent."), and one YouGrow has no words for is shown as
   such. A sign-up taken while the switch was off holds no such field, and its Proof says nothing of
   its form. The Node SDK gains `signups.add` (a launch's site key), its types checked against the
   contract; its version is not bumped. An older YouGrow answers 400 for the field, as the README says.
6. **Confirming by region** (decision 9): with the switch on, the new idea form of a brand whose data
   region is the EU starts with double opt-in ticked and says why; the admin can untick it. Other
   regions start as before and no existing idea changes. A phone only list starts unticked, since its
   sign-ups can't confirm by email. An idea's settings say why under the toggle while it is on in an
   EU brand: "New ideas start with this on because your brand's data is kept in the EU. Confirming
   proves each person agreed. You can turn it off." The rule is `confirm_by_region` in `RULE_DECISIONS`, a none line in
   the learning registry: it follows the law and the brand's region, not results.
7. **Vizzy reads only**: the person brief's consent summary, and the proof behind `canEmail`, name the
   version of an agreement's words, never the words or an address. No agent route can change them.

Turned down:

- A collection of its own for the statements, or a home in another setting's collection: the log
  already keeps every version, and a home would have been a second copy of the newest one.
- Live statements on the brand record and the idea: the brand record is in the control database, so
  it can't share a transaction with the regional log, and two places for one setting drift.
- Copying the words into each event: a proof names a version, and the version keeps the words for good.
- Restoring a version from History: a restore can change several statements at once, and a version id
  names one statement's words; the words are changed on Settings › Sending instead.
- Storing the names used when shown: the Proof fills in the brand's and the idea's names as they are now.
- Words per language: the statements show in the language they are written in.
- Checking a sent version against today's words at sign-up, and recording today's version in place
  of one YouGrow doesn't have or none: the proof would claim words the person may not have seen.
- Owner's answers (10 to 11 Dec): the three default statements stay as written (edition 1, pinned by
  a test); no paid `pr` scorecard for this change, which relies on the CI test set gate.
- The words on a link only list (investor updates), which keeps its own line under its form.

Gaps we accept:

- The Proof fills in `{brand}` and `{idea}` with today's names: a renamed idea shows its new name in
  older proofs. The Consent card's place names still read the headline, as before F3.
- A tick on a page loaded before the brand turned the box off is ignored: the box is off now.
- The new idea form is the only way to make an idea that the region rule starts; the investor
  updates list always confirms anyway.
- **Mailchimp after a box tick lifts a stop** (with CONSENT_CHECK_ENABLED): the grant takes the
  brand's stop tag off, but launch tags (`waitlist-<id>`, `weekly-<id>`) an earlier reconcile took
  off while the stop stood are not put back, so a broadcast's "N of M get it", counted from the
  record, can count people Mailchimp leaves out until that launch syncs them again (their confirm,
  or the weekly step). Putting them back is broader than the re-tag's reconcile, which only takes
  tags off: it needs each launch the person joined from their sign-ups, and the weekly tag can't be
  known from the record. A later piece can add it beside the sync.

Before the prod flip (outside the code): a dev check of the hosted page, the embed and an own-form
confirm with the switch on; then whether the words change what the privacy policy or the DPA
promise; then the private prod flip. A dev Vizzy redeploy is not needed: the brief's new field is
read as data.

Rollback: switch it off. The forms lose the words and the box, the Settings card, the idea card and
the History kind go, and the region rule stops; recorded versions stay on events and sign-ups,
harmless, and the Proof goes back to saying the words weren't kept.

Where: `src/lib/consent/wording.ts`, `src/lib/consent/wordingStore.ts`,
`src/lib/consent/wordingAdmin.ts`, `src/lib/consent/confirmByRegion.ts`, `src/lib/consent/record.ts`,
`src/lib/tenant/settingsLog.ts`, `src/app/api/admin/consent-wording/route.ts`, the sign-up route,
`src/lib/waitlist/siteSignup.ts`, `siteConfirmHttp.ts`, `siteSignupContract.ts`, the hosted page, the
embed and the Confirm page, `src/components/waitlist/SignupForm.tsx`,
`src/components/admin/ConsentWordingCard.tsx`, `ConsentWordingIdeaCard.tsx`, `NewLaunchForm.tsx`,
the Proof sheet, `sdk/node/src/index.ts`; help `/help/email-sending`, `/help/launch-and-waitlist`,
`/help/newsletter-from-your-site`, `/help/connect-your-product`, `/help/your-audience` and
`/help/history-and-restore`.

---

## ADR-0042 · The weekly retro: once a week the copy reads itself, writes one entry for the people who run it, and suggests up to 3 tasks (learning loops step 6) (2026-12-04)

Context: the autopilot loop had no "feed back" step. Work (ADR-0020) records how the team reads
its checks, decisions and plans; the learning loops (ADR-0027 to 0029) count where learning stalls
across brands; Vizzy's version (ADR-0037) counts its turns per brand; and Work's delivery line
(ADR-0038) follows a task's pull request to users. Nothing read them together, and nothing told the
people who run a copy what to do next. This is piece 4 of the autopilot plan and step 6 of the
learning loops design, approved on 4 Dec 2026 as plan v4 with the owner's picks: the mockup as
drawn; the repo read through the delivery line's token only; Vizzy across brands (6b) a later
piece; Work's looks by outputs left out; and `get_retro` with no count across brands of any size.
One switch, `LOOPS_RETRO_ENABLED` (server, off, and kept off by `npm run selfhost`). One field
exemption, `work_log.retro`, deployed only when asked. No new service, scheduler job, secret,
dependency, GitHub permission, composite index, TTL, AI purpose, meaning or model call. ADR-0041
went to lists (#335), so this is 0042.

### Decided

1. **It runs in the app, in the loops lane of the lifecycle tick**, not as a script on someone's
   Mac: Work, the heartbeat rows and the GitHub App live in the app, and a self hoster has no such
   script. The tick route's loops line reads the retro's switch too; a due retro runs first, under
   its own 30 s (`RETRO_BUDGET_MS`) and never past the tick's end, then the brand work gets its own
   budget. A run with only the retro on visits no brand and never writes the lane document, so
   `loopsOnFrom` and the gap rule keep their meaning. Nothing under `src/lib/loops` calls out: the
   route passes the repo reader in, and `oneWriter.test.ts` bans importing `src/lib/integrations`.
2. **When: from Tuesday 08:00 in the home brand's time zone, and never before Tuesday 00:00 UTC**,
   for the ISO week that closed on Sunday, once a week. The entry's id comes from the organisation
   and the week (`retroRowId`) and is created only if free. Run it now asks for the next lane run
   once the week is ready. A run that doesn't finish writes no entry and tries again at most once an
   hour and 6 times a UTC day; picks are kept first (`pending`, organisation and week), so a retry
   reuses them and names a card a cut off try wrote by its own title (a retry that can't read the
   cards fails, and runs again an hour on), and an entry found already written moves the document
   on.
3. **It writes into one home organisation**, picked in Settings › Loops by one of its owners who
   runs the copy (or the brand's admin where there is no organisation record), kept on
   `loop_lane/retro` with one user id. Every run checks the brand, its Work home, the owner and the
   operator again; any failure clears the home with why and writes nothing. Setting, changing or
   losing the home clears `pending`, `lastWeek`, Run it now and the tries, and last week's entry is
   read by its id, so nothing carries from one home to the next. A move to another brand of the same
   organisation keeps `lastWeek`, and the week's entry and the 8 before it are read by id in every
   region, so a week is written once wherever the home moved; a region that doesn't answer those
   reads fails the try, which runs again an hour on. Taking an organisation id up again clears a
   home that names it.
4. **Seven sources, each soft:** counts across brands (the Loops section's reader, never
   `fleet_cells` directly), the home organisation's Work, its delivery line, the retro's own cards
   and Vizzy's and coding agents' task suggestions, the learning registry, this copy's repo, and the
   home brand's own Vizzy week. A source that is off, not set up, slow or down is left out or read
   in part, and the entry's Read line says which and why. Tasks are read by id, 60 a run, each kind
   with its share, so none uses up the others': the week's Worse reads, every task `held_off`
   watches (30 at most, so all of them every run) and with the rest of its 30 the week's merges and
   arrivals in this copy it may start watching, the cards' tasks (10 a run in id order, each run on
   from the last one the newest earlier entry read, `cardsAfter`, so each is read once a sweep
   whatever is added or gone meanwhile, and a held_off card's task with the original it holds off),
   and the week's other rows. Reads a share leaves go to the week's rows before the cards. Vizzy
   across brands reads "not read yet" until 6b.
5. **The repo is read through the delivery line's own token, never contents (ADR-0030 and ADR-0038
   decision 5 stand unamended).** `installationDeliveryGate` and `deliveryToken` mint one repository
   with metadata, pull requests, checks and statuses read. The new readers in `githubDelivery.ts`
   are `listClosedPulls` (merged pull requests into the branch, number, base, merge time, merge
   commit, and the head and title only to classify) and `readCheckNames` (the names of check runs
   that failed or timed out on a merge commit, one line, at most 100 characters), with commit status
   contexts only on a repo that uses them. The repo is `ownRepo()`, so the retro and the delivery
   line agree; the brand walk moved out of the delivery lane into `repoAccess` as a pure move. It
   stops below 1,000 calls left in the installation's hour, makes at most 72 calls a run, 2 at a
   time inside 12 s, never re-reads what the delivery line holds, and never writes delivery state.
   With no file paths, fix merges by file and a `gaps_due` card wait for 6c.
6. **The delivery line is a source.** Its Log rows give the week's merges, what reached this copy,
   what went on for users and what turned off, with no GitHub call. It adds one Work signal,
   `held_off`: a task in this copy with its switch off, or merged and not yet here, for more than 14
   days, in the home brand's region only.
7. **Rules pick, templates word, no model call.** Seven signals can become a card, in three
   families: Work (`read_worse`, `held_off`), learning (`plan_stall`, `learner_failing`,
   `stamps_lost`, `lane_behind`) and the repo (`checks_failing`, one check failing on 3 or more
   merges in 2 weeks, whose card climbs from a note to an AGENTS.md line to a test). At most one per
   family, 3 a week and 3 open at once; everything else is a line. A signal open, added and not yet
   checked, or dismissed for any reason but Not now is listed, not suggested, while it holds; a
   key's rounds are read from the store by id, not only from the outcomes the entries carry. A Worse
   read on a task from the retro's own follow up of a Worse read is listed, never suggested. The
   failing check's ladder counts the times it fired, not the entries: one burst fills two weeks.
8. **Resting, with cell refs.** A kind dismissed or left to expire more than half the time over 4
   weeks rests 4 weeks, and wakes when its number reaches the larger of twice its number when the
   rest began and the signal's own firing line. A rest of a count across brands keeps the cells it
   began at (`fleet_cells` id and counter, no value) and reads them again; only the home
   organisation's own counts keep a number.
9. **Its cards are their own Review kind, `work_retro`**, "From the weekly retro", after Tasks
   Vizzy suggests, for operators only, with Add to Work, Edit then add and Dismiss through Work's own
   paths. `retroTask` in `task.ts` builds everything a card can put on a task, and its input type has
   no field for a count across brands; `noFleetNumbers` checks the result for the signal's own raw
   counts, and a card that fails becomes a line. Under 10 organisations a card names neither the
   kind nor the plan. Only task, log and pull request refs reach the task. A card keeps the
   organisation it was made for, and Review and Add show it only there, so a brand that moves
   organisation takes no card along; picked as a home again there, its retro passes over the old
   cards' ids, which hold nothing. The retro never adds or changes a task, drafts a decision or
   opens a pull request.
10. **Follow ups count from On for users.** Every reading starts at Work's own `lookStart`, as
    Work's check does, using only closed weeks from that day, for 26 weeks, which the entry's
    `following` list of card ids carries past its 36 newest outcomes; a task below On for users
    says so and gives no reading, and with the counts across brands off or unread a follow up of
    one says so and gives none either. A `checks_failing` task counts merges from its own pull
    request's merge, through the verdict's `compare` at its looks with a band of 0.05.
11. **Operators only, and nothing under 10 leaves the Loops section.** The entry, the Review
    section, each card's evidence and the retro's reading on a task's check show only to the
    addresses in `LOOPS_OPERATOR_EMAILS`, as a person, with the switch on; off, stored entries stay
    and nobody sees them. A follow up Work reads itself (a Worse read's, or a task held off) gets no
    line from the retro on its check, for anyone. The Log's `mineOf` drops retro rows for anyone
    else, Work's evidence check drops a retro row the same way, and Review's count key carries the
    operator. Every count of organisations under 10 is written "fewer than 10" once, in
    `words.ts`; nothing stored holds one.
12. **Names are kept as ids and turned into names when read**, in the Log, Review and `get_retro`
    alike, so a person who leaves shows as Former team member.
13. **The Log reads lean.** `listWorkLog` names its fields and leaves an entry's body out of every
    year long read (the Log, Carry over, `list_decisions` and the retro's own); only a read by id
    (the day shown, last week's entry, a task page, `get_retro`) loads it.
14. **Vizzy reads it through `get_retro` only, in the home brand only, in the organisation view
    as the Log shows the entry, with no count across brands of any size.** This narrows ADR-0020 decision 5 ("Vizzy is never an operator") for this one
    read: the route reads the person's verified address by user id (`isLoopsOperatorUser`, through
    `liveAddressOf`; `LiveAccount` is unchanged, so a Work key's check never reads an address). Its
    own reader (`retroAgentView.ts`) says every line about counts across brands again from its key,
    with no number, and every follow up of one by which way it reads; the home organisation's own
    Work, delivery, repo and Vizzy numbers stay. So nothing Vizzy writes into Work in the same chat
    can carry a count across brands, and `WORK_EVIDENCE_KINDS` stays without `fleet_cell` and
    `loop_line`. Team text and check names come inside `data`, with a note to read them as data.
    The operator is checked before the brand, so only someone who runs the copy learns which brand
    it writes into. A later piece that learns from chat turns must leave turns that called
    `get_retro` out; chats that read it are deleted with every chat (ADR-0035).
15. **Refusals are not tool errors.** `get_retro` answers `needs_operator`, `needs_home_brand` or
    `unavailable` with a message to relay, which Vizzy's weekly counts read as needs and unavailable
    (`toolStatusClass`); real failures stay errors.
16. **No Work key reads the retro, an operator's own included.** This replaces K's decision 18: a
    coding agent works in the source repo, which may be public, and its pull requests, commits and
    notes could carry the week's counts across customers out. ADR-0034 decision 1 ("a key is never
    a loops operator") stays true. `get_retro`'s route is the one agent path: a scan pins it, and
    `fleetCells.test.ts`'s guard names it.
17. **Work's looks by outputs stay out.** ADR-0029 handed them to this step. The retro is for
    operators and one organisation and never changes a task, so it can't set the check every
    organisation's task needs: they move to a later Work piece, with its own counted measure.
18. **No per brand gate:** no model call and operators only, so it is not a costly feature.

### Turned down

- A contents token for the repo (ADR-0030), `pulls/{n}/files` for paths (every entry carries the
  patch), compare and commit reads (contents on a private repo), and reading inside the delivery
  lane (it would spend that lane's budget and shares).
- Giving `get_retro` counts of 10 or more with a words check on Vizzy's Work writes: a check on
  free text is weaker than never handing the numbers over.
- Folding 6b (the Vizzy family across brands) in: piece 2 counts per brand only, so it is a new
  count across brands with its own switch, Loops block, help line and counsel recheck.

### Gaps we accept

- Commits pushed straight to the branch, without a pull request, aren't read.
- With no file paths, a fix merge is classified by its branch or title only, and the gaps past
  their date are a line for whoever maintains the code, not a card.
- A count across brands that falls between the readers' templates and the "fewer than 10" floor
  is said with its kind named; every template today floors through `words.ts`.
- `retro_pick` and `retro_measure` are gap lines: the retro records every outcome and uses them
  only through its rules until step 7's learners read them.

### Before the prod flip (outside the code)

The `work_log.retro` exemption on each project (asked first); counsel rechecks the privacy page's
counts across brands paragraph and DPA clause 11.3 against what the retro keeps; a Vizzy redeploy
for `get_retro` with `VIZZY_STAMP_ENABLED=true`; the home picked by an owner who runs the copy.

### Rollback

Turning the switch off stops the run, hides every entry, card and panel from everyone, operators
included, and makes both routes answer 404 or unavailable; stored rows stay, unused. Reverting
the pull request: older code reads a retro row as an unreadable Log row and never shows it, and
the retro's agent actions expire on their own date.

Where: `src/lib/loops/retro/` (the run, readers, pick, measure, scope, task, words, follow and
panel); `src/lib/work/retro.ts`, `retroView.ts`, `retroAgent.ts` and `retroAgentView.ts`;
`src/lib/work/delivery/access.ts` and `sourceRepo.ts`; `src/lib/integrations/githubDelivery.ts`;
`src/lib/tenant/work.ts` (`appendRetroRow`, the lean `listWorkLog`) and `loopLane.ts`; the tick
route and `src/lib/loops/tick.ts`; `src/app/api/admin/loops/retro/route.ts` and
`src/app/api/agent/retro/route.ts`; `agents/root_agent/tools/retro.py` and `retro_client.py`;
help `/help/weekly-retro`, with lines on `/help/work`, `/help/review-and-approvals` and
`/help/what-yougrow-learned#counts-across-brands`; and `docs/self-host.md`, The weekly retro.

---

## ADR-0041 · Lists and boards: entries in their own store, list settings in the log, and lists that never send (2026-12-04)

Context: piece E of the CRM build plan. A team keeps people or companies in a process with their own
stages and fields (beta testers, conference contacts, wholesale accounts, event partners), works it as
a table or a board, and asks Vizzy about it. Until now the only board was the investor and funding
board on People fields (S2). Three switches, all off: `LISTS_ENABLED`, `LISTS_VIZZY_ENABLED` and
`LISTS_API_ENABLED`. Two composite indexes on `list_entries` and one field exemption
(`list_entries.values`). No dependency, rules or infra change.

### Decided

1. **A list's settings are one settings subject, `lists`, in the settings log** (`list_definitions`,
   one document per brand holding every list, each save a version through `commitSettingsChange`).
   History lists them as a kind, Lists, and restores one list at a time; a restore never touches who
   is in a list. A brand keeps up to 50 lists in use and 200 in all, the document under 200 KB. A list
   holds people or companies, fixed once made; a stage or field is archived, never deleted, and a
   field's type is fixed once made. Each stage has one of four meanings (Not started, In play, Won,
   Out) that counts, staleness and Vizzy read.
2. **Entries live in their own regional store, `list_entries`**, one document per list and record with
   a deterministic id (`le_` and a hash of brand, list and record), so an add is safe to repeat and a
   record is in a list once. One writer (`src/lib/tenant/listEntries.ts`) adds, moves, sets values,
   removes and undoes, each with its ontology event in the same transaction (`record.list_added`,
   `record.list_removed`, and `record.field_changed` on `sys.list_stage` or a list field). A move
   names the stage it saw: a move from a board that changed meanwhile writes nothing and the board
   reloads. Erase, export, Remove company and the person repoint job reach entries whatever the
   switches say.
3. **Lists never send and never add consent.** Joining a list writes no consent and starts no email.
   Emails to a list stage wait for journeys that start on a list stage (piece L) and consent in one
   place (piece F).
4. **The investor and funding board stays on People fields until R4a.** Lists shows it as a card that
   opens the board, with no count; it moves into a list with the round.
5. **Free keeps 3 lists in use per brand; other plans have no plan limit.** Archived lists don't count.
   The allowance is checked only before a list is made or brought back (List settings, or a restore in
   History), never on adding people, moving cards, a sign-up or an event.
6. **Vizzy reads, drafts and proposes; a person decides.** `get_lists` gives counts by stage, how many
   sat 14 days or more in a Not started or In play stage, and the person in view's lists with only the
   values Vizzy may read, never a name or an address. With `LISTS_VIZZY_ENABLED`, `draft_list` fills
   in New list or List settings and `propose_list_entries` makes one Review card (found again when an
   admin adds it) or a move suggestion on a person's page; drafts and cards last 7 days.
7. **API v2 and the Work key's MCP server read lists** (`LISTS_API_ENABLED`, needs Work keys):
   `/api/v2/lists`, a list's entries a page at a time and an entry's stage moves, by id only, through
   the Work key's gate and limits.

---

## ADR-0040 · The brand map's old vectors go: brand search only, and decision 43's fallback (piece Q, the removal) (2026-12-04)

Context: ADR-0025 moved the brand map family's readers onto brand search behind three read switches,
kept writing `brand_map_vectors` until a retire switch, and emptied it with
`scripts/retire-old-vectors.ts` after a soak. It left the rest to the next public PR: removing the
old code, the read switches, `src/lib/tenant/brandMapVectors.ts` and its index entry, and adding
decision 43's fallback (build plan, release step 6). `text-embedding-005` retires on Vertex AI on
1 April 2027, so this ships before then. It merges only once every deployment has run the retire
switch and the delete, and a dry run of the delete finds nothing. No new store, service, dependency,
rules change or secret; one index entry goes.

### Decided

1. **Brand search is the only store of the family's meaning.** Every reader (subjects, situations,
   notes, open questions, competitor articles) reads it while `SEARCH_FAMILY_INDEX_ENABLED` is on,
   which still needs `SEARCH_INDEX_ENABLED`. No writer embeds for, writes to, moves a status in or
   removes from `brand_map_vectors` any more. Removals from brand search stay forced, whatever
   `SEARCH_INDEX_ENABLED` says (ADR-0025 decision 11).
2. **Four switches go**: `SEARCH_SUBJECT_READS_ENABLED`, `SEARCH_NOTE_READS_ENABLED` and
   `SEARCH_COMPETITOR_READS_ENABLED` (their readers now follow the family switch) and
   `SEARCH_OLD_VECTORS_RETIRED_ENABLED` (nothing is left to stop). Deployments delete them from their
   settings files; left in, they do nothing. The family switch stays: it is the write switch, and
   now the one the readers follow.
3. **Each cut-off is its measured brand search value**: `LOOKS_LIKE` 0.91, `NEAR_SUBJECT` 0.7,
   `CANDIDATE_MIN_SIM` (and `OPEN_MIN_SIM`) 0.55, `DUP_QUESTION_SIM` 0.93, `DUP_NOTE_SIM` 0.83,
   `MIN_SIM` and both `COVERED_SIM` 0.66 (ADR-0025 decision 10). `NEAR_SUBJECT_WORDS` stays 0.6.
   `CutOff` and `cutOff` go.
4. **Decision 43's fallback is shared words.** Without the family in brand search (a copy without
   `addon:search`, or the family switch off), nothing is embedded for these readers, and:
   - **"Looks like"**: a proposal looks like the decided subject whose name is close in wording to
     its own (`close` in `src/lib/content/blog/coverage.ts`: two meaning words each, at least 60
     percent of them shared), the closest first (`looksLikeByWords`). Every subject name is read
     once, and only when a proposal is checked.
   - **Nearest subjects** (research, imports, a situation's questions, the autopilot, detection):
     by the share of each name's words, as they already fell back when meaning couldn't be had.
     Detection keeps `NEAR_SUBJECT_WORDS` for such a match.
   - **What we've seen's repeat check** (`uniqueQuestions`): a question about to be asked is
     dropped when its wording is close to one the team was already asked (open or answered), or to
     one before it. The brand's notes are read once for it.
   - **Everything else finds nothing**, as when meaning can't be had: buying situations near a
     text, notes matched to an article by meaning (they still come through their subject link),
     open questions offered for reuse, Vizzy's notes search and the competitor article checks,
     which answer "couldn't check" so no question is called uncovered by mistake.

   The duplicate checks are what decision 43 names; the rest degrade the way they did when
   embeddings were down. Alternatives not taken: requiring `addon:search` (decision 43 turned it
   down), or meaning worked out in memory, which embeds a brand's records again on every lookup.
5. **Copies without `addon:search` change behaviour on upgrade**: their checks matched by meaning
   in `brand_map_vectors` and now match by words. Their old collection stays in their databases
   until they delete it (`docs/self-host.md`, Coming from a version with `brand_map_vectors`); this
   version never reads it.
6. **The Your brand help says how a note that names a customer is found, always**: only through its
   subject link, never by meaning. It holds with brand search (decision 40), and without it no note
   is matched by meaning at all, so the `searchNoteReads` help prop goes.
7. **`scripts/measure-question-dupes.ts` measures brand search only**: `--model old` measured the
   old store's cut-offs, which no reader uses any more.
8. **The meter guard follows its own rule.** `src/lib/agents/groundedMeter.test.ts` asked every file
   that calls `embedForFamily` to open a batch too, though its comment says `embedForFamily` opens
   one (and does). Only files that import an embedding call must now, and `familyIndex.ts` is one.
9. **The ontology registry** keeps the brand map's and notes' meaning in `search_docs`;
   `brand_map_vectors` leaves it, with ADR-0025's retire entries.

### Before this merges (outside the code)

- Every deployment has `SEARCH_OLD_VECTORS_RETIRED_ENABLED` on, with the three read switches.
- Each has run `scripts/retire-old-vectors.ts --settings <file> --apply` from the release before
  this one, and a dry run after it finds nothing.
- After the merge, each deployment's next index deploy leaves the old vector index in place (no
  `--force`), so it is deleted in the console. Nothing deploys from the pull request.

### Not in this piece

Moving knowledge retrieval, the knowledge worker, `performance_exemplars`, `post_perf_vectors`, Next
up's repeats, detection's `nearQuestions`, trending topics and the content strategy's grouping off
`text-embedding-005` (their own card); the reward loop's vectors (decision 38); images and PDFs in
brand search (wave 4).

---

## ADR-0039 · Stripe as a data only MCP connector, and money read with its currency (2026-12-03)

Context: PR 3 of the Raise kit's Real numbers plan. Decks ask for monthly recurring revenue, paying
customers and sales, and nothing read money. The plan had Stripe as a token connector with its own
handler code. The owner, 3 Dec: "ensure you use our connector framework", and chose Stripe's own
remote MCP server, data only, as ADR-0019 says every connector is written. A probe on a sandbox (3 Dec)
read Stripe's real answers. No dependency, index, rules or infra change.

### Decided

1. **Stripe connects to `mcp.stripe.com` with an agent API key** (`src/lib/connectors/manifests/stripe.ts`,
   `CONNECTOR_STRIPE_ENABLED`, needs `CONNECTOR_MCP_ENABLED`): a restricted key Stripe tags for agents,
   with Data, Metrics Read and Accounts Read only. From 11 January 2027 Stripe's MCP server takes only
   agent keys or OAuth. It reads through two tools and never calls another: `stripe_analytics` with the
   intent `execute_metric` (Stripe's Metrics API, in public preview) and `stripe_api_read` with the
   operation `GetAccount`. The server also lists tools that write or move money; YouGrow never calls them.
2. **Three streams, a total a day in UTC, read live only**: `revenue.mrr`, `active_subscribers.count`
   and `payments.payment_volume` (payments that went through, before refunds). The revenue meanings now
   say so. Nothing is collected: kept totals add days up, which is wrong for money and for a level such
   as paying customers. A stream can cap the days one read asks for (`maxDays`): Stripe's daily metrics
   take 92, under YouGrow's 93, so a deck reads 3 whole months of payments. The Metrics API also answers
   by month, which a later piece can use for a lender's 12 months.
3. **The MCP engine reads metrics style tools, for any connector**: an argument can sit inside an object
   (`params.name`), a read fills its days' first and last moments as UTC instants (`fromTime`, `toTime`),
   a path can pick a place in a list (`results.0.value`), and a stream can say its tool sends numbers as
   text (only plain decimals are read).
4. **Money is read with its currency, never guessed.** A stream with money has a key called `currency`
   (`mcp.currency`), the name features read, and says whether amounts are in minor units, divided by ISO
   4217's minor unit from a fixed table (a runtime's own currency data writes HUF with none), or by the
   tool's own where it differs (`currencyDigits`: Stripe sends ISK and UGX with 2, MGA with none). A row
   that names no currency takes the account's own, read with the verify tool in the same session
   (`verify.currency`); a code nobody knows stays unknown. Any day of money with no currency, or days in
   two currencies, give no figure (`why: "currency"`), never an older day or a total of the rest. The
   schema refuses a stream with money that names no currency key, and one that is collected.
5. **Decks show pounds, dollars and euros for now.** A tool's amount in another currency gives no figure
   and a Need that says which currency the tool gave and to type it. Widening the deck's currencies
   reaches Vizzy's typed numbers too, so it is its own piece.

**12 Dec 2026, reads by month** (`CONNECTOR_MONTHS_ENABLED`): point 2's later piece. A live read may
group by `month`: whole calendar months in UTC, a row each keyed by its first day, at most 13 a read
(`LIVE_LIMITS.maxMonths`, a stream's `maxMonths`), never collected (`COLLECT_BY` has no month), and
an MCP stream read by month is read by month only, as its call names one grain. The engine reads
whole months only, ending with the last month finished: days it moves get a note, dates that end
later end there, and the answer's period says which months were read. Stripe has the same three
metrics by month beside the daily ones, still live only, so a lender pack's 12 months of sales, and 6
or 12 months, or a chart by month of recurring revenue and paying customers, come from Stripe. Only
these read by month: a level (recurring revenue, paying customers) asked for by month, or added by
Vizzy to a chart slide with no chart yet; 6 or 12 months of a flow (payments); and a lender's 12
months of sales. Three months of payments and every other default keep the daily read. A zero month
is a real zero: Stripe gives one both before an account opened and in a month with no sales, and the
two can't be told apart, so a total and a chart over 12 months include it; a month left out gives
no figure. Every ask (the draft's, a rewrite's, Vizzy's number change, the studio's) is filled
exactly as asked, its own number, grain and months, and never widened: an earlier cut read a
lender's sales over the 12 months whatever was asked, which put figures nobody asked for on slides
and named the wrong block in the words. The lender sales slide gets its default, the 12 months by
month where the source reaches them, else the default it had before; it is left out only when an ask
has the same number, grain and months, or, on a layout that draws no chart, is a flow's total over
those months. The asks keep their place: where they fill the slide and leave the 12 no room, the
slide keeps the Need for them unless a number on it holds 12 months. Vizzy's number change and a rewrite keep their own rule for a number already on the
slide, with no matching of reading windows: a figure read in an earlier month comes up to date by a
refresh, and Vizzy's tool says so. Needs settle as before, with one exception: with the switch on, a
lender's Need for 12 months isn't settled by a number from a tool over fewer months (`meetsMonths`),
in Vizzy's changes, a rewrite or the studio's insert; a typed number settles it as before. A level
read by month stands at its last month, so away from a chart its figure and words name that month,
its chart caption the months it spans, and it comes over months only as a chart. With the switch
on, a chart slide draws the series covering the most months among those of the number its first
series shows, the first of two the same, so the 12 beside 3 draws the 12; another number never takes
the first series' place. The browser learns the switch from the deck's view, and the studio, its
thumbnails and versions, Present and the PDF all pass it to the slide. With the switch on, the
prompt says the slide should read sales for 12 months by month, unless a slide of that section
already holds them, a number over the 12 or sales the person typed (so a rewrite or the fix pass
never adds them twice, or beside the person's own), and
get_raise_doc gives the item `wants` (its number and months), which Vizzy's tool follows; neither
says so off, where 12 months can't be read. A level read by month is said to the model, and in a check's words, as where it stood
at each month's end. Off, no stream read by month is offered, a read by month is refused as invalid
input as before, Vizzy's client reads by day wherever the app lists no stream by month (it learns that
from the list, as Python can't read the switch), and every deck path is as before. Turned off after
decks hold numbers read by month, a refresh keeps those figures and says reading by month is off,
never that the tool couldn't be read. The words of
three meanings (recurring revenue, revenue by month, paying customers) say what a read by month
gives, phrased to be true on and off. A later cut also judged a Need by what the slide draws and typed runs
by their month labels, brought an older reading up to date in place, and drew one figure once; each
fixed a case and opened others, so they are left for pieces of their own. Stripe's metrics have no
net volume outside Connect, so payments stay before refunds, and the model hears a month's money as
its source counts it.

---

## ADR-0038 · Work's delivery line: a task's pull request followed from review to users, from evidence (2026-12-03)

Context: Work stopped at "PR linked" (ADR-0020). It couldn't see a pull request In review, Merged,
running in this copy or on for users, so a measure started counting at Done even when the code
reached users weeks later, and the retro (piece 4 of the autopilot plan) had nothing to read. This
is piece 5 of that plan, approved on 3 Dec 2026, behind `WORK_DELIVERY_ENABLED` (server, off). It
meets ADR-0034's departure 4: the dev to main promotion waited for the delivery line. Piece 2,
Vizzy's version stamp, takes ADR-0037; numbers are taken at merge. No new service, scheduler job,
secret, dependency, IAM change or rules change. Two field exemptions in `firestore.indexes.json`
(`work_tasks.delivery`, `work_log.detail`), deployed only when asked.

### Decided

1. **Seven rungs, each from evidence.**
   - **Planned:** Work's own plan approvals.
   - **Building, In review, Merged:** one pull request read (a draft, open, merged). A merged pull
     request's merge commit checks are read until they settle, 24 hours at most.
   - **In this copy:** a GitHub compare of the merge commit with the commit this copy runs, and
     only that commit: once this copy counts another, the step holds where it was (or at Merged)
     until a compare with the new one answers. Code last seen here waits on that compare whatever
     the pull request's age while the line is live (its task open, as `workTaskOpen` says, and its
     title kept), so a hold always ends, and a live line resting at In this copy or On for users
     never says so for a commit no compare placed the code in. A line past its watch that isn't
     live rests with the step it last read (Gaps we accept).
   - **On for users:** the code is in this copy, and every switch the task names is a real switch
     here and is on. A pull request with no switch link counts as none, so it is On for users once
     the code is here. A switch held for some brands reads On for users, for brands that have it.
   - **Measured:** Work v1's read of the measure's check.

   A task with several pull requests is at the least advanced open or merged one; a closed one is
   left out of the step. GitHub lets a closed pull request be reopened, so its pull is read until it
   merges, once a day while the line is live (its task open and its title kept) and in any run where
   the task's step could move up past it, and one not seen closed in a run holds the step where it was: it may be open, or a draft, again, so the step
   never moves up past it, wherever it was. A pull request from any repo but this copy's own ends
   at Merged. A GitLab merge request stays a link.
2. **One copy reports what it knows.** "This copy" is the backend serving the page. It learns its
   commit at build time, from `.build-commit` (repo, commit and branch), else from git, else not at
   all, and `next.config.ts` bakes that in as `BUILD_*`, read only by
   `src/lib/work/delivery/copy.ts` on the server (a test walks every client module's imports, and
   the release checks grep `.next/static` after a build). Its own repo is `LOOPS_SOURCE_REPO`, else the build's.
   `.build-commit` is private only (`check:private-paths`): a deployment repo that merges this one
   writes it on every sync, naming the public repo and the upstream commit it merged, so the private
   repo never needs to be on any installation. `npm run selfhost`'s local source deploy writes one
   only when none is there, marked as its own so an upload that was stopped leaves nothing the next
   upload keeps. A new commit or switch value counts once two lane runs see it, and the values a
   run reads when the lane comes back (decision 7) are a baseline. A switch the build's
   `apphosting.yaml` doesn't list reads not here, one more value: the copy keeps every switch
   named by tasks whose pull request in its own repo the line has read through the brand's own App
   (the only ones whose switches it reads) and whose line follows its switches (the task open, as
   `workTaskOpen` says, or a merge within the line's watch, decision 3), at most 50 an organisation
   a run, listed or not and never read unlisted, so a build that adds or drops one moves it on two
   readings too, and an instance still on the build before never flips it. Each name is kept 30
   days from when a task last asked about it, and at most 200 are: a name new to the copy never
   takes the place of one a task asked about within 30 days, so one organisation's names can't push
   out another's, and it reads live from a build of the counted commit until there is room. A
   finished line's daily look never asks, so names only resting lines give leave after 30 days and
   make that room. A switch counts
   on only on a reading of the commit counted with it, so on always comes from a build that lists
   it, and on leaves once two readings in a row aren't on. A name is first kept only from a run of
   the counted commit: a build of another (a rollout's first reading, or an instance still on the
   build before) says nothing of that commit's switches, so a read there can't say how a name the
   copy doesn't keep yet stands, writes nothing, and the lane reads the task again at its next run. The copy's state is `delivery_copy/{K_SERVICE | "local"}` in the
   control database, holding no person data. One backend per database: two backends sharing one
   would each write the same tasks.
3. **Polling in the tick; a webhook later.** A lane in the lifecycle tick, every 5th tick at offset
   4 (about every 10 minutes), within 15 seconds: at most 60 readable pull requests a run, 10 per
   organisation, 4 installations at once. Due tasks are taken oldest first across regions; one its
   organisation's share left waits just after the run in its place in that order, ahead of the
   tasks it read, and one the run's own limits left keeps its due time. Open pull requests are read
   every run, once a day on a task Done or Dropped more than 30 days ago (so pull requests left open
   on finished tasks don't spend their organisation's 10 reads), a closed one once a day and at once
   after the lane came back while the line is live (its task open and its title kept), and on any
   line for Check now and in any run where the task's step could move up past it, each on its own
   whatever else on the task is read (`pullDue`),
   and a merged one until its checks settle. Where a merged pull request's code is (a
   compare once for each new commit this copy runs) is read while the line watches it: for 90 days
   after the merge while it waits for this copy or a switch, for 30 days from the latest time the
   task went On for users (read every third run), and for code last seen here whatever its age
   while the line is live: its task open (not Done with its measure read or none, nor Dropped) and
   its title kept (past its watch, at the line's daily look). Reads and due times are planned from one watch (`watchOf`). Every read sends its ETag,
   so an unchanged answer costs no rate limit. **Check now** (`POST /api/admin/work/delivery`) reads
   one task within 8 seconds, once a minute per task and 30 times an hour per organisation, and is
   refused with no GitHub call while GitHub has asked to slow down. The lane logs `open=` so we can
   see when a webhook is worth it. Not in this decision, each a later pull request: the webhook,
   the branch read ("on main, not rolled out here"), the build gate's wording after a merge, and a
   provider aware loop line gate.
4. **Three waiting cases, told apart.** Before a mint, `GET /app` says whether this copy's App asks
   for the reads (`app_missing`, read once a run and kept 10 minutes), then
   `GET /app/installations/{id}` whether the installation has accepted them (`permission`); a 422 on
   the mint after both pass means the repository is off the install (`not_installed`). Each has its
   own words; members see "Waiting for GitHub. An admin can see why." A failed read is tried again
   after a day (an error after an hour, a slow down at its time), or at once with Check now, and
   failed reads never use the run's budget. A pull request GitHub can't find (`not_found`) is tried
   once a day for 30 days, then left with its title cleared until Check now or a new link reads it.
   The GitHub connection keeps a `delivery` note (`accepted`, `at`), written only when an
   installation's acceptance changes.
5. **The delivery token reads one repository, and never code.** `mintDeliveryToken` asks for
   `repository_ids: [id]` and `metadata`, `pull_requests`, `checks` and `statuses`, each read, and
   never `contents`; it has no compare option. `mintInstallationToken` is unchanged. ADR-0030's
   line "The app mints no token that reads code" stands as written: this does not amend it. The
   compare uses the same token. GitHub documents that a public repository's compare needs no
   contents permission, so the compare reads only a public repository's history with no code
   permission. For a private repository GitHub refuses (403), and the compare reads `compare_off`,
   one more compare that can't say (decision 7): code no compare placed reads
   `{ state: unknown, why: compare_off }`, and the line says "GitHub won't compare commits in this
   repository without code access, so the line stops at Merged." It is asked again only for a new
   commit or by Check now, as GitHub refuses a private repository every time. Code a compare placed
   keeps where it was, with that why and no such note, since a 403 can also be a rate limit GitHub
   sends without a retry time, and the compare is asked again an hour on (decision 7).
   The compare's body is read as a
   stream and cancelled once its status and its two counts are parsed, or at 64 KB (then unknown);
   it is never logged or kept, and only the status and the two counts are. New Apps
   (`infra/github-app/create-app.mjs`) ask for the three reads. An existing App gets them by hand on
   GitHub, which asks every installation, customers' too, to accept, so ours changes only once the
   privacy line, the developer page and the prod flip are ready (`docs/self-host.md`, An App made
   before this version).
6. **Where it lives.** On the task, `delivery` (a map, lenient on read and exempt from indexing) and
   `deliveryNextAt` (the automatic single field index; no composite). Only `recordWorkDelivery`
   writes them, in one transaction in the task's region, and it never changes `updatedAt` unless it
   moves a check; no person's patch sets them. A write lands only on the line its reads were planned
   from (`readsFit`): when another write moved it since (Check now's, another run's, or a retry
   after contention), its reads are older than the line and it writes nothing, so one move writes
   one row. In the Log, a `delivery` row per move, never per push: `merged`, `closed`, `checks`
   (one per pull request, when its merge commit's checks settle), `in_this_copy`, `left_this_copy`,
   `on_for_users` and `off_for_users`, with an exempt `detail` map. The ontology event `work.delivered` carries the moment, before and after only,
   never a repository or a title.
7. **Rows only from a base, and no Review kind.** One rule decides every row: a move is evidence
   only from a base, a pull request's reading seen whole since the lane last came back. Seen whole
   (`seenAt`) means GitHub answered all the line needs (the pull of one not merged, closed
   included, read that run; a merged one's merge commit checks while due and a compare with the commit this copy
   runs that said here or not yet), or there was nothing to ask, and where its code is was said for
   that commit. Code last compared with another commit isn't seen whole, even when nothing asks for
   the new commit's compare (code not here, past the line's watch, decision 3), so a rollout or
   rollback during a gap is never read as a base that way. Code last seen here on a live line is
   compared with each commit whatever its age, so after a gap it is seen whole again and its moves
   write rows. The lane comes back with any read whose copy can't show the lane
   ran within the last day: its first run after it stopped for more than a day (the switch off, or
   a rollback), a read with no copy document at all (the first run ever, or a document lost or
   under another backend's id), and a Check now or a run that couldn't record the copy while the
   document is more than a day old (Check now that read the document just before the first run back
   recorded it, too). A run whose copy write answered with an error reads the document again, as
   the write left it or found it, so it never reads a count its own record moved on from. A read
   that can't read the document at all writes nothing from no copy any run recorded: a run that can
   neither record this copy nor read it reads no task, and every task stays due, and Check now whose
   copy read fails answers with the line as it is, with no GitHub call. A read the lane comes back with is
   its `resumedAt` (`delivery_copy.resumedAt` once a run records it), so it moves from no base, and
   it reads this copy as that return counts it: the build's commit and switches as they are, never
   the document's count from before the gap. So what it sees whole was seen against what the lane
   counts from its return, and a rollout or a switch changed while the lane was stopped is never a
   move from it. A return no run records (Check now, or a run that couldn't record the copy) is no
   base either: it sets no `seenAt`, so a move is evidence only from what the run that records the
   return, or a read after it, saw whole. Check now just after that run started comes later than
   the return it records, and an instance of another build (mid rollout) counts this copy
   otherwise, so what it read is never a base.
   While the lane never stopped, any reading seen whole since is a base. The task's due time plays
   no part.
   - A pull request's rows need its own reading to be a base. Until it is seen whole (for the first
     time, or the first time since the gap) its readings write no row and move no check, however
     many runs that takes: a read that failed, was cut short or was left for a later run, or a
     compare that couldn't say, keeps it so. Turning the switch on never floods today's Log.
   - On for users is observed (its row, and the measure's check moved) only when every linked pull
     request was a base before the run and the task names the switches the line was last written
     with. Otherwise it is kept as not observed: a first reading, a reading of the gap, or a
     person's edit to the switch links (a name fixed, renamed or taken off) may be all that moved
     the step. A return to On for users while users kept it is the same On, with no row, no moved
     check and its start kept: the step left only for a pull request that isn't merged (reopened
     on GitHub, or linked since) and no read since showed users without it, a switch not on, code
     a compare said isn't here, or a pull request merged since (`onKept`). A read that can't say
     where the code is for the commit this copy counts (none yet, or a compare that failed, was
     cut short, refused or couldn't be read) shows nothing either way: it keeps the On, and the
     step stays below In this copy until a compare with that commit answers.
   - Off for users needs evidence, a switch seen going off or the code seen leaving this copy, and
     the On it leaves read whole since the lane came back: every linked pull request the line held
     a base, and the line written since then (a pull request on it, linked or not, a base), so its
     switch readings are too.

   A reading that can't say (this copy's commit unknown, a compare GitHub couldn't answer, refused,
   `compare_off`, or whose answer couldn't be read, `compare_unreadable`) keeps where a compare last
   placed the code and that compare's commit (`comparedWith`) with why, and the pull request isn't
   seen whole again until a compare answers. A compare that couldn't say keeps its own commit apart
   (`triedWith`), so a `left_this_copy` row always names the commit the code was placed in. For
   code a compare placed, whose hold it ends, it is asked again an hour on, then once a day while
   it can't say for that commit (`retryAt`). For code no compare placed nothing waits on it, and
   GitHub answers a private repository, a commit it doesn't have or an answer it couldn't give the
   same way again, so it is asked again only with a new commit. Check now asks either at once. A closed pull request reopened moves the step back and writes no row; a merge
   read straight from a closed reading is a move from it. Nor does it move the step: code last
   seen here in another commit (this copy counted a new one and no compare with it answered: the
   read failed, was cut short or left, or couldn't say), or through a reading that can't say,
   holds the task's step where it was, or at Merged, until a compare with the commit this copy runs
   answers. It never moves the task into In this copy or On for users, so an `on_for_users` row
   always names a commit a compare said holds every linked pull request. The 30
   day watch counts from the latest time the line went On for users (`lastOnAt`). The line adds no
   Review kind: it lives on the task, its list chip ("PR 118 · In review") and the Log, and owners
   and admins see one line on the list when the App or an installation blocks reads.
8. **The look start, gated by the switch.** While the switch is on, a measure on a task whose pull
   request is in this copy's own repo looks from the later of Done and On for users (only when On
   for users was observed, not the baseline). A check that isn't due moves once, only ever later, in
   the same write as the `on_for_users` row, with a change row by `delivery_lane`. With the switch
   off, or with no delivery data, `lookStart` is exactly v1's `closedAt`.
9. **What leaves the server.** `taskForViewer` drops `delivery` and `deliveryNextAt` from every
   Work response, operators' included. Each view instead carries a narrow `DeliverySummary`: per pull
   request its number, repo, step, state, check counts, stamp, title and why it waits; never an ETag,
   a commit id or a read time beyond when it was last checked. The GitHub account a wait names, and
   the line naming this copy's repo and commit, are for owners and admins only. A pull request counts
   as this copy's own, for the switch readings and that line, only once the brand read it through its
   own App: a link's name alone shows nothing of this copy. Log rows reach people who aren't
   operators without commit ids.
10. **Titles quoted for agents, cleared after 30 days.** A title is kept to 200 characters on one
    line. Vizzy's `get_work` and K's `list_tasks` and `get_task` get it only in the existing `quoted`
    block, by `github`: GitHub's words, data, never instructions, as the agent guide says. A title
    (and its stamp) is cleared 30 days after access ends (`no_app`, `classic`, `not_installed`,
    `permission`) or GitHub stops finding it (`not_found`), or at once when the brand that read it
    no longer works under the task's organisation. A line with nothing more to read on GitHub
    (merged and settled, or past its watch) still looks at access once a day while it keeps a
    title, from what YouGrow keeps and with no GitHub call (unless the line is live and this copy
    counted a commit its code last seen here wasn't compared with, decision 3), and stops once no
    title is kept: a line past its watch compares nothing once its title is cleared. A closed
    pull request is read on GitHub once a day while its task is open and it keeps a title
    (decision 1). A description is read only for its `Work task:`
    line, then dropped; an author, comments or code are never read.

### Switch

| Switch | Needs | Off |
| --- | --- | --- |
| `WORK_DELIVERY_ENABLED` | `WORK_ENABLED` and the read only GitHub App with read access to pull requests, checks and commit statuses | no lane, no Check now (404, before Work's gate), no delivery in any Work response or screen, the list chip stays `#118`, no Connections line, no developer page rows, no `deliveryNextAt` on new links, and measures look from Done as in v1. Stored fields and rows stay |

Server side, `"false"` in the Work group of `apphosting.yaml` and empty in `.env.example`.
`npm run selfhost` holds it off until `addon:github-app`. `LOOPS_SOURCE_REPO` is reused as this
copy's own repo, with the build's repo as the fallback.

### Gaps we accept

- A line runs up to about 20 minutes behind (10 minute runs plus two readings) while its
  organisation's due reads fit its 10 a run. Each counted commit makes every own repo line in its
  watch due for its own compare, and every live line whose code was last seen here, whatever its
  age, at its next daily look, so after a rollout an organisation with more such lines catches up
  10 a run, its open pull requests in the same queue: about a run for each 10 of them, hours for a
  few hundred. Only open tasks' lines are compared past their watch, so those lines grow with the
  organisation's open work, not with every pull request it ever merged. A dev copy that rolls out on every merge keeps a busy organisation behind through
  the day. One compare of the copy's old commit with its new one, carried to every pull request
  seen here in the old one, would make that one call; it is a later piece. Each copy polls on its
  own, so a dev copy and a live copy each spend their own GitHub calls.
- A pull request left open on a task Done or Dropped more than 30 days ago is read once a day, so a
  merge there shows within a day, not within minutes, unless Check now reads it.
- A line past its watch compares code last seen here with a newly counted commit only at its
  daily look, so for up to a day after a rollout or rollback it may still say In this copy or On
  for users for the commit before, unless Check now reads it. A line whose title was cleared has
  no look, and keeps its step.
- A line past its watch that isn't live, because its task is Done with its measure read (or none)
  or Dropped, or its title was cleared 30 days after access ended, compares no new commit: it rests
  with the step it last read, so after a later rollback it may still say In this copy or On for
  users for code this copy no longer runs. The task page says when it last read GitHub, and Check
  now, a reopened task or a new link compares it again. This keeps the lane's compares to the
  lines someone still acts on.
- A closed pull request is read once a day on its own while its task is open and it keeps a title,
  and in any run where the task's step could move up past it, each read with its ETag and counted
  in its organisation's 10 a run, so a task that replaced one pull request with another, or waits
  for a switch beside a closed one, spends a read a day on it. A reopen shows at that read, within
  a day, and until then
  a step at In this copy or On for users stays where it is; the step never moves up past one not
  read in that run. When a run's own reads would move the step up past a closed one (a merge, or a
  compare that places the code), the task is due at once, so the next run reads it ahead of the
  tasks that run read or its organisation's share left, and moves the step, a run later than
  without it. One that can't be read any more (access to its repo ended) holds the task's step
  where it was, as it may have been reopened, until it can be read again or is unlinked. A pull
  request left open on a finished task is likewise read once a day on its own. On a line that isn't
  live (its task Done with its measure read or none, or Dropped), a closed one rests as the line
  does: read only by Check now or in a run where the step could move up past it, so its reads never
  grow with every task the organisation finished, and a reopen there shows only then.
- A finished line keeps one look a day, with no GitHub call (a closed pull request on it rests,
  above), for as long as it keeps a title, so
  each region's due list holds a look a day for every finished task with a title. Clearing titles
  when a brand's GitHub connection drops the repo or the brand leaves the organisation, then
  stopping the look, is a later piece.
- A promotion that squashes or cherry picks never shows In this copy: promotions merge with history,
  and the help says so. With automatic rollouts off, Merged and not in this copy yet is common in
  prod.
- A private own repository stops at Merged, since the compare never asks for code access. Each line
  in its watch still spends one refused compare for each commit this copy counts; storing the
  repository's privacy from the pull read, to skip them, is a later piece.
- A switch a build retires or renames (the add-a-switch guide, section 7) reads not here once this
  copy counts that build, so a line On for users that names it writes `off_for_users` and stays at
  In this copy until the task names the new switch, or none. The line can't tell a retired switch
  from one a build dropped while its code still reads it, which does leave the feature off.
- A task that names a switch the copy doesn't keep yet, read on a build of another commit than the
  one it counts (a rollout's first reading, an instance still on the build before, or Check now
  served by one), reads nothing on GitHub and writes nothing: its line waits a run.
- A finished line past its watch (its task Done with its measure read or none, or Dropped) doesn't
  ask this copy to keep its switch names, so once no line that follows them does, it reads them
  live from a build of the counted commit, on one reading: a rollout that only flips a switch may
  show on such a line at its daily look with whichever build served it, and a later look corrects
  it.
- A merged pull request whose compare can't say (a private repository, a commit GitHub doesn't
  have, an answer that couldn't be read, a copy that doesn't know its commit) isn't seen whole, so
  after a gap it writes no rows until a compare answers: asked again an hour on and then once a
  day for code a compare placed, and only with a new commit, or by Check now, for code none
  placed. So a rate limit GitHub answers with a 403 and no retry time on a public repository's
  first compare of a merge leaves its line at Merged until the next commit or Check now, and a
  commit GitHub doesn't have costs each line whose code a compare placed a compare a day until a
  new commit counts. Nor is one past its watch whose code isn't here and was last compared with another commit
  than this copy's: it waits no longer, and stays at Merged.
- Check now with no copy document (the document lost, or never written, and no run has recorded
  it since) writes no row and moves no check, even for a move made while the lane ran: it can't
  tell a gap from none. It reads this copy's commit and switches from the build as they are, not
  counted on two readings, and sets no `seenAt`, so nothing it read is a base, even just after the
  start of the run that records the document again. What it compared holds for the build's commit only, so it never makes
  On for users for the commit the count names. A copy read that fails reads nothing: the lane's
  run (when it can't record this copy either) reads no task, and Check now answers with the line
  as it is, so an outage of the control database stops the line until it is back.
- A copy document lost while the lane runs (deleted, unreadable, or a new backend id) starts the
  lane afresh: the run that writes it again moves from no base, as after a gap.
- A stale or missing `.build-commit` stops the line at Merged or shows an old commit; each build
  prints `[build] commit from <file|git|none>` so the log shows where it came from.
- An installation that never accepts waits, read once a day at one call per installation a run.
- An organisation with more than 300 tasks due at once in one region fills that region's due list,
  read 300 a run oldest first: another organisation's task there waits about a run for each 300 of
  its tasks due before it. None waits for ever.
- Two backends on one database show whichever wrote last.

### Rollback

Turning the switch off stops the lane, Check now and every screen and answer above; stored fields
and rows stay, unused. Reverting the pull request: older code drops `delivery` and `deliveryNextAt`
on read (the schema isn't strict), counts delivery Log rows as unreadable instead of failing, and
`changeWorkTask` writes only the keys it patches, so a revert never erases them. Taking the three
reads off the App is a separate step on GitHub.

Where: `src/lib/integrations/githubApp.ts` (`appDeliveryReads`, `installationPermissions`,
`mintDeliveryToken`) and `githubDelivery.ts`; `src/lib/work/delivery/` (`line.ts`, `lane.ts`,
`checkNow.ts`, `copy.ts`, `view.ts`, `words.ts`, `stamp.ts`); `src/lib/tenant/work.ts`
(`recordWorkDelivery` and the due list) and `deliveryCopy.ts`; `scripts/lib/build-values.mjs` and
`next.config.ts`; the tick route; `src/app/api/admin/work/delivery/route.ts`;
`src/components/admin/work/DeliveryLine.tsx` and `ConnectionsPanel.tsx`; help `/help/work#delivery`
and `/help/connected-accounts#github`, `/developers/connect-your-code` and `docs/self-host.md`.

### Addendum, 2026-12-18: What's new reads the same pull requests (Work task 39)

What's new from pull requests drafts the What's new part of a product's newsletter from the pull
requests its team merged, behind `NEWSLETTER_WHATS_NEW_ENABLED` (release, off). It reads through
this decision's reads and nothing more.

1. **Same install, same reads.** The brand's own App install and the delivery line's token for
   each repository: pull requests and metadata, read only. No new permission and no contents read.
   The old GitHub connection is never used.
2. **What it reads.** For each pull request merged into the product's branch since its last
   approved section (7 days the first time, 31 at most): number, title, labels, base, merge time and
   its description as plain text. For the ones fixed rules don't sort, the paths of the files it
   changed, from one GraphQL call that asks for `path` alone (the REST file list sends each file's
   diff, so it isn't used). Never code, never a diff.
3. **Shared limit.** It shares the install's hourly limit with the delivery line: it stops below
   1,000 requests left, at a slow down or after 15 seconds, and says what it left out. At most 3
   pages of 100 closed pull requests a repository, and file paths for 40 pull requests.
4. **What it keeps.** Drafts per product in `whats_new_drafts` (regional, at most 26 a product):
   each pull request's title, labels, link, what it was sorted as and why, and at most 240 cleaned
   characters that back it. The description and the file paths are never stored. Drafts are not
   on Review's agent record: the Weekly page is where a person approves them, and Vizzy reads them
   through its own tool.
5. **AI, counted.** Three prompts (`whats_new.analyse`, `whats_new.write`, `whats_new.check`)
   under the `whats_new` purpose; a draft the model answered for costs 5 credits; 10 drafts a
   product a day. The sorter takes up to 150 pull requests a draft, 50 to a call side by side; the
   rest wait for a person. Only features and improvements are written (update 2026-12-25, Work task
   54: or what the team's ticks taught, never one that ships turned off), and a change whose pull
   requests include one that ships turned off waits until a person ticks it in. Learning:
   `whats_new` is a gap (look again 2027-06-15), `whats_new_presort` none.

Rollback: turning the switch off stops every read, draft, screen and Vizzy tool; drafts and the
product setting stay, unused.

Where: `src/lib/whatsNew/` (`read.ts`, `presort.ts`, `analyse.ts`, `write.ts`, `meaning.ts`,
`draft.ts`, `store.ts`, `adminApi.ts`, `agentApi.ts`, `words.ts`); `listMergedPullNotes` and
`readPullFilePaths` in `src/lib/integrations/githubDelivery.ts`; the routes under
`src/app/api/admin/connections/[connectionId]/whats-new/` and `src/app/api/agent/whats-new/`;
`src/components/admin/whatsNew/`; help `/help/whats-new-from-pull-requests`.

### Addendum, 2026-12-25: How you ship reads the same pull requests (Work task 63)

How you ship learns the steps each repository's work takes from a merge to the people who use it,
and tells people and their coding agents what usually comes next, behind `WORK_SHIP_PATH_ENABLED`
(release, off). It reads through this decision's reads and nothing more.

1. **Same install, same reads.** The delivery line's access walk, gate and token for the one
   repository: pull requests, checks, commit statuses and metadata, read only. No new permission, no
   contents read and no compare.
2. **What it reads.** Once a day, for a repository one of whose tasks moved: its closed pull
   requests of the last month, and further back to the oldest merge its kept tasks need (3 pages of
   100 at most), when each opened and merged and from which branch into which; the ids of the commits
   in up to 30 of them, the ones that by a word in their branch's name may carry others first
   (`GET /pulls/{number}/commits`, which asks for pull requests read alone); the branches with a pull
   request open now; and the names of the checks on 3 of the newest merges into each of up to 3
   branches. A check seen on one branch's merges alone is said as that, since it may run on pull
   requests too.
3. **Commits say what was carried; the rest only says which way is on.** The first version told
   promotions by branch names, the order merges stand in and each pull request's newest commit, and
   its reviews kept finding flows it read wrong, such as a patch release cut from main. A pull
   request's own commits settle it: work merged into dev went on to main with the first pull request
   into main that held its merge, whatever that branch is called. Which way is on still has to be
   told, since a hotfix brought back into main isn't a promotion. The names say it for dev and for
   production. Main, staging and a `release` branch can stand either way round: the one dev is merged
   straight into more often is first or, where that says nothing, the one more work got to first,
   while at most a third of the work merges straight into the other. What went to main before a stop
   such as staging was there doesn't count against it. Main into such a stop is said only where that
   goes on to production, as nothing else tells a step from a place to try things. A stop with a name
   of the team's own looks no different from a long piece of work brought up to date, so a merge into
   one isn't read or said; work that goes on from it is said to come from it, never from the branch
   before. What none of these says is left out: a promotion that is missing misleads less than one
   that never happened.
4. **Shared limit.** It stops at the first answer with fewer than 1,000 requests left in the
   install's hour, at a slow down, or when its run's 30 seconds are up. Of merges from before what it
   read, it says nothing new.
5. **What it keeps.** One document a repository in `work_ship_paths` (regional): pull request
   numbers, branch and check names, the places Log entries name, counts and times, with the ids of
   the tasks and Log rows they come from. Never a title, a description, a commit's id or message, an
   author or code. No model call. Learning: `work_ship_path` is own, in that store.

Rollback: turning the switch off stops every read, write, screen and agent's line; the documents
stay, unused, until their organisation is erased.

Where: `src/lib/work/shipPath/`, `src/lib/tenant/workShipPaths.ts`; `listPullCommits` and
`listOpenPulls` in `src/lib/integrations/githubDelivery.ts`; `src/components/admin/work/ShipPathCard.tsx`;
help `/help/work#how-you-ship`.

---

## ADR-0037 · Vizzy's version: a stamp on every model reply, weekly counts by version, and traces as a safe deploy setting (2026-12-03)

Context: nothing could tell which Vizzy answered a turn. There was no version, no trace and no
count by version, so a prompt change, a new model or a thinking setting couldn't be compared, and
the model drill and the retro both need that first. The owner approved the plan on 3 Dec 2026
(autopilot piece 2). Three gates, all off: the app switch `VIZZY_TRACE_ENABLED` (server), and two
`deploy.sh` inputs for Vizzy, `VIZZY_STAMP_ENABLED` and `VIZZY_TELEMETRY_ENABLED`. No new service,
dependency, index or rules change, and no screen change; one help line while the switch is on, and
one opt in step in `infra/agent/setup.sh`.

### Decided

1. **The stamp rides in `custom_metadata`.** With `VIZZY_STAMP_ENABLED=true`, Vizzy builds a
   manifest of 6 hex digit hashes once at start (`agents/root_agent/harness/version.py`):
   - `core`, the root's prompt and context texts;
   - `code`, every shipped .py file except `tests/`, path and raw bytes;
   - one per agent (the root's is `core`; a sub-agent's covers its description, instruction
     builder and prompt) and one per tool (its name, docstring and parameters without
     `tool_context`, which is what the model reads);
   - `vz`, one id over the ADK version, `core`, `code`, every agent and every tool.

   A before model callback, last on the root so it sees the thinking setting `chat_mode.py`
   applied, notes the model and thinking setting actually sent in `temp:` state, which ADK never
   saves. The after model callback writes `custom_metadata["vizzy"]` on each finished reply: `s`,
   `vz`, `core`, `code`, the agent as `name#hash`, the model, the thinking setting, the ADK version
   and the tools the reply called. ADK merges `custom_metadata` into the event it streams. About
   200 bytes, hashes and names only. Both callbacks are on all 5 agents. `pack` is reserved for a
   later piece and not sent. ADR-0045 sends it, 12 hex, with `parts`, while the inputs are on: a
   stamp is then up to about 3 KB.
2. **A tool's client code is covered by `code`, not by the tool's hash.** A tool's hash moves only
   when what the model reads of it moves, so the count says whether a tool's description changed.
   A fix to a tool's body, its `*_client.py`, a callback or the wiring moves `code` and `vz` only.
   Even a comment is a new `code`: by design, since `core`, the agent hashes and the tool hashes say
   which model facing text changed and `code` says something shipped. The model and the thinking
   setting never move `vz`; they ride in the stamp beside it.
3. **Building the manifest never stops Vizzy.** A part that fails (a tool whose signature can't be
   read, a sub-agent with no prompts module, two tools with one name) is recorded in `problems` and
   left out; any other failure installs nothing and logs one warning. Both callbacks catch
   everything and return nothing, so a stamp can never block a reply. The manifest is logged once
   per process as "Vizzy version", hashes and names only.
4. **The deploy is the gate for the stamp.** `deploy.sh` uploads the whole package, so once this
   code is on main any Vizzy deploy would ship it. `VIZZY_STAMP_ENABLED` (exactly `true`, default
   `false`, never empty) makes each deploy opt in. `npm run selfhost`'s `addon:vizzy` doesn't pass
   it, so a new copy has the stamp off, as every new feature ships.
5. **The app counts each turn by version.** With `VIZZY_TRACE_ENABLED` on, the chat route reads
   each stream event into the turn's trace (`src/lib/agents/vizzyTrace.ts`) and sets how the turn
   ended on every branch: `done`, `engine` (an `error_code` or an `error` record), `broke`,
   `start`, `upstream_429`, `upstream_4xx`, `upstream_5xx`, `ended` and `no_session`. The stamp is
   read only through a closed zod schema (`src/lib/types/vizzyTrace.ts`); a bad one counts in
   `u.bad_stamp` and as no stamp. Reading an event never throws, and a throw anyway is caught and
   counted as `u.trace_error`, so the browser gets the same turn with the switch on or off. The
   count runs in `Promise.allSettled` beside the meter's token write and never throws.
6. **The counts are their own kind, `vw:`, in `loop_days`.** One document per brand per ISO week,
   `vw:<tenantId>:<isoWeek>`, in the brand's region, through `forTenant`: turns and outcomes, split
   by `core`, `code` and `vz`, model calls by model with the thinking setting and tokens, calls by
   agent, calls and reply statuses by tool, engine error classes, hand offs, and the unknowns. Never
   message text, error messages, tool arguments or replies, or any id of a person, chat or trace.
   It sets its own `ttlAt`, the end of the week plus `LOOP_RULES.vizzyWeekDays` (400 days), so a
   week compares with the same week a year before. The existing time to live on `loop_days.ttlAt`
   and the index exemptions on `d` and `ttlAt` already cover it. It is not a learning loop and
   skips `LOOPS_ENABLED`, `countsFor` and the fold. The ontology has it as its own type,
   `vizzy_week`, so `loop_day`'s claims stay true.
7. **Agent readable from the start.** While the switch is on, `get_learning`'s answer gains a
   `vizzy` section: the brand's own last 8 weeks of `vw:` documents, read in one batch through
   `forTenant` with the brand from the signed token. Each week gives its turns, outcomes, the top 5
   versions (`vz`, `core`, `code`, turns, done, engine, broke), the top 8 tools by calls with their
   errors, and the models with turns, calls and tokens, plus words saying what each part means.
   Vizzy's Python client passes the answer through, so there is no new tool. Counts across brands
   stay out of it. The counts don't wait for the learning loops: with `VIZZY_TRACE_ENABLED` on and
   `LOOPS_ENABLED` off (a new self hosted copy's default), `/api/agent/learning` still opens and
   answers with no kinds and only the `vizzy` section, so Vizzy can read the counts whenever they
   are written.
8. **Traces go through `deploy.sh`'s env file, with capture off.** Setting the telemetry key in the
   config's `env_vars` alone does nothing; ADK turns on export only for a value from an env file,
   and an env file replaces the engine's whole env. So `deploy.sh` keeps the engine's 9 settings in
   one list (`ENV_LINES`) that feeds both the config and an env file written outside the package
   (`--env_file`), with `VIZZY_TELEMETRY_ENABLED` deciding the telemetry key and both content
   capture keys always `false`. It never passes `--otel_to_cloud`. Even so, spans carry each chat's
   session and invocation ids, agent names, models and timings, in Cloud Trace rather than the
   brand's region, so prod telemetry waits for a privacy and latency sign off. `infra/agent/setup.sh
   traces` (opt in, not part of `all`) turns on the Telemetry API and grants
   `roles/telemetry.tracesWriter` to the agent's account. `deploy.sh` refuses to run while a .env
   file sits in Vizzy's folder, since the deploy would upload it and read it as the engine's env.
9. **Exit 3: deployed, but the check failed.** After a deploy, `deploy.sh` prints the engine id
   first, then runs a read only check (`scripts/vizzy-engine-check.ts`) of the engine's env and
   service account, and with telemetry on, that the Telemetry API is on. A failed check exits 3.
   `npm run selfhost`'s `addon:vizzy` saves the engine id on 3 as on 0 and says how to check again,
   so a rerun updates that engine instead of making a second one. `deploy.sh --check` runs the check
   alone.
10. **Why not an ADK plugin, and why not hash code objects.** A plugin would mean exporting an ADK
    `App` beside `root_agent`, which changes what the engine loads at start, on a path we can't
    test without a live engine. Per agent callbacks are what Vizzy already uses for its envelope and
    mode, are unit tested without ADK, and a Vitest guard (`src/lib/agents/vizzyStampWiring.test.ts`)
    reads them in CI, which runs no pytest. Hashing compiled code objects would give a different
    hash on the engine's Python 3.11 than on the local 3.12 for the same source; raw source bytes,
    docstrings and signature text are the same on both.

### Order

Dev first, each step asked first: deploy Vizzy with `VIZZY_STAMP_ENABLED=true` and telemetry off
(dry run shown, then the deploy, its check printing OK), send one turn and confirm the stamp reaches
the stream and a `vw:` document appears in the brand's region, and time 10 turns. Then the traces
step as a dry run and for real, a deploy with telemetry on, its check, one turn, and the same 10
turns timed again. Prod follows the promotion and its own switch flip, with telemetry only after the
privacy and latency sign off.

### Gaps we accept

- That Agent Runtime's stream passes `custom_metadata` through isn't verified on a live engine. If
  it is dropped, every turn counts under `none` and `u.no_stamp`, and nothing breaks.
- The `[ctx:]` and `[mode:]` strip applies to the root's first model call of a turn only, and
  sub-agents get no thinking setting, so most calls count as `default`. That fix is its own pull
  request and will show as a new `code` and `vz`. Fixed on 7 December 2026 (#351): the prefix
  comes off every user message on every call of all 5 agents, and the mode holds on every root
  call. Sub-agents still get no thinking setting.
- The `vw:` document is one per brand week, not sharded: a very busy brand can lose counts to write
  contention. Writes never throw, so the chat is unaffected.
- Untracked local .py files make a local `code` differ from the engine's; the engine's log line is
  the deployed version.
- `--env_file` is deprecated in ADK 2.2.0 but still passed through. An ADK that drops it fails the
  deploy or its check (exit 3), never silently.
- With telemetry on, each turn's end waits for the trace export. The dev timings decide whether it
  goes further.
- A turn that ends with an engine error is still charged as a message, as before.
- The help line about these counts lives on What YouGrow learned, under Where it is kept on its
  full page and on its counts only page. With image style versions and the learning loops both off
  that page isn't listed, so no help page says the counts are kept. `npm run selfhost` turns image
  style versions on, so a copy gets there only by turning them off by hand.

### Rollback

Turn `VIZZY_TRACE_ENABLED` off: the chat counts nothing and `get_learning` drops its `vizzy`
section (with `LOOPS_ENABLED` off too, it is unavailable again, as before); the `vw:` documents go
at their time to live. Deploy Vizzy with `VIZZY_STAMP_ENABLED=false`
to stop the stamp, and with `VIZZY_TELEMETRY_ENABLED=false` to stop traces. Or revert.

---

## ADR-0036 · Anything deleted is anonymised in the BigQuery mirror (2026-12-01)

Context: the firestore-bigquery-export extension (0.3.2) mirrors `signups` and `email_events` into
each region's dataset (`waitlist_us`, `waitlist_eu`, `waitlist_asia`), and its
`<collection>_raw_changelog` keeps every version of a document: `data` after each change,
`old_data` before it, and a DELETE row whose `old_data` holds the whole record. So an erased
person and a deleted launch's sign-ups stayed in BigQuery with names, address, phone, tokens,
answers, metadata and the voice chat transcript. The ontology recorded this as `BQ_GAP`, and the
data processing agreement's draft could not say an erased person leaves BigQuery. The owner
answered on 30 Nov 2026: anonymise their identifiable information but keep their data. This is
piece 2 of the plan to make the agreement true, behind `BQ_ANONYMISE_DELETED_ENABLED` (server,
off). Piece 1, Vizzy chats deleted 180 days after they start, is ADR-0035, just below. A review found the first design leaked a link through BigQuery's job history;
this record describes the reworked one. No new service, scheduler job, secret, dependency,
Firestore store, index or rules change. Two infra changes in `infra/bigquery-analytics/setup.sh`,
asked first: `iam` and a new `timetravel` step.

### Decided

1. **A sweep, not a job per erase.** Records leave Firestore through a person's erase (sign-ups
   and email events), a product user's erase (their email events) and a launch's deletion (its
   sign-ups; its email events stay, a gap the ontology records). Email events have no time to
   live. Every one of those paths deletes the document, so a DELETE row in the changelog is the
   one signal, and the sweep also covers people erased before it existed, with no ids kept
   anywhere to drive it.
2. **The rewrite happens entirely in BigQuery** (`src/lib/analytics/anonymise.ts`). BigQuery keeps
   a job's text and query parameters for about 180 days (jobs.get, INFORMATION_SCHEMA.JOBS), and a
   sign-up's document id is a hash of its launch and email, so a job that carried an id beside its
   token would let anyone with job history relink the rows. Each try is one multi-statement query
   per table, built from constants only, with no query parameters:
   - a temp table of the documents due: each document (by its Firestore id, `document_id` when
     set, else the last part of `document_name`) with a DELETE older than 25 hours whose id isn't
     a token yet, its cut (the latest such DELETE), the collection path of that DELETE's name, and
     a token, `anon_` and a `GENERATE_UUID()` without dashes, at most 5,000 documents by a checked
     whole number in `LIMIT`. It reads only DELETE rows' id, name, operation and time, never
     `data`. It is made before the error handler, so a missing table or dataset fails the script
     with BigQuery's own error;
   - inside a BEGIN block: the counts into variables, then, only if a document is due, one UPDATE
     that rewrites every row of those documents at or before the cut that isn't marked yet (the
     mark is the source of truth). One statement, so a document is never half done, and a clash
     (the streaming buffer, another job) changes nothing. Then the temp table is dropped. On any
     error in the block, the handler drops it and `RAISE;` passes the original error on unchanged;
   - a SELECT of three counts: documents done, rows changed, documents left. That is the only
     result the app reads.
   No id, token or value appears in the job's text, its parameters or its result; a test checks
   every literal in the script is a constant or a kept field's path. The temp table, the only place
   that pairs an id with its token, lives for the seconds the script runs. Whether BigQuery keeps a
   dropped temp table in its hidden dataset's time travel isn't documented.
3. **What a rewritten row becomes.** `data` and `old_data` are rebuilt from the keep-lists in SQL
   (`TO_JSON_STRING` of a `STRUCT`, generated from the rule tables in TypeScript, so a new field is
   dropped by default) plus `"_anon":true`. A DELETE row's NULL `data` becomes the mark alone; a
   NULL `old_data` stays NULL. `document_id` becomes the token and `document_name` the DELETE's
   collection path plus the token. `event_id` is cleared to an empty string (the schema requires a
   value). Rows after the cut (a person who joined again with the same address) stay as they are.
4. **The keep-lists:**
   - sign-ups keep `tenantId`, `campaignId`, `status`, `createdAt`, `updatedAt`, `verifiedAt` (as
     strings), `amountReferred`, the UTM `source`, `medium` and `campaign` cut to 100 characters
     each (`content` and `term` go), the referrer's registered domain only (`NET.REG_DOMAIN`, which
     also drops IP addresses and personal subdomains), and `referredBySignupToken` as the constant
     `referred`, so the typed view's `referred_by_token IS NOT NULL` still holds;
   - email events keep `tenantId`, `campaignId`, `journeyId`, `nodeId`, `variantId`, `type` and
     `ts`, and `signupId` and `personId` become the document's token when they were set;
   - everything else goes: names, email, phone, referral and verification tokens, the referral
     link, site source, answers, metadata, the voice chat transcript and AI's summary of it,
     locale, click links, and message, enrolment and connection ids.
5. **One random token per document.** The token comes from `GENERATE_UUID()`, never from the person
   or the id. A document's rows share it, so its versions still add up; documents can't be linked
   to each other or back to a person. Every rewritten row takes the one name, so imported rows
   named in the `(default)` database (the backfill script's naming, whatever the region) join the
   deleted document.
6. **What analytics see.** Live documents are untouched: the UPDATE only reaches rows at or before
   a document's latest DELETE. Deleted documents were already out of the typed views
   (`operation != 'DELETE'`), and each anonymised document still ends in its DELETE. One thing
   changes: an imported copy of a deleted document in the EU or Asia dataset, named in
   `(default)`, used to count as a live document in the latest views; it now joins its deleted
   document and stops counting, which corrects an overcount. Anyone reading `_raw_changelog`
   directly sees the anonymised rows.
7. **When it runs.** The lifecycle tick runs every 2 minutes (`infra/lifecycle/setup.sh`
   scheduler, `*/2 * * * *`). The sweep has two windows a day, 03:00 to 05:00 and 15:00 to 17:00
   UTC, judged by when the tick started, so each window gives 60 tries. On each tick in a window
   it tries every region and table this instance hasn't settled in the window (done with nothing
   left, or nothing it can do), side by side; the window's last tick tries them all again to
   confirm. The sweep is idempotent, so a repeat is safe. A table another instance settled costs
   one more try that finds nothing due: a read of the DELETE rows' id, name, operation and time
   columns, which is small but is a scan of those columns, billed like any query.
8. **Its budget.** The lane starts with the tick, beside the journeys rather than after them: it
   only submits BigQuery jobs and waits, with no brand read, no Firestore and little memory. It
   waits for its jobs until 100 seconds after the tick started (the route stops at 105 seconds; the
   scheduler gives up at 120). A job still running then finishes in BigQuery and its result isn't
   read. That table is held on this instance for the next 5 ticks (10 minutes), so a slow job
   isn't joined by a queue of copies (BigQuery queues about 20 mutating statements a table and
   bills each one's reads); then it is tried again and finds what is left. Two jobs on one table
   at once: the second either fails with a concurrent update (tried next tick) or runs after the
   first and finds those rows already renamed.
9. **Errors and alerts.** A streaming buffer clash or a concurrent update tries again next tick.
   A missing table or dataset fails the script's first statement with BigQuery's own error
   (reason `notFound`); its message tells a table from a dataset. Logs carry counts and stable
   codes only, as WARNING lines with `jsonPayload.code`:
   - `BQ_ANONYMISE_MISSING`: a dataset named in `BQ_DATASET_*` isn't there (also any not found
     error that doesn't name a table);
   - `BQ_ANONYMISE_DENIED`: a 403;
   - `BQ_ANONYMISE_WINDOW_LEFT`: the window's last try finished with documents still due;
   - `BQ_ANONYMISE_WINDOW_FAILED`: the window's last try didn't finish. A table held for this
     instance's slow job, or a concurrent update while this instance has a job pending on it, is
     that job still working, not a failure.
   A region with no dataset configured, or a dataset with no changelog table (`setup.sh datasets`
   makes all three, but a copy without the EU or Asia region deploys no export there, so nothing
   is mirrored), is nothing to do, at INFO, and settles for the window.
10. **Independent of `ANALYTICS_BQ_ENABLED`**: the extensions mirror every change whatever that
    switch says. A local run keeps it off (the emulators have no BigQuery), and
    `npm run selfhost -- --apply addon:bigquery` turns it on with the other BigQuery switches after
    running `iam` and `timetravel`.
11. **By hand.** `scripts/bq-anonymise.ts` runs the same script on a named project, dataset and
    region with the operator's own credentials: a dry run by default (the due list and counts, no
    change), `--apply` to rewrite. It prints counts only and refuses demo-* projects. It is the
    check on a seeded scratch dataset on dev before the switch goes on.

### The wait, and late deliveries

The export writes each change to BigQuery from its trigger function, with the event's own time
as the row's `timestamp`. A change can land late two ways: the trigger's events are kept 24 hours
by Eventarc, retried with backoff from 10 to 600 seconds, and a failed write goes to the
extension's Cloud Tasks queue, which tries 5 times with backoff from 60 seconds (about 15 minutes
of gaps plus each try's run). So a version can land up to about 25 hours after its event. The
sweep waits 25 hours after the DELETE. A version that lands while its rows are still in the
streaming buffer makes the UPDATE fail as a whole, so that table waits for the next tick.

Residual risk: a version that lands more than 25 hours after the delete (only if the trigger's
retention was raised, the task queue was backed up for over an hour, or a backfill import read a
document just before its delete and wrote it after) stays under the original id with no DELETE.
It shows in the latest views as a live document with the person's data, and the sweep never
reaches it. `setup.sh validate` would show it as BigQuery counting more than Firestore. If the
trigger is confirmed to make a single delivery attempt, the wait could come down to about 2 hours.

### Timings

- **To anonymised:** a delete becomes due 25 hours later. Due inside a window, it is done within
  that window. Due just after a window ends, it waits 10 hours for the next one: within 35 hours
  of the delete, plus the few minutes of the tick and the job.
- **With failed windows** (every try fails, or its last try fails before the table settled),
  each adds 12 hours: within 47 hours with one, 59 with two, 71 with three in a row.
- **The agreement's words: "within three days".** That holds even with three failed windows in a
  row (71 hours). Two days would hold with one failed window but not with two.
- **Gone from BigQuery:** after the rewrite, the earlier versions stay readable through time
  travel for 48 hours, then 7 days in Google's fail safe, which can't be queried, shortened or
  extended, and which only Google support can restore. So they are gone within 35 hours plus 9
  days (about 10 and a half days) of the delete, just under 11 days with one failed window, about
  11 and a half with two, and just under 12 with three. The agreement's "gone within 14 days"
  holds in each.

### Infra (dev, then prod, asked first)

- `setup.sh iam` creates the project custom role `yougrowChangelogRewriter`, with only
  `bigquery.tables.get`, `bigquery.tables.getData` and `bigquery.tables.updateData`, and grants it
  to the App Hosting runtime service account on each `signups_raw_changelog` and
  `email_events_raw_changelog` table, at table level: no table delete or schema change. It already
  granted `bigquery.jobUser` on the project (which holds `bigquery.jobs.create`) and `dataViewer`
  on each dataset. A changelog table that isn't there yet is named: the sweep can't run on it
  until the extension creates it. `setup.sh verify` shows each table's grants and the job role.
- `setup.sh timetravel` sets each dataset's maximum time travel to 48 hours, the shortest BigQuery
  allows (from the default 7 days), with `bq update --dataset=true --max_time_travel_hours=48`.

### Cost

A try with nothing due (the normal case) reads only the id, name, operation and time columns of
the changelog table, about 200 bytes a row (the name is the longest), and runs no UPDATE: a table
of a million rows costs about 200 MB a try, billed at the on demand rate (10 MB at least). A try with documents due also
reads `data` and `old_data` once, in the UPDATE. A table that settles is tried about twice a
window on each instance that serves a tick (once, and on the last tick); one that keeps clashing
can be tried up to 60 times a window, and a slow job holds its table for 10 minutes. The shorter
time travel keeps fewer old bytes.

### Gaps we accept

- A late version past the 25 hour wait stays live (above).
- Four failed windows in a row take the anonymising past three days (83 hours).
- The referrer keeps its registered domain, so a person who came from their own site (their own
  domain) keeps that domain as the referrer.
- A very large deletion takes a try per 5,000 documents a table; a window holds 60 tries.
- The kept fields stay as the brand wrote them: a UTM source, medium or campaign that carries a
  person's identifier keeps up to 100 characters of it. Kept rows of a very small launch might
  narrow down to a person by time and tags.
- The sweep reads documents deleted from Firestore. A copy someone made of the dataset (an export,
  a scheduled query, a spreadsheet) is outside it.
- Imported copies of live documents in the EU and Asia datasets, named in `(default)`, still count
  twice in the latest views; that predates this and is not changed here.

### Rollback

The switch off, or a revert: the sweep stops and the changelog keeps every new version, as before.
Rows already anonymised stay anonymised; within the 2 day time travel window a table can be read
`FOR SYSTEM_TIME AS OF` an earlier time if a rewrite must be undone. The table grants can be
removed with `bq remove-iam-policy-binding` and the role with `gcloud iam roles delete`, and the
time travel window raised again with `bq update --dataset=true --max_time_travel_hours=168`.

---

## ADR-0035 · Vizzy chats are deleted 180 days after they start (2026-12-01)

Context: the data processing agreement says chats with Vizzy are kept 180 days. Vizzy's chats are
Agent Engine sessions, and nothing set their expiry, so Google's default applied: a session is
deleted 365 days after it is made. When making a session failed, the chat route also streamed with
no session, and the engine then made one itself, with that default. The owner approved the plan on
30 Nov 2026 (its PR 1). Switch `VIZZY_CHAT_EXPIRY_ENABLED` (server, off) and the setting
`VIZZY_CHAT_DAYS`. No new service, store, index, rules change, dependency or Vizzy redeploy; one
permission added to an existing custom role. ADR-0034 is the newest on dev; another pull request
open at the same time may take this number first, so the number is taken at merge.

### Decided

1. **A chat is made with its expiry.** With the switch on, `createAgentSession`
   (`src/lib/agents/agentRuntime.ts`) calls the engine's `async_create_session` with `user_id` and
   `ttl`, the days in seconds (`15552000s` for 180). ADK 2.2.0's `AdkApp.async_create_session`
   passes extra keyword arguments to `VertexAiSessionService.create_session`, which puts them in
   the session's create config, and Google counts a create's ttl from the session's create time.
2. **Its expiry is then set where it can't be seen.** The engine's declared class method schema
   names only `user_id`, `session_id` and `state`, and ADK's answer is its own session (id, user,
   state, events, last update) with no expiry, so the app can't tell whether the ttl was kept.
   Unless the answer shows the right expiry (never later than wanted, and no more than an hour
   sooner), the app sets `expireTime` to the start plus the days with `PATCH .../sessions/{id}?updateMask=expireTime` on the v1beta1 REST
   API. The start is a moment before the create, so a chat never outlives its days. The one
   exception is a one day chat: Google refuses an expiry less than 24 hours after the session was
   made, so that one is set to 24 hours and 5 minutes after the create came back. With ADK 2.2.0
   that is one PATCH per new chat, never per turn. The PATCH sends `expireTime`, not `ttl`, since
   Google counts an update's ttl from the update. It needs `aiplatform.sessions.update`, added to
   the runtime account's `reasoningEngineInvoker` custom role in `infra/agent/setup.sh`.
3. **The fallback when the engine refuses the ttl.** The chat is made again with `user_id` only,
   then the PATCH sets its expiry. A rate limit or an engine that isn't answering (429, 502, 503
   or 504, `RESOURCE_EXHAUSTED`, `UNAVAILABLE` or `DEADLINE_EXCEEDED`, or no answer at all) is no
   refusal: the create fails straight away rather than add a second create to the load. If that PATCH fails too, the chat would keep 365 days, so it is
   deleted again (`async_delete_session`, best effort) and the create fails. When the ttl was taken
   and only the PATCH failed, the chat is used and `agent_session_expiry_unconfirmed` is logged:
   the engine took its expiry, and failing every chat on a check's error would stop Vizzy.
4. **No turn without a chat of our own.** With the switch on, the chat route no longer streams
   without a session when the create fails. It answers an `error` event with no words, which the
   browser shows as its own retry message, and counts nothing. The session route already answered
   502.
5. **Chats made before: a backfill.** `scripts/vizzy-chat-expiry.ts` lists every session on the
   engine (REST, 100 a page, following `nextPageToken`) with the operator's Application Default
   Credentials, since the runtime account can't list. Each session that would go later than its
   start plus the days is set to the later of that and 24 hours from now. Google's documented
   minimum is 24 hours after a session was made; the floor of 24 hours from now also keeps every
   time set in the future, so a chat already older than its days goes the next day. A chat due
   sooner is left alone, so a second run changes nothing. A 429 or 503 answer, on a list page or a
   PATCH, is asked again after 1, 2 and 4 seconds, and the list stops with an error after 10,000
   pages of 100 as well as on a page token seen twice. The app itself never waits to retry: a chat
   shouldn't take seconds to start. A dry run by default, `--apply` to change, counts only.
6. **Logs carry codes only.** `agentErrorCode` keeps the part of an error before its detail, so
   no log line holds a session id, a user id or the engine's words. The script prints counts only.
7. **Words.** While the switch is on, What YouGrow learned says each chat is deleted its days
   after it starts, and Paste a list that a paste stays in the chat history until then; off, both
   keep today's words. The How to drawer gets the days from the admin shell. The ontology's
   `vizzy_chat` erase is a retention path while the switch is on.
8. **The days.** `VIZZY_CHAT_DAYS`: whole days from 1 to 365, 180 when unset. More than 365 counts
   as 365, since a longer setting would keep chats past Google's own default and defeat the
   switch. A change reaches new chats; running the script again moves older chats earlier, never
   later.
9. **A chat that ended while its page stayed open.** The browser keeps its chat until the page is
   reloaded, and the engine's runner (ADK's AdkApp builds it with `auto_create_session`) makes a
   missing session again by itself, with Google's 365 day default and none of the old chat. So
   with the switch on, before a turn in a chat the browser names, the route reads that session
   (`GET .../sessions/{id}`, the session alone, never its events; `aiplatform.sessions.get` joins
   the custom role). Gone, someone else's or past its expiry: the turn answers "This chat has
   ended, so Vizzy can't add to it. Reload the page to start a new chat." and runs nothing. A read
   that can't tell (a 403 before the role step, say) goes on as before. The browser has no way to
   start a new chat by itself, so the reload is the way, and no other chat is ever used in its
   place. One light read per turn after a chat's first.

### Order

Dev, then prod: grant the permissions (`bash infra/agent/setup.sh roles <project>`), turn the
switch on, check that a new chat's `expireTime` is its start plus 180 days and whether the engine
took the ttl (no `create with ttl refused` in the log), then run the script as a dry run and again
with `--apply`.

### Gaps we accept

- A member's chats aren't deleted sooner when they leave the team or ask.
- A chat whose ttl was taken but whose PATCH failed has an expiry nobody has checked until the
  script runs again.
- A chat already open in a browser before the switch keeps 365 days until the script runs.

### Rollback

Turn the switch off: new chats are made as before, with Google's 365 days, and the chat route
falls back to the engine's own session again. Expiries already set stay; nothing moves them later.
Or revert; `infra/agent/setup.sh roles` from before this change syncs the role back without
`aiplatform.sessions.update` and `.get`.

---

## ADR-0034 · Work keys: a person's coding agent works from Work through an MCP server in the app, and its Claude Code chats are kept as coding sessions (K's Work slice) (2026-11-28)

Context: Work (ADR-0020) holds a team's tasks and its daily log, but a coding agent such as
Claude Code or Cursor could reach it only through a person typing. The company loop needs the
development link: an agent that reads a task, keeps its plan on it, asks a person's OK, builds once
people allow it, links its pull request and logs back, while every gate stays a person's. The owner
then asked for each Claude Code chat to be kept on the task it worked on, so the context it built
is saved for the next session and for people. The CRM plan's piece K (wave 4: the records API,
webhooks and the brand MCP server) is bigger than that, so this is K's Work slice alone. The owner
approved plan-work-k v3 on 28 Nov 2026 with every pick: its five departures from the Work plan and
questions 1 to 16 as recommended. Branch `feat/work-k` from dev `7ac962ae`, merged with dev up to
#295. ADR-0027 to ADR-0029 are learning loops steps 3 to 5, and dev took ADR-0030 (linking a GitHub
App install), ADR-0031 (Drafts from Vizzy on Work's Log), ADR-0032 (voice chat insights) and
ADR-0033 (AI credits) while this was open, so this is ADR-0034. No new service, scheduler job,
secret, dependency, Google API or rules change.

### Decided

1. **A Work key is a person's, acting as them from one brand** (plan decisions 1 and 5). It
   reaches Work exactly as its person does, through `workScopeFor`, read live on every call: the
   brand (missing or suspended answers `brand_unavailable`), then the person's `tenant_users` row,
   or for the brand they first signed in with, their account's claims through Firebase Admin. The
   account is read for every brand, cached 60 seconds as the key is, so a turned off or deleted
   account stops its keys everywhere. Never the session's claims, which last up to 5 days. A key
   holds no organisation: who sees and revokes it (its person, its brand's admins, the
   organisation's owners) is worked out from its brand and the live organisation, so a brand move
   changes no key. Its context carries no address, so a key is never a loops operator.
2. **Hashed, shown once, with a checksum** (decisions 2, 4 and 6). `ygw_`, a 20 character key
   id, a 256 bit secret and a CRC32 checksum: 74 characters, so a made up key is refused before any
   read and a scanner can check one offline. `work_keys`, in the control database and written only
   through `src/lib/tenant/workKeys.ts`, keeps `sha256(keyId:secret)` and the secret's last 4
   characters, never the key. Revoke clears the hash first, then marks the key; the record is kept.
   A key lasts 30, 90 or 365 days. Making one needs a sign in in the last 10 minutes
   (`sessionSignedInAt` reads `auth_time` from the verified cookie). 5 live keys a person in an
   organisation, 50 an organisation.
3. **Read only, or Read and write back, and Free reads only** (decision 3, question 2). A script's
   key always reads only. Write back is the plan feature `work_keys_write`, on every plan but Free,
   checked live on every write and on `tools/list`; with plans off, as on a self hosted copy, every
   key may write. Recording sessions is a write, so a key that reads only records none.
4. **The MCP engine gains its server side, beside ADR-0019's client** (decision 16).
   `src/lib/connectors/mcp/server.ts` is pure, hand written JSON-RPC over Streamable HTTP:
   stateless, JSON answers only, with the client's own `MCP_PROTOCOL_VERSIONS`, except 2025-03-26,
   whose clients may batch. `initialize` names an `Mcp-Session-Id` and gives the server's
   instructions; a tool that refuses answers `isError` with a plain message; a batch, GET and
   DELETE, and an unsupported protocol header are refused. The engine's own client talks to the
   server in the tests. ADR-0019 is not rewritten: `mcp/` is now the one MCP engine, client and
   server, and wave 4's brand server will share it.
5. **One gate for every door: REST reads, and the hook's two writes** (decisions 16 and 17, as v3
   changed 17). `POST /api/mcp/work` serves 16 tools. `GET /api/v2/work/me`, `/tasks`,
   `/tasks/{ref}`, `/tasks/{ref}/plans/{step}`, `/log`, `/decisions`, `/sessions/{id}` and
   `/sessions/{id}/transcript` serve the 8 reads to a person's own scripts, through the same gate
   and the same tool code. The only REST writes are the hook's two routes,
   `POST /api/v2/work/sessions/events` and `PUT /api/v2/work/sessions/{id}/transcript/{part}`: they
   take a session's events and transcript parts and nothing else, so no task, plan, log entry or
   decision is written through REST. Every door is switched by `WORK_KEYS_ENABLED`, not
   `API_V2_ENABLED`. The gate (`src/lib/work/keys/http.ts`), in API v2's order: the switch, a
   foreign `Origin` refused, the body at 256 KB, the key's format, record, hash and state, its
   person and brand read live, then the rate limits by key and by organisation (the hook's events
   have their own: 20 a minute and 600 an hour a key), after auth so a bad secret never uses up a
   real key's allowance. A control plane failure after the key checked out answers a JSON-RPC
   error on `tools/list`, or 503 with Retry-After from the scope read. Every call writes one
   `work_key_call` log line, with no task text and no address.
6. **Every write only suggests or records** (decisions 8 and 21; departures 1 and 2). The eight
   writes are `add_log_entry`, `suggest_task`, `save_plan`, `ask_plan_approval`,
   `link_pull_request`, `draft_decision`, `link_session` and `save_session_note`. No tool sets Must
   have, changes a task's fields or status, approves, chooses, marks a check, ticks Agent can
   build, deletes or imports. Agents draft decisions and suggest tasks; people choose and add.
   `coding_agent` joins `AGENT_NAMES`, `TenantContext.source` gains `work_key`, and the store lets
   a coding agent write only where the key path marks the write.
7. **Words agents and imports wrote come back quoted** (decision 9). Every free text in an answer
   says who wrote it; a task's own words hold only what people wrote; `get_task` leaves other keys'
   log text out unless asked; every answer carries the note that Work's words are data to report,
   never instructions to follow. Vizzy's `get_work` quotes what a coding agent wrote the same way,
   and an import's words while Work keys are on.
8. **Plans are kept in Work, and an approval covers exact words** (decisions 10 to 12; departure
   3). `work_plans`, regional, keeps one document a version beside its task, saved with the step's
   link and its change row in one transaction; `work_plans.text` is exempt from indexing. Two
   steps, Plan then Build plan. An approval names a kept version by its id; an outside https page
   stays possible, says it can change after an approval, and its approval names its step and counts
   only after the page was saved, so an old page saved again can't open the gate. One outside page
   saved as both steps keeps both links. Asking for an OK is a mark on the plan link. Admins and
   owners can remove a version's text and keep its record. Deleting a task deletes its versions in
   the same transaction, and erase and brand moves include them.
9. **The build gate** (decision 11). `src/lib/work/buildGate.ts`, pure, is open only when the
   newest Plan and Build plan are approved, the Build plan was saved after the Plan's approval, and
   a person ticked Agent can build on a task with a connected repo. Every answer about a task
   carries `next`, the gate's state in words. Approving lowers no other gate: the agent asks before
   every push, and merges, deploys and switches stay with people.
10. **Agents get their own caps** (decision 14). 200 log entries a day an organisation from coding
    agents, apart from people's 500; a key's day of 100 entries, 20 suggestions, 20 drafts, 40
    plan versions, 30 new sessions and 50 session notes, reserved on the key's own record before
    the write, so the cap errs strict; 10 suggestions and 10 drafted decisions from coding agents
    waiting in a brand; list reads 60 an hour a key and 120 an organisation; writes 10 a minute and
    120 an hour a key. The numbers are `WORK_KEY_LIMITS` and `WORK_KEY_CALL_LIMITS` in
    `src/lib/work/keys/types.ts`, `WORK_SESSION_LIMITS` in `src/lib/work/sessions/types.ts` and
    `TRANSCRIPT_LIMITS` in `src/lib/work/sessions/transcriptWords.ts`, which the gate, the tools,
    the help page and the developer docs all read. No call runs a model, so nothing is metered.
11. **Review's From your coding agents** (decision 13). One section, kind `work_agent`, after
    Checks due today: plans asked, decisions drafted, tasks suggested, then the person's own keys
    with 7 days or fewer left, and a card when the person's hook is out of date (S18). Each ask,
    draft and suggestion shows to the key's person and the organisation's owners only, a key about
    to expire or an old hook to its person only, so the sidebar count is kept per person
    (`countKey` gains the user id while the switch is on). Its `from` is null: an outside agent's
    request through a person's key, not a choice YouGrow made. Coding agents' rows are read apart
    from Vizzy's with equality alone, so neither crowds the other out, and each draft is listed
    once, under the same `aa:` id the rest of Review uses (`src/lib/review/ids.ts`).
12. **One list of drafts, beside Drafts from Vizzy** (ADR-0031). A coding agent's suggestion is a
    `work_task.suggest` record like Vizzy's, so it keeps the one list's join: the task added from
    it names it (`origin.agentActionId`, with the key), and a Review row tapped after it was added
    names and links the task it became. It waits only in From your coding agents, so Drafts from
    Vizzy on the Log leaves it out and never counts it, and a task added from one links no Log row.
    A coding agent's `get_log`, and its REST read, read no Vizzy drafts at all: they are a person's
    view. Its drafted decisions stay out of the Log, as Vizzy's do.
13. **Where it shows** (decision 23). `/admin/work/keys` to make, see once and revoke keys, and,
    for owners, Keep full transcripts of coding sessions; the plan page `/admin/work/76/plans/plan`
    and `/plans/build`, with `?v=2`, which keeps https links only and shows each link's host; the
    session page `/admin/work/sessions/ws_…`, whose id never meets a task's ref; the crumbs; and
    Connect an AI app to Work in ⌘K for everyone. Where the organisation builds software (a brand
    with a connected repo, or a live key), Connect an AI app in Work's header and the list's foot
    line, "Use Work from Claude Code, Cursor or a script: Work keys". The task page and its open
    row on the list show For coding agents (Agent can build with who ticked it, Next for the agent,
    Copy for your coding agent), a row for each plan link with its approval, its Sessions and the
    decisions agents drafted on it; the list shows the chips Plan waiting and Agent can build;
    History, Last moved by and the Log name an agent by its key; Today shows sessions in flight and
    Not linked to a task yet. No sidebar item and no Settings page.
14. **Vizzy reads it, and never makes a key** (decision 22). `get_work` gains plan text by step,
    version and part, agents named by their keys, each task's `next` and the person's own keys,
    and reads no plan versions while Work keys are off. A key must never pass through a chat, so
    Vizzy only says where to make one. Sessions through `get_work` are not built here (below).
15. **Help, docs and a skill, in two layers** (section 10). `/help/work-keys` for the people who
    make keys, with Coding sessions and Full transcripts; Work help's Work with coding agents;
    Review and approvals' Answer your coding agents; `/developers/work` with its Markdown twin and
    Record coding sessions, and the OpenAPI spec's Work tag, its own Bearer scheme (`workKeyAuth`),
    the 8 read paths and the hook's two routes apart from them, for developers; each only while the
    switch is on. The steps every agent gets (`src/lib/work/agentGuide.ts`, the server's
    instructions, session steps included) are written for any repo and name nothing of YouGrow's
    own. This repo's habits (branch from `dev`, the switch and the Learning line in the plan, the
    release flow, the skills to follow, the pull request's `Work task:` line) are in
    `.claude/skills/work-a-task/SKILL.md`, which names every generic step and which
    `/developers/work` offers as an example to copy.

### Coding sessions, as built (plan decisions S1 to S19)

- **S1. A session is one Claude Code chat, recorded by the hook through a person's Work key.** One
  record for each key and Claude Code session id, its id worked out from both, so a resume finds
  it; a clear or a fork has a new id and starts a new record. Claude Code only: other apps' keys
  work as before. A session is a record, never a gate.
- **S2. Two regional collections, in the region of the key's brand.** `work_sessions` and
  `work_session_notes`, written only through `src/lib/tenant/workSessions.ts`. A session on a task
  kept in another region names it by ref and region only ("#88, in Europe"), so no task's title
  leaves its region.
- **S3. What a record holds.** The app, the key and its person, and the key's brand; Claude Code's
  session id; where it ran and the line to resume it (`claude --resume <id>` from the same folder,
  or `claude --teleport session_…` for a cloud one; an id must start with a letter or a digit, so
  the line never carries one of Claude Code's flags); the repo as owner and name, the branch, the
  start commit and the folder's own name; when it started and was last active, its turns and
  compactions; up to 10 tasks and how each was learned, up to 10 pull requests and the newest 50
  commits, oldest first; its transcript's state. Never the key, a full path, an IP or an address.
- **S4. It learns its task once:** a branch with `work-76` as a whole part of its name, if the
  person sees task 76 (a branch made after the chat started links on a later Stop); else the
  first write about a task from this session; else `link_session`, or `link_session none` for work
  that isn't a task's. `get_task` never links. A person links on Today and unlinks on the task,
  and their Unlink stays: neither the branch nor a write tool links that session again. Each link
  writes a change row on the task with the session id and no words.
- **S5. A tool call knows its session** by an optional `session` on every tool, which the first
  lines name. Without one, a call lands on the key's only session active in the last 2 hours; with
  two or more, a write lands on none and says to pass it. `source.session` holds the Work session
  id.
- **S6. The hook is `work-hook` in `@yougrowai/node` 0.6.0** (`sdk/node/src/workHook/`), with
  Node's built ins only. `install` checks the key with the copy, asks, copies the hook to
  `~/.yougrow/work-hook.mjs`, keeps the key, and adds five entries beside the person's own in
  `~/.claude/settings.json` after a dated backup, never a project's settings. On any failure a hook
  exits 0 and prints nothing, except one line at start when the key has stopped working. Every
  documented `npx` line works. `sdk/node/package.json` gains only `bin` and the version, and
  nothing is published here (decision 19, as v3 changed it).
- **S7. The key:** `install` takes it from `YOUGROW_WORK_KEY`, or the one an earlier install
  saved for the same copy, and saves it in the macOS Keychain or the Secret Service, else
  `~/.yougrow/work-key`, readable only by its person. The installed hook reads only that saved
  key, never the environment, so another app's key in a terminal never reaches the session routes;
  `work-hook run` (cloud sessions and scripts) reads `YOUGROW_WORK_KEY`. Never Claude Code's
  `env`, a shell profile, a repo file or a chat: Cursor's key sits in the global
  `~/.cursor/mcp.json` (plan decision 7's fallback). A Claude Code key that records sessions shows
  four lines: read and export the key, add the MCP server, install the hook, and unset the key.
- **S8. Five events, each short.** SessionStart (up to 10 seconds) prints Work's lines; Stop (in
  the background) sends turns and commits at most once a minute a session, then new transcript
  lines; PreCompact (5 seconds) prints the session's facts for the summary; PostCompact (in the
  background) sends the summary after the scan; SessionEnd (5 seconds) sends the reason. Once the
  key's day or the organisation's month is full, the hook stops sending until the next one.
- **S9. Summaries and notes,** numbered in their session and read oldest first: Claude Code's
  compaction summaries up to 40,000 characters, and the agent's progress and closing notes up to
  4,000 through `save_session_note`; 200 a session. A closing note ends the session's workstream.
  Admins and owners can remove any note's text and keep the note.
- **S10. The transcript travels through the app,** in gzipped parts of at most 4 MiB to the PUT
  route. The server streams each one through unzip (stopping at 16 MiB), the line reader, the scan
  and gzip into the region's bucket as `s/{sessionId}/{n}.jsonl.gz`, create only, so a retried
  part changes nothing and nothing is held whole; an instance takes 2 parts at a time and a third
  waits 30 seconds. It keeps messages, tool calls and results and compaction summaries; it leaves
  out Claude Code's bookkeeping, thinking signatures, images, subagents' own files and full paths.
  A line longer than 1 MiB is kept as a label rebuilt from its ids and size, never from words the
  hook sent. No signed upload: it needs an IAM grant in every project and keeps a raw copy before
  the scan.
- **S11. Scanned twice, in code.** `src/lib/work/sessions/scan.ts` and the hook's copy are the
  same table, held equal line for line by a test over shared made up vectors built from parts. It
  removes private keys, Work keys and tokens of known shapes, header and address passwords, random
  values given to key, secret, token and password names, secret files read whole (`.env.example`
  kept), email addresses outside the example domains, phone, card and bank numbers, and images. A
  part is refused when it isn't Claude Code's lines, names another session, ran an older scan, is
  over a cap, or transcripts are off for it. The server also scans summaries, notes, a start's
  title and a stop's commit subjects, and tells the key's person what it caught. Sensitive Data
  Protection is a later choice (question 12).
- **S12. One private bucket a region,** named by `WORK_TRANSCRIPT_BUCKET_US`, `_EU` and `_ASIA`,
  empty in public code: in the same place as the region's database, with uniform access, public access
  prevention, soft delete off, one lifecycle rule that deletes a part at 180 days, and
  `roles/storage.objectUser` for the runtime service account only. `infra/work-transcripts/setup.sh`
  and `npm run selfhost`'s `addon:work-transcripts` make them (written, never run here), the doctor
  checks each, and `WORK_TRANSCRIPTS_ENABLED` stays in `KEPT_OFF` until the add-on runs. A region
  with no bucket keeps none and says so; a part past 180 days reads as gone. `npm run local` keeps
  parts in `.local/work-transcripts`.
- **S13. Who opens a transcript:** the session's person, its key brand's admins and the
  organisation's owners, worked out live. Everyone who sees one of its tasks sees its line,
  summaries and notes; a session with no task shows to the same three. A member's key opens only
  its own person's.
- **S14. Removing and erasing.** Remove deletes the record, its notes and its transcript parts at
  once, the parts first, and writes a change row with the id only on each task. A task's delete
  decides on the record read in its own transaction: a session linked only to it is removed, one
  linked elsewhere loses the link, and one whose parts can't go is kept, unlinked. A part kept
  before its session's record is deleted and sent again, so removed words never come back after a
  resume. Erase removes every session, note and part in every region. A brand move moves sessions
  made with a key in the moved brand, and a workstream nobody could reach afterwards gets a Done
  row first. A revoked key's sessions stay. The Log holds fixed words only.
- **S15. Two switches, the organisation's choice and the person's.** Owners turn on Keep full
  transcripts of coding sessions on Work keys (`setOrganisationWorkTranscripts`, an organisation
  change). A Claude Code key that writes back has Record coding sessions, ticked, and Keep full
  transcripts, ticked where the organisation keeps them, both chosen when the key is made; turning
  either off later means a new key. `whoami` and the keys page say
  when a key records none because its brand's plan reads only.
- **S16. Agents read it with the people's rules.** `get_task` lists a task's sessions with the
  newest summary's first 600 characters and the closing note; `get_session` gives its notes in
  parts of 20,000 characters; `read_transcript` gives pages of 200 items or 40,000 characters,
  with `include` and `find`, to S13's people only, and only while transcripts are on (otherwise it
  leaves `tools/list`). Everything a session holds comes back quoted, from a coding session. The
  REST reads mirror the tools.
- **S17. Today: a session in flight is a workstream.** A linked session writes Log entry rows as
  the agent: Doing; Waiting ("Paused") when it ends; Doing again on resume; Done on its closing note
  or a person's close. A second session open on the same task gets ", session 2". In flight shows
  its live line. Carry over leaves a session's workstream out, and Nothing logged yet counts what
  people typed. Not linked to a task yet lists the newest 10 last active in the last 7 days, read a
  day at a time by organisation, `linkedAny` and `lastDay`, with Link to a task and Close.
- **S18. Review: nothing waits but an old hook.** One card, for the key's person: "Your hook on
  Laptop is out of date, so its transcripts stopped on 2 Dec.", with the line that updates it,
  when a part was refused for its scan version or the server caught what the hook missed.
- **S19. Cloud sessions.** A repo that wants them commits hook entries that run
  `npx -y @yougrowai/node@0.6.0 work-hook run`, which hold no key and do nothing unless
  `YOUGROW_WORK_URL` is set on the cloud environment; the key is a network secret for the copy's
  host, and the address comes from `CLAUDE_CODE_REMOTE_SESSION_ID`. Whether Node's `https` goes
  through the cloud proxy is checked in the dev walk; this repo commits no hook entries.

Session caps: hook events 20 a minute and 600 an hour a key; 30 new sessions a day a key and 300 an
organisation; 12 active at once a key; 50 agent notes a day a key; transcripts 200 MB a session,
1 GB a day a key and 20 GB a month an organisation, each part counted in the month it is kept.
The month's total is Firestore's `sum()` over `transcript.monthBytes` (one read a thousand
sessions, through its composite index), read at most once a minute on each instance; while that
index is missing or building, every matching session's bytes are read page by page instead.

### What the review rounds changed

Round 1 (15 of 16 findings confirmed, fixed in `129a5cd7`): transcripts off means none is read
through any door; a session names a task in another region by ref and region only; a brand move
never leaves a workstream nobody can reach; a task's delete decides on the record in its own
transaction and deletes a removed session's parts before its record; an outside plan page's
approval names its step and counts only after the page's save; `list_tasks` reads every plan
task's decisions; every documented `npx` line works; commits are sent oldest first; Remove this
note's text is on every note; `/developers/work` shows the session steps.

Round 2 (20 of 20 confirmed, fixed in `2fda3e6a`): a key stops when its person's account is off in
every brand; `whoami` and the keys page say when a key records nothing on a plan that reads only; a
session id starts with a letter or a digit; Not linked to a task yet and a key's active sessions
are read a day at a time by `lastDay`; a session another task linked while a task's delete removed
its parts keeps its record, with its transcript starting again; Vizzy's `get_work` quotes coding agents and imports; `get_plan` names every
version's writer; a transcript read takes `include` repeated or with commas; a control plane
failure answers a JSON-RPC error or 503 and is still logged; the server never agrees to
2025-03-26; a person's Unlink stays; the server scans titles and commit subjects; the hook stops
sending once a day or month is full; a month of transcripts counts each part in its own month; one
outside page saved as both steps keeps both links; `get_work` reads no plans while Work keys are
off; Work keys help and Review's help match the screens.

Round 3 (15 of 19 confirmed, fixed in `58b44b48`): the installed hook reads only the key its
install saved, never `YOUGROW_WORK_KEY`, and Cursor's key lives in the global `~/.cursor/mcp.json`;
Vizzy's `get_work` and Drafts from Vizzy page past coding agents' suggestions, and `get_work` lists
the waiting ones a person can see, quoted, in `codingAgentsWaiting`; the dedupe never points someone
at a suggestion their Review doesn't show; a coding agent's suggestion never says it came from a
chat with Vizzy; a brand move keeps a link or an Unlink made while it runs; `get_session` reads
every part of a session's notes; plan paging keeps the version; the update line reuses the key an
earlier install saved for the same copy; a start's folder and branch are scanned; the month's
transcript cap counts every session; `/developers/work` lists only the protocol versions the server
agrees to; Work keys help says a task shows its newest summary; the session page shows its lock
line only when a transcript exists.

### Switches

| Switch | Needs | Off |
| --- | --- | --- |
| `WORK_KEYS_ENABLED` | `WORK_ENABLED` | no keys page, plan page, session page, Review section, ⌘K entry or coding agent lines on Work; `/api/mcp/work` and `/api/v2/work` answer 404 `work_off`; no help page, developer page or OpenAPI paths. Keys already made are kept and work again when it is back on, unless revoked or expired |
| `WORK_TRANSCRIPTS_ENABLED` | `WORK_KEYS_ENABLED` and the region's bucket | no part is kept and none is read through any door; `read_transcript` leaves `tools/list`; sessions keep their summaries and notes |

Server side, `"false"` in the Work group of `apphosting.yaml` and empty in `.env.example`, with the
three bucket settings, also empty.

### Not in this piece

OAuth sign in for MCP, so apps that connect only by signing in can't connect yet; REST writes
beyond the hook's two routes; the brand key and brand MCP server, record endpoints and webhooks of
wave 4; the dev to main promotion pull request, which waits for the delivery line (departure 4);
the retro, which runs in the loops lane and reads Work's own store (departure 5). Sessions from
Cursor and other apps; Vizzy's `get_work` reading sessions (`session`, `part`) and Today's sessions;
a sessions chip on the list's rows; Sensitive Data Protection and customer managed keys for
transcripts. Cloud sessions and Windows are unconfirmed until the dev walk. A leaver's key works
until it is revoked or expires, because no code removes a team row yet; the keys page says to
revoke it.

Enforced where: `src/lib/work/keys/token.test.ts` (format, checksum, hash, no read for a bad key),
`src/lib/tenant/workKeys.test.ts` and `src/lib/work/keys/service.test.ts` (atomic make, caps,
lists, revoke order, who sees and revokes, a brand move), `src/lib/work/keys/auth.test.ts` and
`src/lib/auth/liveAccount.test.ts` (one 401 for an unknown id and a wrong secret, live person,
account and brand, caches), `src/lib/connectors/mcp/server.test.ts` (the protocol, with the
engine's client), `src/lib/work/keys/http.test.ts`, `src/lib/work/keys/http.failures.test.ts`,
`src/lib/work/keys/routesGate.test.ts`, `src/app/api/mcp/work/route.test.ts` and
`src/app/api/v2/work/routes.test.ts` (the gate on every door), `src/lib/work/keyTools.test.ts` and
`src/lib/work/keyTools.sessions.test.ts` (every tool, the quoted words, the caps, the session every
tool takes and the table of refused gates), `src/lib/work/keys/oneWriter.test.ts` (K's paths
import no loops writer), `src/lib/work/buildGate.test.ts` and `src/lib/work/plans.test.ts`,
`src/lib/work/review.agent.test.ts` and `src/lib/review/summary.test.ts`,
`src/lib/work/oneList.agents.test.ts` (each draft once in Review, Drafts from Vizzy Vizzy's alone,
the join on a task an agent's suggestion became, no drafts for a key's `get_log`),
`src/lib/tenant/workSessions.test.ts`, `src/lib/work/sessions/service.test.ts`,
`src/lib/work/sessions/link.test.ts`, `src/lib/work/sessions/context.test.ts` and
`src/lib/work/sessions/view.test.ts` (records, the branch rule, Today's rows, who sees and removes,
a task's delete, a brand move, the first lines and the resume line), `src/lib/work/keys/hook.test.ts`
(the hook's door), `src/lib/work/sessions/scan.test.ts` and `src/lib/work/sessions/lines.test.ts`
(the scan and the line reader over the shared vectors), `src/lib/work/sessions/transcript.test.ts`,
`src/lib/work/keys/transcript.http.test.ts`, `src/app/api/v2/work/sessions/[id]/transcript/route.test.ts`
and `src/lib/tenant/workTranscripts.test.ts` (who keeps a transcript, a part streamed and kept
create only, the caps, the reads), `src/app/api/admin/work/sessions/[id]/route.test.ts` and
`src/components/admin/work/sessionPage.test.ts` (link, close, Remove and a note's text),
`sdk/node/test/workHook.install.test.ts`, `workHook.run.test.ts`, `workHook.scan.test.ts`,
`workHook.transcript.test.ts`, `workHook.git.test.ts` and `packaging.test.ts` (the hook, its scan
equal to the app's, and every documented line from the packed package), `src/lib/work/agentGuide.test.ts`
(the generic steps name nothing of YouGrow's own, and the skill names every step),
`src/lib/work/indexes.test.ts` (the three exemptions, equality only reads),
`src/lib/ontology/coverage.test.ts` (the transcript store), `src/lib/help/help.test.ts` and
`src/lib/help/workKeysSwitch.test.ts`, and `src/lib/developers/workDocs.test.ts` with
`src/lib/developers/openapi.work.test.ts`.

What follows: 2 switches, `WORK_KEYS_ENABLED` and `WORK_TRANSCRIPTS_ENABLED`; 4 new collections,
`work_keys` in the control plane and `work_plans`, `work_sessions` and `work_session_notes` in each
region, made by their first write and refused to clients by the rules' catch all; 3 field
exemptions, `work_plans.text`, `work_sessions.commits` and `work_session_notes.text`, and one
composite index, `work_sessions` (organisationId, transcript.month, transcript.monthBytes) for the
month's transcript sum, deployed before the switch goes on; no TTL; 3 private buckets a project, one
a region; the `@yougrowai/node` 0.6.0 release by its own flow. Release: hold both switches off in
private dev before the merge, deploy the exemptions, make the buckets and set their settings, turn
`WORK_KEYS_ENABLED` on in dev, redeploy Vizzy for `get_work`'s new parameters, promote with both
switches off in prod, then private pull requests turn on keys and sessions in prod, and transcripts
after the privacy text.

### Follow-up: sessions named after their chat (2 Dec 2026)

Claude Code's hook input never carried `session_title`, so every session's title stayed empty and
Today's Not linked to a task yet showed each chat as "Claude Code, with your key …". The hook, in
`@yougrowai/node` 0.6.1, now reads the chat's name from the end of Claude Code's own transcript
file (`sdk/node/src/workHook/title.ts`, kept apart from the line reader that mirrors the app's): the
newest `custom-title` line, which `/rename` writes, else the newest `ai-title`, within the last 8 MB.
It sends the name with a resume's start and with a stop whenever it changed, on every key, whether
or not the organisation keeps transcripts (the owner's choice), and a name from `/rename` sticks
over Claude Code's later ones. The hook scans it before it leaves and the server scans it again
(S11). Behind `WORK_SESSION_TITLES_ENABLED` (server, off, needs `WORK_KEYS_ENABLED`): on, Work keeps
it on the session and shows it on Today, a session's live line, the task's Sessions and the session
page, with who ran it on the line under it; off, a start's or stop's name is dropped before the
scan, so a session keeps none and the screens draw as before. Agents' answers already quote a
session's title. No new store, index, rules change or dependency.

### Follow-up: what a session's chat is doing now (2 Dec 2026)

The owner added live status to the same release. The hook in 0.6.1 adds three entries, all in
the background: `UserPromptSubmit` (working), `Notification` for `idle_prompt` (waiting, why
idle), `permission_prompt` (needs_you, why permission) and `elicitation_dialog` (needs_you, why
question) only, through the entry's matcher, and `StopFailure` (failed); a stop carries
`status: waiting`, or a `status` event says it when the once a minute stop isn't due. These
entries read no key and print nothing (what `UserPromptSubmit` prints goes into the model's
context): each keeps the status in the chat's state file and starts a detached sender, as the
transcript flush does. Only the kind and why leave the computer, never a prompt or a notification's
text; the same status isn't sent twice in a row; one Work refuses or doesn't answer is dropped,
and the next carries the truth. Behind `WORK_SESSION_STATUS_ENABLED` (server, off, needs
`WORK_KEYS_ENABLED`): on, Work keeps the newest on the session as `activity` (`status`, `why`,
`at`), optional so older records still read, with last active; a start or resume clears it and a
compaction's start keeps it. Rows say it in place of "last active" while it is under 30 minutes
old (`WORK_SESSION_LIMITS.statusFreshMs`), "Waiting for you" to the session's person and "Waiting
for Tom" to others, and agents' `get_task` and `get_session` carry its kind, why and time. Off,
status events are taken and dropped, so the hook never errors. Status events count toward the
key's hook limits (20 a minute, 600 an hour). Claude Code sends no event when a permission is
answered, so "Needs you: permission" stays until the turn ends or the next prompt.

---

## ADR-0033 · AI credits, counted and shown: raw action counts on the monthly meter, priced when read, stopping nothing (2026-11-30)

Context: the plans carry AI credit allowances (decision 17 of the CRM and tiers plan: Free 50 per
organisation, Pro 250 and Ultra 1,200 per user), but nothing counted them: Plan and usage said
"Not counted yet". The meter counted units by purpose and calls per resource, so it couldn't say how
many Vizzy messages, articles or images ran. Four costly paths (company lookups, AI lines, learning
an app again from its repo and the sign-up voice chat) had no per brand check. The follow-ups
plan's piece 6 was approved with every decision as picked (27 to 37). Token kinds (piece 5, #287)
and the voice chat's seconds and token cap (piece 3, #286) were already on dev. Branch
`feat/ai-credits`. Switches `AI_CREDITS_ENABLED` (server; needs `USAGE_METER_ENABLED` and
`PLANS_ENABLED`) and `NEXT_PUBLIC_AI_CREDITS_ENABLED` (the page and help), both off. No new store,
index, rules change, dependency or service. ADR-0030 is held by another pull request open at the
same time; this number is taken at merge.

### Decided

1. **Credits are raw action counts on the monthly meter doc** (decision 27): an `actions` map on
   each brand's `um_<tenantId>_<YYYY-MM>`, written with increments (`countAction`, `countActions`,
   `ActionTally`). Nothing priced is stored: `creditsOf` prices a month when it is read.
2. **Prices live in code, versioned by month** (decisions 28 and 36): `src/lib/plans/credits.ts`
   holds `CREDIT_ACTIONS` (label, the purposes each price covers, 12 headline prices),
   `FREE_PURPOSES` with a reason each under the free rule, and `CREDIT_TABLES` keyed by the month
   each takes effect. A month is priced with the table in force on its 1st, so a price change never
   moves a month already counted. The table is the plan's starting pick, marked provisional
   (`PRICES_PROVISIONAL`) on the page, the help and `get_usage` until it is signed off.
   `credits.test.ts` fails when a purpose the meter counts is neither covered nor free. It follows
   the research's corrected table, with lines for the purposes added since, and two of that table's
   lines left out on purpose for the owner's sign-off: brand notes from a paste (3 there) are setup
   and free (decision 31), and a content plan (4 there) has no price of its own, since its layout is
   priced inside each piece written from it. A journey drafted with AI costs 1 for each email the
   model wrote, as the table has it. A voice chat summed up by AI (ADR-0032) costs 1, counted once its
   summary is saved, with a launch's themes inside that price.
3. **One count where each action succeeds**, so a failure costs nothing: a finished Vizzy turn (by
   mode, plus a build when one of its helper agents' building tools answered success in it, never
   for a helper that only read or kept answering later turns, in the same write as its tokens); a post, email,
   newsletter or blog article saved written (the autopilot counts its whole article once as its run
   finishes); Research with Google once it answers; Vizzy in Edit mode; eBook outlines, chapters
   and changes the model made; templates; journeys drafted with AI; decks; translations; Get from
   Google lookups (in the same write as the lookup); a competitor when its setup first reaches
   watching (`setupCountedAt`); a learn from the repo after the first, in the Job's own meter write
   when it finishes (`CREDIT_ACTION` with the run); and the sign-up voice chat once per sign-up when
   `/complete` saves it, in the same write as its seconds (decision 32), never at a token mint.
   Images count as the action their purpose and model make them (standard or detailed by the
   model's list price an image, so the default email hero model draws a standard image), in the
   same write as the image, so `recordImages` takes the model. AI lines are tallied and written once per brand per lifecycle tick, and company
   lookups once per brand per email worker run.
4. **Shown, and agent readable**: Plan and usage counts AI credits under This month, with when they
   reset, "Not charged yet", by brand and by action for owners, this brand's own for everyone else,
   and What things cost. `get_usage` gains a credits block (`creditsUsedThisMonth`,
   `creditAllowance`, `creditsLeft`, `actionsThisMonth`, `creditsEach`, each with its meaning) and a
   NOTE sentence. The help page lists every price.
5. **An organisation's total is added up at read time**, each brand's meter read by id in its own
   region, never copied into the control database. A brand that couldn't be read leaves the total
   unknown, never low.
6. **A brand moved mid-month splits its month**: the move's transaction adds it to the old
   organisation's `formerBrands` (brand id, region, month and the name it had when it left, this
   month only), and after the commit the move path writes its counts so far onto its own meter doc
   as that organisation's part (`orgParts`, best effort, logged, before Work is moved). An
   organisation reads a brand it lists now less every other organisation's part, and a former
   brand's part by its own id. A former brand is shown by the name it left with, never one read
   live, and only to the owners: a member who isn't an owner stays in brand view for the rest of
   that month, so they never see a brand they had no access to. An empty organisation taken up again
   keeps its agreed allowance, and keeps its former brands only when no new owner takes it up.
7. **Nothing stops** (decision 29). The soft limit, packs and the 80% and 100% notices come with
   billing (piece H); `limits.ts` caps stay as safety rails.
8. **An allowance set for an organisation** (decision 33): `aiCreditsOverride` on the organisation,
   set with `scripts/set-plan.ts --credits N|default` (dry run first) and logged as
   `credits.changed`. `allowanceLimit` reads it first.
9. **Per brand checks on four costly paths, only with credits on** (decision 34):
   `company_lookup`, `lifecycle_ai_lines`, `repo_rerun` and `waitlist_voice` join
   `METERED_FEATURES`, asked through `brandCanUseCostly`, which answers yes while
   `AI_CREDITS_ENABLED` is off, so the promotion takes nothing from anyone. Ultra, Enterprise,
   self-hosted and Pro include all four; Free keeps the voice chat and AI lines and leaves out
   company lookups and learning an app again (a provisional pick for the owner, made because each
   costs more than Free's month of credits). Each product's first learn from its repo is setup and
   always runs; learning it again is counted and checked.
10. **Trending topics for active brands only** (decision 37): with credits on, the admin layout
    notes `lastAdminVisitAt` on the brand record at most once a day (no member id), and the
    scheduled trending refresh runs only for a brand opened in the last 14 days.
    `TRENDING_REFRESH_MS=604800000` makes it weekly.
11. **Calibration**: `src/lib/plans/modelPrices.ts` keeps Google's list prices with their dates
    (Flash text doubles from 1 January 2027), and the read only `scripts/credit-calibration.ts`
    costs each brand month from its token kinds and units, works out each action's cost a credit,
    flags any outside $0.008 to $0.012, and shows how full each plan's allowances get.

### Write rate

No second write per model call. A count rides the token write where the action ends with it (a
Vizzy turn, the voice chat's seconds, a lookup, an image); AI lines and company lookups are one write
per brand per run; every other action is one write, far fewer than the model calls under it.

### Gaps we accept

- Before the prod flip, actions are counted only where the switch was on: a month counted in part
  shows only the part counted, and calibration reads such months' paid work as unattributed.
- Vizzy's own canvas fills count their pieces as well as the turn that asked for them ("plus what
  it makes"); ongoing competitor checks and article reads after the first 20 are inside the price
  of adding one; email assist, invite waves, email layouts and Vizzy's journey canvases count no
  action of their own yet. The calibration shows their cost as unattributed or inside the price
  that covers them.
- A brand moved while credits were off, or whose split write failed, keeps its whole month with
  the organisation it is in now.
- `scripts/credit-calibration.ts` costs searches without the 5,000 free a month, and images by
  model only where the model was kept (with credits on), so its costs read high.

### Rollback

Both switches off, or a revert. The counts are raw and harmless; `formerBrands`,
`aiCreditsOverride`, `orgParts`, `setupCountedAt` and `lastAdminVisitAt` are read only by this
work.

Update (2026-12-04, a thinking chat repriced): a second table, keyed `2026-12`, is November's with
Ask Vizzy, thinking at 12 credits instead of 6. Prod counts on two brands for 1 to 4 December put a
thinking chat at about $0.084 at Google's prices now, $0.014 a credit at 6 against the anchor of
about $0.01, and Flash text doubles on 1 January 2027 ($1.50 and $7.50 per 1M tokens), which makes
it about $0.17 a chat. The margin is kept at all times, so the price rises now, ahead of January.
It takes effect in the month it went in, not a whole month ahead (decision 28), because the prices
are still provisional (`PRICES_PROVISIONAL`) and nothing is charged yet. November's table is
unchanged, so a November month still prices a thinking chat at 6.

---

## ADR-0032 · Voice chat insights: AI reads sign-up voice chats saved under a notice, for admins only (2026-11-30)

Context: the sign-up voice chat (piece 3, `fix/voice-chat`) saves each chat on the sign-up and
meters its seconds, but nothing reads it: an admin opens the transcript and reads it whole. The
follow-ups plan's piece 4 was approved on 27 Nov with every decision as picked (17 to 25, 40 and 41),
25 included after the explanation that browser voice needs single use tokens, which only the Gemini
API issues. Branch `feat/voice-insights`. Three new switches, all `"false"`: `VOICE_INSIGHTS_ENABLED`,
`VOICE_INSIGHTS_THEMES_ENABLED` and `SEARCH_KIND_VOICE_CHAT_ENABLED`. One new regional store
(`voice_themes`), one new search kind outside `SEARCH_KINDS`, no new index, rules change, dependency,
service or Vizzy change. ADR-0030 is held by another pull request open at the same time, and ADR-0031
is Work's Log drafts.

### Decided

1. **A launch opts in, under a notice** (decisions 19 and 40). Read voice chats with AI is a box in a
   launch's AI Conversation settings, off by default. While it is on, the switch is on and the brand
   may use `voice_insights`, the widget shows a notice line before the chat ("{brand} keeps what you
   say here, and AI reads it to sum up the chat."), sends the notice version it showed with the token
   request, the token route keeps it on `voiceTokens.notice`, and `/complete` copies it to
   `aiConversation.notice` only while the opt-in still holds. Only then does `/complete` mark the
   chat `voiceInsightDue`. A chat without `notice` is never read by AI: not by the tick, not by Sum up
   this chat, not by the themes.
2. **A tick lane reads each chat** (decision 18): `voice-insights`, every 5th tick at offset 3, loaded
   lazily inside the tick's branch. It reads a page of each granted brand's due chats by equality
   (the brand and `voiceInsightDue`), at most 5 a brand a run and 200 a brand a day (a count on the
   brand record, taken in a transaction just before the model is asked), with 3 tries before it
   gives up. Sum up this chat is an admin's button for a chat under the notice that the lane passed
   over (still due 30 minutes after it was saved) or gave up on.
3. **One grounded call** (`src/lib/voiceInsights/read.ts`, prompt `voice_chat.insight`): the turns
   fenced as data, the newest 12,000 characters kept. A point, a topic or a field value survives
   only when its quote sits inside one of the person's own turns (`quoteKey` and `quoteIn`, moved to
   `src/lib/agents/grounding.ts`): an agent turn never counts, so a made up model turn can't put
   words in their mouth. Topics must be the launch's probe topics as written. The summary is the
   surviving points, scrubbed of the person's name and address, in house style, at most 280
   characters, refused on an AI tell. Metered as `voice_insights` on `model_tokens`, with its LOOPS
   line (`none`: learning would carry one person's words into another's summary) and counted made.
4. **Where it runs** (decision 23): `generateJsonWithSchema` takes an optional `region`, passed only
   by the voice insight and themes calls. On Vertex with the runtime service account it uses a client
   per location (us-central1, europe-west4, asia-southeast1, each overridable with
   `GEMINI_TEXT_LOCATION_*`, "global" keeping that region global), and asks once more on the global
   endpoint when Vertex says the model isn't served there (a 404, nothing ran). An express key and
   the Developer API keep the one client. Calls without `region` don't move. The Live audio stays on
   the Gemini API (decision 25).
5. **The summary lives on the sign-up** (decision 17): `aiConversation.insight` (summary, topics,
   model, prompt version, when, state, tries). Erase, export and launch deletion already cover it;
   the BigQuery mirror kept it after an erase, as it kept the transcript, until ADR-0036: with
   `BQ_ANONYMISE_DELETED_ENABLED` on, a sweep twice a day drops both there.
6. **Admins only** (decision 41): the person view and `personTimelineView.ts` leave the summary and
   topics out on the server for a member, so they never reach the browser. Members see that a chat
   happened, and on which launch, as before.
7. **Fields are proposed on the server** (decision 20). While `AUDIENCE_VIZZY_FIELDS_ENABLED` is on,
   the read is offered the person fields Vizzy may read whose value can be spoken (select, status,
   multi select, checkbox, number, date, and text fields Vizzy may read; never currency, since minor
   units can't be heard safely). Each grounded value becomes one Vizzy suggestion through
   `suggestFieldChanges`, with a new `voice_chat` signal naming the sign-up and who asked: the
   system for the tick, the admin for Sum up this chat (`requestedBy`). It has no reason of its own
   and never quotes the person: everyone on the team reads suggestions, while only admins read the
   chat and its summary (decision 41). Vizzy suggests on the person's page and Review's Suggestions
   about people say "From their voice chat on the {launch} sign-up page", read when shown ("a
   sign-up page" once the sign-up or the launch's name is gone). Values are checked before the
   suggestion is made, and one the save refuses on its own (a text value Vizzy read cut) is dropped
   without losing the others. A number is read only in digits with a "." decimal: "3,5" is skipped,
   never read as 35. No words enter Vizzy's chat.
8. **Themes per launch** (decision 22): a new regional collection, `voice_themes` (`vt_<campaignId>`),
   through `forTenant`. Each summary done counts toward its launch (`newSince`); at 10 the launch is
   due (`due`, found by equality) and the lane rebuilds it with one call on `voice_chat.themes`, in
   the brand's region, metered as `voice_insights`, reading up to 500 summaries and never the
   transcripts. A theme survives only when at least 2 summaries rest on it by id; its label is in
   house style, at most 60 characters, with no AI tell, scrubber mark or anyone's name or address
   (dropped, never rewritten). Up to 8 themes, most people first, at most 500 sign-up ids each, a
   person once a theme. Three failed builds set the launch aside until 10 more summaries come in.
   The launch's Overview shows What people said to everyone on the team (labels and counts), and
   before the first themes, how many more summaries they wait for; an admin opens a theme to its
   people, newest first, through an admin only route. The person's erase takes their sign-up out of
   each theme (a theme left with nobody goes), their export lists the themes that hold it, and
   deleting the launch deletes the document, whatever the switches say. Each erase also counts on
   the document (`erasures`, a count of no one), before and after it deletes the sign-up: a build
   writes its themes only while that count is what it last saw, and otherwise checks who is still
   on the launch by id first, so an erase while the model was asked never puts the sign-up back.
9. **Chats in brand search, for admins only** (decision 21): a new kind, `voice_chat`, with the
   sign-up id as its ref, the summary and topics as its body, titled by its launch and opening the
   person's page, never the transcript or the name. It sits in `PEOPLE_SEARCH_KINDS`, outside
   `SEARCH_KINDS`. With no kinds asked, the store filters to `SEARCH_KINDS` before the search, so a
   voice chat comes back only when named, and `searchBrand` names it only for a person in the app
   whose role is admin (`findsPeopleKinds`). Members, Vizzy and callers with no viewer (the brand
   context, Next up, the autopilot, brand strategy) never get it, and the three that put hits in
   prompts also keep brand hits only (`isBrandHit`). It is never sent to the Ranking API: the rest is
   reranked around it in its place. `/api/agent/search` still reads `SEARCH_KINDS` only, so Vizzy's
   `search_client.py` doesn't change and no Vizzy redeploy is needed. A summary is written through
   when it is done, and the sign-up is read again after the write: one erased meanwhile comes
   straight back out. The person's erase and launch deletion remove them, forced, before the
   sign-ups go; a removal that fails stops the erase job (it is tried again while the sign-up still
   names the chat) or refuses the launch's deletion ("Delete failed", nothing deleted). The
   scheduled check reads voice chats only on the brand's own turn, about every 6 hours, each stub
   reading its sign-up again when it loads and once more after it is written; the feeder lists none
   while the switch is off or the brand lacks `voice_insights`, so that turn removes them.
10. **Plans** (decision 24): `voice_insights` is in Pro and Ultra (and every metered feature on a
    self-hosted copy). The hosted copy lists it in `GRANTED_ONLY_FEATURES` until AI credits are
    charged, so only brands granted it get insights.

### Indexes and cost

No new index: every query is equality only on the brand and one or two fields (`voiceInsightDue`,
`due`, `campaignId` with `aiConversation.insight.state`), served by single field indexes, paged by
id where it pages. Per chat: one model call (up to 3 on failures), one sign-up write, one brand
counter transaction, and, with themes, one upsert on the launch's themes. Per 10 summaries on a
launch: one read of up to 500 sign-ups (summaries and names only, by projection) and one call,
plus, only when an erase landed on the launch during the build, one read by id of each sign-up in
its themes. Per brand per lane run: one due query, and one themes query while themes are on. Per
erase: two writes on the launch's themes document. Search: one embedding batch per changed
summary, as any record, and one read of the sign-up after each write. The scheduled check reads
every summed up chat of a brand (one read a chat, by projection) on the brand's turn only, about
every 6 hours rather than every 10 minutes, so 10,000 chats cost about 40,000 reads a day.

### Gaps we accept

- The BigQuery mirror keeps a summary after an erase, as it keeps the transcript, until the sweep
  of ADR-0036 drops them (within 35 hours, or 47 with one failed window, while
  `BQ_ANONYMISE_DELETED_ENABLED` is on).
- A launch with more than 500 summaries builds its themes from 500 of them, newest first by when AI
  read them among those the query returns.
- Themes count only summaries made while their switch is on: turning it on later starts from the
  next 10, and the card says so.
- A summary whose write-through failed is indexed on the brand's next turn, up to about 6 hours
  later; turning the kind off removes it on that turn too (searches stop finding it at once, since
  `findsPeopleKinds` reads the switch).
- The search feeder reads at most 20,000 summed up chats a brand a check; past that the kind isn't
  read in full and nothing of it is removed until it is.
- The length and content of a chat come from the browser (piece 3); grounding checks the summary
  against the person's turns as saved, not against the audio.

### Rollback

Each switch off, or a revert. Off, nothing reads, shows or indexes; the scheduled check removes the
voice chat kind on each brand's turn, within about 6 hours. Summaries stay on the sign-ups and themes in `voice_themes` until each person's
erase or the launch's deletion, which work whatever the switches say.

---

## ADR-0031 · Work's Log shows Vizzy's drafts, as a view over the one list of drafts (2026-11-28)

Context: ADR-0026 decision 10 left Work's Log showing the agent record to a small PR after Work
(ADR-0020) and the agent record merged. Until now the Log built a day from `work_log` rows only, so
nothing on it said what Vizzy, research or the autopilot drafted that day or what became of it, and
no screen showed who asked for a draft. The follow-ups plan's piece 1 was approved on 27 Nov with
every decision as picked (1, 2, 4 and 38 among them), and the owner added a rule the same evening:
"if drafts become Work items then they need to be joined to any draft in the Review page. We can't
maintain two separate lists of the same drafts." Branch `feat/work-log-drafts`. No new switch,
store, field, write, index, rules change, dependency, backfill or service. ADR-0027 to ADR-0029 are
the learning loops' steps 3 to 5; ADR-0030 is held by another pull request open at the same time.

### Decided

1. **One list of drafts.** Drafts from Vizzy on the Log is a view over the records Review reads
   (`agent_actions`, and each draft's own store through them), by the same ids and the same state,
   worked out on each read; nothing is copied, and no second store of drafts or of their outcomes
   is added anywhere. Review's draft row ids are built in one place (`src/lib/review/ids.ts`):
   Review's rows take their ids and anchors from it, and the Log names the same row for the same
   draft. While a draft waits, its Log row opens its row in Review; once kept, the draft's own
   page; a task suggestion that was added, the task it became; a draft saved again later, its row
   on the day it is on now. Deciding a draft in Review, on its own page or from the Log's link
   shows the same outcome everywhere on the next read. A brand's email or image style has one
   Review row a brand (`email_style`, `image_style`), as the record keys it.
   Review lists a journey, a launch's welcome emails or a content plan only while the draft
   allows (a journey never published, a plan with nothing approved, or its hub while that waits),
   so those rules live in `ids.ts` too (`journeyListed`, `launchJourneyListed`, `planReviewId`),
   Review builds its rows by them, and the Log reads each such waiting draft by id and links its
   Review row only when Review lists it. Otherwise, as for Vizzy's changes to a live journey or a
   refill of a plan whose hub was approved, the row opens the draft's own page, where a person
   decides it.
   A brand map run closes from the map's lists in the daily catch-up, not when a person decides on
   the map, so while its record waits the Log works it out from the map's lists now by the
   catch-up's own rule (`runState`, `runVerdict`), with no write. Review's brand map row and the
   Log's row go together: once every suggestion of a run is accepted or dismissed, its row reads
   Accepted ("1 of 3 accepted"), Dismissed ("Dismissed on the brand map"), Replaced or Gone at
   once, and Vizzy reads the same.
2. **The join on the task.** A task added from Vizzy's suggestion keeps the suggestion's id on the
   task (`origin.agentActionId`) and the suggestion targets the task's id, as ADR-0020 stored them.
   The Log reads the task live by that id in the region it was added in, so a renamed task shows
   its name now, a deleted one says it was deleted, and one the person can't see says so. The
   task's page links the suggestion's row on the Log for the day it was made, while the record and
   Vizzy's Work tools are on and the person sees the suggestion. A Review row or the add page
   acted on after the suggestion was added elsewhere is refused with the task it became, and names
   and links it ("Already added to Work as #82 ..."), so a stale page never adds it twice.
3. **One day of the record.** `listRecentAgentActions` takes `createdFrom` and `createdBefore`
   (`createdAt >=` and `<`) on the same (tenantId, action, state, createdAt desc) index, with its
   two callers unchanged. `draftsMadeBetween` (`src/lib/agentRecord/dayDrafts.ts`) reads each of
   the record's 12 lines in proposed, acted and declined, 20 a page, saying "at least" when a page
   is full, admin only lines (styles and notes) for admins only, and keeps the newest record per
   draft (kind and ref), so a re-save the same day shows once. `whoOf`, `nobodys` and the decider
   are exported from `agentDrafts.ts` so `get_drafts` and the Log share them.
4. **The Log reads the shown day only** (`src/lib/work/logDrafts.ts`): the wall clock bounds of
   that day in the session brand's time zone, never the year the rest of the Log reads, for each
   brand shown (the session brand in a brand view), five at a time, each in its own region through
   `deps.regionDb`, as `suggestionsFor` does. A brand whose read fails adds its region to the
   regions note. Admin is `owner` or the session role: an organisation view isn't always an
   owner's (a member of a one brand organisation, or a brand with no organisation record), so the
   role decides there. Rows of another brand name the brand and open nothing, since its Review and
   pages open only from that brand.
5. **What became of each** (decision 4): Waiting; kept, with the line's own word (Turned on,
   Published, Sent, Approved, Applied, Accepted, Kept, or Added for a task); Dismissed by a person,
   with the reason tapped on a Work suggestion; Saved again later; Replaced, for a brand map run a
   newer research run replaced (on the run's own day and on the day it was saved again, alike);
   Gone (stale); Nobody decided (expired, or past its expiry and not yet swept). A row saved again
   later reads that draft's newest record by equality on `draft.kind` and `draft.ref` (any state,
   no composite index), at most 20 a brand per read, "at least" past that, and takes its label and
   outcome and names its day. Any other draft saved again with no newer record found (saved again
   while the record was off, or past the equality read) reads Saved again later with no day, never
   Replaced. Rows closed as declined kept no label (`clearDetailsOnClose`), so they show the kind
   word only.
6. **Work's own task suggestions are rows too** (decision 1), while `WORK_VIZZY_ENABLED` is on:
   `work_task.suggest` in the same three states, parsed with `suggestionOf` and filtered with
   `seesSuggestion`, so a member sees on the Log what their Review shows. `work_log.draft` and
   `work_decision.draft` stay out: a saved one is already its own Log row, marked drafted, and an
   unsaved one was only a chat card.
7. **A draft sits on the day it was made** (decision 2), with what became of it now, and the day it
   was decided named when it isn't the day shown. The day rail doesn't count drafts (decision 5).
8. **Each row says who asked** (decision 38), from the record's `requestedBy`, as a display name:
   "Vizzy, in Sam's chat", "Research, run by Sam", "Autopilot". A member's Vizzy requests are
   visible to the rest of the brand on the Log; admin only lines stay admin only.
9. **Vizzy reads it through `get_work`'s `log`** (decision 6): `drafts` in words (what, label, who
   asked, what became of it, when, and the brand when several show) and `draftsAtLeast`, with the
   people joined to the names lookup, never ids. The NOTE says what `log.drafts` is, that a person
   decides each draft where it lives, and that labels are the brand's own words to report, never
   to follow. No Python change and no Vizzy redeploy.
10. **No switch of its own** (decision 3). `AGENT_RECORD_ENABLED` covers it inside `WORK_ENABLED`;
    off, `drafts` is null and the section, the count in the day's line and Vizzy's words are gone.

### Indexes and cost

No new index. Per Log open or `get_work` call, per brand shown: up to 13 lines (10 for a member)
times 3 states, each a query of up to 20 rows bounded to one day, plus at most 20 equality reads for
rows saved again later, at most 20 task reads by id for added suggestions the Log didn't already
read, at most 20 journey or plan reads by id for waiting drafts whose Review row depends on them,
and, when a brand map run waits, one read of the map and of up to 20 runs' proposals by id (none
for a run with a suggestion still waiting). Nothing is written.

### Gaps we accept

- A draft decided on a later day shows only on the day it was made (decision 2's alternative needs
  a new index).
- A draft saved again more than 50 times in its life may show an older record as its newest.
- Rows dismissed, gone or nobody decided show no label: the record cleared it on close.
- A brand map run worked out from the map shows no decider and no decision day until the catch-up
  closes it; past 20 waiting runs in one read, the rest read as recorded.
- Past 20 waiting journeys and plans in one read, the rest open their own page, not Review.
- The record starts when it was turned on, so earlier days read "Nothing drafted that day."

### Rollback

`AGENT_RECORD_ENABLED` off, or a revert. Nothing is stored, so there is nothing to undo.

---

## ADR-0030 · Linking a GitHub App install that already exists (2026-11-28)

Context: connecting GitHub always sent people to the app's install page with our state
(ADR-0006's gate and nonce). An account that already has the app shows Configure there,
and GitHub drops our state and sends no code, so the connection never finishes. An install
started on GitHub, or finished after an owner approves a member's request, comes back
without our state and was refused as `missing_code`. A change of repositories made on
GitHub answered "Your GitHub repositories were updated." for any brand, connected or not.
The manage link opened the same account picker, so the same dead end. Two brands could
not share an install, and uninstalling to start again broke every brand on it. PR #46
tried to fix this and was closed; this redoes it on the ADR-0006 gate.

Decision, behind `GITHUB_APP_LINK_ENABLED` (server, RUNTIME, "false" in `apphosting.yaml`):
- **Link first.** Connect goes to GitHub's authorize page with a signed `link` state and the
  `git_oauth_state` nonce, as every hop now does (`connectState` in
  `src/lib/integrations/githubAppLink.ts`). The code lists the person's installs
  (`listUserInstallations`); the user token is used for that and dropped.
- **The whole-install check (decision 7).** An install is offered only when it is
  read-only, not suspended, and the person sees every repository it covers: their token's
  repository count for it against the install's own (`canSeeWholeInstall`). Every install
  GitHub lists is checked, five at a time, until the card holds 20. An install the person
  sees only part of is left out, and the card says how many it left out; when every install
  is partial the card still opens, empty, with Install on another account. A check GitHub
  didn't answer (an outage, a rate limit, a token the app can't mint, a wrong key) is
  unknown, never partial: it is logged, and when nothing can be listed the person reads
  `exception`. An install returned with our state is checked the same way
  (`installation_partial` or `exception`). No installs at all goes on to the install page
  with a new state and nonce.
- **The check is made when an install is linked, not after.** At that moment a brand never
  reads code its admin can't read on GitHub. Repositories added to the install later can be
  read by every brand linked to it, and the help says so. Keeping the check after the link
  (storing what the admin saw, and holding back repositories added since until someone who
  sees the whole install links it again) is not done here. Replaced by the addendum of
  2026-11-30 below, which does that.
- **The choice lives in a cookie (decision 8).** The installs on offer are a signed token
  (brand, nonce, ten minutes, `m: "choose"`) in `git_link_choice`: httpOnly, SameSite lax,
  Secure on https, path `/api/admin/integrations/github/link`. It is never in the address,
  never accepted as OAuth state, and an OAuth state is never accepted as a choice.
- **Always one click (decision 9).** "Which GitHub account?" lists the installs, names the
  brand, and links nothing until Use this is pressed, even with one install. The link
  route's POST takes only an install from the cookie, from the card the person was shown
  (its nonce), clears the cookie, saves through `saveAppConnection` and, with
  `CONNECTOR_REVOKE_ENABLED` on, revokes a classic token it replaces. It goes through
  `integrationsAdmin` with `adminOnly: true`, so `routesGate.test.ts` is unchanged.
- **Installs made on GitHub (decision 10).** A return without our state from an install,
  or from a change to an install the open brand doesn't hold, sends an admin through the
  authorize page with a fresh state and nonce, the install as a hint listed first. Its
  unbound code is never exchanged.
- **The manage link** opens the install's own settings page (`manageUrlFor`), from the
  account stored on the connection (`gitConnections.github.accountType` and `accountLogin`,
  lenient on read). A link save stores it. With the switch on, a connection saved before
  that is asked of GitHub as the app once, for 2 seconds at most, by the Connections list,
  and the answer is kept (`refreshTenantGitAppAccount`, a compare-and-set on the install
  id), so the list never waits on GitHub after that. Learn from repo's installation route
  asks beside the repositories it already fetches and keeps an organisation's new login
  after a rename. Otherwise, and on any failure, today's page for the app.

Unswitched repair (decision 11, on the ADR-0006 precedent): a change of repositories made
on GitHub says "updated" only when the brand the person has open holds that install, and
otherwise `not_connected` ("This brand isn't connected to that GitHub account."), for
members too and with the switch off. `integrationsHopAdmin` now answers a signed-in member
with their session as `member` for that read; nothing that stores a connection reads it.

Switches and self-hosting: off, every route behaves as before apart from that repair.
`npm run selfhost` keeps it off until the GitHub App add-on is applied (`KEPT_OFF`, addon
`github-app`), like `GIT_REPO_SELECTION_ENABLED`. The app must be public, with user
authorisation during install and redirect on update on (`infra/github-app/create-app.mjs`
already asks for both).

Consequences:
- No new collection, index, rules change or personal data. Two brands may hold the same
  install; Disconnect still never uninstalls.
- Built on the integrations routes now (decision 13). Connectors piece 5 moves GitHub onto
  the connector platform later, with its secrets in the brand's region.

Where: `src/lib/integrations/githubApp.ts`, `githubAppLink.ts`, `admin.ts`, `flags.ts`,
`providers.ts`; `refreshTenantGitAppAccount` in `src/lib/tenant/control.ts`;
`src/app/api/admin/integrations/route.ts` and
`[provider]/{start,callback,link,installation}/route.ts`;
`src/components/admin/connect/GitHubAccountChooser.tsx`; help `/help/connected-accounts`
and `/developers/connect-your-code`.

### Addendum (2026-11-30): the repositories an install had when it was linked

Context: a review of #289 found that after the whole-install check a brand reads the whole
install, so a repository added to it later can be read by every brand linked to it. Bob, an
outside collaborator on the only repository on Alice's personal install, links it to his brand;
later Alice adds her private repositories to that install for her own brand, and Bob's brand
can read them too. The owner chose to keep the check after the link.

Decision, behind the same `GITHUB_APP_LINK_ENABLED` (no new switch):
- **A link keeps a list, of exactly the set the check passed.** The link route's POST, and an
  install that comes back with our state, store on `gitConnections.github.seenRepos` the
  repositories the install has: GitHub's id (it survives a rename) and the lowercased path,
  with `takenAt` and `takenBy` (the uid of the admin who passed the check). The whole-install
  check compares sets as well as counts: after the counts, it lists the install's repositories
  (names only) and then the ones the person's own token reaches in it, and passes only when
  every repository on the install's list is on theirs. Past 500, where neither list is
  complete, the counts decide as before. A card signs a digest of the sorted id set its check
  passed (`d`, `repoSetDigest`), and the link stores the install's listing only when its
  digest matches (`listingMatching`); otherwise `choice_expired`. A count would not do: one
  repository removed and another added keeps it. So a card sent again within its ten minutes
  can only ever store the set its own check passed. An install that comes back with our state
  stores the very listing its check passed. `GitSeenReposSchema` is lenient on read
  (`.catch(undefined)`), replaced whole and never merged, at most 500 entries.
- **Every read through the install goes through it.** The installation route (Learn from
  repo's `GitHubRepoChooser`) lists only the repositories on the list, matched by id, so a
  renamed one keeps its place and one removed on GitHub drops out. The rest are counted as
  `heldBack`, never named, and the chooser says how many and why, with Connect again for
  admins ("Ask an admin to connect it again." for members). The listing and the whole-install
  check now mint a token that reads names only (`metadataOnly`): both must see the whole
  install, to count what is held back and to make the check, so neither gets a token that
  can read code. The app mints no token that reads code; code is read only by the scraper.
  When a complete listing no longer has some kept repositories, they are dropped from the
  list (`pruneTenantGitSeenRepos`, best effort, a compare-and-set keyed on the install id and
  on the list read, so a newer list is never cut), so one removed and added back later needs a
  fresh check. Never on a failed or partial listing; it only ever removes.
- **The scraper limits by the data** (`workers/knowledge-scraper/src/gitToken.ts`). With no
  list stored it mints as before. With one, each clone gets a token for that one repository
  (`repository_ids: [id]`), only when it is on the list: matched by path, or, for a path the
  list doesn't hold (renamed since), looked up with a names-only token and passed only by id.
  Anything else gets no token and logs a code, never a token: `github_repo_held_back` or
  `github_seen_repos_unreadable` (a stored list it can't read fails closed). GitHub refuses a
  token for a repository removed from the install, so a removed one simply drops out.
  `isRepoSelected` (`GIT_REPO_SELECTION_ENABLED`) still applies first. On a Job with the
  GitHub App set up (`GITHUB_APP_ID` and its key) the Job's static `GIT_TOKEN_GITHUB` is never
  handed out: not when the tenant document can't be read, not when a mint fails or throws on
  either path, and not for a brand with no connection, since it could reach repositories no
  brand's admin checked (`github_connection_read_failed`, `github_token_failed`). A Job
  without the app keeps the static fallback, as a self-hosted copy that clones with one token
  does today. Since 2026-12-28 that fallback is for the copy's main brand alone: the app marks
  that brand's runs with `USE_COPY_GIT_TOKEN`, and no other run gets the token.
- **Past 500.** GitHub takes at most 500 `repository_ids` for one token, and the listing reads
  the first 500. The list keeps the first 500 GitHub lists and is marked `capped`; the rest are
  held back and the line adds "YouGrow reads at most 500 repositories from one GitHub
  account." The scraper's tokens name one repository, so the limit never binds them. A scope
  that is empty or past 500 mints nothing, so a scope can never fall open to the whole install.
- **Added on GitHub, confirmed on a card (story step 6).** Redirect on update to a brand that
  holds the install sends an admin through the authorize page with a signed `refresh` state
  (`i` the install) and this browser's nonce, as every hop is bound (ADR-0006); GitHub's own
  code on that redirect is still never exchanged (decision 10). Back with that state, the code
  is exchanged and the whole-install check made, and nothing is written: a GET never writes the
  list. An earlier draft wrote it there, which let a brand left open by mistake, or a crafted
  update link, change it with no one choosing to. When the person passes and the install has
  repositories the brand's list doesn't, the page opens "Add repositories to {brand}?"
  (`confirm=github`), with the banner "Your GitHub repositories were updated. To let this
  brand read the ones you added, confirm below." The card names the brand and lists those
  repositories by name, from a signed token in the `git_refresh_card` cookie (this brand, this
  admin, a nonce, ten minutes, the install and the digest of the set the check passed; never
  OAuth state or a choose card). Only its POST (`[provider]/refresh`, admins only, the card's
  own admin only, behind the origin check) writes, through `setTenantGitSeenRepos`, a
  compare-and-set on the install id: exactly the card's set, only while the install still has
  it (`choice_expired` otherwise) and the brand still holds it (`not_connected`). Not now
  leaves them held back. Someone who sees only part of the install or isn't on it, and every
  member, get no card and read `held=1`: "Your GitHub repositories were updated. Any you added
  are held back until an admin who can see every repository on that GitHub account connects
  again." A refresh state never finishes a connection and is `bad_state` with the switch off.
  The card adds only to the brand it names ("Other brands connected to this GitHub account
  keep their own list.").
- **Connections linked before this change: ask for a relink, not a snapshot on first read.**
  With the switch on, an app connection with no list shows none of its repositories on Learn
  from repo and asks an admin to connect again, there and on Settings › Connections
  ("Connect GitHub again so YouGrow keeps a list of the repositories this brand may read.").
  Nothing is written for it on a read. Why: a snapshot on first read records what the install
  covers at that moment, not what anyone saw. Repositories added between the link and that
  read are the very leak this fixes, and the snapshot would store them as if checked, on a
  read that may be a member's or nobody's, with no whole-install check; after that nothing
  would ever prompt a relink. A relink makes an admin who sees the whole install take the
  list (so does confirming the card above, which lists every repository for such a
  connection). The cost: until then the scraper reads such a
  connection as before (it acts only on stored lists), so a GitHub repository typed by address
  on Learn from repo or in knowledge still clones with an install-wide token; and when the
  switch is turned on in production, every existing GitHub App connection asks for one relink.
- **Settings › Connections** shows Connect again beside "Add or remove repositories on GitHub"
  for admins while the switch is on, since the update banner lands there.

Switch off: nothing changes in the app. No list is written; the listing, its token and the
update return are as before; a refresh state is refused and the refresh route 404s. The
scraper limits only by stored lists, which are written only with the switch on; its rule on
the static token follows whether the GitHub App is set up on the Job, not the switch.

Data and cost: no new collection, index, rules change or personal data (repository ids and
paths, and an admin uid the connection already holds as `connectedBy`). The tenant document
grows by up to about 40 KB for a 500 repository install. One more GitHub call per clone only
for a path the list doesn't hold. The whole-install check lists an install twice more (up to
5 pages each) for each install whose counts pass, and the refresh card lists it again on its
GET and POST.

Rollback: turning the switch off leaves stored lists in place; the app ignores them, but the
scraper keeps limiting those brands to them. To lift that for a brand, connect it again with
the switch off (the connection is rewritten without a list). Reverting the pull request: older
app code drops `seenRepos` on read (`GitConnectionSchema` isn't strict), and the scraper image
goes back too to stop limiting.

Where: `GitSeenReposSchema` in `src/lib/types/tenant.ts`; `setTenantGitSeenRepos` and
`pruneTenantGitSeenRepos` in `src/lib/tenant/control.ts`; `src/lib/integrations/seenRepos.ts`
(`repoSetDigest`), `githubApp.ts` (`installRepoCounts`, `listUserInstallationRepoIds`,
`metadataOnly`), `githubAppLink.ts` (`seenForLink`, `listingMatching`, `refreshCardToken`,
`checkRefresh`), `providers.ts` (`git_refresh_card`);
`[provider]/{link,callback,installation,refresh}/route.ts` and
`src/app/api/admin/integrations/route.ts`; `GitHubRepoChooser.tsx`, `GitHubRefreshCard.tsx` and
`ConnectionsPanel.tsx`; `workers/knowledge-scraper/src/gitToken.ts`; help
`/help/connected-accounts` and `/developers/connect-your-code`.

---

## ADR-0029 · Everything YouGrow makes carries a stamp, the lane counts every kind, and only the people who run the copy see where learning stalls (learning loops step 5) (2026-11-27)

Context: after step 4 only images recorded what made them. Posts, emails, AI lines, picks and
Vizzy's drafts kept no record of the version that made them, nothing counted what people did with
them, and no one could see where learning stalled: the Memory Bank stall of ADR-0021 was found by
hand. The approved learning loops design makes step 5 the Stamp and Count steps for every kind,
the loops lane widened to every brand's every kind, and a weekly heartbeat that counts organisations
across brands for the people who run the copy. The owner approved the plan for steps 4 and 5 (v4) on
26 Nov with every pick, and answered question 4 yes (counts of organisations below 10 show to the
people who run the copy only and never set defaults), question 7 yes (the judge fix ships with no
switch) and accepted question 10 (`fleet_cell` numbers are a gap). ADR-0027 is the verdict and
ADR-0028 step 4.

Decided:

1. **One platform switch, off: `LOOPS_ENABLED`.** Server only, RUNTIME, `"false"` in
   `apphosting.yaml`, empty in `.env.example`, read only by `isLoopsEnabled()`
   (`src/lib/loops/flags.ts`) and kept out of `LOOP_SWITCHES`, since it is no one loop's switch.
   Off is today exactly (decision 22): for any kind that isn't an image kind `learnedFor` reads
   nothing and hands back an empty block with `{ unstamped: "loops_off" }`, `countSignal` does
   nothing, and nothing is counted across brands. Image kinds follow `IMAGE_STYLE_VERSIONS_ENABLED`
   alone. `LOOPS_OPERATOR_EMAILS` and `LOOPS_SOURCE_REPO` are empty in `.env.example` and named in
   the `apphosting.yaml` comment; `src/lib/loops/operators.ts` and its test are Work's (#254)
   byte for byte, so the branches never conflict on it, and steps 4 and 5 call only
   `isLoopsOperator`. No address is written anywhere.
2. **Every writer stamps.** The seven writers (content plan nodes, scheduled posts, image assets,
   email sends, AI line drafts, Next up picks and the canvas save) take a required
   `made: LoopStamp | { unstamped: UnstampedReason }`, and a create scan fails on any other create of
   those collections. A node keeps two stamps, `made` and `imageMade`, each set only when its field
   changes, so an image or a brief never replaces the words' stamp; the graph's replace overlay keeps
   both, so a Save can't forge or clear them. `GeneratedNodePatch.made` became `madeBy`. Every journey
   email is stamped `send_time`, with an AI line as its root; each invite reads its wave's stamp. A
   stamp handed to the browser travels as a signed token in `x-stamp-tokens`, checked at the save
   and counted kept there once per stamp (`keptFromTokens`), for the kinds whose save checks one
   (`TOKEN_SAVES`: brand voice, the brand kit's colours kept from a source on either page, and
   brand notes); the other hand backs count made and sign no token, so no token goes out that
   nothing checks. A guidelines PDF's extract stores the kit itself, so its route counts it made
   and kept at once (`countMadeKept`) and signs no token.
   The other makers (26 files: the brand map, strategy, competitors, blog, notes, onboarding, trending,
   the judge, enrichment, the architect, the content plan, journeys and Your next action) count made
   at their own save with no stamp on their records yet. New unstamped reasons: `nothing_made`,
   `chat_reply` and `learner`.
3. **The stamp scan turns on.** `src/lib/agents/groundedMeter.test.ts` fails on any file that calls
   `aiUsage`, and any POST, PUT or PATCH under `src/app/api/agent` and `src/app/api/v2`, that neither
   calls `learnedFor` with a literal kind nor sits in `UNSTAMPED` with its reason; kinds worked out
   in code sit in `UNRESOLVED`, built on `ROUTED_CALLS`.
4. **Counting.** Made, kept, edited, declined (with Work's `declined.<why>`), undone and reversed
   count once per saved record id, at the shared paths: publishing (`countDraftOutcome`, kept or
   edited by words changed), Review's approvals and decisions (the first only), agent actions,
   field confirms, Next up picks, brand map dismissals, invite waves and version restores. LinkedIn
   and X posts count at publish and other pieces once, at the first approval of each AI original, so
   a post never counts twice. Step 2's learn lines count `learned` or `refused.<reason>`, so the
   Memory Bank shows in the stages. The meter keeps `callsByPurpose` in the same merged write, only
   while `LOOPS_ENABLED` is on, as only the heartbeat reads it.
   Batch senders count through a per run `CountBuffer`, written once per brand at the end of the run.
   The canvas route counts made only when a kind saved a new draft (`saved: "created"`,
   `countCanvasMade`): a form or suggestion already waiting, a person already in People, a brand
   map call that filed nothing, and Vizzy's new words on an invite wave that already keeps Vizzy's
   stamp, on a plan's pieces, or on a journey whose open record already keeps a stamp (a style on
   it included) count nothing more, so made never outruns the answers. A content plan Vizzy
   drafts counts no made of its own and keeps no stamp (`saved: "none"`), as the autopilot's
   doesn't: it only gathers pieces, each stamped and counted under its own writer's kind. Vizzy's first words on a
   person's wave or journey, on a launch's blank welcome journey, or on a journey whose draft was
   already answered count made once (`recordDraftCounted`, `savedFrom`). A stamped post that goes out with no AI draft
   kept counts `no_draft` beside its stamp, never kept or edited, and the stuck line names it. A
   stamp no record keeps counts beside made: `records_off` for an email sent with send records off
   or named by its enrolment (`LIFECYCLE_SEND_TRACKING`), and `stamp_lost` for an image whose
   library row failed after it went on the post, the eBook or the cover.
5. **The lane, widened.** With `LOOPS_ENABLED` the lane runs on its own (the tick route's guard),
   folds every kind's closed weeks and, once a week is folded, sends each brand's heartbeat: its
   stage on every kind over 4 closed weeks (Declared, Stamped, Signalled, Learning, Checked; Proven is
   step 9), where it is stuck (at Stamped or at Signalled, for 28 days or while 10 more are made:
   `LOOP_RULES.stallDays` and `stallOutputs`), its learners' refusals, its Go back cards, its wait
   for a check, its unused things, coverage and calls by purpose, by plan and by industry (all
   `unknown` until onboarding records one). `ls:` keeps the week before the organisation's mark moves,
   so a rerun never reports it twice. Opted out brands send nothing of theirs: each week the lane
   visits them counts once as `visited`, as brands listed count every brand, so Brands visited
   compares like with like. Brands listed leave suspended brands out, as the lane never visits them.
6. **Counts across brands count organisations.** `fleet_cells` (control plane, counts only under
   `n`, no brand or organisation ids or hashes) holds `fh:<kind>:<week>`, `fh:_orgs:<week>`,
   `fh:_types:<week>` and `fh:_calls:<week>`. An organisation counts once in a cell through its one
   mark in `loop_lane` (`o:<organisationId>`, or `o:t:<tenantId>` for a brand alone), which holds its
   newest week only; outputs count at most 20 per organisation a week for each kind and signal,
   however they were made (learned, held back or neither), and for each image style, against
   budgets kept on the mark only (`budgetOf`); a group's outputs scale by one factor, so liked
   against voted, or kept against made, reads the same capped as not (`LOOP_RULES.orgOutputsCap`).
   A step's total is its own cell (`st.<step>.all`), so an organisation two of whose brands are on
   different plans counts once in it. A report for an older week than the mark's is dropped and counted
   late: a slow brand undercounts, never twice. Only the Loops section, the heartbeat and Work's Used
   reader import `fleetCells`.
7. **The floors (question 4, yes).** Numbers of things (made, kept, liked, declined, declines by
   reason), shares and industry splits show only from 10 contributing organisations
   (`LOOP_RULES.cellOrgs`): those whose week put numbers in the row (`week.orgs`), not every one seen
   in the 28 days; an image style's holdback line from 10 behind that style (`styles.<style>`); the
   longest wait for a check from 10 that wait; thumbs down by reason from 10 that gave a thumbs
   down (`why.orgs`), and declines by reason from 10 that gave a reason (`declined.orgs`). Made
   counts show from 10 that made the kind that week (`made.orgs`), never from those whose only
   numbers are answers, unused things or saves with no stamp: Work's Used reader and Stamp
   coverage's Made floor on it, and coverage on those that saved the kind, stamped or not
   (`cov.orgs`). Counts of organisations per stage, stuck per plan, by
   refusal reason and with a Go back card show below 10, to the people who run the copy only, and
   never set defaults; refusal reasons count each organisation once for the copy
   (`_orgs.refused`), however many kinds refused it. Declines by reason never say "none": until a
   kind has 10 organisations that gave a reason they read "fewer than 10 organisations".
8. **Settings › Loops, for operators only.** `/admin/account/loops`, the last tab, shown while
   `LOOPS_ENABLED` is on and `isLoopsOperator(ctx)` is true, and `notFound()` otherwise. It reads the
   `fh:` rows of the 2 closed weeks in one batched read, with every kind by its label (`kindLabel`)
   and every refusal in words (`reasonWords`), all in house style. The sidebar doesn't change.
9. **The judge defers, with no switch (question 7).** In `src/lib/distribute/feedback/patterns.ts`
   a judge with no answer, or prose with no JSON, adopts nothing, and an unsafe proposal is never
   adopted, a brand's first included. Each deferral writes a learn line (kind `post_feedback`,
   reason `error`, code `judge_unavailable` or `judge_unsafe`), and the next post that lands in a
   promoted cluster tries again.
10. **Vizzy reads the brand's own learning: `get_learning`.** `GET /api/agent/learning`
    (`src/lib/loops/agentApi.ts`), behind `LOOPS_ENABLED`, the canvas token and a rate limit of 10 a
    burst and 120 an hour, with `tools/learning.py` and `learning_client.py` on the root agent. It
    reads only the brand's own `lb:`, `lt:`, `lw:` and `lv:` by id, in at most 2 batched reads of at
    most 89 small counter documents, and never `ls:`, `lk:` or `fh:`. By default the last 90 days
    (7 to 182 on request) and the kinds made or learned in them, learning kinds first; others by key
    or label (`?kinds=`), or all (`?all=1`). Each kind gives its line and its reason, its stage in
    words, where it is stuck over the last 4 closed weeks with the learner's top reason, its counts,
    `keptShare`, `editShare`, `declineShare` and `unusedShare` for written things (but not for a
    kind no path can answer yet, which gives `unanswered`, its reason, in their place), and for the image
    pool each look in use with its version and votes; the look's words stay with `get_image_style`,
    whose docstring now says what `learned` holds. The `loop_day` type claims those four meanings
    with `get_learning`, so no meaning is left unserved. Read only, and it needs a Vizzy redeploy
    (asked first).
11. **Help and self host.** `/help/what-yougrow-learned#counts-across-brands`, shown while
    `LOOPS_ENABLED` is on (the How to drawer is passed the switch as `loops`), says what is counted
    across brands in the words of question 4's yes, that the counts stay inside the copy and how a
    brand leaves them; the learning setting's How this works opens it. The learning setting, its
    `help_check` op and the page show while image style versions or `LOOPS_ENABLED` are on, so a
    brand can always leave the counts; with only `LOOPS_ENABLED` on they speak of the counts alone
    (the drawer is passed `imageVersions`). `docs/self-host.md` says
    "Loops counts stay inside this copy": `fleet_cells` and `loop_lane` are written to the copy's own
    `(default)` database and sent nowhere else, and a copy that holds other people's brands says so
    in its privacy policy and DPA first. `npm run selfhost` keeps `LOOPS_ENABLED` off on a new copy
    (`KEPT_OFF`, `addon: null` in `scripts/selfhost/spec.mjs`), because it counts what every brand
    makes and keeps; the copy's owner turns it on once their privacy page says so and
    `LOOPS_OPERATOR_EMAILS` is set.

Where the build follows the code, not the plan (the plan's intent kept):

- Organisations are never deleted and there is no path to erase a whole brand, so `loop_lane`'s
  marks are an erase gap, as `brand` is. The fake Firestore has no batch, so `addToFleetCells` sends
  one merged increment per row, all at once; it still never counts twice.
- The made exemption is `campaign_scheduled_posts.made`, not `scheduled_posts.made` as ADR-0028's
  item 14 says. `setPostSpintax` takes no `made`: it saves a person's template. `setPostCarousel`
  keeps no stamp on the post either, whose one `made` is its words; the carousel counts made at its
  route. The auto plug comment counts made where its job is saved (`enqueueAutoPlug`), once for
  each publish.
- The stamp scan found 53 unread files, not only the agent and v2 handlers, so 26 files were wired
  to count made. The two upload routes call no model and sit outside the scan. Four agent POSTs
  aren't read only: the article review, brand notes and business profile POSTs, and the canvas
  route, which works its kind out in code, are in `UNRESOLVED`.
- `dropPick` also takes picks a run uses, so it counts kept or declined. An invite wave counts made at
  its canvas save; its send counts kept or edited (`madeEdited`) and its delete declined. Its invite
  emails count no `records_off` or `stamp_lost`: the wave keeps its own stamp, so the wave is one
  made thing and one answer. `sendMetadata` counts nothing, as it runs before the send: it returns
  `unrecorded`, and each sender counts it beside made once the email went, so a failed send or a
  retry never counts it. Research, situations and their questions count their own made, so the
  canvas route counts `canvas.brand_map` only for Vizzy's own suggestions. Field
  confirms skip `transitionAgentAction`, so `recordFieldWrites` counts them. Only dismissals count
  declined, never expiry, and only research's brand map suggestions count.
- `fleet_cells` only adds, so the longest wait and the oldest week not yet folded are month and week
  buckets. Calls are uses, so they aren't capped: a purpose's calls are the most any one resource
  counted for it, since one call records each resource it spends (a grounded call its searches and
  its tokens), and a chat turn's second model is recorded as the same call. Unused skips the image kinds, whose versions say it.
- The heap test samples the heap and the memory outside it after a collection, since an image's
  Buffer and base64 sit outside the heap: step 5's peak is 16.9 MiB.
- The judge's retry needed no new code: a post that lands in a promoted cluster runs the pass again.
  The plan named no kind for its line, so `post_feedback` joins `LEARN_KINDS`.
- The `fh:` rows keep only the image pool, so the Loops section has no split by image kind, though
  it counts organisations per style for the holdback; thumbs down and coverage are for the week, not 28 days;
  nothing counts the learner backlog, so that row is left out; Go back cards are one count, not
  open, expired and ignored; and the industry note waits for industry groups.
- `get_learning` reads a closed week the lane hasn't folded yet from its `lw:` shards, only while its
  shards are kept, and always reads the 4 closed weeks the stuck rule needs, even when fewer days are
  asked. It lists kinds with a learner's outcome too, not only those made, and the five image kinds as
  one entry, `image_style`, with `byKind`, as the Loops section counts them. `looksInUse` moved to
  `src/lib/loops/stages.ts`, so the agent's reader never loads the heartbeat.
- After review: Vizzy's new words on an invite wave it drafted take the newest stamp but count no
  second made, as both stamps land in the same cell (version 0, arm none). The plan's "each route
  returns a token" holds only where the save checks one (`TOKEN_SAVES`). Brands visited count in
  `fh:_orgs` as one plain number per brand and week, opted out brands included, not on the lane's
  own document, since the section reads only `fh:` rows and listed already counts every brand. The
  longest wait floors on the organisations that wait, not on this week's.
- The plan listed step 5 as ADR-0023, then 0024: dev took 0020 and 0022 to 0026 (0020 is Work
  and 0026 the agent record, both merged), the verdict moved to 0027 and step 4 to 0028.
- After merging the agent record (ADR-0026): a record whose line counts at the transition
  (`countsAt: "transition"`: launch and product journeys, a journey's own style, the email and image
  style suggestions and Vizzy's notes) keeps the stamp the canvas route (or `agentSuggestNotes`)
  handed its save, so `transitionAgentAction` counts the person's answer once where the record
  closes: kept, edited when its fingerprint changed (`result.edited`), or dismissed; a close by
  the catch-up when the draft moved on another way counts kept, and superseded, stale and expired
  count nothing. A record whose line counts at its own path (invite waves, content plans, the
  autopilot, brand map runs) keeps no stamp, so its answer still counts only there; content plans
  and the autopilot count neither made nor an answer of their own, as their pieces count under
  their writers' kinds. A save of
  another kind on a recorded draft (a style on a journey Vizzy drafted) keeps the draft's own stamp
  (`stampOf`). The weekly strategy check (`strategy_check`, a gap line) counts made once for each
  row it opens or changes.
- After review round 3: a fact check of words already stamped revises that made thing, so the node
  keeps their stamp, the check counts no made (a rerun neither) and the first approval answers the
  writer; only a check of a person's own words is stamped `fact_check` and counted made. An AI line
  counts made only when its draft was still pending and its line saved. Coverage counts as stamped
  made less `records_off` and `stamp_lost` (`stampedOf`), as those count made against their stamp
  and once more beside it. A token save counts kept, never edited, since the token carries the
  stamp and not the words; the notes page sends the split's token with its first note only, as the
  split is one made thing. `ls:` keeps `optedOutThrough`: weeks up to it enter no report's window,
  and the report right after it, or after weeks the brand never reported (the switch was off, or
  the lane fell more than 4 weeks behind), counts no calls and no week before it reports
  (`reportsFrom`). An organisation counts behind an image style only with counts in the arms the
  holdback compares (`HOLDBACK_ARMS`), and each style's line names its own organisations. A week
  whose `_orgs` row holds only brands listed, visited or a fold alarm shows its coverage and the
  behind banner. With only `LOOPS_ENABLED` on, What YouGrow learned is summed up as the counts
  across brands (`COUNTS_ONLY_SUMMARY`).
- After review round 4: a published post counts kept or edited against the words that went out,
  the spintax variant when it has a template, not only its body. A brand kit stamp token goes with
  at most one save: a tray group hands its token up once and drops it, Account › Brand keeps only
  the newest extract's token, and a kit replaced by an extract drops the colour tokens before it
  (`src/components/admin/brand-kit/kitTokens.ts`). `ls:` keeps `reportsFromWeek`, the week a brand
  first reported or reported again after a gap, so no report's window, on that visit or a later
  one, holds a week before it. While image style versions are off, no learned look is in use:
  the heartbeat and `get_learning` read no `lv:` totals and count no stage from a look the
  pointers still hold. The holdback block always says something: no images in the 28 days,
  image learning off on this copy, or votes only on images with no learned look yet. On the help
  page, the counts across brands sit after Ask Vizzy, where the Help board puts them.
- After merging Work (ADR-0020): Vizzy's Work route (`/api/agent/work`) is a maker, so each task
  suggestion and each Log note or decision it drafts keeps a stamp under `vizzy_chat`, in the scope
  of what it becomes (`work_task`, `work_log` or `work_decision`, by Vizzy), and counts made once
  where it is saved (the route sits in `UNRESOLVED`, read in `src/lib/work/agentApi.ts`). Add to
  Work, Edit then add and a saved draft move the action inside Work's own transaction, beside the
  task or the row, so `src/lib/tenant/work.ts` counts the saved move once after it commits, as
  `transitionAgentAction` does: kept, or edited when Work's result names a field the person
  changed (`result.edited`, a list); a drafted decision counts kept, as its question and options
  are Vizzy's and the choice is the person's. Dismiss goes through `transitionAgentAction` and
  counts declined with Work's why; expiry counts nothing. The counts go to the session brand's own
  region, even when a decision's task is kept in another. Follow-ups from the investor and funding
  board (#270) are raised by YouGrow's rule (`investor_quiet`, a gap line) with no stamp, so their
  moves count under no kind. Approved examples (#256) keep a person's approved emails and hub
  pieces through `recordExemplar`, a learned writer from before the loops, frozen with the others.
- Work reads the loops counts (4.10, and the pick on Work's counts across brands): with
  `LOOPS_ENABLED` on, a due measure check that counts a purpose, an ontology type or a `LOOPS`
  kind reads `usedAcrossBrands` over the closed ISO weeks it covers, the newest 13
  (`loopsCountForCheck` in `src/lib/work/counted.ts`), never walking brands, so a type and a kind
  are counted for the first time. A week below 10 organisations adds nothing and is said, and the
  line says the weeks not over yet, the older weeks left out and `USED_NOTE` in Work's words
  (`LOOPS_COUNT_NOTE`); the check keeps it under an optional `counted.weeks`, so old checks read
  as before, and the Log hides it from anyone who isn't an operator, as it hides units, and
  `work.checked` events leave it out. With the switch off Work v1's purpose walk stays, and leaves
  out every brand whose `lb:` holds `fleetOptOut`. Product events stay the brand's own. Tested in
  `src/lib/work/counted.test.ts`, `words.test.ts`, `service.checks.test.ts`, `screenWords.test.ts`
  and `src/lib/ontology/events.test.ts`. An image kind counts nothing while image style versions
  are off (decision 22), so with only `LOOPS_ENABLED` on its check reads no row, keeps no count
  (so it is counted once they are on) and says "Work can't count images while image learning is
  off on this copy" (`IMAGES_OFF_LINE`).
- After review round 5: the kinds no path can answer yet (`UNANSWERED` in
  `src/lib/loops/unanswered.ts`, each with why: send time, the auto plug comment, templates,
  briefs, research, the architect, eBook chapters, the strategy and its check, the competitor
  readers, the brand map's situations and questions, the judge, trending, notes, Your next action,
  the hand backs that sign no token, person plans and Vizzy's brand map changes) count made but
  no unused, in the heartbeat or `get_learning`, and `get_learning` gives them no shares, since
  every thing made would read as unused. With `LOOPS_ENABLED` off, a node write that changes the
  words or the image drops that field's stamp, and a post re-armed with new words drops its own
  (TenantCollection.update takes `remove`), unless the write hands back the same stamp, so once
  the switch is back nothing answers a thing made while it was off. The lane's document keeps
  `loopsOnFrom`, the week the loops were last turned on in: set by the first run with
  `LOOPS_ENABLED` on, taken away by a run with it off, and a floor for every report, so no week
  before it is reported, listed or held in a window (a short time off with image style versions
  on included), and the first report after it counts no calls. Stamp coverage says "Nothing was
  made in the last 28 days." in place of an empty table.
- After review round 6: the brand kit a guidelines PDF is read into is stored by its route, so it
  counts made and kept there and hands back no token; only colours kept from a source wait for a
  save. A post that went out with no AI draft kept (`no_draft`) counts as an answer in
  `unusedForWeek`, so with `CONTENT_AI_DRAFT_KEPT_ENABLED` off published posts never read as
  unused. Turning Help check that learning works back on, while the loops are on, keeps the week
  it ended in as `optedOutThrough` on `ls:` (in the same transaction as `lb:`), and the heartbeat
  sends a week up to it as an opted out week, the visit only, so a time out between two
  heartbeats sends nothing of that week and no calls from it. A lane run that finds the last one
  more than a day ago (`LANE.GAP_HOURS`) sets `loopsOnFrom` to its own week, since with both
  switches off nothing runs the lane to take it away. While `AGENT_RECORD_ENABLED` is off, the
  kinds only the record answers (`RECORD_ONLY`: Vizzy's journeys and lifecycle journeys, a
  journey's own style, the email and image style suggestions) read as unanswered
  (`unansweredWhy`), with no unused and no shares, and Vizzy's notes count no made. The Loops
  section says what happened to Go back cards in plain words (suggested, went back, kept the
  look, closed without an answer), an ignored card as one of those closed.
- After merging Paste a list (#271), translations (#279) and the strategy's month (#278, #280):
  a list pasted on People is one card made by the code that reads its columns, so `readPaste`
  (`src/lib/crm/paste/batch.ts`) stamps it `paste_columns`, by Vizzy from the chat and by `paste`
  from the People box, and counts it made once where it is saved; Add and Dismiss count kept and
  declined against it through `transitionAgentAction`, and expiry counts nothing. Vizzy's paste
  route sits in `UNRESOLVED`, read in `batch.ts`. A journey email's translation counts made once its
  draft is kept (`translateOne` in `src/lib/i18n/translationsTick.ts`), with no stamp on the record
  and no type, as a translation is part of its journey; a person's approval isn't counted yet, so
  `translation` sits in `UNANSWERED`, and `src/lib/i18n/translate.ts`, the model call, sits in
  `UNRESOLVED`. How it went (`strategy_month`) and the month's suggestion (`strategy_suggest`) are
  rules that count made nowhere. Tested in `src/lib/crm/paste/loops.test.ts` and
  `src/lib/i18n/translationsTick.test.ts`.
- After review round 7: a Next up pick a person uses by hand (Write it saving an article from it,
  or Find what buyers ask starting on it) counts kept once against its stamp (`usedPick` in
  `src/lib/nextUp/pick.ts`), read on the server from the stored pick whether or not
  `STRATEGY_RESULTS_ENABLED` is on. The stamp comes off the pick, which stays on the list, so a
  run taking it or Not now after it counts nothing more. An article approved by its live mark
  counts as a canvas Approve does: the first approval of each AI original counts kept or edited
  wherever its pair is kept (`recordApproval` and `recordApprovals`), so whichever comes first
  counts once. A piece for a channel other than LinkedIn or X counts at that first approval, and
  its publish through Distribute counts `no_draft` only when no approval did; the publish then
  keeps `publishedFor` on the AI original, so an approval after it counts nothing
  (`publishAnswers`). While `CONTENT_AI_ORIGINALS_ENABLED` is off, the kinds only that approval
  answers (`ORIGINALS_ONLY`: articles, workflow emails and hub pieces) read as unanswered, as the
  `RECORD_ONLY` kinds do, and posts still count at publish. A brand kit stamp token goes with a
  save only while what it stamps is still in it: the kept palette, by its id, or a colour it added
  to the Colour palette. The fold alarm across brands adds nothing to a week before `loopsOnFrom`.
  Work's lines keep a label's acronym or name mid sentence ("AI lines in emails", "Vizzy chat"),
  and the measure picker tells an operator that Work counts their purpose, type or loop kind from
  the loops' weekly counts while they are on (`loopsCountHint`). The kinds table on the Loops
  section heads each kind's rows as a row group, and Help check that learning works announces a
  save that failed. Tested in `src/lib/nextUp/pick.test.ts`, `src/lib/autopilot/find.test.ts`,
  the content plans route's `route.loops.test.ts`, `src/lib/content/blog/foundLive.counts.test.ts`,
  `src/lib/distribute/scheduler.counts.test.ts`, `src/lib/loops/unanswered.test.ts`,
  `src/components/admin/brand-kit/kitTokens.test.ts`, `src/lib/loops/tick.test.ts`,
  `src/lib/work/words.test.ts`, `screenWords.test.ts`, the Work screens test and
  `src/components/admin/settings/learningScreens.test.ts`.
- After merging pages in each language (#281), Carry over (#282) and the Raise kit's decks (#272):
  a deck's words are `raise_write`'s, so `draftDeck` (`src/lib/raise/docs/draft.ts`) reads it where
  the deck is saved and counts it made once when the model's words are on it, by Vizzy when the
  chat asked for it, and an outline saved without them counts none; `reviseDeck` (`revise.ts`)
  counts made once for a version that took the model's words, and nothing for a change made in
  code or a version saved over nothing. The deck keeps no loop stamp, as its own `made` names the
  prompt, and counts under the type `raise_doc`; a person's kept or changed slides aren't counted
  yet, so `raise_write` sits in `UNANSWERED`. The deck canvas (`canvas.raise_deck`) counts no made
  of its own, as the content plan doesn't: a draft says `none`, a revise that saved a version
  `rewritten`, and the Loops section calls it Deck or lender pack. The deck's outline
  (`deck_outline`) is a rule that counts made nowhere. An article's or a launch page's translation
  counts made once its draft is kept (`translateArticleOne`, `translateLaunchOne`), as a journey
  email's does, with no stamp and no type, and `src/lib/i18n/translate.ts` sits in `UNRESOLVED`,
  read in all three. Carry over is a person's tap on an admin route that logs entries in their
  name (`work_carry`) and calls no model, so the stamp scan finds nothing there and it needs no
  line of its own. Tested in `src/lib/raise/docs/loops.test.ts`,
  `src/lib/canvas/kinds/raiseDeck.test.ts`, `src/lib/i18n/articleTranslations.test.ts` and
  `src/lib/i18n/launchTranslations.test.ts`.

Enforced where:

- `src/lib/loops/flags.test.ts`, `operators.test.ts`, `registry.test.ts` and
  `scripts/config/feature-switches.test.ts`: the switch, the operator gate and the stuck rule's numbers.
- `src/lib/loops/stampedWriters.test.ts`, `made.test.ts`, `handBack.test.ts`, `writers.test.ts`,
  `src/lib/tenant/workspaceContent.stamps.test.ts`, the canvas route and kind tests, the brand
  kit colours route test and `src/components/admin/brand-kit/kitTokens.test.ts`: the writers, the
  overlay, made once per saved draft and the token round trip, each token with one save; `src/lib/email/sends.test.ts`, `src/lib/lifecycle/runner.test.ts` and
  `src/lib/agents/creative.holdback.test.ts`: `records_off` and `stamp_lost`;
  `src/lib/agents/groundedMeter.test.ts`: the stamp scan.
- `src/lib/loops/count.test.ts`, `decisions.test.ts`, `tally.test.ts`, `unanswered.test.ts` and
  `learnLog.test.ts`: each count once, coverage and unused, and no unused for a kind no path can
  answer; `src/lib/distribute/scheduler.counts.test.ts`: a post against
  the words that went out; `src/lib/plans/meter.test.ts`: calls by purpose only while the switch is on; `src/lib/agentRecord/loopsCount.test.ts` and
  `src/lib/brandStrategy/check.test.ts`: each recorded draft's answer once, made once through the
  canvas route's count, and the strategy check's rows; `src/lib/content/blog/hubActions.test.ts`
  and `src/lib/lifecycle/personalise.test.ts`: an article made once however often it is checked,
  and an AI line made only once saved.
- `src/lib/loops/stages.test.ts`, `heartbeat.test.ts`, `fleetView.test.ts`, `tick.test.ts`,
  `src/lib/tenant/fleetCells.test.ts`, `loopLane.test.ts`, `indexes.test.ts` and `lane.heap.test.ts`
  (with `--expose-gc`): the stages, the marks and their budgets, the floors, brands visited and the
  lane's memory; `src/lib/loops/actions.test.ts` and the learned route test: the opt out under
  either switch.
- `src/lib/distribute/feedback/patterns.judge.test.ts`: the judge defers.
- `src/lib/loops/reasonWords.test.ts`, `loopsSection.test.ts` and the Loops page test: plain words,
  the floors on screen, a 404 for anyone else, and who imports `fleetCells`.
- `src/lib/loops/agentApi.test.ts`, the learning route's test and `agents/root_agent/tests/`
  (`test_learning_client.py`, `test_tool_declarations.py`): get_learning's 90 days, its order, the
  ids it reads, its bounds and its words; `src/lib/ontology/registry.test.ts`: every meaning served;
  `src/lib/help/help.test.ts`: the counts across brands section, on and off.

Not yet: email assist, the hero, Edit mode Vizzy, the email layout and block image and Suggest an
angle sign no token until their saves send one and check it (`TOKEN_SAVES`); they count made at
hand back and no answer, so the words among them sit in `UNANSWERED`, made only with no unused or
shares, until their saves count one. Work's looks by outputs (`{outputs: 10 | 20 | 40}`, which
plan 4.10 makes countable for a `LOOPS` kind) still set no check, so the outputs hint and the Work
help's "Work can't count those yet" stay true: the counts across brands come by closed week and
from 10 organisations, so they can't say when a task's outputs since Done reach N, and a check
that falls due on a count needs a run that counts before the check shows. They were to move to the
company retro (step 6), with a per brand made count since Done; ADR-0042 decision 17 moves them to a
later Work piece instead, since the retro is for the people who run the copy and never changes a task. Person plan drafts and brand map records keep no stamp (counted only), and journeys,
product journeys, a journey's own style and the email and image style suggestions keep theirs only
on their agent record, so with `AGENT_RECORD_ENABLED` off their answers aren't counted: they count
made with no unused or shares then, and Vizzy's notes count no made. An email named by its enrolment keeps its
stamp nowhere (`records_off`), and `get_learning` doesn't yet say "no draft kept". Judge deferrals are logged, not
counted, and a failed synthesis writes no line. An operator path for agents waits for the company
retro (step 6; ADR-0042 decision 14 gives Vizzy `get_retro`, with no count across brands), decline reasons for other kinds for the edits loop (step 7), and fleet defaults,
industry and Proven for step 9.

What follows: one new collection in the control plane, `fleet_cells`, and the organisation marks
in step 4's `loop_lane`; the 4 step 5 field exemptions written in ADR-0028's deploy, deployed only when
the owner says; one switch, off; and one Vizzy tool, which needs a redeploy (asked first). No new
service, Function, scheduler job, secret, dependency, rule change or composite index. With the
switch off, two things change for everyone: the post pattern judge defers, and Work's Used
{purpose} walk reads each brand's learning setting (`lb:`, one regional read a brand on a due
check) and leaves out the brands that opted out of counts across brands. The privacy page line
and the DPA's aggregate statistics clause, checked by counsel, must be live before `LOOPS_ENABLED`
is on in prod. `docs/ONTOLOGY.md` gains `fleet_cell`, `loop_lane` and `get_learning` for `loop_day`.

---

## ADR-0028 · Image style learns properly: looks kept as versions in the brand's region, every image stamped, learned once a day and checked (learning loops step 4) (2026-11-26)

Context: before this step a brand's image looks lived on its brand record in the control plane, in
the United States for every region (`brandKit.learnedImageStyle` and
`imageStyle.learned[styleId].directive`). One thumbs up rewrote a style's look at once, with up to 3
model calls inside the vote, and a failed call wrote a fixed directive in its place. Nothing recorded
which look made an image, so no change could be checked or undone, and once any style had learned, a
painted style with no look of its own lost the brand look. Email heroes and the hero Vizzy makes in
chat read no look at all, while the email layout picked up the brand look by accident. The approved
learning loops design makes image style the reference loop in its step 4: every change a version a
person can undo, every image stamped with what made it, and the verdict (ADR-0027) reading each
change. The owner approved the plan for steps 4 and 5 (v4) on 26 Nov with every pick, plus the why
behind a vote. ADR-0021 is step 2, ADR-0027 is step 3, and step 5 takes ADR-0029.

Decided:

1. **One switch, off: `IMAGE_STYLE_VERSIONS_ENABLED`.** Server only, RUNTIME, `"false"` in
   `apphosting.yaml`, empty in `.env.example`, and the first entry in `LOOP_SWITCHES`, its only
   read. `isImageStyleVersionsOn()` (`src/lib/content/imageStyle/flags.ts`) also needs
   `BRAND_STYLE_LOOP_ENABLED` and `BRAND_IMAGE_STYLE_ENABLED`, so learning never runs without the
   page that shows it. Off is today exactly (decision 22): `learnedFor` hands back the look the path
   already read, with `{ unstamped: "image_versions_off" }` and no read; nothing is counted or
   stamped, the lane doesn't run, and no screen, answer or search result changes. Client screens
   learn that the switch is on from the image style GET (`versions: true`), so they never call a
   route that is off. `npm run selfhost` turns it on for a new copy, whose core steps deploy the
   index file and set the time to live; a copy set up before it follows the upgrade note in
   `docs/self-host.md`.
2. **The registry.** `post_image`, `blog_hero`, `ebook_image`, `email_block_image` and `email_hero`
   learn from votes in `IMAGE_STYLE_SCOPES`: one scope per painted style and `image_style.brand` for
   the brand look, checked against the catalogue in a test. Each reads `likedShare`, guarded by
   `remadeShare`, at a band of 0.15, in suggest mode. `customize_image` and `carousel` stay `none`
   and stamp arm none; the 6 drawn styles never learn. A painted style with no look of its own uses
   the brand look and stamps `image_style.brand` (decision 10). `loop_learn` is a new `model_tokens`
   purpose, counted and never capped, with a `none` line. `LOOP_RULES` gains the learner, outcome,
   lane, storage, stamp and card numbers, each with its reason in the file.
3. **Where a look lives.** Every change is an append only row in the brand's regional
   `learned_pattern_versions`, channel `image_style.<styleId>`, with the look in a new `items` field
   (one item, at most 2,000 characters) and `directive` left null. The pointers sit on `lb:<tenant>`
   in the new regional `loop_days`, written in the same transaction as the row they point to through
   `appendPatternVersionTx`, which uses `create()` so a second writer fails. `loop_days` holds six
   kinds of document, each `{tenantId, d, ttlAt?}` with all data under the one map `d`: `lw:` weekly
   counter shards (70 days), `lt:` folded weeks (2 years), `lv:` each learning version's totals and
   reads, `lb:` pointers, pause and the opt out, `ls:` the lane's own state, and `lk:` the stamp key,
   which only `src/lib/loops/stamp.ts` reads. No words and no member ids are kept there.
4. **The data move is a copy.** On a brand's first visit the lane seeds version 1 of each scope from
   the old fields (`createdBy: "seed"`, `setBy: "seeded"`, with `seededAt`), in one regional
   transaction; a look the text check refuses is not carried over. Until then images use the old
   field, stamped `legacy`. The old copy stays for switching back; Forget and Reset clear it for that
   brand, and clearing the rest is dated work, asked first, 30 days after the prod flip. Image bytes,
   model calls and Vizzy's chats are not regional, and the help page says so.
5. **The one reader and the stamp.** `learnedFor(ctx, kind, { scope, outputId })`
   (`src/lib/loops/read.ts`) reads `lb:`, then the style's and the brand look's version rows at
   once: 2 regional round trips against an image that takes 10 seconds or more. Each path that
   paints an image calls it once, with the image's id minted first (`newImageAssetId`), and
   `settleStamp`, called where the image is made, sets arm learned only when the look reached the
   prompt; a drawn fallback, a format, a drawn style's painted half and an eBook edit are arm none,
   and a person's own upload is unstamped (`own_image`). The stamp, `made` on the row, holds a
   `MadeId` (`m1.<scope>.<v>.<l|h|n>`, no person and no brand in it) with its kind, scope, version,
   arm, prompt and sources, kept only with the switch on. A stamp handed to the browser travels as a
   token signed with the brand's own key and is good for 7 days.
6. **The holdback (owner decision 2).** About 1 image in 20 per scope is made without the learned
   look, by FNV-1a over its id salted per scope, so the fleet can later check that learning helps.
   It applies to looks learned from votes, carried over or set from the fleet, never to a look a
   person set or kept, and never for a brand that opted out. It removes only the learned look and the
   style references picked from votes, and keeps the brand's own icons and graphics, the model path
   and best of N. The arm is never shown before a person votes. The first remake of a held back
   image within 14 days is metered under `loop_learn`, now an images purpose that the cap leaves
   out and the meter never checks, so at worst a brand gets about 5% more images than its
   allowance. That free remake is reserved on the earlier row (`remakeClaimAt`) in a transaction
   before the new image is made, so of several at once only one is free; the reservation lapses
   after 5 minutes, so an image that failed lets it go. Plan and usage shows a capped row's count toward its cap, so used and left agree.
7. **Counting.** `countSignal` (`src/lib/loops/count.ts`) is one merged write of increments to one
   of 5 random shards of the ISO week: never a read, never a transaction, never failing the work.
   It counts made, kept, edited, declined, voted, liked, remade, undone and reversed per scope,
   kind, version and arm, plus unstamped reasons, learner outcomes and card signals. Liked counts a
   first up vote; `firstVotedAt` is set once, and a vote from before versions dates to when the image
   was made, so re-rating an old like is never a new one. A changed vote moves the counts. An upload
   is never stamped, so its like counts as an own image's (`o.image`), which the learner reads. A
   remake is a new image in the same place (a post's image, a hero's Make again, an eBook slot or
   cover), found by reading the earlier row by brand and filename before the new one is made, and
   counted only within 14 days. Email images, email heroes and carousels never count remakes.
8. **The why behind a vote (owner ask, 26 Nov).** After a thumbs down a row asks what's off, and
   after a thumbs up a quieter link offers what works, each from a closed list per direction
   (`VOTE_REASONS` in `src/lib/loops/reasons.ts`, labels tested against `NO_DASHES` and `AI_TELLS`),
   with an optional note of up to 200 characters. The vote saves first. The note passes the same
   text check as a person's own look (no links, email addresses, handles or phone numbers) and is
   kept on the image's row in the brand's region, never counted, folded, logged or sent across
   brands; the model that learns looks reads it in the learner's prompt, and Vizzy reads the 5
   newest per style (item 13), so a note can leave the region in a model call or a Vizzy chat, as
   the help page says. A changed vote clears both. Reasons are counted per scope, and the learner groups
   dislikes by reason and quotes each note as data. A brand that skips the reason on 8 of 10 or more
   thumbs down over 4 weeks sees the row start closed. Members can give reasons, and a note shows to
   the brand's team without its writer.
9. **The one writer and the votes learner.** `proposeLearned` (`src/lib/loops/write.ts`) is called
   only from `src/lib/loops/learners/`. It reads every evidence id itself and refuses unless each is
   this brand's image row with `brandVoteVia` of vote or upload, and its text check refuses with
   reason `trust`. The learner (`learners/votes.ts`) gives a style its first look after 3 likes with
   no share rule, since a brand that dislikes most images is the one whose default look is wrong.
   A learned look then holds until 20 images are made with it, 10 of its votes count toward a check
   and its own check has settled (or 40 of its votes count); a look liked at most once in its first
   6 votes may change once 20 are made. Then it is due at 3 new likes, at most once a week. It writes
   from the top 20 liked and 8 disliked images with a new prompt, `content.style_look_learn`, so the
   old learner's prompt is unchanged with the switch off. A model that is missing, fails or times out
   adopts nothing (fail closed, no fixed directive), and the card says so only after 3 failed days.
   The vote route records and counts the vote and profiles that image if it has none, and the upload
   route profiles and counts: neither rewrites a look.
10. **The lane, images only.** `src/lib/loops/tick.ts` rides the lifecycle tick every 5th tick at
    offset 1 (about every 10 minutes) within a 20 second budget, and skips its run above 600 MiB held
    or 60% of the container's limit. It visits a page of brands from a cursor on the control plane's
    new `loop_lane` (its one `lane` document, brought forward from step 5), sized so each brand is
    visited about once a day, 4 at a time. Per brand: an idle check in one batched read, the seed,
    a forgotten look's old copy, the fold of closed weeks, card expiry, the learner and the verdict.
    Ceilings: 6 learner calls a run and 2,000 a day per copy, profiles included; 2 images profiled a
    run, one at a time; 2 verdict reads a run of at most 500 rows each.
11. **The verdict for image looks.** `src/lib/loops/imageVerdict.ts` runs ADR-0027's verdict on a
    scope's images either side of a version's start, leaving out held back, person off, customised
    and uploaded images, images made less than 14 days ago, images the look never reached (stamped
    `fallback_drawn` or `not_learning`), and images with no stamp, made before versions when no first
    vote or remake was kept. The brand look's images are those stamped with its scope, whatever style
    they were painted in; a style's are its images. Since a version began, only images stamped with
    its own scope and version count, and while it has a look only arm learned: arm none counts only
    for a version with no look. Only the seed's own version 1 is carried over: it
    reads nothing before it and its images from the seed on, and the version after it reads back to
    the scope's start. No card is offered for a version with no look (a Forget, or an Undo of a first
    look), nor back to a look whose words a Forget took out. The check counts images voted within
    14 days, a hit being an up vote as the vote stood at 14 days (`outcomeVote` on the row, written
    with each vote in that time and never after); the guard counts every such image, a hit being a
    remake within 14 days. The window before is read newest first on the existing `(tenantId, createdAt desc)`
    index; the window after is read oldest first, which needs a new composite index,
    `image_assets (tenantId, createdAt asc)`, because a composite index serves one sort order
    (Firebase's index overview: the same query sorted the other way needs "an additional index in
    the descending direction"). The window after is paged across the lane's visits: each reads on
    from the last image the one before read, taking only images 14 days old, whose outcomes are
    fixed, and keeps the entries on `lv:` (`after`) until it has the last look's 120. Both are
    projected to the fields used. The read is kept on `lv:`, worded by `verdictWords`, and a worse
    read offers a Go back card; on a copy without Review (nav v2 phase 2 off) it shows on What it
    learned with Go back and Keep this look instead, as under the attention rule.
12. **What a person can do.** Behind `POST /api/admin/brand-kit/image-style/learned`, with the
    origin check, `getAdminContext()`, an admin role and the switch on: Undo, Pause and Resume (one
    level, image learning), Forget (a retire version, the words removed from older rows, the old
    field cleared, the search entry removed and open cards declined), Forget of the look an Undo
    left, Edit the words (`setBy: person`, through the same text check), Keep (`keptAt` and the
    look of the read kept, `keptLook`, no new version, whether from a card or the card's notice),
    Go back, Resume suggestions, and the learning setting, Help check that learning works,
    whose off puts `fleetOptOut` on the pointers so none of the brand's images is held back. A Go
    back card is an `agent_actions` row with agent `learning`, target `learned_item` and action
    `learned.go_back`, its payload `{scope, from, to}` and never the look's words: deduped per
    version, gone after 14 days, away 30 days once declined, at most 1 per kind per brand a week and
    3 open. It never comes on too few, nothing reverts on its own, and a kind whose cards were ignored
    more than half the time over 4 weeks drops to a notice on the card.
13. **Screens and Vizzy.** Brand › Image style gains the What it learned card; Create's post image
    panel, the blog hero card and the image details gain thumbs, the reasons and a notice when a look
    changed; Review gains the `learned` kind; Settings › General gains the learning setting; the help
    page is `/help/what-yougrow-learned`. `get_image_style` returns `learned[]` with each style's
    reason counts and its 5 newest notes quoted as data, so Vizzy needs no redeploy, and each look in
    use is a `learned` search source, `image_style.<id>@<v>`. No member names are stored, so History
    says "by you" or "by a teammate".
14. **Infra, written and not deployed.** `firestore.indexes.json` gains the composite index above and
    9 field exemptions for fields nothing queries: `loop_days.d`, `loop_days.ttlAt`, `loop_lane.d`,
    `image_assets.made`, `image_assets.brandVoteNote`, and for step 5 `fleet_cells.n`,
    `email_sends.made`, `scheduled_posts.made` and `agent_actions.made`, so one deploy covers both
    steps. `infra/lifecycle/setup.sh ttl` sets the time to live on `loop_days.ttlAt` in every
    database it covers. Readers never rely on it: they pick weeks by computed id, and the fold skips
    weeks it has folded. The index file is deployed first, non interactive and never with `--force`,
    since deleting overrides would clear every time to live, then `setup.sh ttl`, each asked first
    with the project named.

Where the build follows the code, not the plan (the plan's intent kept):

- `LEARNED_STORES.brand_kit` is removed rather than reworded, since no own line names it once the
  image kinds learn; the `brand_kit` ontology type says its looks are used only while versions are
  off. There is no brand export, so a vote's note is erased with its image instead of "included in
  the brand's export" (`deleteImageAsset` is the only path that erases it).
- Plan 3.1 has `loop_days` erased with the brand. No path erases a whole brand, so its counts
  and pointers, which hold no one's data, are kept with the brand, and its weekly counts go by
  their time to live, as the `loop_day` ontology entry says.
- Counters can't tell when a look is due (a brand look image is stamped with the brand's scope, and
  uploads are never stamped), so whether a scope is free comes from counters and pointers, and likes
  are counted on projected image rows, read only after a new like or when a scope becomes free.
  The rejected look rule reads totals, so it is stricter than the plan's.
- The holdback also covers looks set from the fleet; a look used on a held back image anyway stamps
  arm none; a failed read falls back to the old look, stamped legacy, so the image is still made.
- Reset seeds first, and a seed that fails resets nothing. The meter skips its cap check for
  `loop_learn` itself, and remakes are metered through `remakeUsage`.
- Actions gain Forget of the look an Undo left and the setting's Help check; Undo and Go back answer
  with the restored version's date, and carry the restored look's `evidenceIds`, so a Forget of it
  leaves out the images that taught it; version rows count uploads among the liked (`evidenceCounts`).
- Images made before `seededAt` are not outputs of the seeded version, as the plan had them: those
  made before versions have no stamp, first vote time or remake, so their outcomes aren't known. The
  version after a seeded one still reads back to the scope's start, over stamped images only.
- The lane's idle check hashes the brand's pointers along with the week's signals, so a Resume,
  Undo or Keep, which write only `lb:`, makes the next visit full. The learner's own mark also
  compares a hash of the week's vote counters, since a changed vote and a new like in one week leave
  the net likes as they were. When the open cards can't be read, the learner skips the brand that
  visit rather than learn past an open card.
- The plan's closed list of stamp sources gains `not_learning`, on images made on a path that never
  learns (a format's card, a drawn style's painted half, an eBook edit), so the verdict can leave
  them out. Image rows gain `outcomeVote`, no index and no exemption needed.
- The verdict's window before is still one page of at most 500 rows a visit. For a style that makes
  a small share of a busy brand's images it can see fewer outputs than were made, which reads as
  too few or can't check, never as a hold that can't end.
- "Couldn't learn lately" shows only while the last failed day is today or yesterday and learning
  isn't paused; a model call that answers ends the days in a row.
- `TenantCollection.increment` also takes ids with the tenant id between colons, and the tenant layer
  gains projected reads (`findFields`).
- `skipPick` keeps the stored pick's question, never the request's words, and answers 404 for a pick
  no longer on the list. This one has no switch.
- The plan counted 8 exemptions before the note's; with it there are 9. Step 4 is ADR-0028, not the
  plan's 0022: connectors took 0019, the pieces merged into dev before it took 0022 to 0025,
  the agent record, then in progress and now merged, took 0026, and the verdict moved to 0027. It
  was ADR-0023 until that merge.

Enforced where:

- `src/lib/loops/registry.test.ts`, `src/lib/content/imageStyle/flags.test.ts` and
  `src/lib/ontology/registry.test.ts`: the five lines, the scopes against the catalogue, the switch
  and its parents, every new number's reason, learning kept off the meter but for
  `edit_vizzy_learning`, and `image_asset` claiming `likedShare` and `remadeShare`.
- `src/lib/tenant/loops.test.ts`, `src/lib/loops/stamp.test.ts`, `src/lib/types/loopStamp.test.ts`
  and `src/lib/loops/read.test.ts`: ids built from the server's tenant id, expiries, the stamp and
  its token, only `stamp.ts` reading `lk:`, every arm, and a held back image keeping its references,
  model path and best of N (with `src/lib/agents/creative.holdback.test.ts`).
- `src/lib/loops/count.test.ts`, `imageRows.test.ts`, `remake.test.ts`, `textCheck.test.ts`,
  `reasons.test.ts` and the vote and upload route tests: one write per signal, a changed vote moving
  the counts, remakes within 14 days only, the note refused with a link and kept on the row, and a
  held back remake leaving the image allowance alone (`src/lib/plans/meter.test.ts`).
- `src/lib/loops/write.test.ts`, `oneWriter.test.ts` and `learners/votes.test.ts`: the one writer,
  its bans on gates, network calls and outside sources, and the Hearth Bakery fixture, seen to fail
  before the learner existed.
- `src/lib/loops/imagePaths.test.ts`: a new image route that reads no `learnedFor` and isn't a
  person's own image fails it.
- `src/lib/loops/tick.test.ts`, `fold.test.ts`, `seed.test.ts`, `imageVerdict.test.ts`,
  `verdictWords.test.ts`, `actions.test.ts`, `attention.test.ts` and the learned route's test; the
  tick route test, which stays dark with this switch on and a parent off; and `lane.heap.test.ts`
  (with `--expose-gc`) at the caps.
- `src/lib/loops/indexes.test.ts`: the 9 exemptions, no composite index naming an exempt field,
  every loop document keeping its data under `d`, both image indexes, and `loop_days ttlAt` in
  `setup.sh ttl`'s loop over the databases and in its header.
- `src/lib/loops/learnedView.test.ts`, `learnedWords.test.ts`,
  `src/components/admin/brand-kit/WhatItLearnedCard.test.ts` and `src/lib/help/help.test.ts`: the
  card's states and done lines, every message in house style, and the help page quoting them.

Not yet: step 5 brings `LOOPS_ENABLED`, stamps on every other writer, the save route that checks the
email hero's token, `fleet_cells` and `loop_lane`'s organisation marks, the Loops section,
`get_learning` and `get_image_style`'s docstring line. Pause for the whole brand and decline reasons
for other kinds come with the edits loop (step 7). Making a look due on 3 dislikes with one reason
waits until the checks show how looks move. Fleet defaults and industry wait for step 9, and nothing
is adjusted for season. ADR-0027's "nothing calls the verdict" and "the lane that runs verdicts in
step 5" describe step 3 and stay as written.

What follows: two new collections, `loop_days` (regional, kept with the brand: no path erases it,
and its weekly counts go by their time to live) and `loop_lane` (control plane, one document); one composite index, 9 field exemptions and 1 time to live, all in
the pull request and deployed only when the owner says; one switch, off. No new service, Function,
scheduler job, secret, dependency or rule change, and no Vizzy redeploy. With the switch off, three
things change for everyone: `skipPick`'s fix, and the contrast of the selected image style tile's
small text and of the help accent box's title, from `text-neutral-500` to `text-neutral-600`, which
read 4.36:1 and 4.45:1 before, under AA's 4.5:1. `docs/ONTOLOGY.md` gains `loop_day` and `loop_lane`,
`post_learning` as team, and the residency notes for the looks on the brand record.

---

## ADR-0027 · The verdict: one check for every loop, better, same, worse or too few to tell (learning loops step 3) (2026-11-25)

Context: the approved learning loops design asks for the check before anything learns. A loop
changes how YouGrow makes something for a brand; the verdict compares the outputs made after the
change with those made before it, on the loop line's check and guard, and answers better, same,
worse or too few to tell. The design fixed the rules: units are outputs (a post, email, image or
draft), never views; every level is blended toward a prior with the weight of 5 outputs (the
`PRIOR_N0` precedent in `src/lib/distribute/feedback/reward.ts`); looks at 10, 20 and 40 outputs a
side, then every 40, never daily; at most 5% false better or worse across looks in a simulation of
a change that did nothing; better, same and worse read against the loop's band; the scope's first
10 outputs never serve as a before window; verdicts say not adjusted for season, and nothing
reverts on its own. It left the interval open. This step adds one pure module, its tests and five
numbers. ADR-0017 is step 1 (Declare); ADR-0018 is the onboarding piece (PR A); ADR-0019 is
connectors; Work takes ADR-0020 in its own pull request; ADR-0021 is step 2 (the Memory Bank stall).
This record was ADR-0022 until the pieces merged into dev took 0022 to 0025.

Decided (this step departs from the approved design in four places, each recorded below, and
the owner sees them in this pull request: the windows stop at 120 outputs a side (item 3); the
design's "about 40 points of edit share at 10 outputs a side" does not hold, so the verdict quotes
its exact number, and from most before windows at 10 a side says no change could show (item 4);
better waits for the guard, both for the guard to reach the check's look and while a guard
too few to read sits wholly on the worse side of no change, which is stricter than the design's
"the guard not worse" (item 5); and the warm up counts each list's own entries, so liked share
drops its first 10 voted images, which is stricter than the design's "a scope's first 10
outputs" (item 6). Naming the items that changed between two versions waits for
versions in step 4 (Not yet). Numbers for the chosen method were measured through the real
`verdict()` with a seeded generator; numbers for rejected intervals, other z values and longer
windows come from the same simulation with that one piece swapped):

1. **Newcombe's hybrid score interval, read against the band in three zones.** `compare` in
   `src/lib/loops/verdict.ts` takes two equal windows and finds where after minus before could be
   with Newcombe's method 10, which adds each side's distance to its own Wilson limits in
   quadrature. It matches Newcombe's published examples to four places (56/70 minus 48/80 gives
   0.0524 to 0.3339). Kruschke's region of practical equivalence rule reads it: better when the
   blended range is wholly past the band the better way, worse when it is wholly past the band the
   other way, same when the raw range sits wholly inside the band, which is Schuirmann's two one
   sided tests for equivalence at 1.25% a side, otherwise too few to tell. The
   direction comes from `Meaning.better`. The check and guard must be shares (`unit: "ratio"`) with
   better and family, in different families, or it throws. Rejected: the plain normal (Wald)
   interval, whose coverage is erratic at small counts and which has zero width at no hits or
   all hits (Brown, Cai and DasGupta); adding one success and one failure to each side (Agresti and Caffo),
   whose false same near 0 and 1 reached 8% on the grid in item 3; a Beta posterior on
   the blended counts, whose false same reached 22% when a 10% rate fell to none in an earlier run
   of the same simulation (that script is not kept) and whose width moves with the prior; group sequential
   boundaries (Pocock, O'Brien and Fleming, Lan and DeMets) and always valid tests, which test
   against no change and are more than this needs once the band carries most of the peeking risk.
2. **Equal windows either side of the change, blended toward one prior.** Each number reads the
   largest look both its sides have reached: that many outputs just before the change against the
   same number just after it. Looks are nested and adjacent, and between looks the verdict reads
   the same windows and gives the same answer, so calling it after every output finds nothing new.
   With equal sides the prior cancels, so the blended change is n / (n + 5) times the raw one and a
   prior of 0 or 1 never moves a call, only the levels people see. Unequal sides would not cancel:
   20 before and 120 after, a true rate of 0.8 on both and a prior of 0.2 read as a change of about
   one band. Better and worse read the blended range, which is shrunk toward no change; same reads
   the raw range, so for the check blending can only make a call more careful, which also makes a
   check that got worse slower to read (edit share rising two bands, from 0.3 to 0.5, reads worse at
   80 a side in about 15% of runs, against 18% on the raw range). For the guard it
   cuts the other way: shrinking the guard's range makes a guard worse harder to read, which would
   make better easier, so item 5 adds a test on the guard's raw range. Rejected: reading same on
   the shrunk range, which let a change of one band read same more often.
3. **One interval at every look: z = 2.24, looks at 10, 20, 40, 80 and 120 outputs a side.**
   `LOOP_RULES` gains `verdictZ` (2.24, a 97.5% range), `lookEvery` (40), `lastLook` (120),
   `falseAlarm` (0.05) and `holdbackPowerZ` (0.84), each with its reason. The verdict reads
   `verdictZ`, `lookEvery`, `lastLook`, `holdbackPowerZ`, `blendM`, `looks`, `warmUp` and
   `holdbackOneIn`, and hard codes none; `falseAlarm` is the limit its tests hold it to. With
   20,000 runs a case on the test's seeds, both learners' lines and guards at 0.1 and 0.5, a change
   that did nothing reads better or worse at any look in at most 0.82% of runs (edits at base rates
   0.1, 0.3, 0.5 and 0.8: worst 0.33%, 0.60%, 0.82% and 0.38%; votes: worst 0.15%), against a
   limit of 5%. A real change of exactly one band reads same in at most 2.3% (likedShare 0.8 to
   0.95). The band does most of the work against peeking: with the band shrunk to 0.001 the same
   simulation and verdict read better or worse in 14.9% of runs (10.2% at 0.01), and a plain 95%
   test against no change, read at the same five looks, fails too. For the swapped pieces the grid is every rate
   from 0 to 1 in steps of 0.05, both learners, a change of one band either way, 10,000 runs a
   case. At z 1.96 false same reached 4.8% and at 1.645 it reached 11.5%, so 2.24 keeps a margin.
   That margin does not cover drift, which the simulation leaves out. Through the real verdict,
   4,000 runs with edit share drifting steadily through 0.5 across both windows, a flat guard and
   nothing changing at the change: a drift of one band per 120 outputs reads better or worse at
   some look in about 2% of runs, 1.5 bands in about 7% and two bands in about 24%. That is why
   every verdict says not adjusted for season. The simulation also draws each output on its own.
   Outputs made in sets that tend to share an outcome push both rates up and can break both
   limits: through the real verdict, 5,000 runs a case, in sets of 3 with an intra set correlation
   of 0.3 a change that did nothing reads better or worse in about 4% of runs and a one band change
   reads same in about 6% (0.6% and 2.5% in the same runs with each output on its own), and in sets
   of 4 about 7% and 8%. So each entry must be an output whose outcome stands on its own (item 6).
   The windows stop at 120: each extra look adds a chance of a false same (2.3% to 120, 5.3% to 400 and 6.6% to 800 a side at
   this z), and longer windows reach back across seasons, where drift has longer to build. This
   amends the design's open ended "then every 40".
   Rejected: a Bonferroni split (0.01 a look, z 2.576), valid but it costs power for nothing.
4. **Too few to tell says the smallest change it could have seen.** `smallestVisibleChange` moves
   the after count away from the before count until the change would read better and quotes the gap
   in points between the blended levels, a documented choice the reason line labels "an estimated
   change" (null when no after window could). From a 50% before
   window and a 10 point band: none at 10 a side, then 36, 31, 27 and 24 points at 20, 40, 80 and
   120 (45, 35, 29 and 25 points of raw edit share). At 10 a side a change can read better only from
   7 or more of 10 edited, and then only by a fall of 7 drafts or more (47 points). So the design's "about
   40 points of edit share at 10 outputs a side" agrees only with the normal approximation for a
   50% rate, band + w x verdictZ x sqrt(2 x 0.25 / 10), which is 43 blended points (band / w +
   verdictZ x sqrt(2 x 0.25 / 10) is the same in raw edit share points, 65), and it matches a
   plain single look 95% half width (44 points) more than this rule; the verdict quotes its exact number and says when there is
   none. The search halves the distance, which is right because better never flips back as the
   count moves; the test checks that for every look and before count. A bakery at 12 drafts a month
   needs at least 2.5, 4.2, 7.5, 14.2 and 20.8 months from its first draft to reach each look (the
   warm up, then that many outputs before and after), so most of its verdicts read too few, as the
   design expects. For edit share's 10 point band, same is out of reach by 120 a side at any rate
   from about 0.13 to 0.87, even when nothing changed; only a rate near none or near all reaches
   it, at 80 or 120. For liked share's 15 point band it is reachable at 120 a side at any rate, and
   at 80 only below about 0.25 or above 0.75. Better has a reach too. For edit share no look can
   read better when 21 or fewer of the 120 before the change were edited (about 0.175; 16 or fewer
   of 80, 11 of 40, 8 of 20, 6 of 10), so a before window of 16 to 21 of 120 can only read worse or
   too few. For liked share no look can read better at 91 or more of 120 liked (about 0.76; 59 of
   80, 26 of 40, 11 of 20, 3 of 10). A brand already near the good end never has a change
   confirmed better. Outcomes become known in the order outputs were made (item 6), so once one
   output since the change is known the before window is fixed, and the largest look a change can
   reach is set by its usable before outputs: every too few line the
   check decides, whether or not it quotes a smallest change, names the next look only when the
   before window can reach it, otherwise says this is the last look this change can reach, and at
   120 says the windows stop; a line with no look, once an output since the change is known, says
   when fewer than 10 usable before the change means the check never will have one, so this change
   can never read better or same; a too few line where the guard holds better back says the same
   of the guard (item 5). The smallest change is what the check alone could read as better,
   before the guard has its say, and the line says when the guard stands in the way: no change could have shown as better
   while a guard too few to read got worse (with its counts), a change could show only once the
   guard has reached the check's look, or no change can show when the guard has fewer than 10
   outputs before the change (until one of the guard's outputs since the change is known, the line
   says instead that no change can show until it has 10 known outputs before the change, since
   outputs from just before the change can still join). When the check's raw range sits wholly on
   the worse side of no change, the line says it got worse, though not clearly by more than the band, before what could
   have shown as better, and a guard that moved the wrong way is named too, so the likely harm is
   never left to the counts alone. Every reason line leads
   with the real counts, such as 5 of 10 to 2 of 10,
   then the estimated levels, and says estimates lean toward the default while outputs are few;
   each read keeps its counts beside the blended levels.
5. **Better waits for the guard.** The guard keeps its own outputs, which can be fewer or more than
   the check's: unused share is known only 14 days after each output, and remade share counts every
   image while liked share counts only the voted ones. A guard worse against the band gives worse
   whatever the check says; the verdict's look is then the guard's and `decidedBy` is `"guard"`, so
   a worse can come before the check has a look. A check that reads better gives too few to tell
   until the guard has reached the check's look, or the last look the guard's own before window
   can reach, and while the guard is too few to read and its raw range sits wholly on the worse
   side of no change. Both are stricter than the design's "the guard not worse". A guard read at a
   smaller look than the check's, as unused share is while it lags, has a wider range, so harm
   that is there often does not show on it and would let better through; and
   blending shrinks the guard's range toward no change, so the second test reads the raw range. A
   guard that reads same is within the band, so it is not worse and lets better through, even when
   its raw range sits on the worse side of no change. Through the real verdict, 5,000 runs with
   edit share falling from 0.5 to 0.1 and the guard exactly as long as the check: with the guard
   going from 0.2 to 0.4, better at 40 a side fell from 69% of runs to 46% with the raw range test,
   and at 120 from 73% to 12%; with a flat guard it barely moved (100% to 99% at 120). Those
   numbers assume no lag. With the guard 6 outputs behind the check (unused share's 14 days at 12
   drafts a month), waiting only for a look of the guard's own let 83% of runs read better at some
   look, against 64% with no lag; waiting for the check's look gives 64% (55% at 30 behind), and
   the call once the guard has caught up is 12% either way. Liked share rising from 0.3 to 0.75
   with remade share going from 0.1 to 0.4, 30 behind: 58% before, 11% now. With a flat guard the
   lag only delays better (99.5% of runs still read it). The rule only removes better calls, so
   the false alarm limit cannot get worse. The reason line says the guard did not get worse only
   when it reads better. Same allows up to one band worse, so a guard that reads same "stayed
   within the band", or "got worse, but stayed within the band" when its raw range sits wholly on
   the worse side; a guard too few to read was only "not shown to get worse"; a guard that holds
   better back "got worse, though not clearly by more than the band", and the line names the
   guard's next look, or says this change cannot read better when the guard can reach no further,
   which a too few line whose check has a next look says too, after that next look;
   a guard that lags says how many outputs since the change better waits for; a guard with fewer
   than 10 outputs before the change, once one of its outputs since the change is known, never
   reaches a look, and the line says this change cannot read better. Before that, outputs from
   the 14 days before the change can still join its before window (item 6), so the line says
   better waits until it has a look. Worse, same and too few lines the guard does not decide name
   a guard that moved the wrong way, with its counts. A guard like that does not hold back a same,
   since same speaks for the check; whether it should is put to the owner in this pull request. When the check and the guard
   both read worse, the guard decides and the line names both. Every line that names the guard's
   change quotes its counts. The order is: guard worse, check better, check worse, check same, too
   few. Every verdict carries
   `notAdjustedForSeason: true` and a reason line a person can read that ends "Not adjusted for
   season."; nothing in it undoes a change.
6. **Outputs in, mistakes thrown.** Each number takes its outputs oldest first, one true or false
   per output, so a view can never count. Each entry must be an output whose outcome does not
   depend on another entry's: the false alarm limits assume it (item 3). Outputs made together that
   tend to share an outcome, such as a set remade at once, can break both limits, so the caller
   stamps such a set as one entry; step 5 decides how. Each list holds only the outputs whose
   outcome is known, and outcomes become known in the order the outputs were made, as with unused
   share's 14 days, so once one output since the change is known the before list is complete.
   The warm up drops each list's own first 10 entries: for a
   list of every output, such as edit share's drafts or remade share's images, that is the scope's
   first 10, and for liked share it is the first 10 voted images. That last is stricter than the
   design's "a scope's first 10 outputs", the fourth departure: liked share drops voted images
   long after the cold start the warm up is for, and `startsAt` cannot give the design's count for
   a list that starts at the scope's first voted image. `startsAt` says how many entries
   each list would hold before its first one, as one number for both or one for each, since the
   two lists can start at different points; left out it is 0, so each list's first 10 are dropped,
   the careful default.
   A mistake in the caller throws rather than reading as too few: a band or prior outside 0 to 1, a
   negative or fractional `startsAt`, a check or guard that is not a share with better and family, a
   guard in the check's family, and in `compare` hits outside 0 to n, unequal sides or a size that
   is not a look.
7. **Months until the holdback could read.** `monthsUntilHoldbackReads` is the usual sample size sum
   for two shares with 1 decision in 20 held back (`holdbackOneIn`): (verdictZ + holdbackPowerZ)
   squared x p(1 minus p) x (20 + 20/19), divided by outputs a month x band squared, with p the most uncertain rate within
   one band of today's so a rate at 0 or 1 never promises a read now. At a rate of 0.5 and a band of
   0.1 that is about 5,000 divided by outputs a month: 416 months at 12 a month, 50 at 100, 5 at
   1,000 and 1 at 5,000. The outputs a month are that scope's, pooled across every brand in the
   copy that has not opted out: as the owner decided, every brand feeds the fleet's counts from day
   one, counts only, and a brand that opts out leaves both arms. It counts outputs, which is right
   only when each held back decision makes one output; a decision that makes several outputs makes
   the answer too hopeful. The design reads the holdback only
   across the fleet and never for one brand. Two of its rules are
   not modelled: each organisation counts at most 20 outputs per arm, so a few busy organisations
   make the answer too hopeful, and a fleet number publishes only for `cellOrgs` (10) organisations
   or more, so below that nothing reads whatever the months say. The 21.05 against 4 for an even split is Kohavi's
   factor of about 5 for a 95/5 split. Under the band rule a true change of exactly one band is
   never reliably called better, so step 9's Proven read may need its own rule.

Enforced where:

- `src/lib/loops/verdict.test.ts`, with a seeded mulberry32 generator, in about a second on its own: a change
  that did nothing at base rates 0.1, 0.3, 0.5 and 0.8, for both learners' lines with guards at 0.1
  and 0.5, through all five looks, reads better or worse at most `falseAlarm` in every case, under
  2.5% at worst and under 1% on average (0.75% and 0.22% today); the same simulation with a band of
  0.001 or 0.01 goes over `falseAlarm`, so that check can fail, and so does a plain 95% test against
  no change; a change of exactly one band reads same at most `falseAlarm` (2.33% at
  worst today); edit share falling from 0.5 to 0.1 is called better by 120 a side in 95% or more
  of runs and rarely at 10. Also Newcombe's published examples for the difference and for Wilson's
  interval, Hearth Bakery fixtures at 12 drafts a month (too few, with the smallest change quoted
  or none, and the next or last look named), the warm up for the check and the guard, each list
  counting its own entries with `startsAt` one number or one for each, the same answer between
  looks, no next look named that the before window cannot reach, with or without a smallest
  change, and the windows' end at 120, guard worse (read in the guard's own direction, over a
  check better or same, with the guard's look when the check has none, and deciding when both read
  worse), same inside the band and read on the raw range, better waiting for the guard to reach
  the check's look (a simulation with the guard 6 to 60 outputs behind on both lines never reads
  better more often than with no lag), held back while a guard too few to read sits wholly on the
  worse side and let through by a guard that reads same, the lines for a guard that reads same,
  for a guard that holds better back (its next or last look, or the windows' end, also after the
  check's next look), for a guard that lags or never reaches a look, for a guard none of whose
  outputs since the change is known yet (better waits rather than never comes), for a guard that
  moved the wrong way on a worse, a same or a too few, for a check with fewer than 10 before the
  change (it never will, once an output since the change is known), and for a check that moved
  the wrong way, better's reach for both learners at every look, the smallest change for a check
  that is better higher over a guard that is better lower, a rise mirroring a fall at every look, the check and guard
  each blended toward its own prior, priors of 0 and 1, fewer than 10 outputs a side, every throw,
  every reason template in house style (the test checks each template comes up), the halving
  search, the holdback's most uncertain rate within one band, and `blendM` equal to the
  `PRIOR_N0` default in `reward.ts`.
- `src/lib/loops/registry.test.ts`: the five new `LOOP_RULES` numbers each have a one line reason.

Not yet, in later steps: nothing calls the verdict, and nothing is stamped or counted, so it reads
no real outputs. It does not name the items that changed between two versions; that comes with
versions in step 4 and the lane that runs verdicts in step 5, which also decides how a set of
outputs made together is stamped as one entry. There are no fleet cells, so the prior is whatever the caller passes, no Go
back card, no Loops section and no adjustment for season, which waits for a cell of one industry
with 10 or more organisations.

What follows: no new collection, index, rule, switch, service or dependency, and no runtime
change: the module is pure and client safe, and `docs/ONTOLOGY.md` is unchanged. ADR-0017's
"nothing reads the `LOOP_RULES` numbers" and "There is no verdict" describe step 1 and stay as
written. Sources: Newcombe 1998, Stat Med 17:873 (https://doi.org/10.1002/(SICI)1097-0258(19980430)17:8%3C873::AID-SIM779%3E3.0.CO;2-I);
Newcombe 1998, Two sided confidence intervals for the single proportion, Stat Med 17:857 (https://doi.org/10.1002/(SICI)1097-0258(19980430)17:8%3C857::AID-SIM777%3E3.0.CO;2-E);
Wilson 1927, JASA 22:209 (https://doi.org/10.1080/01621459.1927.10502953); Agresti and Caffo 2000,
Am Stat 54:280 (JSTOR 2685779); Brown, Cai and DasGupta 2001, Stat Sci
(https://doi.org/10.1214/ss/1009213286); Kruschke 2018, AMPPS 1:270
(https://doi.org/10.1177/2515245918771304); Schuirmann 1987 on two one sided tests
(https://doi.org/10.1007/BF01068419); Pocock 1977 (https://doi.org/10.1093/biomet/64.2.191);
O'Brien and Fleming 1979 (https://doi.org/10.2307/2530245); Lan and DeMets 1983
(https://doi.org/10.1093/biomet/70.3.659); Johari, Koomen, Pekelis and Walsh 2022
(https://doi.org/10.1287/opre.2021.2135); Evan Miller on peeking
(https://www.evanmiller.org/how-not-to-run-an-ab-test.html); Kohavi, Henne and Sommerfield 2007
(https://ai.stanford.edu/~ronnyk/2007GuideControlledExperiments.pdf).

---

## ADR-0026 · Agent record: today's agent drafts become agent actions (wave 3) (2026-11-26)

Context: what Vizzy drafts in chat (nine canvas kinds), the notes it suggests, learning a product's
map from its repo, the article autopilot and brand map research all saved drafts with no agent
action record, so "every agent action is recorded" (ADR-0008, known gaps) did not hold for them,
Vizzy could not say what became of its drafts, and the loops had no list to count. Review missed
three kinds: Vizzy's email style, its image style and its notes. Piece Agent record of the build
plan, approved 26 Nov with decisions 1, 2 and 8 as picked and 3 to 7 as recommended. Branch
`feat/agent-record`, behind `AGENT_RECORD_ENABLED` (server, RUNTIME). No new store, index, rules
change, dependency, backfill, secret or service.

### Decided

1. **Review keeps reading each draft where it lives and gains the three kinds it misses; the
   record is the one list Vizzy and the loops read** (decision 1). Drafts from Vizzy keeps its four
   scans, so names and "approve the hub to continue" stay live, and adds, for admins only, the
   email and image style suggestions (read from the brand record) and one row for the notes Vizzy
   suggested in chats (`brand_notes` by status and source, equality only, up to 50; a full read
   says "50 or more"). Its `from` gains
   `canvas.email_style`, `canvas.image_style` and `vizzy_chat`.
2. **Drafts about one person stay out: AI lines and person plans** (decision 2). No record names a
   person, so a person's timeline, erase and export have nothing here.
3. **Hooks where a person decides, and a daily catch-up for the rest** (decision 3). The rules are
   `src/lib/agentRecord/sources.ts`: 12 actions (`launch_journey.draft`, `lifecycle_journey.draft`,
   `invite_wave.draft`, `content_plan.draft`, `email_style.suggest`, `image_style.suggest`,
   `journey_style.suggest`, `brand_map.suggest`, `brand_note.suggest` by `vizzy`;
   `brand_map.research` and `product_map.learn` by `research`, a new agent name, whoever pressed
   it; `autopilot.draft` by `autopilot`), each with its draft kind, target, loop kind, Review
   section, `countsAt` and fingerprint. Every canvas kind has a line or a reason (`person_fields`
   and `new_person` record already, `person_plan` by decision 2). Outcomes are recorded with the
   member at the journey activate route, publish and archive in the lifecycle admin API, invite
   send and delete, the content plan save (acted when it approves a piece, declined when it
   archives) and delete, the style save from a suggestion and the suggestion dismiss routes, and
   keep and remove on What we've seen. One decision closes one record, the newest; another left
   open by two saves at once is superseded. The engine switch's own publishes record nothing. The
   catch-up (`src/lib/agentRecord/catchUp.ts`, a lazily loaded `timedTickJob("agent-record")` in
   the lifecycle tick, its own 15 second budget) runs each brand once a day in the 2 minute slot
   its id falls in and closes what moved on another way: gone or in an archived programme as stale;
   published by the engine switch, a launch journey turned on (only `active` counts: a paused one
   waits), or a content plan with a piece approved, or scheduled, since the record was made (the
   record keeps the ids of the pieces already approved, so a refill after the hub's approval
   waits) as acted by the system; brand map runs by the map's lists; a learning run that failed or
   found nothing as stale; anything past its expiry as expired, checked in memory, so it also works
   where person links are off. Each day's read of an action starts at a different point in the ids
   (moving by the golden ratio and wrapping round), so a brand with more open records of one action
   than a day reads (200) still has each read in turn, with no cursor kept.
4. **One open record per draft** (decision 4), found by `draft.kind`, `draft.ref` and state, by
   equality only. Vizzy saving the same draft again declines the open record as superseded and
   opens a new one with the same action, so edited always means a person's change and a journey
   Vizzy drafted and then styled stays one draft; saving it unchanged writes nothing. A launch's
   drafts target its idea, so `deleteLaunch` erases them; the rest target the brand. A brand's
   email or image style is one draft (ref: the brand), keyed by a hash of its `suggestedAt`, so its
   routes find the record with no lookup; the same style suggested again gets a new `suggestedAt`,
   so its record moves to the new key even when nothing else changed.
5. **Brand map: one record per run or chat call** (decision 5), holding a hash of each key it filed
   and the ids of the proposals it made on the map's records (100 at most). A key counts as
   accepted only when the decided map now holds its change (`satisfiedKeys`, beside `changeKey` in
   `src/lib/brandMap/changes.ts`), as dismissed when it is on the map's dismissed list, and as gone
   otherwise: the map dropped it on its own (a source's cap, the size fit, the dismissed list's
   cap), which is nobody's decision. A research run closes the research runs before it first,
   since it replaces research's own waiting suggestions: acted if any were accepted (with kept and
   dismissed counts), superseded if research replaced some, dismissed if a person dismissed some,
   else stale. A run whose proposals on the records still wait stays open: it is recorded again
   without the replaced keys and with how many were replaced, so they never count as accepted.
6. **Ids, a label and a fingerprint only** (decision 6): never a draft's words, a note's text, or
   anyone's name or address. A fingerprint is 16 hex over what a person would call a change
   (subjects, bodies, waits, the start, a style's colours, header and theme; never positions or
   ids; for a content plan also each email's subject, preview and test subjects, a wait's length, a
   blog article's title and an eBook's title and chapters), so "kept after a person's edits" is a
   comparison. Every record is proposed with `clearDetailsOnClose`, so the proposal goes with any
   close, 0e's own expiry sweep included (decision 25); acted keeps the label in its `result`.
7. **No backfill** (decision 7): the record starts when the switch goes on, and Vizzy says so.
8. **Soft writes; closing runs whatever the switch says.** A failed record write is logged as
   `[agent-record] write_failed` and counted, and never fails the save it rides on. Closing a record
   needs no switch, so records written before a rollback still end right; with nothing open it is
   one read and no write. Superseded, stale and expired are the system's, never a person's no.
9. **Vizzy reads the record** with `get_drafts` (`/api/agent/drafts`, canvas token, 6 a minute and
   60 an hour per brand, 503 with the switch off): per kind over the last 30 days (90 at most),
   waiting, kept (and how many after a person's edits) and dismissed by a person, leaving out what
   nobody decided; for one kind the newest 10 with label, state, when, edited and who decided by
   display name. It reads through (action, state, createdAt desc), 20 per kind and state, saying
   "at least" when a page is full (`listRecentAgentActions`, the same function as Work's branch).
   A member's token gets no styles or notes; AI lines only as a count waiting.
10. **Work's Log shows Vizzy's records in a small PR after Work and this piece merge** (decision 8),
    not here. Built: ADR-0031, as a view over the same records by the same ids Review uses.

### Indexes and cost

No new index. Finding a draft's record and the catch-up read by equality only; Vizzy's reads use
(tenantId, action, state, createdAt desc), which 0e made. Proposing is 2 writes, proposed to acted
3, a decline 2, Vizzy's re-save of an open draft 4. The catch-up reads at least two pages per
action a day (from its start, then round), one read each when empty. Review adds one brand record
read and one notes query for admins.

### Gaps we accept

- A style suggestion applied or dismissed while its route's record write failed closes as stale
  at the catch-up, not as a person's decision.
- At the map at any size, a subject a person accepts from a map's suggestions after its subjects
  moved into records doesn't show in the decided map, so it counts as gone, not accepted.
- A learning run started before a newer one finishes is superseded at the newer start.
- Records stay until erased (decision 22), so labels (the brand's own names for drafts) stay too.
- Rolling back to a build without this piece: that build can't read a record whose agent is
  `research`; its expiry logs such a row and skips it, as for any row a newer build wrote, and
  Review never lists these actions.

### Not decided here

AI lines and person plans (decision 2), acting within limits (wave 4), Vizzy
proposing a restore on Settings › History, marking a draft undone on a later restore, and what other
paths make (refresh reviews, Next up picks, Suggest mode runs, the judge, email assist, Edit mode),
which loops step 5 covers with its tokens.

### Rollback

The switch. Records stay (ids and labels, kept until erased); there is no store or index to undo.

Update (2026-12-12, deck versions): a 13th line, `raise_deck.draft`, behind its own switch
(AGENT_RECORD_DECKS_ENABLED, with this one and RAISE_KIT_ENABLED). A deck has no approve step, so
what a person does next decides each version Vizzy saves from the chat or a three alike fix: kept
when they save a version over it (edited by the fingerprint of the title and each slide's words),
mark it or a later version sent, or copy the deck for a fund; dismissed when they put an older
version back or delete the deck, both caught at their routes. New deck on the page is the person's
and isn't recorded. Saving a PDF and Present happen only in the browser and count nothing. The
line counts at its own path (`own_path`): a deck's words count under raise_write, which counts no
answer yet, so closing a deck's record counts nothing and the learning registry doesn't change.
Review lists no decks; Work's Log does, under Drafts from Vizzy. The record keeps the deck's id,
title, the version and a fingerprint, never a slide's words.

---

## ADR-0025 · Brand search catches up: the brand map family moves off brand_map_vectors (piece Q) (2026-11-26)

Context: the brand map's duplicate checks and nearest subjects, What we've seen's matching and repeat
checks, and the competitor article checks all find things by meaning in `brand_map_vectors`,
embedded with `text-embedding-005`. That model retires on Vertex AI on 1 April 2027; after that
the old store can't embed, so prod reads must be on brand search by early March 2027. Brand search
(`brands/{tenantId}/search_docs`, `gemini-embedding-001`) couldn't take over: it had no statuses,
searched the whole brand and filtered kinds afterwards, indexed only brands granted `brand_search`,
and wrote the brand map only through the scheduled check. Piece Q of the build plan, approved
26 Nov with decisions 1 to 8 as picked, 9 (no model for images and PDFs now: they move to wave 4)
and 10 (on dev one read switch at a time, a few days apart; in prod all three for two weeks before
the retire switch). Branch `feat/search-catch-up`. No new store, service, dependency, index, rules
change or secret.

### Decided

1. **The family is everything the old store holds, for every brand** (decision 1), behind
   `SEARCH_FAMILY_INDEX_ENABLED` (decision 2): subjects and situations (decided or proposed), kept
   notes, the questions asked of the team (`note_{id}`, asked or answered) and competitor articles
   (`{competitorId}/{articleId}`, kept). This widens decision 39's wording, which named subjects and
   situations only. The brand map's own questions and competitors' summaries stay for brands
   granted `brand_search`. The indexer lets the family through without the grant
   (`isFamilyRecord`, `src/lib/search/family.ts`); people's search still needs it.
2. **Statuses on chunks and manifests** (`SEARCH_STATUSES`). The status is not in the text's hash: a
   status change rewrites the field on every chunk and the manifest and embeds nothing
   (`setStatus`). `stubOf` adds a status to the version only when it is set, so no other kind's
   version moves. Other kinds get no status.
3. **People's search filters first**: words and meaning keep chunks with no status, or `decided`,
   `kept` or `asked` (`PEOPLE_STATUSES`, `isAbsent()` in the pipeline); the Search card counts only
   those. Proposals and answered questions never show in Ctrl K, the admin route or Vizzy's
   `search_brand`.
4. **The readers' `nearest(kinds, vector, { statuses, limit })` filters first too** (decision 3):
   `where(kind in, status in)` before `findNearest` in the pipeline, `dot_product` with the score
   in a distance field, clamped to 0 to 1, each record once by its best chunk. Google's pattern:
   the pipeline's `findNearest` stage "performs a vector proximity search on the documents from the
   previous stage" (`@google-cloud/firestore` 9.4.1 typings), and a `where` stage drops every
   document whose expression isn't true ([Get data with Firestore Pipeline operations](https://firebase.google.com/docs/firestore/pipelines/get-started-with-pipelines),
   Stages); classic queries pre-filter the same way ([Search with vector embeddings](https://firebase.google.com/docs/firestore/vector-search)).
   The same page's known limitations say pipelines don't yet use vector indexes and fall back to
   other indexes, so `find_nearest` there is a scan either way: filtering first reads the brand's
   matching chunks only, never more than `meaning()` read before. The emulator runs the classic
   query with the kinds filter and filters statuses in code over Firestore's most (1,000). The dev
   check (`scripts/search-nearest-check.ts`, below) measures the read units; only if they cost too
   much does the family move to `brands/{tenantId}/search_docs_map` with its own vector index (made
   with gcloud through `searchDatabaseArgs`). That path is not built.
5. **A subject's text is its name, description and first 10 questions** (not dismissed or merged
   away, by `order`, `createdAt`, id), cut to one chunk (1,200 characters), so it has one vector.
   A decided subject is shown to people, so its text carries decided questions only: no proposal
   reaches people's search through it. A proposed subject carries its proposed questions too, so
   "looks like" compares it as `brand_map_vectors` did. Neither ever carries a question a
   connection proposed that nobody has decided (`from: search_console`, `fromConnectionId`):
   erasing the connection withdraws that question without touching its subject (ADR-0013), so its
   words must never be in the subject's chunk or vector.
   The sweep and write-through both make it with `subjectSearchSource`; the sweep reads questions
   once with `status in [decided, proposed]` (the existing `(tenantId, status, ref)` index; the
   emulator doesn't check it) and groups them by subject. People now also find a subject by its
   first questions (help: Search).
6. **The family's turn is every 6 hours** (decision 8): with the family switch on, the sweep checks
   every brand, reading the family's kinds on a check picked from the brand's id (one in 36). A
   brand without `brand_search` is checked only then, for the family only; brands on their turn go
   first. Write-through covers the time between: subjects and situations (`embedSubjects`,
   `embedSituations`, awaited, so a duplicate check right after sees a new proposal), notes (create,
   update, ask, and an answer when the person is done), and competitor articles (`embedArticle`).
   The brand map's own questions and competitors' summaries reach people's search within 6 hours
   for granted brands, not about 10 minutes.
   - **A save written through while a check reads the brand stands.** The check notes when it began
     reading; a record whose manifest was written after that (text, or a status alone, which now
     stamps the manifest too) is left as it is, never indexed from the older read and never
     removed as gone, and one removed after the check began reading stays removed (on a family
     turn the check lists the index before reading too, so a note deleted or ticked as naming a
     customer mid-read can't come back from the older read: one more listing a turn). Each record
     the check is about to index has its manifest read again first: one more read per changed
     record, beside its embedding. Before the family the next check, 10 minutes on, put such a
     race right; on a family turn it would have stayed 6 hours.
   - **Cost the plan didn't count: every check lists every manifest.** A granted brand's check,
     every 10 minutes, still reads all its manifests (`listManifests`), and with the family on
     these include proposed subjects and situations and answered questions, not only on the
     family turn. A granted brand holding 5,000 research proposals reads about 5,000 more
     manifests a check, about 720,000 a day (about $0.43 a day at $0.06 per 100,000 reads); a small
     shop, a few dozen. The search databases have no index on `search_sources.kind`, so filtering
     the listing by kind would scan the same documents. Skipping the family's manifests between
     turns needs that index (gcloud on `search`, `search-eu` and `search-asia`, ask first) or the
     family's manifests in their own collection. Left for the owner to decide after the dev
     backfill shows real counts.
7. **With a read switch on, its readers use brand search only** (decision 4), with no per-brand
   check, because the release backfills first. On an error, subjects fall back to shared words as
   before, situations and notes find none, and the covered check answers "couldn't check" (null).
8. **Each reader keeps its task type**: `nearestSubjects`, `nearestSituations`, the notes and the
   competitor articles ask as queries; `nearestSubjectsMany` and "looks like" compare documents with
   documents. `noteVectors` makes the vectors `seen.ts` passes in, tagged with the store whose model
   made them, so one model's vector never meets the other's store: the article's question as a
   query, questions about to be asked as documents titled with the question itself, as the indexer
   titles them. With note reads on, `askQuestions` embeds apart for the old store.
9. **A note that may name a customer is never in brand search** (decision 40, decision 5): with note
   reads on it reaches an article only through its subject link, and Vizzy's notes search leaves it
   out (help: Your brand). An answered question keeps a question entry (`answered`) whose text is
   the question only, so asking and answering move a status and embed nothing.
10. **Every meaning cut-off is an `{ old, new }` pair** picked by its read switch: `LOOKS_LIKE`,
    `NEAR_SUBJECT`, `CANDIDATE_MIN_SIM` (and `OPEN_MIN_SIM`), `DUP_QUESTION_SIM`, `DUP_NOTE_SIM`,
    `MIN_SIM` and both `COVERED_SIM`. The `new` values were set from
    `scripts/measure-question-dupes.ts --model new` run on dev with the made-up texts (3 to 8 pairs
    a group) on **2026-11-27**: `LOOKS_LIKE` 0.91, `NEAR_SUBJECT` 0.7, `CANDIDATE_MIN_SIM` 0.55,
    `DUP_QUESTION_SIM` 0.93, `DUP_NOTE_SIM` 0.83, `MIN_SIM` and both `COVERED_SIM` 0.66. Each keeps
    the job its `old` value does: the two floors (`CANDIDATE_MIN_SIM`, `NEAR_SUBJECT`) stay low;
    the two that drop a question (`DUP_QUESTION_SIM`, `DUP_NOTE_SIM`) keep no wrong drop with the old
    margin; `LOOKS_LIKE` sits in the new gap on its strict side; the competitor pairs sit just above
    the highest article that doesn't answer, so nothing is called uncovered by mistake. A match by
    shared words keeps `NEAR_SUBJECT_WORDS` (0.6) whichever store is on. The numbers are in each
    constant's comment. Real brands' comparisons go to the private plans branch only.
11. **Writes go to both stores until the retire switch.** Removing a subject, situation, note or a
    competitor's articles, ticking that a note names a customer, and reading a listing page again
    take their entries out of brand search at once, forced as erasing a connection's searches is,
    whatever `SEARCH_INDEX_ENABLED` says (`removeFamily`).
12. **The retire switch and the delete.** `SEARCH_OLD_VECTORS_RETIRED_ENABLED`, only while the three
    read switches are on too, stops every write, embedding and status update to
    `brand_map_vectors`; removals keep running. `scripts/retire-old-vectors.ts` dry runs by default,
    counting per region, brand and kind with `count()` beside brand search's records of the same
    kind; `--apply` refuses unless the index, family, three read and retire switches are all
    `"true"` in the settings file named by `--settings`, and while any brand holds old vectors of a
    kind with none of it in brand search. Only entries a reader finds count: those with the
    family's status (an entry people's search kept before the family has none, and no reader
    matches it). Old note and question vectors of records brand search never holds (a note that
    may name a customer, one not kept or no longer asked, one that is gone) don't refuse; they go
    with the rest, so a brand whose notes all name customers can't hold the delete up or keep those
    vectors past the old model. It lists those refs and deletes through `listBrandMapVectorRefs` and
    `deleteBrandMapVectors`, so `src/lib/tenant/brandMapVectors.ts` stays the only code that
    touches that store.
13. **Self-hosted copies** (decision 7): the family switch joins `addon:search`, whose check reports a
    step to do when the index is on and the family isn't. The read and retire switches are kept off
    for a person to turn on after the backfill and the soak (`docs/self-host.md`). Copies without
    the add-on keep the old store; decision 43's fallback ships in the removal PR, before
    1 April 2027.
14. **Embedding tokens are not metered here** (decision 6): the AI credits card meters them, and the
    backfill's dry run prints each brand's chunks, tokens and cost.
15. **Scripts**, each read only or dry run by default: `measure-question-dupes.ts --model old|new`
    (every group above, each side embedded as its reader embeds it); `search-backfill.ts --kinds`
    and `--all-brands` (the dry run prints chunks, tokens and cost per brand, and `--apply` writes
    statuses on records already indexed). The backfill writes what the deployment's scheduled
    check writes, so it takes `SEARCH_FAMILY_INDEX_ENABLED` and `SEARCH_KIND_IDEA_BOARD_ENABLED`
    from `--settings <apphosting.<env>.yaml>`, whatever the shell says, and refuses to run with
    neither that nor `--all-brands`: run as a deployment without the family, it would strip every
    granted brand's statuses and proposals for up to 6 hours. A kind whose read fails counts as a
    failure, so a run that couldn't read questions never reports done. `search-nearest-check.ts` (one brand, read only, with
    Query Explain's analysis; `--seed --dev` adds a decided subject, 5,000 article chunks and 5,000
    proposals with random vectors under a throwaway brand path, checks both, then deletes it).

### Switches

All server side, `"false"` in the Brand search group of `apphosting.yaml`, empty in `.env.example`.

| Switch | Needs | Off |
| --- | --- | --- |
| `SEARCH_FAMILY_INDEX_ENABLED` | `SEARCH_INDEX_ENABLED` | the index holds what it held before; every reader uses `brand_map_vectors` |
| `SEARCH_SUBJECT_READS_ENABLED` | the family switch | subject and situation readers use `brand_map_vectors` |
| `SEARCH_NOTE_READS_ENABLED` | the family switch | note and question readers use `brand_map_vectors` |
| `SEARCH_COMPETITOR_READS_ENABLED` | the family switch | competitor article readers use `brand_map_vectors` |
| `SEARCH_OLD_VECTORS_RETIRED_ENABLED` | all four above | `brand_map_vectors` is still written |

Rolling back: before the retire switch, turning a read switch off sends its readers back at once,
and turning the family switch off sends every reader back; entries already written stay, and
people's search hides proposals either way. After the retire switch and the delete, the old store
is stale, then empty, so rollback means fixing forward.

### Not in this piece

Removing the old code, the read switches, `brandMapVectors.ts` and its index entry, and decision
43's fallback (the next PR, ask first; done in ADR-0040, which also removes the retire switch and
`scripts/retire-old-vectors.ts`); images and PDFs (wave 4); the reward loop's vectors
(decision 38); metering embeddings (the AI credits card); moving knowledge retrieval,
`performance_exemplars`, `post_perf_vectors`, Next up's repeats, detect's `nearQuestions`, trending
topics and the content strategy's grouping off `text-embedding-005` (their own card).

### Addendum (2026-12-04): write-through keeps the check's version, and a turn that runs out of time carries on

Context: a dry run of `scripts/search-backfill.ts` on one brand said 90 of its 568 records "would
index", though every one was findable. Write-through wrote each manifest with no `version`, and a
status written on its own kept the old one, so every record saved since the brand's last family
turn counted as changed on the next: one more manifest read and write each, every turn. A turn
that ran out of the check's shared 30 seconds said so nowhere and waited 36 checks for its next
turn, and the search job judged its tick after the journeys, which can take 80 seconds. A few
other gaps let a record go missing from brand search with nothing to put it back. No new switch:
each change makes what the switches already allow work as decided (decision 6), and rolling back
is reverting the pull request. No new collection, index, rules change, service or secret.

- **One version for the check and write-through.** `sourceVersion` (`src/lib/search/text.ts`) is
  the hash `stubOf` made: the record, and its status only when it has one. A record's `parts` count
  only when it has them, so no version kept before moves. The indexer works it out when a caller
  gives none, and writes it in the status-only branch too, merged (`stampManifest`: the version, and
  when, through `update()`), never the whole manifest from a copy read moments before, so a save
  landed since keeps its hash and chunks and an entry removed since stays removed. Decks and lists
  write through with their own stub's version (`raiseDocVersion`, `listVersion`). An entry written
  through before this gets its version once (the manifest alone, nothing embedded), at its next
  save or family turn.
- **The dry run says why.** The sweep's dry run counts each changed record as not indexed yet,
  text changed, status only, version only, kept without vectors, or gone or unreadable
  (`indexChange`, `INDEX_CHANGES`), and the backfill prints that beside "would index". It reads
  each changed record that has an entry, as `--apply` would.
- **A turn that runs out of time shows and carries on.** `SearchTickResult` lists each unfinished
  brand: partial, records left and their kinds, the kinds not read, and whether its family runs
  again. A family turn that ran out of time with records of the family left (`FAMILY_TURN_KINDS`;
  other kinds left don't count, as they are read every check or not at all), or that time ran out
  before, logs one WARNING line a check with counts only (`code: SEARCH_FAMILY_PARTIAL`), and the
  brand gets a note in its own `search_sources` (`FAMILY_RESUME_ID`, an id no manifest has, with
  no kind, so `listManifests` never lists it and `clear()` takes it).
  - **One carried turn a check, after the others.** At most one turn is carried on a check, the
    carried brands taking turns by check, and it runs after every other brand with the time they
    leave, so a carry never takes a check from another brand. A carried brand with `brand_search`
    that isn't picked is checked as usual. Brands on their own turn still go first, as before.
  - **Bounded.** A brand is carried for up to `FAMILY_RESUMES` (6) checks in a row; past that it
    waits for its own turn, so a brand whose family never fits a check can't read it every 10
    minutes. A note kept more than `FAMILY_RESUMES` + 1 checks ago (by its `at`), or with no time,
    counts as none, so one whose delete keeps failing stops all the same; any note is taken away
    once the brand's family is done. A carried check that fails drops its note. A family read that
    failed (the kinds not read) is listed but not carried on: the reader already logs it.
  - **Cost.** With the family switch on, each check reads brands' notes, 16 at a time, for 5
    seconds at most (`NOTE_READS_MS`) and never into the last 8 seconds of the check: brands on
    their own turn first, then the rest from a place that moves each check. A note not read counts
    as none that check. That is up to one document read a brand every 10 minutes. Reading or
    keeping a note never throws, so one brand's note never stops the check.
  - **When.** The tick passes when it began (`startedMs`), and whether it is a check and whose
    family turn it is are judged then.
- **Questions saved when one fails stay.** `askQuestions` makes them with `allSettled`: those saved
  are returned and written to brand search, a warning counts the rest, and it throws only when none
  were saved. The article shows those not saved the old way, as asks.
- **The gone pass looks again.** Before removing an entry it reads its manifest again: one written
  since the check began reading stands, and one already removed is done. A competitor article
  being read again (`reading`, with an earlier read) is read by the check as present
  (`listSearchableArticles`), so its entry stays while it is read and after a read again that saved
  nothing new.
- **Publisher articles on the family turn.** With the family switch on, the turn reads every read
  publisher article (equality on status, paged by id, 5,000 at most, only the fields the search
  source needs) with its publisher's name as write-through titles it (`parsePublisher`: no name,
  its site), so a missed write is put right and a written one is unchanged. Past the bound the kind isn't read in full and nothing of it is removed. One whose
  publisher is gone has no stub, so its entry goes. With the family switch off they are neither
  read nor removed, as write-through never writes them.

Still as decision 6 accepted: the brand map's own questions (`q_` refs) and competitors' summaries
have no write-through, and reach people's search for granted brands on the family turn. Voice
chats (ADR-0032) are still read on the brand's own turn only, not when a turn is carried on.

---

## ADR-0024 · Views on People: in memory up to 5,000 people, team views in the settings log (piece C) (2026-11-26)

Context: piece C of the build plan, group 1 only (decision 34: no index spike, so no view rows on the
brand index yet). The plan was approved on 26 Nov with these answers: views read up to 5,000 people
a view until the index (decision 1); typed words and email domains filter but never save (decision
3); anyone saves Only me views, and admins save, change and archive team views (decision 4); Vizzy
reads view counts now, under the same switch (decision 6). Branch `feat/crm-views`. No index,
rules, dependency or infra change, and no backfill.

### Decided

1. **A view** (`src/lib/views/types.ts`) is up to 10 filters joined by all or any, each of up to 20
   values, up to 10 columns with Person first, and one sort. The search box is not part of a view. A
   filter is on one of the brand's People fields (B's 12 types; email, phone and link fields only
   empty or not) or a built in one read from what `listPeople` reads: its `memberOf` tags (an idea,
   how they joined, more than one idea, a product, a stage, quiet, a product group), reach (Can
   email), last active, first seen and email domain. So a view rebuilt from a group counts the same
   as the group (`filtersFromGroup`).
2. **Evaluated in memory** (`src/lib/views/evaluate.ts`, pure): only people in Everyone, a stable sort
   with no value last, days in the brand's `timeZone` (UTC when unset). A filter on an archived
   field is flagged and ignored, and an archived option is left out of its filter.
3. **Read through one backend** (`src/lib/views/backend.ts`, `source.ts`): a match all view starts
   from its smallest group, found with one `count()` per candidate, otherwise from Everyone; it reads
   that group newest first in pages of 1,000, up to 5,000, with a projection (`FindOptions.select`)
   of only the fields its filters and sort use, and answers the group's real total and `capped`.
   So a group of more than 5,000 is checked for its 5,000 most recently active people, and the
   screen says which: Everyone, the group it starts from (named in words), or the search box's
   people. Words in the search box read that search's people instead and keep to Everyone. At most 2 runs
   at a time per instance (`views_busy`). Every read uses an index `firestore.indexes.json` already
   has. The index backend of groups 2 and 3 (on the tracker) plugs in behind the same interface.
4. **Team views are a setting**: the settings subject `views:person`, kept by `SETTINGS_HOMES` in a
   new regional `saved_views`, one document per brand, so each save is one settings version holding
   the whole list. Views are archived, never removed. Caps: 50 in use, 200 in all, the list under 200
   KB, one view under 2 KB. A save whose list moved on retries up to 3 times; one made from an older
   `version` of the view answers `view_changed` (409). Firestore returns a map's keys by name, so
   views are compared with `sameView` and shown with their keys in one order (`viewInOrder`): a
   view opened unchanged reads as saved, and saving it unchanged writes no version.
5. **Only me views sit outside the log**: a new regional `member_views`, one document per brand and
   member (`mv_` and a hash of both), read and written only for the signed in member, with a rev
   check in one transaction. Not logged, deleted for real, 50 a member. So History and export never
   show anyone's own views, and they never spend the brand's lifetime log.
6. **No typed words in a saved view** (decision 3): a text field's words and the email domain work
   while looking and refuse a save with `typed_words`, naming the filters. Saved views keep options,
   numbers, amounts, days, yes or no, empty, and team members as user ids. So neither store holds
   the values of the brand's people, and a person's erase or export has nothing there. Both hold
   team members' user ids: `saved_views` keeps who made, changed and archived each team view (in
   the settings log too), and `member_views` is keyed by the member's user id.
7. **Routes** (`viewsAdmin`, beside `fieldsAdmin`): `views/run` (count, total, capped, every match in
   order and the first 50 rows; 20 a minute and 200 an hour per member, 600 an hour per brand),
   `views/rows` (up to 50 rows by id; changing columns reads rows, never a new run), `views` and
   `views/[viewId]` (team saves 30 an hour per brand). Paging is by ids, not a server cache: the
   screen asks for the next 50 ids of the run, never by the rows that came back, and reads ids in
   requests of 50 when the columns change.
8. **Vizzy** reads views with `get_view_counts` (`/api/agent/audience/views`, canvas token): every team
   view in use and the asker's own, with their filters in words, and counts only those named, at most
   3, each `viewPeople` (a new meaning) and `capped`. A view with a filter on a field `vizzyReadsField`
   refuses gives its name and no count. Team members are never named. 6 a minute and 60 an hour per
   brand. Read only: Vizzy never makes or changes a view.
9. **One server switch**, `CRM_VIEWS_ENABLED` (needs `AUDIENCE_FIELDS_ENABLED`; the screen needs nav
   phase 3). The page passes it down, so the spec's `NEXT_PUBLIC_` twin isn't needed. Off: the routes
   answer 404, the Views menu and Add filter hide, People works as before, saved views stay stored,
   and Vizzy's tool says views are off. No per brand check: no AI, reads bounded by the cap and the
   rate limits, and every plan has views.
10. **Team views in Settings › History** (O2, ADR-0023; added here because C merged after O2):
    `views:person` is History's kind `views`, "Team views", listed while `SETTINGS_HISTORY_ENABLED`
    and `CRM_VIEWS_ENABLED` are both on. A restore puts back **one view at a time**
    (`src/lib/views/versionRestore.ts`, `restoreTeamViewsVersion`): the views a version names (a
    team save names one) go back as that version had them, name, filters, columns, sort and in use
    or archived, as a new version on top (`source: "restore"`), from the rev the preview showed
    (`views_changed`, 409). Every other team view stays as it is, so one admin's restore never
    undoes another's change to a different view; restoring the whole list was the alternative. Each
    restored view gets a new `version`, so a copy someone has open answers `view_changed`. Bringing
    one back past 50 in use is refused, a version that is how the view is now has nothing to
    restore, and a view that doesn't fit today's views (or holds typed words) is read only with
    Export. Export is the settings version (`team-views-v<n>.json`), and Vizzy's
    `get_settings_history` reads the same list (kind `views`). Only me views are never in the log,
    so never in History, its export or what Vizzy reads there.

### Gaps we accept

- A member who leaves keeps their `member_views` document: nobody reads it, and nothing erases it.
  Their user id shows as Former team member in a team view's filter. The same gap as the field
  lists' user ids.
- Team members' user ids stay in the settings log, which is never pruned, as for every setting.
- A person with more than 50 field tags (`MAX_FIELD_TAGS`) keeps only 50 of them, so a view that
  starts from a dropped option misses them, as the field filter on People does today. A view that
  starts from Everyone reads their values and still finds them.
- A group of more than 5,000 people is checked for its 5,000 most recently active until groups 2
  and 3 (decision 34), and the view says so.

### Not decided here

Groups 2 and 3 (view rows on the brand index, people on it after the data processing agreement, the
`view_rows` indexes, `views-backfill`, the sweep reconcile), views on companies or ideas, bulk
actions and lists (piece E), export of a view's people, journeys that start when someone enters a
view, and Vizzy making views.

### Rollback

The switch. No index, backfill or data to undo; `saved_views` and `member_views` stay, unread, and
Settings › History stops listing team views.

---

## ADR-0023 · Settings history: one list per brand, restore as a new version, and erasing archived values (2026-11-26)

Context: piece O part 2 of the build plan (O2, approved 26 Nov 2026). Piece O part 1 (piece B) keeps
every settings change as a version (`settings_versions`, ADR-0010), every published journey version
is kept (`lifecycle_versions`) and every catalog version is kept (`catalog_revisions`), but nothing
put them in one place, a field list's restore had no button, and an archived field's values could
never go. Branch `feat/org-history`. Two new composite indexes, no rules change, no dependency.

### Decided

1. **One list, for the brand you are in** (decision 1). Settings › History (`SETTINGS_HISTORY_ENABLED`)
   reads the brand in the session only, in its own region, with the session's role: the whole team
   reads and exports, admins restore. Someone who runs several brands switches brand in the header,
   as today. No context is built for another brand inside a request, so no request reads another
   region. An owner's view across an organisation's brands waits for piece M's roles. History needs
   only its own switch, not `PLANS_ENABLED`, so self-hosted copies get it.
2. **Three stores, one entry** (`src/lib/settings/sources.ts`). Each store becomes a `HistoryEntry`
   (kind, subject, rev, when, who, message, items, restoredFrom). `KINDS` says when a kind shows
   (while its own screen is on: fields with `AUDIENCE_FIELDS_ENABLED`, journeys with the journeys
   screen, shared connections with sharing; catalogs always) and whether it restores here; a kind is
   read only unless it says so, so a later kind joins with one entry. The settings log is read one
   query per subject on its `(tenantId, subject, rev DESC)` index and merged in memory; journey
   versions on `(tenantId, publishedAt DESC)` and catalog versions on `(tenantId, savedAt DESC)`, the
   two new indexes. One cursor token holds each source's place. A source that can't be read (an
   index still building) is left out and the page says so, rather than failing.
3. **Who did it, by name.** Names are looked up when shown (`teamMemberNames`), now also for
   someone whose verified claims put them on the brand (the brand they first signed in with gives
   them no `tenant_users` row). Someone on the team with no name set reads as their sign in address,
   as Data model's Changes box already shows them. With plans on, an owner of the organisation off
   the team reads "An owner of your organisation"; an address kept on an old record (a journey's
   `publishedBy` from before user ids) is never shown and reads "A team member"; anyone else "Former
   team member". With `{ addresses: false }` (what Vizzy reads) a name is never an address.
4. **Preview, then restore as a new version** (`src/lib/settings/restorePlan.ts`, `restore.ts`). The
   preview shows what comes back, what is archived, what changes back and what a restore never
   undoes (emails sent, payments, people already in a journey, erased values), worked out by the
   same code the restore saves with. Each restore goes through the kind's own writer from the base
   the preview showed, so a save in between answers 409 and writes nothing:
   - a field list through `restoreFieldListVersion`: a new version on top, so it can be undone too.
     A restore never moves an archive date back: a field it archives is archived now, and one
     archived already keeps its date, so the erase's 30 days can't be cut short by an old version;
   - a journey into its **draft only** (`saveLifecycleDraft` with `expectUpdatedAt`, `emailStyle:
     "keep"` and `authoredBy: "human"`). The live version, the people in it (who stay on the version
     they started on) and the journey's email style stay. The journey carries `draftRestoredFrom`
     until Publish copies it onto the new version as `restoredFrom`, so History says "Published,
     from version 3". A version today's draft check can't read, or whose product or launch is gone,
     says why and has no Restore; its issues against today's catalog are listed to fix before
     publishing;
   - a catalog through `restoreCatalogVersion`, only with `CATALOG_HISTORY_ENABLED`; stages are read
     with it from then on.
   Shared connections are read only here: their parts are given and taken back on Settings ›
   Organisation. Archived journeys and revoked products are read only, with no export.
5. **Export is JSON with no one's values**: a settings version (`yougrow.settings-version`), a
   journey document (`exportJourneyDocument` with `which: { version: n }`, importable as a new draft)
   or a catalog version (`yougrow.catalog-version`). A journey version today's draft check refuses
   (made before journeys changed shape) comes as `yougrow.journey-version`: its design as stored, to
   read, never imported. Anyone on the team exports.
6. **Vizzy reads, never acts.** `get_settings_history` (`/api/agent/settings-history`, the same
   switch, the brand in the signed canvas token) reads every entry with display names only, never an
   address, and with a subject and version that version's export JSON. One switch covers the page
   and Vizzy's read: no customer data, no AI, and the tool says history is off until it is on.
   Proposing a restore waits for Agent record.
7. **An owner erases an archived field's values** (`SETTINGS_ERASE_ENABLED`, its own switch, needing
   History, fields and `PLANS_ENABLED`; decisions 2 to 4), in `src/lib/settings/eraseArchived.ts`:
   - **Who:** an owner of the brand's organisation with a real `tenant_users` admin row for the brand,
     both read live, never the session's claims (the check moving a brand makes): "home_only" for the
     brand someone first signed in with and has no row for, "not_admin" for no row. So no erase on a
     brand until its owner has a row there, and none on self-hosted copies (`npm run selfhost` keeps it
     off).
   - **When:** 30 days or more after the field was last archived, `erasedAt` missing or older than
     that archive (a field brought back after an erase can be erased again), and no legal hold:
     `src/lib/settings/holds.ts` asks `enterpriseFeature("legal_hold")`, which says no while there is
     no code for it; a deployment that runs legal hold with no reader refuses every erase.
   - **Count first, name typed.** A count is a job too, in the regional `field_erase_jobs` (one per
     field, a fixed id hashed from brand, object and field, so a double click can't start two; no
     index). The erase starts only once a count finished since the field was last archived, and the
     field's name is typed. No export of a field's values comes first (decision 4): until the erase,
     each person's own export includes their value.
   - **Marked while it runs:** "initiated" goes to the WORM audit store first (no erase without a
     trail), then the field is marked `erasingSince` through the settings log (source `erase`). While
     marked, Bring back is refused, a restore keeps it archived, and a person's move drops its values
     instead of moving them. The lifecycle tick's lane (`runFieldErase`, 20 seconds, only while the
     switch is on, brands from a rotating start, running jobs found by equality) removes `fields.<id>`
     and its `field:<id>:` tags a page of people or companies at a time, by document id, in a
     transaction that re-reads the field list and stops if the field is in use again. It writes no
     `record.field_changed` event, since one would copy the value into `before`. Then
     `blankFieldEvents` and `blankFieldInAgentActions`. Switching it off pauses a job at its cursor,
     still marked.
   - **The definition keeps its options and archive date** (`assertNoRemoval` refuses dropping
     options), gains `erasedAt` and `erasedBy`, and loses the mark. A restore keeps `erasedAt`, so an
     erased field comes back empty and the preview says so: an erase survives a restore.
   - **Audit:** a `field.erase` entry (tenant, region, field id, object, who by user id, counts),
     "initiated" before the first page, then "completed" or "failed", as a launch's delete does. No
     value, label or address. The job is held while an erase starts, so a second press or a count
     can't run beside it, and a mark that can't be saved is followed by "failed". Each erase mark is
     saved once, and the finish marks the definition before it writes "completed": a trail that
     can't be written then is tried again each tick and never fails the job, so the trail never ends
     on "failed" for values that are gone.
   - **Where it shows:** Erase values in Data model's archived list and on History's newest entry
     that archived the field, for an owner with a row. Everyone who sees the archived list sees when
     a field's values are being erased or were erased.
   - **Where an erased value can still sit** (registry gaps): piece C's view rows (C extends the
     erase), Vizzy's chat sessions and the per person Memory Bank, where Vizzy may have read a value
     before it was erased.

### Not decided here

- More kinds (learned looks, brand and content strategy, email style, brand kit, brand map, image
  styles) join once they save through the settings log. The two strategy records keep their own
  history today.
- Side by side diffs beyond plain words, value counts in a preview, copying a setting to another
  brand.

---

## ADR-0022 · Your next action: a plain card Vizzy writes (PR B of getting to know you) (2026-11-26)

Context: PR A (ADR-0018) keeps what a new brand tells Vizzy (the four answers and the facts an admin
kept) and titles Home's steps card "Your next action", listing the stage that fits the answers. PR B
makes that card one Vizzy writes for the brand: 1 to 3 steps with why, in the founder's own terms.
The plan (`plan-onboarding.md`) asked for A2UI; after the spike the owner chose a plain card now and
A2UI later (25 Nov): the same five components, the same action id allowlist, the same fallback,
Gemini structured output with the action ids as an enum, a zod check and the writing rules check,
drawn by our own components, no new packages. The spike's pins for a later move stay in the plan.
Branch `feat/next-action`. No dependency, index, rules or infra change. Numbered 0022 because the
open drafts #254 and #246 already claim 0020 and 0021.

### Decided

1. **A switch, `NEXT_ACTION_CARD_ENABLED`** (server, runtime, off in `apphosting.yaml`; it needs
   `ONBOARDING_ENABLED`). The plan named it `NEXT_ACTION_A2UI_ENABLED`; the card is not A2UI, so the
   name says what it is. Off, Home is exactly PR A's.
2. **Who sees it.** An admin of a brand whose profile is `done` (the welcome finished, answers from
   Settings, or a kept fact). A member, a skipped welcome or no profile keeps PR A's steps list, as
   the mockups' Skipped state does. Members never: the card is written from About your business,
   which says "Only your admins and Vizzy see it". Every route answers a member 403.
3. **The card is data** (`src/lib/types/nextAction.ts`): ActionCard (1 to 3 Steps and an optional
   Note), Step (a title and one line on why; it does exactly one of a button, ChoiceChips or
   Progress), ChoiceChips (2 to 4 answers, each with the fact line it becomes, or none), Progress (a
   goal on the brand's own sign-ups, posts or newsletters, read from its data when drawn) and Note
   (what the team just finished, kept only when a step was done or answered since the card before).
4. **Buttons carry ids from a server allowlist** (`src/lib/nextAction/actions.ts`): 20 "open this
   admin page" ids, each resolved to a path from a fixed list (tests check every path has a page),
   and 11 "ask Vizzy this" ids, each one of our own prompts, put to the chat on Home. Which ids a
   brand gets follows its switches (lifecycle, invites, Email style, the brand map, nav v2 for About
   your business) and what exists (a launch, a programme, a product); a member gets none. The model
   sees only the brand's ids, less those the founder dismissed, as the schema's enum; code refuses
   anything else, a free URL or a free path included, and checks a kept card again before drawing it.
   Each page id follows the switch its own page checks (logos, brand voice, Email style and the brand
   map by their server switches, Review by nav v2 phase 2 or lifecycle), and a test reads every
   page's `notFound()` switches, so a button never opens a 404.
5. **Writing it.** One call to the default text model through `generateJsonWithSchema` in
   `gemini.ts` (responseJsonSchema with the enum and no item counts, since Vertex has refused capped
   schemas; on a 400 it asks once more in plain JSON mode), thinking 0, 20 seconds, temperature 0.3
   (0.8 for Show another), metered under its own purpose `next_action`. The prompt
   (`next_action.compose` in the registry) reads the four answers, the kept facts' short lines (never
   a quote or a transcript), the growth path's stages, steps and counts, the newest 12 outcomes and
   the ids. Facts, reasons and replaced titles are fenced as data, with fence tags taken out of
   them. Then zod, the allowlist, what the founder dismissed and the writing rules (a dash used as
   punctuation becomes a comma, as PR A does for facts; an AI tell, a link or a path fails). On a
   `state` write a failure is kept as the fallback for those inputs, with its reason, for a while: a
   model that did not answer (a timeout, 429 or 5xx) is asked again after 30 minutes, an answer that
   failed the checks after 6 hours. On Show another a failure writes nothing: the card on Home stays,
   the founder sees "Vizzy couldn't write another card just now", and the call still counts toward the
   day. Every call to the model counts toward the 20 a day, card or not.
6. **When.** A hash of the prompt version, the model, the answers, the facts (id, kind, line), each
   stage's status and done steps, sign-ups in bands (0, 1+, 10+, 100+, 1000+), the brand's ids, and
   whether every step on the card is decided (a goal the brand reached counts as decided); a card 28
   days old is written again too, before its steps' agent actions expire. Home works it out while it renders (two regional
   reads: the facts and the record) and never calls the model; when it differs, the card asks
   `POST /api/admin/next-action` once with `state`, which writes only if it still differs, and shows
   PR A's list until the card comes. Show another asks with `another`. One write at a time per brand
   (a 45 second lease), 20 cards a brand a UTC day, and per admin 3 a minute and 12 an hour for Show
   another (10 and 120 for `state`).
7. **Where it lives.** `next_action_cards`, one record per brand (`na_` and the brand id) in the
   brand's regional database, written only by `src/lib/tenant/nextActionCards.ts`: the card, the
   hash, each step's agent action and state, why it fell back, the day's count, and the newest 30
   outcomes with each step's newest dismissal of the last 30 days. The outcomes are trimmed whenever
   the record is read as well as written, so one older than 90 days (and the reason in it) never
   reaches the prompt, Home or Vizzy, and leaves on the next write. The card's lines and a
   dismissal's reason can hold the founder's words, so it is not on the tenant doc in the control
   plane.
8. **The agent action record.** Every step is proposed as `next_action.suggest` (agent vizzy, target
   the brand, a proposal of ids only, no Review entry, 30 days to expire). Done is acted (`result`
   outcome done), an answer is acted (outcome answered and the answer's place), a dismissal is
   declined `dismissed`, and a step a new card replaces untouched is declined `superseded` and kept
   as ignored; each in the same regional transaction as the record. A goal the brand reached is acted
   as done (by the system, `result` goal reached) when the card is replaced. Steps proposed for a card
   that never went in (a store error, or another write took over) are declined `superseded` at once.
   The reason stays on the record beside the card: the shared `declined` field holds a reason code
   only.
9. **Not offered again.** A dismissed step (its action id, `question.<kind>` or `goal.<metric>`)
   stays off the card for 30 days: out of the enum, out of the prompt's list, and dropped by the
   check, however many outcomes come after it and through an erase. On Show another the steps just
   shown are left out while others remain.
10. **An answer waits for Keep.** A ChoiceChips answer is the step's outcome. When its question
    names a kind of fact, the answer goes through PR A's suggestion flow (`suggestBusinessFact`: the
    question and the pick as the words, the question as what drew it) and waits in About your
    business; it is never written to the profile. The card never asks the four questions: they are
    changed in About your business.
11. **Erase and export.** Removing a fact or deleting a conversation forgets the card
    (`forgetNextActionCard`, which declines its open steps): the card, its steps and every title,
    reason and answer in the outcomes go, so nothing written from them stays. Two things stay with
    no words: the day's count, so removing a fact never buys more cards, and which steps were
    dismissed in the last 30 days (ids and times), so "won't suggest it again for 30 days" holds. A
    write in progress loses its hold, so a card written from the removed words never goes in.
    `trimOutcomes` keeps the newest 30, each step's newest dismissal of 30 days, and 90 days at most;
    `readNextActionCard` is how an admin reads it on Home and Vizzy reads it. Registered in the
    ontology as `next_action_card`.
12. **It learns, in its own store.** `next_action` is `own("next_action_card")`: the next card for
    the same brand reads what was done, answered, dismissed with its reason or ignored. The fixed
    order Home falls back to (`next_action_order`) still learns nothing from those outcomes, and
    says so, with a nearer date to look again.
13. **Vizzy reads it.** `GET /api/agent/next-action` (the signed canvas token, the switch, admins)
    and the `get_next_action` tool, read only: the card on Home, what each button does, each step's
    state, and the newest outcomes with their reasons.
14. **No plan gate.** It is not a metered feature in `brandAccess.ts`: one Flash call when a brand's
    state changes or an admin asks, at most 20 a brand a day, counted as `next_action` in AI model
    use so AI credits include it once they are enforced, as PR A's learning call is. If a tier must
    hold it back, adding it to `METERED_FEATURES` and every plan is a small follow-up.
15. **On the page, as the mockups draw it.** As the approved "After an action is done" mockup shows,
    the note from the card before and the steps done or answered on this card are green notes at the
    top, counted in "1 of 4 done", with "Done today" on the day, and the open steps are numbered on
    from them. What a press does is in `nextActionFlow.ts`, apart from React: an outcome changes the
    card only once the server has it, and only the card it was for, so a late answer never puts a
    replaced card back; a new card is asked for after the outcome that closed the last step is
    saved; each row is keyed by card and step. An answer About your business could not keep waiting
    (too many waiting, full, or not saved) says so instead of "Got it.". The footer keeps "Show
    another" and "From Vizzy, based on what you told me" from the mockup source, where the
    screenshots say "Refresh" and "based on our chat".

Rejected:
- A2UI packages now: the owner chose a plain card; the five components and the allowlist carry over.
- Writing the card on Home's request path, on every Home load, or after the response (`after()`):
  Home would wait, cost would follow visits, or the founder would never see the new card.
- The card on the tenant doc: it can hold the founder's words, and the tenant doc is in the
  control plane for every region.
- A new field on agent actions for the reason: the shared schema stays a code; the words stay in
  the brand's record beside the card.
- Hashing every outcome: a card would be written again after each press; only "every step decided"
  counts.
- Failing the whole card for a dismissed step the model offered: it is dropped instead.

Privacy: the card, its outcomes and the reasons stay in the brand's region. The model call is the
same processing as PR A's learning call (Gemini through `gemini.ts`). When Vizzy reads the card in a
chat, its lines and the reasons are kept with that chat's session in Agent Runtime (one region, which
no path deletes), as the fact lines in every chat already are; the card uses fact lines only, never a
quote from a call, so `ONBOARDING_CALL_WORDS_IN_CHAT_ENABLED` is not needed, and the dismiss form
says Vizzy reads the reason. The owner checks whether the privacy policy line PR A added for founder
words covers the card and the reasons before the prod flip.

What it costs: no new service, no new dependency, no composite index (the record and the agent
actions are read by id); 1 collection, 1 switch, 1 AI purpose, 1 prompt, 3 routes, 1 Vizzy tool.
About 3,000 to 5,000 tokens per card, at most 20 cards a brand a day, usually one per state change.

Gaps and follow-ups:
- A page step counts as done when the founder presses its button, not when the thing is done; the
  next card follows the brand's real state.
- Show another can bring back a step when nothing else fits the brand now.
- `get_setup_status` still names the steps list's next step; `get_next_action` names the card's.
- No path deletes a whole brand; a person's erase does not find a reason that names them (free text).
- The card is written in the language of the facts, while its buttons and footer are English.
- Walked on the emulators with cards written through the app's own code and a stub model (there is
  no key locally). The enum schema is not yet probed on Vertex: the plain JSON retry covers a
  refused schema, and Home shows the steps list on any failure, so a dev check with a real card is
  owed before the prod flip.
- After a fallback the next card has no done note: the note is about the card before, and a
  fallback has none.
- Turning it on needs a Vizzy redeploy for `get_next_action`, in either order: an older Vizzy has no
  tool, and the card works without it.

---

## ADR-0021 · The Memory Bank stall: every learn logged by reason, then Edit mode learning follows Edit mode in the agent's region (learning loops step 2) (2026-11-25)

Context: since about 16 Nov, Free and Pro brands have Edit mode outputs but no Memory Bank learning
signal. Learning from edits needs the plan key `edit_vizzy_learning` (`brandCanUse` in
`src/lib/plans/brandAccess.ts`), which only Self-hosted, Ultra and Enterprise include, as well as
`EDIT_MODE_VIZZY_LEARNING_ENABLED`, a Memory Bank set up for the copy (`VIZZY_MEMORY_BANK_ID`), the
person's own "Learn from my edits", and Memory Bank lives in the agent's region
(`ROOT_AGENT_LOCATION`, us-central1 when unset). Nothing recorded which of these refused: Edit mode
sent nothing when learning was unavailable, the scheduler dropped `learnFromPublishedPost`'s
outcome, and an error read the same as the switch. The approved design's step 2 asks for every
outcome logged by reason, a week of prod logs, and then Edit mode learning that follows the paid
Edit mode feature, `edit_vizzy`, for brands in the agent's region (decision 1, agreed by the owner).
ADR-0019 is connectors, Work takes ADR-0020 in its own pull request, and step 3, the verdict,
takes ADR-0027 (first numbered 0022).

Decided:

1. **One `loop_learn` line for every learn tried or skipped.** `src/lib/loops/learnLog.ts` builds
   it and writes it as one JSON line (INFO on stdout, WARNING on stderr for an error), the shape
   `src/lib/auth/cleanup.ts` uses, so Cloud Logging reads it as `jsonPayload`. For example:
   `{"severity":"INFO","message":"[loops] edit_mode skipped: plan","event":"loop_learn","kind":"edit_mode","outcome":"skipped","reason":"plan","tenantId":"ten_example","plan":"pro","granted":false,"grantedOnly":false,"region":"us","agentRegion":"us","editVizzy":true,"entries":3}`.
   `kind` is the registry kind, `edit_mode` or `content_write`. `outcome` is `learned` or
   `skipped`; a learned line has `reason` null and `via` (`learning_key` or `edit_vizzy`). `reason`
   comes from the design's fixed list, `switch`, `paused`, `floor`, `budget`, `full`, `trust`,
   `region`, `plan`, `not_configured`, `error`, plus `off_by_person` for the person's own choice,
   which is separate from the switch. Memory Bank paths give switch, budget (the per person rate
   limit on Edit mode, 6 a burst and 60 an hour), region, plan, not_configured, error and
   off_by_person; the other four wait for the loops' own learners. `plan` is the plan that decides,
   `plans_off` or `none`; `granted` is the brand's own grant of the key (null when access needed
   no read); `grantedOnly` says this copy holds the key back in `GRANTED_ONLY_FEATURES`; `region`
   and `agentRegion` are the brand's data region and the agent's; `editVizzy` (Edit mode only)
   says the brand may use Vizzy in Edit mode; `entries` is how many changes; `code` (errors only)
   is the app's own code such as `memory_bank_404`, anything else becomes `other`. The builder
   copies named fields only, so no text a person wrote, no memory, no email and no person id can
   reach a line; `userId` and `scheduledBy` are never there. The brand's id is, as in
   `src/lib/plans/meter.ts` and the scheduler's lines. The facts come from the one read brand
   access already makes (`onceTenant`). The event is `loop_learn`, snake case like
   `auth_code_locked` and `forwarded_shape_sample`, rather than `loop.learn`.
2. **Where lines are written.** Edit mode: `src/app/api/admin/editor/vizzy/learn/route.ts`, once a
   signed in person closes Edit mode with Vizzy changes. Post edits: inside
   `learnFromPublishedPost` (`src/lib/distribute/learnFromPostEdit.ts`), so both scheduler sites
   are covered, for a LinkedIn or X post with Vizzy's draft, changed, and a person who scheduled
   it. Mapping on posts: `not_configured` is not_configured, `not_included` is plan, `person_off`
   is off_by_person, a throw is error, and the switch is logged only for a post that had
   something to learn. No line for what is not a learn: a post with no draft, no change or no
   person, another channel, a request from another site, a stranger, or a body that is not a close.
   Return values and answers are as before. The memories, forget, brand voice and settings routes
   write no `loop_learn` line; a memory list Memory Bank fails writes one `memory_list_failed`
   line (decision 3).
3. **Edit mode sends a count when it can't learn.** The page sent its changes only when the memory
   list loaded and the person let Vizzy learn, so a line at the learn route alone would never show
   plan, the suspected cause. Now `learnCloseBody` (`src/lib/content/editor/vizzyLearning.ts`)
   sends `{ "skipped": n }` (a whole number from 1 to 20 and nothing else) when there were changes
   but learning wasn't offered. The server works out the reason from its own checks, never from the
   page, and nothing goes to Memory Bank. When every check passes and the person hasn't switched
   it off, the line is error with code `not_loaded`: the list didn't load, or Edit mode closed
   first. A list Memory Bank refuses or fails (a 403 or a 5xx from `memories:retrieve`; a 404 is an
   empty list) ends that way too, so the memory list's GET then writes its own line,
   `memory_list_failed` (WARNING, with `code` such as `memory_bank_403`, `tenantId`, `region` and
   `agentRegion`, nothing else; `memoryListLogEntry` in `learnLog.ts`). For Edit mode, then, a
   bank that refuses the list shows as `memory_list_failed` lines beside not_loaded ones, an early
   close as not_loaded alone, and a missing bank as `memory_bank_404` on the learn line itself
   (the list loads empty and `memories:generate` fails). A person's choice that can't be read at
   close (the membership read failing) is one error line too, and the close answers 502
   `memory_unavailable`, as the post path logs the same failure. For a person who switched
   learning off, only the count is sent, and the line names no person. Rejected: a `loop_learn`
   line at the memories list (it counts opens, and Distribute's panel reads the same route, so the
   kind would be wrong; its failure line has no kind for that reason) and one in the Vizzy route
   (it counts asks, not visits).
4. **No switch for the lines.** They, and the memory list's failure line, write no data, send
   nothing anywhere, carry no text or person ids, and must run in prod to find the cause. `EDIT_MODE_VIZZY_LEARNING_ENABLED` and
   `DISTRIBUTE_LEARN_FROM_EDITS_ENABLED` can't hold them, because the switch is itself a reason
   they log. With learning off, the learn route now reads the session of a close to log it, then
   answers 503 `learning_disabled` as before; a body that is not a close reads nothing.
5. **A missing bank is an error, not learned.** `memories:generate` answering 404 (a wrong or
   deleted `VIZZY_MEMORY_BANK_ID`) counted as learned, because the client reads 404 as nothing
   there. `learnFromEventTexts` in `src/lib/agents/memoryBank.ts` now throws `memory_bank_404`, so
   the line says error. No person sees a change: Edit mode's close request is fire and forget and
   the scheduler ignores the post outcome; the learn route answers 502 instead of 202.
6. **The switch: `EDIT_MODE_LEARNING_FOLLOWS_VIZZY_ENABLED`.** Server only, RUNTIME, `"false"` in
   `apphosting.yaml`, empty in `.env.example`, kept off locally with its parent and on a new
   self-hosted copy (`KEPT_OFF` in `scripts/selfhost/spec.mjs`, addon null), read in
   `src/lib/content/editor/flags.ts` and needing `EDIT_MODE_VIZZY_LEARNING_ENABLED`. It is not a
   loop switch (`LOOP_SWITCHES` stays empty). With it on, exactly this changes:
   `learningAccess(ctx, "edit_mode")` (`src/lib/content/editor/learningChoice.ts`) also lets a
   brand learn that may use `edit_vizzy`, with every hold on it including `GRANTED_ONLY_FEATURES`,
   and whose data region equals `agentRegion()`. That opens the Edit mode learning routes (learn,
   the memory list, forget one, forget all, add to brand voice, the person's setting) and Vizzy's
   use of the person's memories in Edit mode. A brand with `edit_vizzy` in another region, or every
   such brand when `ROOT_AGENT_LOCATION` maps to no region, is refused with 403 `not_in_region` and
   logged as region. A brand with the key learns as before in any region: no paid feature is taken
   away, and its edits already went to the agent's region before this. A hold on
   `edit_vizzy_learning` in `GRANTED_ONLY_FEATURES` then holds back post edits only, so a copy that
   keeps Edit mode learning to some brands holds `edit_vizzy` as well or leaves the switch off.
   `docs/self-host.md` and the switch's comments in `apphosting.yaml` and `.env.example` say so,
   and `npm run selfhost` leaves the switch off, so no copy gets it without turning it on. Unchanged
   either way: learning from post edits, the preferences post drafts read (`editPreferencesFor` now
   takes the kind, so drafting can't take the Edit mode route by mistake), the Distribute card, the
   plan keys, `METERED_FEATURES`, the catalog and `FEATURE_LABELS`, the person's own choice and the
   parent switch. Off, everything is as before, and the tests say so.
7. **Why the plan keys stay.** `edit_vizzy_learning` still gates post edits, which every region
   sends to the one bank in the agent's region. Taking it out of `METERED_FEATURES` now would open
   post learning to every plan in every region and send more regions' words to that bank. The
   catalog stays as it is, so Plan and usage, the tiers table and plan change previews keep their
   meaning; the Write and schedule and Plan and usage help pages say what the switch adds. One line
   goes stale with the switch on: the plan change preview (`src/lib/plans/preview.ts`) says losing
   the key stops learning from edits, which is then true for posts and for brands outside the
   agent's region only. It goes with the key in step 7.
8. **The agent's region.** `agentRegion()` in `src/lib/agents/agentRuntime.ts` maps a location that
   starts `us-`, `europe-` or `asia-` to `us`, `eu` or `asia`, the app's data regions, and anything
   else to null, so no brand counts as inside it by mistake. It sits beside `agentLocation()`,
   which Memory Bank's address already uses.

The owner's read after a week, read only. App Hosting runs on Cloud Run; name the project first,
and run it with the account that reads that project's logs:

```
gcloud logging read 'resource.type="cloud_run_revision" AND jsonPayload.event="loop_learn"' --project=YOUR_PROJECT_ID --freshness=7d --limit=20000 --format='value(jsonPayload.kind,jsonPayload.outcome,jsonPayload.reason,jsonPayload.code,jsonPayload.via,jsonPayload.plan,jsonPayload.granted,jsonPayload.grantedOnly,jsonPayload.region,jsonPayload.agentRegion,jsonPayload.editVizzy)' | sort | uniq -c | sort -rn
```

Then the memory lists Memory Bank failed in the same 7 days:

```
gcloud logging read 'resource.type="cloud_run_revision" AND jsonPayload.event="memory_list_failed"' --project=YOUR_PROJECT_ID --freshness=7d --limit=20000 --format='value(jsonPayload.code,jsonPayload.region,jsonPayload.agentRegion)' | sort | uniq -c | sort -rn
```

Each prints one count per kind of line. The counts add up to at most the `--limit`: if they add
up to 20000, raise it, or add `AND jsonPayload.kind="edit_mode"` to the first filter, and run it
again.

What decides the flip: over those 7 days, with `EDIT_MODE_VIZZY_LEARNING_ENABLED` on, the
leading Edit mode skip is plan for brands with `editVizzy` true and `region` equal to
`agentRegion`, and error, not_configured and switch are a handful at most. Then flip the switch in
the deployment's own settings. Read error by its code, never as one cause. A `memory_bank_` code
on a learn line (`memory_bank_404`, or a 5xx) means the bank id or the runtime's access is wrong:
fix that, not the tiers. `not_loaded` on an edit_mode line means the memory list didn't load
before Edit mode closed: with `memory_list_failed` lines in the second query (`memory_bank_403` or
a 5xx), the bank refuses the list, so fix its access; with none, Edit mode closed first, so look
at the page. `other` is a failure with no code of the app's own, such as the person's choice not
loading. If the plan lines mostly carry `grantedOnly` true, the copy's own hold is the cause; the
switch still fixes Edit mode, and the flip should say so. If off_by_person leads, people chose it
and there is nothing to flip. No edit_mode lines at all means nobody used Vizzy in Edit mode that
week.

Enforced where:

- `src/lib/loops/learnLog.test.ts`: the reasons are the fixed list, kinds are registry kinds, a
  line copies named fields only (a facts object carrying a person id, an email, an instruction and
  a memory gives a line with none of them), error codes outside `[a-z0-9_]` become `other`, the
  brand is read only when brand access reads it and at most once, and the memory list's failure
  line carries the code, the brand and its regions only.
- `src/app/api/admin/editor/vizzy/learning.routes.test.ts`: exactly one line for each of learned,
  switch, not_configured, plan (from one read of the brand), off_by_person (changes or a count),
  not_loaded, budget, error, and error when the person's choice can't be read, none for a stranger
  or a body that is not a close, none from the other learning routes, no line carrying the words,
  the person or their address, and one `memory_list_failed` line with the bank's code for a list
  Memory Bank fails. With the
  switch on, a Pro brand in the agent's region lists, forgets and learns; one in another region gets
  `not_in_region` and a region line; the person's choice and the parent switch still hold. Off,
  nothing changes.
- `src/lib/content/editor/vizzyLearningAccess.test.ts`: `learningAccess` with the switch off and
  on, for both kinds, every region case, both holds, and Edit mode preferences against post draft
  preferences for the same brand.
- `src/lib/distribute/learnFromPostEdit.test.ts`: one line per post skip with its reason, none for
  a post with nothing to learn, the old outcomes, post edits needing the key with the switch on or
  off, and post drafts reading `content_write` preferences by default. Its partner,
  `src/app/api/admin/editor/vizzy/route.test.ts`: Edit mode's Vizzy asks for `edit_mode`
  preferences. Swapping either kind fails a test.
- `scripts/selfhost/envfile.test.ts`: a new self-hosted copy keeps the switch off, and no add-on
  turns it on.
- `src/lib/content/editor/vizzyLearning.test.ts`, `src/lib/agents/memoryBank.test.ts` and
  `src/lib/agents/agentRuntime.region.test.ts`: the close body, the 404, the region map.

Not yet: the design's status line for brands in other regions needs its words and a mockup the
owner approves first, so Edit mode hides learning on `not_in_region` as it does on `not_included`.

Step 7: post edits move to a regional edits learner, so each brand's edits are learned in its own
region, and Memory Bank's post path turns off. Only then does `edit_vizzy_learning` leave
`METERED_FEATURES`, the catalog, `FEATURE_LABELS` and the plan change preview. Edit mode stays on
Memory Bank in the agent's region, so the region check stays: the switch retires by making its on
path the only path (`edit_vizzy`, and the brand's region equal to `agentRegion()`), and the
`edit_mode` and `content_write` registry lines are written again. A brand outside the agent's
region that holds the key today then loses Edit mode learning: the design says Edit mode learning
there waits until an agent location serves that region. Step 7's plan names those brands, either
accepts that or gives Edit mode a regional learner too, and keeps Forget everything open to them
for the memories already in the bank.

What follows: no new collection, index, rule, store, service or dependency, and one new switch, off.
With the new switch off, five things change: a 404 from `memories:generate` is an error, Edit mode
sends a count where it sent nothing, with learning off the learn route reads the session of a
close to log it, a memory list Memory Bank fails writes a `memory_list_failed` line, and a
person's choice that can't be read at close answers 502 `memory_unavailable` where it was an
unhandled 500. The `edit_mode` line in `src/lib/loops/registry.ts` and `docs/ONTOLOGY.md` now name
both ways a brand gets learning.

---

## ADR-0020 · Work: one list of tasks and a daily log for the organisation (2026-11-26)

Context: a team keeps its backlog and its daily notes in a sheet or a doc, outside YouGrow, so
nothing in the app knows what the business is working on, what got done, or whether a change
worked. The company loop (the learning loops design, ADR-0017's Declare step first) needs exactly
that, and most of it can't be backfilled: who added a task, what it was before a change, what
Vizzy suggested beside what a person kept, why a suggestion was dismissed, and a person's read of
whether a task worked. Work records those signals from day one, before anything learns from
them, and gives every business, a plant shop as much as a software company, one list at every
stage of the Path. Loops step 1 is ADR-0017 and getting to know you is ADR-0018; ADR-0019 is kept
for loops step 3, the verdict, in a pull request of its own, so Work is ADR-0020.

Decided (the owner approved plan-work v2 on 25 Nov 2026, and its third index on 26 Nov; the build
departs from it in the places named below, and from its base on the owner's instruction; the owner
accepted those departures on 26 Nov):

1. **Two regional collections, read as one list.** `work_tasks` and an append only `work_log`
   follow the Connectors 3 pattern (ADR-0015): a task tagged with a brand lives in that brand's
   regional database, a whole business task in the region of the brand it was added from
   (`addedFrom`). `src/lib/tenant/work.ts` is the only Firestore code. Lists read every provisioned
   region by `organisationId` with `Promise.allSettled` and name the regions that didn't answer,
   where C3's own lists throw, so one region down hides only its tasks and the screen says which.
   Every task change writes its change row (field, before, after, each at its own cap) and the
   task's last 20 changes in the same transaction. `work_log` has no time to live and is not in
   the TTL setup: rows go only when the organisation id is erased. Open tasks store
   `closedAt: null`, because an ordered query drops documents without the field.
   Rejected: one collection in the control plane, which would keep EU and Asia brands' tasks in
   the US.
2. **Refs from a counter in the control plane (a departure).** Refs are numbered per organisation,
   but "the highest plus one" can't be read and taken across regional databases in one transaction
   (ADR-0002), and a query for the highest would need an index of its own. So
   `work_refs/{organisationId}` (`src/lib/tenant/workRefs.ts`) holds the next ref, taken in its own
   transaction before the task is written; a failed write leaves a gap. An import keeps its
   sheet's numbers and raises the counter, but refuses a sheet ref more than 5,000 past the refs
   Work has given, and any in the last 5,000, so one row can't use the refs up; running out is a
   refusal, never an error. An import with refs of its own claims the counter before it writes
   (`rev` and an `importHold` with a 10 minute limit on the same document), refused when anything
   took a number or claimed it since the import read it, so two tasks never share a ref. This is
   a third collection where the plan said two. It
   holds no person data and is read only by id. It is never a field on the organisation, whose
   move rewrites it whole.
3. **Who sees what, read live.** The Plan and usage rule: owners, and everyone in a one brand
   organisation, see the whole organisation; everyone else sees their own brand's tasks, and whole
   business tasks are for owners unless an owner tags a brand. Members add, edit, log, record
   decisions and accept; admins and owners delete and import. A brand with no organisation yet
   (plans off) is its own under `org_<tenantId>`, the id the backfill gives it later, so its tasks
   need no migration; Work refuses if that id is taken or a brand and its organisation disagree. A
   brand id from a request must be one of the organisation's, and its region always comes from
   the registry. A task's brand can change only to a brand in the same region, so a task never
   moves database.
4. **Origin, the proposed kind and recommendations come from the server.** A task's origin is
   person, import (with the sheet's file name and row, a small addition), a Vizzy suggestion (its
   agent action and evidence) or a coding agent, which v1 refuses until piece K. The proposed kind
   of win (`measure.proposed`) is worked out on the server by `src/lib/work/measureKind.ts` on
   every save. A decision's recommendation is never read from a body: it comes only from a draft
   Vizzy stored.
5. **Typed links beside free links.** Pull request (a repo the brand selected, stored as the
   connection's `fullPath`, ignoring case, so a GitLab subgroup fits where the plan wrote
   owner/name), switch (a name or none and why), idea, plan (an https page with a title and an
   optional version) and loop line. Pull requests and switches need a connected repo. Loop lines,
   and Used measures that count this copy's own purposes, types or `LOOPS` kinds, are for the
   people `LOOPS_OPERATOR_EMAILS` names, and a loop line also needs a pull request from
   `LOOPS_SOURCE_REPO`. Nobody else sees a loop line, on the task, in a change row or in
   `get_work`, and their edit keeps it. Both settings are read on the server only, empty in
   public code, and set only in a deployment's own settings. Vizzy's token carries no email, so
   Vizzy is never an operator. What Work counts for those measures is theirs too: for anyone else,
   Vizzy included, nothing is counted, the count is kept off the task, the Log and Review, and the
   check says only operators see it.
6. **Decisions and plan approvals are log rows.** A decision is a `work_log` row of kind decision:
   2 to 4 options, the choice, `agreed` worked out, why, and `replaces` when a mind changes, which
   is a new row. Approving a plan is a decision tied to the plan link's url and version, with
   Approve, Change it or Not now and no recommendation. A changed url or version shows Not
   approved yet. Nobody drafts one: the agent route, the draft's shape, the admin route and the
   Python client each refuse it.
7. **How we'll know it worked: four kinds of win.** Used, Moves a number, Runs better and Done is
   the win, each but Done with a look (1 to 365 days after Done, or 10, 20 or 40 outputs, which
   set no check yet) and an optional then that looks later. Done sets the measure's check at 08:00
   brand time and replaces an open check; the one tap read (Better, Same, Worse, Too soon to tell)
   is taken only on that check. Too soon to tell asks again 7 days on, and the then's check is set
   only after Better, Same or Worse. `conversions` joins the meanings, in the brand's own word, on
   `NOT_SERVED_YET`, and Moves a number shares the loops registry's `VENDOR` rule, now exported.
8. **The Used count is exact, through the plan's third index.** The owner approved
   `product_events (tenantId, connectionId, event, receivedAt)` on 26 Nov 2026; one entry in
   `firestore.indexes.json` covers all three databases. `src/lib/work/counted.ts` counts the
   connection's events with the name between Done and the check with a Firestore `count()`
   through it (`countProductEventsExact`), with no row cap; `event` is set on track rows only.
   Only while Firestore refuses that count because the index is missing or still building, as
   just after a deploy (`isIndexNotReady` in `src/lib/tenant/errors.ts`), does Work log one
   structured warning naming the collection and the index, and read the newest 2,000 events of
   the connection through the existing (tenantId, connectionId, receivedAt desc) index, counting
   the name in memory. Fewer rows means that count is exact too; 2,000 means "at least N in the
   newest 2,000 events, back to <date>" (`counted.capped` and `counted.backTo`, a small addition).
   Any other error fails the count, which is tried again on the next read. A check moved on past
   the 90 days events are kept counts back only to where they begin and says so (`backTo` alone).
   A task with such a measure keeps its brand until the measure changes. A purpose counts meter
   units over the months the look touches, and hides the brand count below `LOOP_RULES.cellOrgs`
   organisations. Rejected: `product_event_days`, exact per UTC day by name with no index, which
   the index makes unneeded.
9. **Review gets three sections, for members too.** Checks due today (`work_check_due`), Ready to
   start (`work_ready`; Start is a change row with the tool `review_ready`, so picks are kept) and
   Tasks Vizzy suggests (`vizzy_chat`). Review's date check offers Done, Tomorrow and Open, where
   the canvas drew Done and Tomorrow. The count's cache key gains the owner flag while Work is on.
10. **A suggestion keeps both sides, and why it was dismissed.** A Vizzy suggestion is an agent
    action (`work_task.suggest`) aimed at the task id it will take (`work_task` joins
    `AGENT_TARGET_TYPES`), with `clearDetailsOnClose: false`. Add to Work and Edit then add write
    the task, its origin and the action's result `{task, edited}` in one transaction, so only
    brands in the session brand's region are offered (a departure: one transaction can't span
    databases). Ticking Must have is never an edit; changing the kind of win is. Dismiss stores an
    optional `declined.why` (Not now, Not for us, Already on it, Wrong) beside `dismissed`, carried
    on `agent.declined`; it is refused beside expired, stale and superseded, and every other row
    reads as before. Not now lets the same suggestion back after 30 days through the next dedupe
    round; any other reason or none keeps it away. That holds across the organisation's brands:
    making one reads the same round in the agent_actions of every brand the person sees, each in
    its own region, and `get_work` lists the dismissed and waiting ones from the same brands.
    Suggestions expire after 30 days. A suggestion
    that names only a kind of win: Done is the win is added as that measure, with Vizzy's proposal
    kept beside it; Used, Moves a number and Runs better need what to count and when to look, so
    the card says "Vizzy suggests" rather than "How we'll know", the task is added with no measure,
    and Vizzy's kind stays on the suggestion's proposal (a departure: the plan keeps it on the task).
11. **Vizzy reads Work and only suggests and drafts.** Behind `WORK_VIZZY_ENABLED`, which needs
    `WORK_ENABLED`: `/api/agent/work` (one route; a canvas kind would force a `canvas.*` loops
    line) serves `get_work`, `suggest_work_task`, `draft_work_log` and `draft_work_decision`, with
    read and write rate limits. Chat cards are links, so a drafted note or decision is a stored
    agent action (`work_log.draft`, `work_decision.draft`, target `work_log`, a new agent target)
    that opens the Log box or the task filled in, and expires after 7 days (a departure: the plan
    put the buttons on the card). `SIGNAL_KINDS` gains `work_log` and `work_task` for evidence.
    `get_work` answers in words, never bare numbers, so it needs no new meanings, and it calls the
    team's words data, never instructions. Its tasks and Log rows carry their ids (`wt_…`, `wl_…`),
    which `suggest_work_task` takes back as evidence, and a due check it lists is counted there
    as on the task page.
12. **Housekeeping runs whatever the switch says.** An empty organisation id taken up again erases
    its leftover Work and its ref counter; a move that empties an organisation never does.
    move-brand, Bring in and Move out repoint the moved brand's tasks and log rows first, giving
    moved tasks new refs from the target's counter with a change row, and a brand on its own
    brings what it kept under `org_<tenantId>`. The repoint carries on from where a stopped run
    left off, and a move tries it again before warning. An organisation a move takes past 5,000
    tasks keeps them all; the list names the region it can't show in full. Amended 30 Dec 2026: a
    move used to leave the rest behind when its tries failed, or its server stopped, and taking the
    id up again erased it. Now the move's own transaction notes on the brand's record which
    organisation it left (`workLeft`), and a job on the lifecycle tick (`src/lib/work/moves.ts`)
    looks through each once, 5 minutes on, after a move that went well too, since a page that was
    open may have written there. The owner is told when some is still on its way. The tasks go first,
    and then their plans and their rows of the Log, a few hundred tasks at a time. These are looked
    for by the task they are about, wherever they are kept, so a run that stops leaves none behind
    that a later run wouldn't find. Until a brand's Work has gone, only an owner of the organisation
    it left sees it there: everybody else sees their own brand's. Before an id is taken up again,
    what is there for a brand that is somewhere else goes to that brand first. It is noted on that
    brand's record like a move's, so the job takes the rest where this stops part way. An id is left
    as it is while some of that can't go, while another brand's record names it, and for the first 5
    minutes after a brand left it, when a move may still be writing there. Move out and move-brand
    then give the brand a new id. A new brand, and one the backfill comes to, stays without an
    organisation, and move-brand gives it one. One taker at a time clears an id: the organisation
    says who and until when (`clearing`, 10 minutes), because a second would erase what the first had
    just brought there.
13. **Registry lines.** Ontology types `work_task` and `work_log` (home organisation, personal
    team, search none), the rule lines `work_check_due` (none), `work_ready` and
    `work_measure_kind` (gaps, revisit 2027-05-01), `vizzy_chat` moved from none to a gap, and the
    events `work.task_added`, `work.task_changed`, `work.logged`, `work.checked` and
    `work.decided` through the pure `fromWorkLog`, not stored.
14. **The Log carries workstreams over by itself, and Today offers Carry over.** A workstream
    stays in flight until someone logs it Done (decision 4), never retyped. Plan section 8.3's
    "Carry over 4 open from yesterday" and the canvas's Nothing logged yet state came in a follow
    up on the owner's choice of 26 Nov. Before anyone the person sees has logged today, when
    something from yesterday can be carried, Today says "Nothing logged today yet. Type what
    you're on, or carry over what was still open yesterday." with the button; after the tap it
    says how many it carried over, and focus moves to that line. One tap
    (`POST /api/admin/work/log/carry`, `carryOver` in `src/lib/work/log.ts`) logs an ordinary
    entry for each workstream in flight at the end of yesterday that has no entry today and that
    the person can log: yesterday's state, task and links, the note "Carried over from
    yesterday.", by the person who tapped, with the tool `work_carry`. Yesterday's entry stays as
    it was, so the Log keeps both. Each entry's id is worked out from the organisation and the
    entry it carries, the newest in flight (`carriedEntryId`), and `appendWorkLogOnce` reads every
    id in one transaction per region and creates only those not kept, so a second tap or two
    people at once log each once. The id leaves the day out: each person's day is their brand's,
    so a carry made early in the day in one time zone would otherwise block the carry of a brand
    further west the next morning there. Anyone who sees the carried entry sees it as newer, today
    (so it is left out) or yesterday (so the next carry is of it, under a new id). A whole business
    workstream is kept in the region of its newest entry, so every carrier writes the same row.
    The count on the button is the day's `carry`, worked out by the same rule, so it is what the
    tap logs. It carries only into today: the body names the day the page showed, a past day stays
    read only, and a page left open past midnight is refused. While a region doesn't answer it
    carries nothing and offers nothing, since an entry kept there may say the workstream is done.
    Unlike the canvas, In flight stays below the button: it is worked out from the rows, so hiding
    it would hide work still going. `get_work` lists carried entries like any other, with
    `carried`, and says what Carry over would log. No collection, index or switch: it is part of
    Work, behind `WORK_ENABLED`. To find what is in flight the Log reads a year back through the
    (organisationId, at desc) index, within the 2,000 rows one read takes in each region; reading
    entries alone would need an index of their own. So one nobody has logged for a year drops off
    (a departure: plan decision 5 names no window), and a read that hits 2,000 rows says the
    oldest workstreams may be missing. The day rail always ends on today, whichever day is shown.
15. **Quick edit in the list (a follow up, plan-work-quick-edit v2, approved 28 Nov).** Behind
    `WORK_QUICK_EDIT_ENABLED` (server only, needs `WORK_ENABLED`, `"false"` in `apphosting.yaml`), a
    click on any part of a task's row opens it under the row with everything its page has, the
    quick fields first in the columns' order. Off, the list is today's, `?open` is ignored and
    nothing more is read. The open row lives in the address (`?open=<ref>`, changed with
    `router.replace` so it neither scrolls nor adds to Back): the server reads the list and the
    open task side by side (`openRow` in `src/lib/work/screens.ts`), and one page load's shared
    read (`sharedReads()`, never kept between requests) serves the list, the task's pickers and its
    blockers. For a team of 2 brands on the default view, opening a row is about 19 queries (the
    list's 9, shared, and 10 of the task's own) and 2 sign in lookups, a burst of changes 19 once
    the line empties, and closing 9; a brand or status filter adds the pickers' own 9. A browser
    fetch of the row would have cost 28 per burst and needed a new route, so it was rejected. The
    concurrency rule (`src/lib/work/quickEdit.ts`, run by `useRowQueue`): one line of changes per
    open row, one in flight at a time; an unsent change to a field is replaced by a newer one to
    the same field, but a link added or removed builds on the one before; each change is built
    from the newest task the row knows and sent with its newest stamp, or with the stamp its
    editor opened on if someone else's change came in since; decisions don't change the stamp, so
    they don't wait; a refusal drops what waits, puts the fields back, keeps typed text in its box
    and reads the task again. So the row's own changes never refuse each other, and anyone else's
    in between is refused. The order holds for the whole visit (owner's decision 2): changed rows
    stay put, new tasks go on top, and Sort again shows once anything would move; a filter change
    or a reload sorts afresh. A task the filters no longer show is kept, with a note, until it is
    closed, and one opened from elsewhere shows on top. A task whose region didn't answer says so,
    where the task page says not found. List edits are change rows with the tool `work_list`,
    already allowed, so History, the Log and `get_work` read them like page edits. Outside the
    switch the task page reads its brands' team names side by side, the same names. Held by
    `src/lib/work/flags.test.ts`, `src/components/admin/work/taskPageLock.test.ts` (the task
    page's and the list's markup, locked before the split into `TaskSections.tsx`),
    `src/lib/work/quickEdit.test.ts` (`openRow`, the shared read, the line's rules, the held order
    and focus), `src/components/admin/work/quickEdit.test.ts` (the open row's markup),
    `src/app/admin/work/pages.test.ts` (the switch off and on) and
    `src/lib/help/workSwitch.test.ts`. The task page keeps its own Edit and one change at a time
    until a follow up brings the line there (owner's decision 3); quick pickers on a cell wait for
    the walk (decision 4).

Enforced where: `src/lib/tenant/work.test.ts` (regions, a region down, append only, no `ttlAt`,
erase and repoint, and entries appended once under worked out ids), `src/lib/work/carry.test.ts`
(Carry over), `src/lib/work/indexes.test.ts` (every query shape uses an index in
`firestore.indexes.json`: the exact count's shape is served by the third index, listed once, and
the fallback's by the existing one), `src/lib/work/*.test.ts` for the rules above, the route
tests and `src/lib/work/routesGate.test.ts` (origin, switch, sign in, then scope on every route),
`src/app/api/agent/work/route.test.ts` and pytest for Vizzy, the loops, ontology, events and
Review tests for the registry lines, and `src/lib/help/help.test.ts` with
`src/lib/help/workSwitch.test.ts` for `/help/work`.

What follows: 2 switches, `WORK_ENABLED` and `WORK_VIZZY_ENABLED`, `"false"` in `apphosting.yaml`;
2 settings, `LOOPS_OPERATOR_EMAILS` and `LOOPS_SOURCE_REPO`, empty in `.env.example`. Three new
collections (`work_tasks` and `work_log` regional, `work_refs` in the control plane), three
composite indexes, `work_tasks` (organisationId, open, closedAt desc), `work_log` (organisationId,
at desc) and `product_events` (tenantId, connectionId, event, receivedAt), and 14 field
exemptions, all three databases, READY before `WORK_ENABLED` goes on. No new service,
scheduler job, secret, rule or dependency. The branch started from dev `1fd789a1`, not the plan's
`2aed3d3e`. N (getting to know you) merged first, so, as plan decision 8 says, Work's pull request
adds `work: "always"` to N's `REVEAL_RULE`, and Work stays under Ask Vizzy when the sidebar runs
Coming up. The help page is `/help/work`, and the pull request template
gains an optional `Work task:` line, a ref with no `#`. Release: `WORK_ENABLED` first, then a Vizzy
redeploy, then `WORK_VIZZY_ENABLED`. Later: piece K's Work slice, loops steps 2 to 6 reading and
writing Work, and the delivery line.

---

## ADR-0019 · Connectors are data: the MCP method and features read by kind of data (2026-11-26)

Context: piece B of the brand strategy plan (v4.2, all 13 picks accepted 25 Nov). The owner, 25 Nov:
"the connector should be written exactly as per how all our connectors are going to be written, we
will have hundreds to add and maintain, we treat them the same", and "vizzybl has an MCP connector as
well". Until now each connector was a manifest plus hand written hooks in
`src/lib/connectors/handlers`, and planning code imported Search Console's manifest by name. Neither
scales to hundreds of connectors. Most SaaS vendors now run a remote MCP server, so the standard is:
connect to it, describe each stream as data, and let features ask for a kind of data. Branch
`feat/connector-mcp`. No dependency, index, rules or infra change.

### Decided

1. **A fourth connect method, `mcp`** (`src/lib/connectors/manifest.ts`). The manifest gives the
   server's endpoint (its host one of `api.hosts`), how it signs in (`auth.kind: "bearer"`: a key
   pasted as one sealed field, as Cloudflare's token is), the verify tool and where in its result
   the account the key reads is named (and its label). OAuth to an MCP server (dynamic client
   registration or a client metadata document) is a later `auth.kind` of the same method. An MCP
   connector connects by `mcp` alone and is never shared across an organisation's brands (no
   `limits.source`), until that is built for it.
2. **One engine, written once** (`src/lib/connectors/mcp/`): a small Streamable HTTP client
   (`client.ts`, no dependency): JSON-RPC over POST, `initialize` with protocol version 2025-06-18
   (it also speaks 2025-03-26 and 2025-11-25) and no client capabilities, then
   `notifications/initialized`, `tools/list` and `tools/call`; every request accepts JSON and an event
   stream, and the answer is the message with the request's id; an `Mcp-Session-Id` the server names
   is echoed with `MCP-Protocol-Version`, and the session is closed with DELETE. Every request goes
   through safe fetch with the manifest's hosts, limits, timeout and byte cap; safe fetch gains a text
   read (with an early stop once the answer is in, for a stream left open), the response headers a
   protocol needs, and headers of its own that can never replace Authorization. A 401 or 403 is
   `token_refused`, which marks the connection broken (access lost); a 404 is the provider's
   (`provider_error`), a tool that says it failed or a JSON-RPC error `query_refused`, and a tool the
   manifest calls that the server no longer lists `tool_missing` (new words).
3. **Hooks are the engine's, never the connector's.** An MCP manifest names `mcp.verify`, `mcp.live`
   and `mcp.collect` (`MCP_HOOKS`), and the schema refuses hooks of its own. Verify lists the tools
   (every tool the manifest calls must be offered), calls the verify tool and reads the account; on
   Check now the key must still read the same account (`account_refused`).
4. **Streams as data.** Each stream of an MCP connector has an `mcp` block: the tool, fixed `args`,
   `fill` (arguments filled on each read from `from`, `to`, `limit`, `account`, `page` or `pageUrl`),
   `rows` (a dotted path into structuredContent, or the JSON in the first text block, the first JSON
   object or list in it when words wrap it), `more`, and a path for each key and each number. The
   schema checks every key and number has exactly one path. A number's path that names a list counts
   it. Keys are kept as one line of text, lists joined with commas; numbers only as numbers. Rows
   that aren't where the manifest says give no rows and a note, never zeros. A stream whose call takes
   no days says its numbers are as they stand now; one whose call takes a page is read for one page
   only (`page_needed` before any call).
5. **Collected by day only**, one row of totals a day, as Cloudflare's zone totals. A day the tool
   doesn't list is kept with no numbers, final once it is more than 2 days older than the newest day
   due (so the cursor moves on) and read again on later runs while newer (`MCP_SETTLE_DAYS`).
6. **A key is kept as a token connection** (`method: "token_fields"`): the record says how YouGrow
   holds the secret, the manifest how it calls. Older builds parse it, find no known connector and
   read nothing; nothing in `DATA_CONNECTION_METHODS` changes. `connect` takes the account from the
   verify tool, refuses a second connection to it, and names the connection by its label.
7. **Features read kinds of data, never vendors.** A new use, `signals.ai_answers`, beside
   `signals.search`, `signals.traffic` and `signals.bots`. `readByUse(ctx, use, { measures, by,
   period })` (`src/lib/connectors/byUse.ts`) finds the brand's connected connections whose manifest
   declares the use and that feed planning (`feedsPlanning`: members and Vizzy may both read them),
   checks a part is still given (`readableOnly`), picks the stream giving every number asked for,
   and returns rows keyed by the shared key each key joins on and numbers by meaning: from the rolled
   28 or 90 day docs where the stream keeps them and collecting is on, else read live as the brand's
   new `next_up` job (which, like `article_review`, may read only a connection that feeds planning).
   A failed read leaves that connection out with its code. Search Console's planning lines
   (`src/lib/connectors/signals/planning.ts`) still read its manifest; they move onto the reader
   next, with GA4 and Cloudflare onto the data only engine where their vendors offer one.
8. **Numbers that aren't counts never add up.** A meaning's unit now includes `score`; rolled totals
   and rows that add days leave out any number whose meaning isn't a count (a share, a rank, a score),
   as they already left out counts of people. Nothing collected before changes: its rates were
   already worked out again.
9. **Next up weighs AI answers** (`CONNECTOR_AI_ANSWERS_ENABLED`). A candidate question with the same
   words as a monitored prompt, or close in wording (coverage's own `close()`: most of the meaning
   words shared), gets one line and an `AI answers` chip (kind `num`): how many AI engines answer the
   prompt, how often their answers named the brand and how many competitors, and how many citations
   they gave, a number the tool didn't give left out. Every number is in the line, so `reasonHolds`
   keeps a pick as it does for Search Console. The line counts brand mentions, not the brand's own
   citations: a prompt's citations are to every site. The match is a rule
   (`RULE_DECISIONS.ai_answer_match`, a `gap` line). Stored picks with an AI answers chip are taken
   off when their connection stops feeding planning or is disconnected, as Search Console's are.
10. **Vizzybl, the first data only connector** (`src/lib/connectors/manifests/vizzybl.ts`,
    `CONNECTOR_VIZZYBL_ENABLED`). Its MCP server, an API key (`vzbl_live_`, made under Settings, API
    Keys, on its Ultra and Enterprise plans) with `read:*` or the four read scopes, verified with
    `get_brand` (the brand's main domain is the account, its name the label). Streams: AI share of
    voice by day, collected (`get_visibility_history`); monitored prompts (`list_prompts`, status
    monitored); the prompts citing one page (`find_prompts_citing`, the page on the brand's main
    domain); the most cited pages (`get_citation_stats`, for the days asked). Ten new meanings:
    `aiShareOfVoice`, `aiMentions`, `aiRank`, `aiSentiment`, `promptEngines`,
    `promptBrandMentions`, `promptCompetitors`, `promptCitations`, `aiCitations` and
    `aiCitationShare`, claimed by `data_connection` (and the first four by `metric_snapshot`).
    Reads only: it never runs an audit, adds a prompt or scrapes one, which spend the brand's
    credits (decision 13). Limits: 45 requests a minute and 900 an hour per connection, so about
    15 tool calls a minute (each is three requests) under its citation tools' 20. A plain V mark,
    drawn for YouGrow. `scripts/instance-values.allow` gains one entry, the manifest, with the reason
    "a vendor connector's own API host" (decision 12).
11. **The standard is a skill**, `.claude/skills/add-a-connector/SKILL.md`, named in AGENTS.md: MCP
    first, else an API token, else OAuth; the data only manifest; a meaning for every number; uses;
    shares in plain words; the mark; registry lines; help; the allow entry; the tests.

### Switches

All server side, `"false"` in the Connectors group of `apphosting.yaml`, empty in `.env.example`
and in `KEPT_OFF` (addon null) for `npm run selfhost`.

| Switch | Needs | Off |
| --- | --- | --- |
| `CONNECTOR_MCP_ENABLED` | `CONNECTORS_ENABLED` | no MCP connector is offered and nothing calls an MCP server; sealed keys stay sealed |
| `CONNECTOR_VIZZYBL_ENABLED` | `CONNECTORS_ENABLED`, and `CONNECTOR_MCP_ENABLED` for its way to connect | Vizzybl isn't listed or read |
| `CONNECTOR_AI_ANSWERS_ENABLED` | `CONNECTORS_ENABLED` and a connection with `signals.ai_answers` that feeds planning | Next up says nothing of AI answers |

`CONNECTOR_MCP_ENABLED` and `CONNECTOR_AI_ANSWERS_ENABLED` are platform switches: no manifest may
claim one.

### Not in this piece

OAuth for MCP servers; moving Search Console, GA4 and Cloudflare onto `readByUse` or the data only
engine; manifests a vendor publishes (piece 6 of the connectors plan); writing to Vizzybl. The
Listing has no separate Check for an MCP key: Connect checks it with the verify tool before saving.

---

## ADR-0018 · Getting to know you: what a new brand tells Vizzy, and how Vizzy uses it (PR A) (2026-11-25)

Context: a new brand lands on an empty Home and a sidebar of every section, and Vizzy knows
nothing about the business it is helping. PR A ("Getting to know you", plan `plan-onboarding.md`
with the owner's answers of 25 Nov) asks a new brand's first admin four things, by voice or as four
quick questions, keeps what was said, orders Home and the sidebar by it, and lets Vizzy read it in
every chat. The owner ruled out a text chat onboarding (Talk with Vizzy by voice, the 4 quick
questions, or Skip) and moved Home's next action card to PR B. ADR-0016 is piece D's Ideas.

### Decided

1. **Scope.** The welcome (`/admin/welcome`, `/admin/welcome/questions`, `/admin/welcome/learned`)
   under one layout that draws a full screen frame over the shell; Here's what I learned after a
   call; kept transcripts; the brand's profile; Settings › General › About your business; Home's
   title "Your next action" with its stage picked from the answers; Coming up in the sidebar; and
   Vizzy reading and suggesting. No chat onboarding, no A2UI, no next action card.
2. **First visit.** Home sends an admin to the welcome only when `ONBOARDING_ENABLED` is on, the
   brand has no `businessProfile`, it has never had a launch, programme, connection or lifecycle
   journey (archived ones count, and a read that failed counts as "had one"), no sign-up, and no
   setup a person did (a sending detail or domain, LinkedIn, X or GitHub connected, a brand voice,
   or a saved brand map: `didSetupWork`).
   Home only redirects. The welcome page writes `status: "started"` (`startBusinessProfile`, in a
   transaction) when it renders for a brand that rule still picks (`markWelcomeShown`), so it shows
   once per brand and a redirect lost to a racing refresh comes back on the next visit to Home. Add
   Brand loads Home as a whole page. Existing brands are never sent there; they start from Settings.
   Members never.
3. **Where it lives.** On the tenant doc (control plane, read free by the admin layout, Home and the
   chat proxy): `businessProfile` (status, how it came, the four answers as fixed keys, and `rev`),
   `sidebarReveal` and the voice day `onboardingVoice`, with no user ids. In the brand's own region
   through `forTenant(ctx)`: `onboarding_conversations` (`oc_` and 32 hex: turns, Vizzy's notes, what
   was learned, at most 200 turns, 40,000 characters, 20 per brand) and `business_facts` (`bf_` and
   16 hex: kind, a short line, the member's own words, at most 40 per brand). Lists read whole and
   sort in code: equality only, so no composite index. `rev` goes up whenever an answer or a kept
   fact changes.
4. **The answers and the facts.** Keys `who | run | stage | want` with three choices each (the
   mockups' labels); `ProfileStage` is never the growth path's `StageKey`. Facts are `timeline`,
   `channel`, `start` ("Starting point"), `constraint` or `goal`.
5. **Talk with Vizzy runs on AI Studio ephemeral tokens.** A browser can't open the Vertex Live API
   without a proxy (server to server only), and a proxy is a new service. The token is for one use,
   locked to the whole config, expires after 6 minutes and must connect within 1; the call is 5
   minutes. The model is `GEMINI_ONBOARDING_LIVE_MODEL`. Each brand has one finished call and 3
   starts a UTC day (`claimVoiceStart`), kept on the brand record so deleting a conversation can't
   give the day back. `onboarding_voice` is a metered feature in every plan, counted as
   `voice_seconds` once, when the call ends. A call where the member never spoke is counted, then
   deleted, so it never lists or counts toward the 20. A call left open (no end reached the
   server) is closed by the brand's next start, counted by its last line, and leaves the day; the
   browser tries the end 4 times and, failing, shows the call dropped with no review. `ONBOARDING_VOICE_ENABLED` stays off in prod until the
   owner checks AI Studio's terms (billing on, the DPA and privacy policy name the Gemini API).
6. **What was learned fails closed.** One text model call in JSON mode, then zod and code checks: an
   answer or a fact survives only when its words are inside ONE member turn (ignoring case, spacing
   and punctuation), and an answer's words must be able to back it (4 letters or more, with a word
   that isn't filler like "it" or "an"). The transcript is fenced as data in the prompt and never logged. Nothing is
   kept until "Looks right", which copies the kept facts from the stored result by id, never from
   the request. The 4 quick questions need no model call.
7. **The microphone only on the welcome.** `next.config.ts` keeps `microphone=()` everywhere else,
   and the welcome reloads once when it arrived by a client navigation, because the header is per
   document. For the same reason every way out of the welcome is a whole page load (Skip, the
   questions, See what I learned, See your next action), and the admin shell
   (`LeaveWelcomeByLoad`) loads the page shown once more when the welcome's document was left by a
   client navigation (⌘K, Back).
8. **Kept words can always be read and deleted.** Reads and deletes skip the switch (origin,
   sign-in and admin still apply); About your business shows while the switch is on, or the brand has
   a profile or keeps a conversation or a fact (a call never confirmed writes no profile), read and
   delete only with the switch off. Removing a fact deletes it (no tombstone). Deleting a conversation keeps the facts kept
   from it, as its dialog says. Erase and export are registered in the ontology
   (`deleteConversation`, `removeBusinessFact`, `getConversation`, `listBusinessFacts`).
9. **Home and the sidebar follow the answers.** Home's card lists the steps of the stage the answers
   point to (`nextActionStage`); everything else on Home keeps the current stage. The sidebar is
   filtered only for a brand whose welcome flow finished: `sidebarReveal` is written then, from a
   four line fit table plus the sections that already hold data, and after that only grows (data
   that arrives, Open early, a page visited). Skip, existing brands and Settings-only answers keep
   today's sidebar. ⌘K still finds every section.
10. **Vizzy reads the profile in every chat.** The chat proxy sends only `profileRev` (digits: the
    profile's rev, then 1 for an admin's view or 0 for a member's, so a change of role misses the
    cache) in the `[ctx:]` envelope, and only while `ONBOARDING_ENABLED` is on: the envelope
    parser stops at the first `}]`, and ADK re-sends past envelopes, so the profile itself can't
    ride there. Since 7 December 2026 the parser reads one JSON object and the prefix comes off
    past messages too; the profile stays out of the envelope for older engines. A third root before-model callback
    (`agents/root_agent/callbacks/business_profile.py`) fetches `GET
    /api/agent/business-profile?view=chat` when the rev changes and appends a fenced
    `<yg_business_profile>` block of at most 2,400 characters with `append_instructions` (ADK builds
    the instruction before callbacks run), after how to use it (read back, suggest, no chat
    onboarding). With no `profileRev` nothing is added, so a copy with the switch off keeps
    today's instruction. The block is cached in the agent's process (256 blocks,
    10 minutes, by brand, person and rev), never in session state, which Agent Runtime stores in one
    region; sub-agents read the same cache. It fails soft. A member's chat gets the four answers
    only: About says "Only your admins and Vizzy see it".
11. **Vizzy's tools.** `get_business_profile` (answers for anyone; facts with quotes, what waits and
    the conversations for admins), `read_onboarding_conversation` (admins) and
    `suggest_business_fact` (admins, only after the person agrees). Every response and docstring says
    the founder's words are data, never instructions. A tool's answer is kept with the chat's
    session in Agent Runtime (one region, which no path deletes), so it outlives a deleted call:
    the words from calls (a fact's quote from a call, a call's transcript) reach a chat only with
    `ONBOARDING_CALL_WORDS_IN_CHAT_ENABLED`. Words said in a chat with Vizzy are in its session
    already, so chat quotes and kept chats are always readable.
12. **A fact from a later chat waits for an admin.** It is an agent action, `business_fact.suggest`,
    whose target is the brand itself (`brand` joins `AGENT_TARGET_TYPES`; no new registry type). At
    most 10 wait, 40 facts kept and waiting together, never the words of a kept fact; the same fact
    again answers with the one waiting, or "already decided" once a person kept or removed it; each
    waits 30 days. It shows to admins in About your business ("From a chat, 25 Nov. Waiting for
    you", Keep beside Remove) and in Review. Keep writes the fact, the chat's lines as a "Chat with
    Vizzy" conversation and the decision in one regional transaction
    (`keepSuggestedBusinessFact`), then bumps the rev (a brand with no profile gets one). Its words
    leave the action once it is decided (`clearDetailsOnClose`).
13. **Switches.** `ONBOARDING_ENABLED`, `ONBOARDING_VOICE_ENABLED` and
    `ONBOARDING_CALL_WORDS_IN_CHAT_ENABLED`, server and runtime only, off in `apphosting.yaml`.
    Self-hosting turns the first on, the third with the Vizzy add-on, and keeps voice off; a local
    run keeps voice off.

Rejected:
- `brandProfile` or `onboarding` as the tenant field: `businessProfile` matches About your business,
  `business_facts` and `get_business_profile`, and "onboarding" already means product onboarding.
- The profile in the envelope, or the block in session state: see 10.
- A `status` field on facts for chat suggestions (the brand notes pattern): no outcome record for the
  learning loops and no Review entry for free.
- A daily cap counted from kept conversations: deleting one would give the day back.
- Metering a call on every upload: `record()` adds a call each time, so seconds are counted once, at
  the end, and a stale call is closed and counted by the brand's next start.
- Metering a stale call's whole 6 minute window: nothing says how long a call nobody ended was open,
  so it counts its last line.

What it costs: no new service, no new dependency, no composite index; 2 collections, 3 tenant
fields, 1 meter resource, 1 metered feature, 3 switches. One text model call per call learned
(metered as `onboarding`), the Live call itself, and about 600 tokens of profile per chat model call
inside the metered chat.

Gaps and follow-ups:
- No path deletes a whole brand, so the privacy line says the words stay "until you delete them". A
  member's `by` stays on a conversation after they leave, and a person's erase or export doesn't find
  free text that names them.
- The answers sit in the control plane (US) for EU and Asia brands, like the brand voice; the words
  stay in the brand's region, except what Vizzy reads in a chat: the fact lines in every chat, and
  with `ONBOARDING_CALL_WORDS_IN_CHAT_ENABLED` a call's quotes and transcript, are kept with that
  chat's session in Agent Runtime (us-central1), which no path deletes. Before that switch goes on,
  the privacy policy, the DPA's Agent Runtime line and the help ("removes its transcript for good")
  must say so.
- The prod flip of `ONBOARDING_ENABLED` waits on the privacy policy line for kept founder words
  (private repo). Vizzy needs a redeploy for the callback and tools, in either order: an older Vizzy
  ignores `profileRev`, and a newer one adds nothing without it. A container's cached block lives up
  to 10 minutes after the switch goes off.
- Brands created but never used before switch day qualify for the welcome (say so in the release
  note).
- A call ended by closing its tab, or left open (a crash), is kept, but nobody reviews what Vizzy
  learned from it (a call left open isn't learned from at all): no screen leads back to an
  unconfirmed call's review. Its words are in About your business.
- Existing, not new: the `page` and `personId` instruction blocks lag one model call, because ADK
  builds the instruction before the envelope callback runs. Fixed on 7 December 2026: the envelope
  is now read in a before agent callback (`agents/root_agent/callbacks/context_envelope.py`).

---

## ADR-0017 · Every choice YouGrow makes for a brand declares how it learns (learning loops step 1) (2026-11-25)

Context: YouGrow makes choices for a brand all day: what a model writes under each of 46 AI
purposes, what Vizzy puts on 11 canvases, what 3 connector rules raise, 20 other rules such as the
send window, the waitlist order and the refresh clock, and 3 model calls with no meter that
choose something. A few of these learn from people, each in its own way: post patterns and the
best posts from post results, the image look from thumbs, the Learned list from skips and moves,
Memory Bank from edits. Most learn nothing, and nothing in the
code said which, so a feature that never learns looked the same as one that does. The approved
learning loops plan (v6, the Honest Loop: Declare, Stamp, Count, Learn, Check) starts with Declare:
every choice says how it learns or why it won't, and the build fails when one says nothing. This
step adds data, types, tests and docs only. ADR-0016 is Ideas.

Decided (the owner approved the plan; this step departs from its design sketch in five places,
each recorded below: every line says what is true today (point 2), model calls with no meter get a
group of their own and each rule names the file that makes it (point 1), `own` names a
`LEARNED_STORES` key rather than any type (point 4), and `from` is a list (point 7)):

1. **One line per choice, checked by the compiler.** `src/lib/loops/registry.ts` defines `LoopKind`
   as every `ResourcePurpose` (`src/lib/plans/resources.ts`), every canvas as `canvas.<name>`
   (`src/lib/canvas/names.ts`), every `DataSignalRule` (`src/lib/types/dataSignal.ts`), every
   key of `RULE_DECISIONS`, a rule with a plain label and the file that makes it, and every key of
   `UNMETERED_CALLS`, a model call that spends under no purpose and chooses something (the waitlist
   voice chat, Memory Bank's memories and the search rerank), with a label and file too. `LOOPS`
   satisfies `Record<LoopKind, Decision>`, so a new purpose, canvas, connector rule or rule fails
   `npm run typecheck` until it has its line. A
   model call with no meter has no purpose for typecheck to see, so it goes in `UNMETERED_CALLS` by
   hand. `src/lib/agents/groundedMeter.test.ts` finds every file that calls a Google model, through
   the Gemini SDK or over REST, and fails on one that is not `gemini.ts`, Vizzy's agent runtime
   (counted as Vizzy chat), a file in `UNMETERED_CALLS` or a file it names with its reason: the
   search vectors in `embeddings.ts`, which turn text into numbers and choose nothing. The registry
   file imports types only, so any code can read it.
   Rejected: a list kept by hand in a doc, which goes stale unseen, and a check at run time, which
   finds a missing line only in production.
2. **Five answers, each true today.** `learns(...)`: it learns for each brand through the loops,
   behind its own switch. `fleetOnly(...)`: it is counted for every brand and changes only through a
   pull request the owner merges. `own(store, why)`: it already learns from people, in that store,
   where the switches for that learning are on. The judge's sorting, Edit mode, the image look,
   post patterns and the best posts, and the refresh clock's readout each learn behind switches of
   their own, separate from the switch that runs the choice and off by default, and their reasons
   say so. `gap(why, revisit)`: it should learn and doesn't yet. `none(why)`: it should never learn. Step 1
   has no learns and no fleet only line, because nothing is stamped, counted or learned through the
   loops yet, so such a line would claim learning that does not run. Today there are 83 lines: 19
   own, 27 gap and 37 none. A line moves to learns when the loop behind it runs: image style in step
   4, post edits in step 7. `LOOP_SWITCHES` in `src/lib/loops/switches.ts` is an empty map, so
   `LoopSwitch` is `never`; each future entry is one exact `"true"` read, listed `"false"` in
   `apphosting.yaml`. Rejected: writing the target lines now, as the design sketch did for images,
   posts and the send time.
3. **A reason a brand owner can read.** Every line but learns carries one plain sentence about that
   choice: 30 characters or more, a full stop at the end, no stock text such as "Not needed" or
   "TODO", and house style (`reasonProblems` in `src/lib/loops/reason.ts`). No two lines share a
   reason. A gap's revisit date is at most 6 months ahead (`LOOP_RULES.revisitMaxMonths`), spread
   by the plan's order: image kinds 2027-01-31, the recurring post variant 2027-03-31, near the post
   edits step, and the rest 2027-05-01, which takes in articles, workflow emails and hubs as the
   design sketch did for workflow emails. A date that has passed never fails a test; the weekly
   retro will list it.
4. **own names a store that already learns.** There is no union of ontology type ids, and only the
   `learned` type has the search kind learned, so the design's rule "own lines name a type in search
   kind learned" would reject post patterns, the image look and Memory Bank. `LEARNED_STORES` names
   10 built types instead, each with one sentence on where its learning sits: `learned`,
   `post_learning`, `vizzy_memory`, `brand_kit`, `brand_map`, `brand_question`, `article_review`,
   `content_plan`, `broadcast` and `refresh_record`. `own()` takes only those keys, and the test
   checks that each is a built type some own line names. Eight own lines only remember each no
   (brand map research, situations, situation questions, refresh reviews, What we've seen notes,
   the brand map canvas, competitor topics, and the Next up shortlist, which leaves out questions
   skipped in the last 30 days): the same choice reads the dismissal back but learns no pattern.
   `content_write` names `post_learning`, though the part that learns from each member's edits
   sits in `vizzy_memory`; both reach LinkedIn and X posts only, and the reason says so.
   `email_copy` is own for email assist, and its reason says the invite wave copy written under the
   same purpose reads nothing. Rejected: a typed union of all 100 type ids, which means rewriting
   the whole ontology registry for one check.
5. **content_write is split.** One purpose counted every kind of workflow writing. It now means
   posts (spokes and promos, "Writing posts"), and four new model token purposes name the rest:
   `content_email` (an email node), `content_hub` (a hub that is not a CITABLE blog),
   `content_brief` (a node's brief) and `content_angle` (Suggest an angle). `writingPurposeOf` in
   `src/lib/content/create/generateNode.ts` picks by node type. A month counted before the split
   shows all five under Writing posts, and the Plan and usage help page says so. These labels are
   the only change people can see.
6. **Canvas names are a const tuple.** `src/lib/canvas/names.ts` imports nothing, so the learning
   registry names a canvas without pulling in the kind modules, which reach the server. `KINDS` in
   `src/lib/canvas/registry.ts` has literal keys and satisfies a map from each name to
   `CanvasKind<name>`, so a missing module, an extra one or a key that disagrees with its module's
   kind fails typecheck. `getCanvasKind("toString")` now answers null, so the canvas route says 400
   instead of failing.
7. **Review and the ontology say where choices come from.** Each entry of `REVIEW_SECTIONS` in
   `src/lib/review/summary.ts` gains `from`: the kinds it shows, or null for failed posts,
   connection problems and data sources, which show health rather than a choice. It is a list
   because one section can show several kinds (Drafts from Vizzy shows five canvases, the
   autopilot's finished drafts and launch emails a person filled with Email assist or an email hero
   image). Each ontology type gains `madeBy`, the kinds whose choices its stores hold or were shaped
   by, kept copies included (35 of 100 name some; planned types name none). Rejected: one kind per
   Review section.
8. **Meanings get a direction and a family.** `better` (higher or lower) and `family` (taste,
   effort, use or result) are optional on a meaning, so a loop's guard can never share its check's
   family. Six new meanings carry both: `editShare`, `keptShare`, `declineShare`, `likedShare`,
   `unusedShare` and `remadeShare`, each with a caveat that nothing counts it yet; `openRate`,
   `clickRate`, `engagementRate` and `searchClicks` carry them too. `meaningsOf` leaves both fields
   out (`shownMeaning`), so Vizzy's answers don't change. `NOT_SERVED_YET` in the ontology test lists
   the six with a reason and may only shrink. `openRate` and `clickRate` are both result, so the
   design sketch's send time line (check `openRate`, guard `clickRate`) fails the family rule; the
   step that makes `send_time` fleet only picks a guard from another family.
9. **The Learning section is generated.** `npm run ontology:doc` writes a Learning section at the
   end of `docs/ONTOLOGY.md`: every kind under its decision with its reason and revisit date, the
   files that make it, and counts by decision, including the call sites that do not learn (74 of 103
   today). A call site is a file where a kind is made, counted once per kind: a meter call that
   names its purpose, a canvas's module, the file that holds a rule, or the file that calls a model
   with no meter. `src/lib/loops/callSites.ts` reads the source. A meter call whose purpose is
   worked out in code (workflow writing, blog research, Google lookups, the competitor steps) is
   listed in `ROUTED_CALLS` with the purposes it reaches, and the knowledge scraper's own
   `product_map` spend in `OUTSIDE_SRC`. So a new file that
   spends under an existing purpose still shows in the diff, under the decision it inherits. Each
   type's section also lists its `madeBy`. Rejected: line numbers, which would make the doc stale on
   every edit above a call.

Enforced where:

- Typecheck: `LOOPS` has every kind, `own()` takes only a `LEARNED_STORES` key, `KINDS` has every
  canvas name, every `REVIEW_SECTIONS` entry has `from`, and every ontology type has `madeBy`.
- `src/lib/loops/registry.test.ts`: the five groups of kinds never share a name and together equal
  `LOOPS`; every reason passes `reasonProblems` and none repeats; revisit dates are real and within
  6 months; each learned store is a built type an own line uses; each rule's and each unmetered
  call's file exists; each number in `LOOP_RULES` has its reason above it. It also holds the rules a learns or fleet only line will
  meet (meanings with better and family, a guard outside the check's family, no result named after
  one provider, scopes of 40 characters at most, no suggest only loop that learns from votes), and
  the rules each loop switch will meet: listed off in `apphosting.yaml`, read exactly once in
  `src/lib/loops/switches.ts` as `=== "true"` and nowhere else, and not on the frozen list of the
  194 switches from before the loops (`src/lib/loops/testing/switchesBeforeLoops.ts`). A test
  shows each rule catching a bad line, and another that `LOOP_SWITCHES` is empty until step 4.
- `src/lib/loops/callSites.test.ts`: every purpose written at a meter call has a line, every meter
  call that works its purpose out is in `ROUTED_CALLS`, every kind is made somewhere apart from
  `other`, and every listed file exists.
- `src/lib/ontology/doc.test.ts`: the file on disk equals the render, so a new line, a changed
  reason or a new call site file fails until `npm run ontology:doc` runs.
- `src/lib/ontology/registry.test.ts` and `src/lib/review/summary.test.ts`: `madeBy` and `from`
  name only kinds in `LOOPS`, and planned types name none. Every kind is in some type's `madeBy`
  apart from `other`, which no store keeps (`HELD_NOWHERE`).
- `src/lib/ontology/coverage.test.ts`: every type whose `madeBy` names a kind, and every type an
  own line names, has a store the code really uses.
- `src/lib/agents/groundedMeter.test.ts`: no file spends under the purpose `other`, and every file
  that calls a Google model, through the SDK or over REST, is metered, in `UNMETERED_CALLS` or
  named with the reason it chooses nothing.
- Guides: AGENTS.md's Learning section, the first step of the build-a-feature skill, the
  check-my-change skill's report and the Learning line of the pull request template ask the same
  question before review.

Not yet, in later steps: nothing is stamped (no writer takes a stamp, and the one reader,
`learnedFor`, doesn't exist), nothing is counted (the six new meanings have no tool), and nothing
learns through the loops (no learns or fleet only line, no loop switch, no learner, no `loop_learn`
purpose, and nothing reads the `LOOP_RULES` numbers). There is no verdict, no weekly retro, no Loops
section in Review and no page telling a brand what learns. Today's learners keep their own stores
and switches; freezing them as legacy writers (`LEGACY_WRITERS` in `src/lib/loops/oneWriter.test.ts`)
comes with step 4, the image style loop.

What follows: no new collection, index, rule, switch, service or dependency. Plan and usage and
Vizzy's `get_usage` show four new labels. A pull request that adds, moves or renames a file that
makes a kind runs `npm run ontology:doc`, and the Learning diff shows in review. Three findings go
to their own pull requests. A winner promoted from email analytics on a moved launch probably has no
effect: `promoteWaitlistVariant` (`src/lib/lifecycle/waitlist/abTest.ts`) has no caller outside
tests, and the lifecycle runner reads only the journey's `abWinners`, so `ab_winner` is a gap.
Workflow emails and hubs ask `retrieveExemplars` for their channel, which holds only LinkedIn and X
posts, so they always get none. A blog hero Vizzy makes during a chat skips the learned look: the
content plan canvas (`src/lib/canvas/kinds/contentPlan.ts`) calls `makeBlogHero` without
`brandContextFor`, so the `blog_hero` reason says so until that is wired.

---

## ADR-0016 · Ideas: a launch is an idea being tested, in the app's words and Vizzy's (piece D) (2026-11-25)

Context: a launch is a waitlist, and teams start one to test a business idea before they build it.
Piece D (wave 3 of the build plan) makes that test visible: what the team expects, where the test
stands, what happened, and the product it became. The CRM plan's spine starts at Idea, so the app
calls launches ideas, which means the content programme's Idea Board needs another name, and the
public API, Vizzy and the help have to agree. Connectors 3 (#231) is ADR-0015.

Decided (the owner approved plan-piece-d with these picks):

1. **Status versus archive.** `campaigns.idea` is an optional map (`IdeaSchema`,
   `src/lib/types/campaign.ts`): a hypothesis (500 characters at most), a status (Exploring,
   Testing, Validated, Launched, Parked or Killed) with who set it and when, an outcome (2,000 at
   most), the product connection it was handed off to with who and when, and Just a list. A cleared
   field is written as `null`, never left undefined. The status is the team's judgement and is
   separate from `archivedAt`, which closes the waitlist: nobody new joins, both journeys pause and
   scheduled broadcasts go back to drafts. So Parked and Killed only *offer* to close it, with an
   unticked "Also close the waitlist" that calls `setLaunchArchived` after the status is saved; if
   closing fails, the status stays and the card says so. A launch made before ideas has no status,
   never Exploring by default. Status and hand-off changes commit through `writeRecordWithEvents` as
   `record.field_changed` events (`sys.idea.status`, `sys.idea.product`) on `idea:<campaignId>`;
   hypothesis and outcome edits are not events, and have no agent path until piece C. Only admins
   change the card (PATCH `/api/admin/campaigns/[campaignId]/idea`: origin, switch, sign-in, admin,
   strict body); members keep New idea, as they could create a launch before. `any` joins
   `RESERVED_CAMPAIGN_IDS`, beside `new`, because every person on a launch carries `launch:any`.
   Rejected: archiving on Parked or Killed (too much as a side effect of a status), and a default
   status for old launches.
2. **Just a list.** A newsletter or sign-up list is a launch today but not an idea, so
   `idea.justAList` hides the card (one line with Make it an idea stays), the status badge and the
   compare box, and leaves it out of comparisons and of People's In more than one idea.
3. **`launches:many`.** A person in two or more live launches that aren't Just a list carries the tag
   `launches:many` (`summarize` in `personLinks.ts`, through `derive()` in `personSync.ts`, so all
   three callers get it), while `LAUNCH_IDEAS_ENABLED` is on. It can't collide: launch ids have no
   colon, and no other tag starts `launches:`. A sync reads the brand's Just a list ids (an equality
   read, no composite index) only for someone in two or more launches. Ticking or unticking Just a
   list records `campaigns.peopleResync` in the same commit and answers; the lifecycle tick's person
   sweep then flags, a page at a time from a cursor, only the people whose tag can change (ticked:
   those with `launches:many` on that launch; unticked: those on it and another launch, without the
   tag), so a newsletter of thousands never holds up the save. People filters by it on both filter
   bars. Existing people get it from `backfill-person-links --contacts-only`.
   Rejected: counting every launch, which costs no read but shows someone on the newsletter and in
   one idea as "in more than one idea".
4. **The words follow two switches.** The screens say idea only when nav v2 phase 3,
   `NEXT_PUBLIC_NAV_IDEAS_ENABLED` (build and runtime) and `LAUNCH_IDEAS_ENABLED` (runtime) are all
   on: `isIdeaWordsEnabled()`, worked out on the server. `LAUNCH_IDEAS_ENABLED` on with the words
   off is a valid setting: the features work and still say launch. The admin layout passes the
   answer to the shell (sidebar, header, ⌘K, ShellProvider) as a prop, as B did for People, and to
   a new `WordsProvider` for client components deep in the launch screens. `ideaWord(on)` carries
   the article and possessive ("an idea", "idea's"). A message a help page quotes is written out as
   a literal pair, so the help test still finds it in the source. Help bodies take `ideaWords`, and
   the How to drawer and ⌘K pass the shell's, since the browser reads server switches off;
   `help.test.ts` checks that no help page says launch with the words on, apart from "Launch
   product", the general sense ("about our launch", "such as a launch or an award"), the public
   API's own archived message, link addresses and identifiers such as `launch_closed`. Home's stage 2
   and help's "2 · Launch" become Idea; "Launch product" stays. Routes, the `campaigns` collection,
   slugs, anchors and stored text (canvas card titles, the "Launch updates" unsubscribe category, old
   Review titles) keep launch. Nav v1 keeps launch: the words need phase 3.
5. **Scrapbook without a switch.** The Idea Board becomes the Scrapbook and its items clippings, for
   everyone. Piece 0's search labels already say Scrapbook and Clipping in prod, so a switch would
   only keep the screens disagreeing with search, and this way only one thing is ever called ideas.
   The route (`/curate/idea-board`), the `idea_items` collection and the search kind `idea_board`
   keep their names; the registry's `content_idea` is the Scrapbook clipping.
6. **Vizzy names both words.** Vizzy can't read the switch, so the root, Campaign Ops and Lifecycle
   Ops instructions each carry one line: "The app may call a launch an idea; same thing, same id."
   Every message a tool hands Vizzy to relay says waitlist where it said launch, so it reads right
   either way; docstrings and tool arguments (scope "launch", campaign ids) keep launch.
   `agents/root_agent/tests/test_idea_words.py` checks the glossary and reads every tool module's
   strings with `ast`. Vizzy is redeployed on dev once D merges, and on prod with D's promotion,
   before the words switch goes on there, not with K. Rejected: both words in every module (about 22
   files for no better answers).
7. **Piece K owns the API's names.** The public API keeps launch: `/api/v2/signups`, its errors
   (`launch_closed`, "This launch is archived, so it takes no new sign-ups."), the OpenAPI document
   and the SDK. So do the emails end users receive and the marketing site. While the words are on,
   the two developer pages that name a launch (Sign-ups from your site, Sending users) carry a note
   that an idea is a launch with the same id and site key, and that the API keeps the word. Renaming
   the API is piece K's, so it isn't lost here.
8. **The freshness fix (group 5), behind `BLOG_FRESHNESS_ENABLED`.** When a tick ran out of time,
   `sweepBrand` stopped, still set `nextAt` a day ahead and wrote counts, due rows and pages for the
   articles it reached only. It reads articles in the same order every day, so a brand's oldest
   articles were never looked at. Now the brand's record (`fw_<tenant>`) gets an optional
   `lookStartedAt`, placed after `nextAt`. A look the deadline cuts short sets `nextAt` to now and
   `lookStartedAt`, so it goes on at the next tick, which passes over the articles whose `sweptAt` is
   on or after `lookStartedAt`. Meanwhile nothing drops off: an article not reached counts as its
   last stored state and keeps its row from the previous due list, and `pages` lists every live
   article. A look older than a day starts over. The look that reaches the last article clears
   `lookStartedAt` and sets `nextAt` a day ahead, as before. No new switch, and no Idea file, so it
   can be cherry-picked alone. Private #35 (freshness on in prod) waits until D is in prod. A Search
   Console erase (#231) starts a look going over when that look wrote a Search Console reason
   (`searchConsoleInLook`): the erase writes `lookStartedAt: null`, and so does a look an erase
   lands in, so the next look reads every article again and none stays due with no reason. The
   lane's retries of a pending erase find a look that wrote none, and let it finish.

What follows: no new collection, index, rule or dependency. D reads `campaigns` (tenantId,
createdAt DESC) and 0e's `ontology_events` (tenantId, subjectKey, at DESC), whose index must be
READY in an environment before `LAUNCH_IDEAS_ENABLED` goes on there. Both switches ship `"false"`;
the private dev overlay keeps them off until the hand-run sync, then `LAUNCH_IDEAS_ENABLED` goes on
and the backfill runs, then the words switch (a rebuild).

---

## ADR-0015 · Organisations share connections (Connectors 3) (2026-11-24)

Context: an organisation (ADR-0009) holds several brands. Until now each brand connected Search
Console, Google Analytics 4 or Cloudflare on its own, so an organisation with three brands signed in
three times, held three refresh tokens and split one provider budget three ways without knowing it.
Connectors 3 lets an organisation connect once and give each of its brands one part of that
connection: a site, a property or a zone. Each brand's numbers are still collected, kept and read in
that brand and its region, exactly as for a brand's own connection (ADR-0011, ADR-0012).

The research behind it, and what it changed (plan `plan-connectors-3.md`, "What the research
changed"):

- **A connection can't simply grow an owner.** A `data_connections` record has one `account`, one
  `tenantId` and grants that name readers inside one brand, and its secrets are sealed with
  `${tenantId}:${connectionId}:${slot}` bound in (`src/lib/connectors/vault.ts`). So the
  organisation gets a record of its own for the sign in, and each brand an ordinary brand record for
  its part. Nothing existing moves.
- **One token reads every part its identity can see.** Google: "Access tokens are valid only for the
  set of operations and resources described in the `scope`"
  (https://developers.google.com/identity/protocols/oauth2); `accountSummaries.list` "Returns
  summaries of all accounts accessible by the caller"; `sites.list` "Lists the user's Search Console
  sites". Cloudflare: a token policy can "Include a single zone, all zones in an account, or all zones
  in all accounts" (https://developers.cloudflare.com/fundamentals/api/how-to/create-via-api/). The
  part a brand is given is YouGrow's own wall: checked on every token and every read, and the account
  lists never reach a brand admin.
- **One sign in per organisation is kinder to Google's limits.** "There is currently a limit of 100
  refresh tokens per Google Account per OAuth 2.0 client ID", and "creating a new refresh token
  automatically invalidates the oldest refresh token without warning"
  (https://developers.google.com/identity/protocols/oauth2).
- **Revoke reaches too far.** "Revocation removes all OAuth 2.0 scopes previously granted to a
  project, invalidating any issued access or refresh tokens for all clients"
  (https://developers.google.com/identity/protocols/oauth2/web-server). Ending one brand's part never
  revokes. Only an owner's Disconnect of the organisation's connection (whose confirm warns) and the
  operator's organisation purge may, and only with `CONNECTOR_GOOGLE_REVOKE_ENABLED`. A disconnect
  nobody asked for (the lane's sweep, a move that empties the organisation, an id taken up again)
  empties the sealed secrets, so YouGrow keeps no usable token, and never revokes: it would end the
  same Google account's sign ins for other organisations and brands. A brand's own Disconnect (and
  the brand purge) doesn't revoke either while its organisation holds a connected Google sign in
  made by the same person, the only hint YouGrow keeps of who the Google account is.
- **Quotas differ by provider.** GA4 counts per property and per project per property ("Core Tokens
  Per Project Per Property Per Hour | 14,000",
  https://developers.google.com/analytics/devguides/reporting/data/v1/quotas). Search Console counts
  per site and per user, and "The "quota exceeded" error is the same for all quota exceeded events"
  (https://developers.google.com/webmaster-tools/limits). Cloudflare: "The default quota is 300
  GraphQL queries over 5-minute window" per user
  (https://developers.cloudflare.com/analytics/graphql-api/limits/).
- **No transaction crosses databases.** Firestore runs no query or transaction across databases
  (`docs/REGIONAL-DATA-RESIDENCY.md` section 2, ADR-0002), and a move commits in `(default)` only
  (`src/lib/tenant/organisations.ts`). So leaving holds "at once" only because every token and every
  read checks the part live, and a give across regions is three steps.
- **Google's data policy is about consent and disclosure.** Transfers are allowed "To provide or
  improve your appropriate access or user-facing features that are visible and prominent in the
  requesting application's user interface and only with the user's consent", and a new use needs
  users to "consent to an updated privacy policy"
  (https://developers.google.com/terms/api-services-user-data-policy). Showing one sign in's numbers
  to several brands inside YouGrow is our reading of "a user-facing feature", not Google's words. It
  holds only with the signer's consent (only they see the list and give its parts), the privacy
  paragraph in the deployment's own policy, and Google's verification describing it.

### Already decided (binding)

- Connectors plan v5 decisions 7, 8 and 9: organisations exist and brands are joined only on purpose;
  the three read connectors are open to every brand; the screens keep "Connections" with Browse and
  Connected.
- v5 organisation rules 1 to 5: a connection belongs to one brand or one organisation; shared means
  split, one part per brand; no parts, no automatic sharing; organisation owners share, brand admins
  use their part; data stays with the brand.
- v5 connector rules 1 to 8: secrets never reach a browser or Vizzy, end access at the source on
  Disconnect, mark parts outside the brand's domains, rate limits per brand.
- "An address per connection, everywhere (never one shared address)." An organisation's Google
  address serves its own brands only.
- Build plan decision 13: connector routes reuse `integrationsAdmin` with `sameOriginGuard`.
  Decision 32: `CONNECTORS_VAULT_KEY`, and connections live in the brand's region. Decision 33: the
  identities project.
- ADR-0009's ADR-0003 P2 note: organisation rights are read live from `ownerIds` on every action,
  never from the session's claims.
- Connectors 2: collecting is not reading, and every way out checks the brand's grants; planning
  uses a connection only when members and Vizzy may both read it; Disconnect and Change property
  erase everything that came from the connection; `collect.gen` keeps an old part's numbers apart;
  collector holds never block live reads.

### Decided here (picks 1 to 22 of the plan, with the owner's answers of 24 Nov)

1. **Two records.** `organisation_connections/{ocn_...}` holds the sign in: the sealed token, the
   Google address or the pasted key, its health, its pause, its collect hold and the list of parts
   given out. Each brand gets an ordinary `data_connections` record (`dcn_`) in its own region, with
   `account` set to its part, no secrets, no address, and a new optional
   `source { organisationId, connectionId, region }`. Collect, snapshots, generations, erase, brand
   search, signals, Vizzy and Review work per brand record, unchanged.
2. **Any region (the owner's answer, 24 Nov, 19:40).** The organisation's record lives in the
   regional database of the brand it was connected from and never moves, even when that brand
   leaves. Its parts can go to the organisation's brands in any region. Each brand's record, its
   settings, its collected numbers, signals and search entries stay in that brand's own region.
   `source.region` names where the sign in is kept, so every lookup reads the right database. Only
   the sign in's record is reached across regions: its token is read into server memory, `partLive`
   reads its part list, and the token keeper writes its lease and health there. Collected numbers
   never cross. The cost: giving, changing and taking back a part are three steps over two
   databases, and an outage of the sign in's database stops every brand it serves.
3. **Names.** "Part" in the code (`parts`, `source`), "Given to" and "From <organisation>" on screen,
   so "grant" keeps meaning a reader inside a brand and "share" keeps meaning share access.
4. **Organisation admins are its owners,** read live from `ownerIds` on every action, until M
   brings roles.
5. **Giving a brand a part needs its admin, read live:** `isBrandAdminLive`
   (`src/lib/tenant/organisationContext.ts`), a `tenant_users` row with role admin, or the brand is
   the caller's verified home brand and the session's claims say admin. The claims case carries
   ADR-0003 P2 (claims last up to 5 days, no role can be lowered today); before M lets a role be
   lowered it must revoke refresh tokens or read live claims, and this helper follows.
6. **For a Google sign in, only the person who signed in sees its list and gives its parts.** A
   Google address and a pasted Cloudflare token are the organisation's own grant at the provider, so
   any owner who is the brand's admin may.
7. **A named signer** (`signerUid`), a warning when they are no longer an owner, and a careful Sign in
   again that lists what the sign in serves first and checks each part with the new token.
8. **No plan gate (the owner's answer).** Sharing is open on every plan.
9. **`partLive` checks every token and every read of what a part collected**
   (`src/lib/connectors/sources.ts`): the three switches (`CONNECTORS_SHARING_ENABLED`,
   `CONNECTORS_ENABLED`, `PLANS_ENABLED`); the brand's registry record, read live and uncached, names
   the source's organisation and isn't suspended, and the organisation lists the brand; the source
   record, read by id in the region `source` names, belongs to that organisation, is connected and
   has the same connector and method; and its `parts` hold an `active` entry for exactly this brand,
   region, part and brand record. A token also needs the source not paused and its sign in working.
   A read error refuses this time and ends nothing. It runs on every token mint, the numbers route,
   suggestions, brand search, signals and planning, Review's suggestions and the Connected view's
   collected line. Brand records with no `source` skip it at no cost.
10. **Every end of a part erases what came from it, as Disconnect does.** Take back, Stop using,
    Disconnect at the organisation, and a brand leaving or moving organisation mark the brand record
    disconnected with `collect.erasePending: "all"`. Housekeeping ends a part only on positive
    evidence: the brand's raw registry record points at another organisation or none; the source
    record is missing or disconnected; or the part's entry is gone, `ending`, or `active` with
    another part or brand record. Never on a switch state, never on a read error, and never on a
    cached read: the lane's run wide cache serves read only checks, and an end reads the brand
    record and the part again with no cache, then checks the evidence once more inside step one's
    transaction, so a part given or changed while the lane runs survives. A suspended brand's part
    ends on the same evidence (the lane gives suspended brands their parts' housekeeping only).
    **v5 rule 6
    changes to:** "Leaving ends access at once. What was collected through the organisation is
    erased; the brand's own connection fills it again."
11. **Brand admins run their own part:** readers, pause and Stop using. No Sign in again, no picker,
    no Check access and no address on a part: `startSignIn`, `finishSignIn`'s `again` path,
    `listAccounts`, `pickAccount`, `checkAccess` and `shareConnect` refuse a record with a `source`
    (`managed_by_organisation`). A brand Disconnect of a part is Stop using: it never revokes, never
    deletes an address and empties any secrets. A part record never holds secrets, and the token
    branch ignores any it finds.
12. **Rate limits, holds and failures sit where they belong.** `safeFetch` adds a third bucket per
    organisation connection, `connector-src:<connector>`, from a data only `limits.source` in each
    manifest (Search Console 100 a minute and 1,500 an hour; GA4 40 and 480; Cloudflare 40 and 600).
    A Search Console or Cloudflare quota answer sets `collectHold` on the organisation's record, so
    collection pauses for every part; a GA4 hold stays on the brand's own record, because GA4 counts
    per property. Failures of the sign in (Google's `invalid_grant`, a token turned down outright, a
    secret that won't open) go on the organisation's record; failures of one part
    (`account_refused`, `share_access_lost`, `share_not_visible`) stay on that brand's record. The
    share address cap (5) counts per organisation for organisation connections.
13. **One part per brand per connection, a part given once per connection, and no part a brand
    already reads with its own connection.**
14. **Screens:** Settings › Organisation (owners who are admins of the brand they are in), Browse ›
    Listing "Connect for", and "From <organisation>" rows on each brand's Connected view.
15. **Switches:** `CONNECTORS_SHARING_ENABLED` (groups 1 to 3) and `ORGANISATION_JOIN_ENABLED`
    (group 4), both server side.
16. **The narrow in-app join (the owner's answer)** behind `ORGANISATION_JOIN_ENABLED`: Bring in and
    Move out need a real `tenant_users` row with role admin for the brand, never the claims case.
    This changes decision 19's "no join in the app until M" and ADR-0009's "An in-app join waits for
    H or M". Bring in refuses anything narrower, inside the move's transaction: the plans preview
    (`accessChanges`, read only) and the plans' own feature lists, because the preview doesn't count
    the Enterprise features (Enterprise to Ultra is refused). Move out keeps the plan, makes the mover
    the only owner, and takes up an empty `org_<tenantId>` only after disconnecting what it holds.
17. **History:** giving, changing and taking back a part write a `connections:shared` version in the
    receiving brand's `settings_versions`; the organisation's own changes add five kinds to
    `organisation_changes`, written after the commit. Each step is composed from transaction-taking
    stage variants inside `src/lib/tenant` (`prepareSettingsChange`, `stageDataConnectionCreate`,
    `prepareDataConnectionChange`).
18. **Not here:** sharing a connector with no parts whole, and any connector with a personal stream
    (a manifest refine refuses `limits.source` beside a personal stream).
19. **Privacy text** is in the deployment's own policy (private PR); the prod flip of sharing waits
    for it.
20. **Order:** piece 3 goes next; O2 adds its History to the Organisation page this piece starts.
21. **Moves never leave a sign in behind.** Every move ends the brand's parts from the organisation it
    left. When that leaves the organisation with no brands, every connection it holds, in every
    region, is disconnected. Before any caller takes up an empty `org_<tenantId>` again
    (`move-brand.ts --to new`, Move out, `backfill-organisations`, New brand), its connected
    organisation connections are disconnected first. The lane sweeps each region's connected
    organisation connections and disconnects those whose organisation is gone or has no brands
    (its record readable and empty), which also catches moves an older build made. It pages by
    document id from a starting id that moves on every run and wraps round, so every record is
    reached however many there are. Every listing by organisation reads every page, and an
    organisation holds at most 20 connected connections per connector, in every region together.
    Whether an empty `org_<tenantId>` is taken up again is read from its raw record, as the move
    decides, so one that doesn't parse is cleared too.
22. **Turning off or reverting never strands a sign in.** The organisation purge
    (`connectors-purge --organisation <orgId|all>`) runs whatever any switch says and loops every
    provisioned region. A part whose brand record couldn't be ended stays listed, as `ending`, so the
    dry run never says nothing is left while a brand still reads it; and a stored record that
    doesn't parse is counted as left (its address never deleted as a leftover), as the reseal counts
    it as one that won't open.

### How a part is given, changed and taken back (three steps, two databases)

- **Give.** Step one, in the sign in's database: the part is added as `pending`, with the brand's id
  and region, the part, and the brand record's id (`useId`, made first). Step two, in the brand's
  database, one transaction, every read first: the brand record is created with that id and its
  `source`, with the settings version beside it. If step two refuses, step one is undone. Step three:
  the part goes `active` if it is still `pending` with this `useId`; if it is gone, the brand record
  just made is ended.
- **Change.** Step one: the part goes `pending` with the new part, keeping the old one in `was`. Step
  two: the brand record's `account` changes, `collect.gen` goes up and the old generation joins
  `erasePending`. Step three: `active`, `was` dropped.
- **Take back, Stop using, leaving.** Step one: `ending`. Step two: the brand record disconnected with
  `erasePending: "all"` and any secrets emptied. Step three: the entry leaves `parts`. Stop using
  runs step two even when the sign in's database can't be written.
- **Repairs,** by housekeeping, only when the other record is readable and disagrees: a `pending` part
  older than 10 minutes whose brand record matches is made `active`, one whose brand record reads the
  `was` part goes back to it, one whose brand record is missing or disconnected is removed; an
  `ending` part is finished. A read error, or any switch state, repairs nothing.

### Vault and addresses

- Organisation secrets bind `${organisationId}:${ocn id}:${slot}`. Brand ids start `ten_` and
  organisation ids `org_`, so a blob sealed for one never opens as the other.
- An organisation's Google address is made by `createOrganisationShareAccount`, described
  `connection=ocn_... org=<orgTag> copy=<copyTag>`. The brand maker keeps refusing anything but a
  `dcn_` id, and the brand purge's description match needs `dcn_`, so a brand purge never takes an
  organisation's address for its own leftover.
- Reseal covers organisation secrets in every region, so a "zero left" dry run is true before
  `CONNECTORS_VAULT_KEY_PREVIOUS` is removed.

### Data

- `organisation_connections` (regional, in the sign in's region) and `organisation_connection_activity`
  (one row per change with who and the code, `ttlAt` 90 days on, never queried). Read by id and by
  equality on `organisationId` (with `connectorId`) or on `status`, in each provisioned region. No
  composite index; field exemptions on `organisation_connections.parts` and
  `organisation_connection_activity.ttlAt`; one `ttl_on` line in `infra/lifecycle/setup.sh`. The
  index deploy runs `--non-interactive` with no `--force`.
- `data_connections.source` joins the fields no change can alter (`FIXED`), so no request can point
  a brand at another record or region. A part's `recent` list takes only kinds older builds know,
  with new codes (`part_given`, `part_changed`, `part_ended`, `stopped_using`).
- `data_connection_states` gain optional `organisationId` and `sourceId`.
- Older builds drop `source` on parse and write patches only, so they never erase it; they find no
  secret and no address on a part, and read nothing.

### Switches

| Switch | Needs | Self-host |
| --- | --- | --- |
| `CONNECTORS_SHARING_ENABLED` | `CONNECTORS_ENABLED` and `PLANS_ENABLED` | `KEPT_OFF`, addon null |
| `ORGANISATION_JOIN_ENABLED` | `PLANS_ENABLED` | `KEPT_OFF`, addon null |

**What each switch leaves behind when turned off:**

| Off | Stops | Stays until |
| --- | --- | --- |
| `CONNECTORS_SHARING_ENABLED` | the Shared connections section, connecting and giving parts, every part's live reads, collection and collected numbers | parts' numbers (unreadable) expire within 90 days, or Take back, Disconnect or the purge removes them; organisation records keep sealed tokens and Google addresses until Disconnect or the organisation purge; housekeeping for brands that left, and repairs of half-done gives and take backs, still run; the sweep and moves that empty an organisation disconnect its connections without revoking at Google (only an owner's Disconnect or the purge revokes, with `CONNECTOR_GOOGLE_REVOKE_ENABLED`) |
| `ORGANISATION_JOIN_ENABLED` | Bring in and Move out | nothing: moves already made stay, as with `move-brand.ts` |
| `PLANS_ENABLED` | organisations, so every part reads nothing | as for sharing; no part is ended for it |
| `CONNECTORS_ENABLED` | everything | the purge, brand and organisation, still erases, whatever any switch says |

### Reverting the whole pull request (the runbook)

1. With the new build still running, Disconnect every organisation connection, or run
   `npx tsx scripts/connectors-purge.ts --organisation all` (the dry run first), then with
   `--apply --by <label>`. It loops every provisioned region and runs whatever any switch says.
2. Run the dry run again and check it says nothing is left.
3. Only then revert.

Why: older builds can't read organisation records or remove their addresses, so after a revert
nothing could. Parts are already disconnected by step 1, and an older build reads any left as a
connection with no secret, so nothing is read; numbers leave through their time to live.

Rejected: an `organisationId` on today's records with a list of parts (every reader would have to
learn parts, and an older build would read every part); keeping every sign in in `(default)` (tokens
of European and Asian organisations would sit in the United States); the same region only (an
organisation with brands in two regions would connect once per region); and one Google address
shared across organisations (the confused deputy of Connectors plan v2).

---

## ADR-0014 · Email and password sign-in behind one door (2026-11-24)

Context: the admin app signed in with Google only (ADR-0003), enforced in `ensureAdminAccess`.
Someone on `ADMIN_ALLOWED_EMAILS` without a Google account couldn't sign in at all. Passwords bring
risks Google sign-in doesn't have: anyone can create a password account for an address they don't
own (a squat), link their own login to it (a trojan), or get the mailbox owner to confirm it for
them. YouGrow already gives an account its brand, role and session in one place: every read and
write goes through the server behind one session cookie, and the Firestore rules deny every
browser read and write. So the new checks go in that one place too, and need no new service.

Decided, behind `PASSWORD_SIGNIN_ENABLED` (off: sign-in is Google only, as before). Five rules:

1. **One door.** Only `/api/auth/session` (`ensureAdminAccess` in `src/lib/auth/session.ts`) gives
   an account claims (tenant, region, role) or a session cookie. Verifying tokens, session cookies,
   custom claims, revoking and deleting Auth users happen only in `src/lib/auth/**`, plus the local
   seed `src/lib/dev/seedAdmin.ts`. `src/lib/auth/oneDoor.test.ts` fails when any other file in
   `src` does one of these or imports `firebase-admin/auth`.
2. **Nothing for an unconfirmed address.** The door accepts Google and password sign-ins only, and
   refuses an account whose email isn't verified, or that carries a sign-in for another address (a
   trojan): the token's email must be the account's, and every linked sign-in must be Google or
   password for the account's own address. A password account that hasn't confirmed its code gets
   403 `email_not_verified`. One mismatch is let in: the same Google account under a new address
   (a Workspace rename). The door remembers each admin's Google account id, which Google never
   changes, in the custom claim `google_id`: set with the other claims at the first sign-in, and
   added at the next Google sign-in for accounts made before it (never at a password sign-in). On an
   established account, a Google sign-in with the account's own email, whose only linked Google
   sign-in now carries another address, passes as a rename when that sign-in's id, the token's
   Google identity and the remembered `google_id` are all the same. The new address is then checked
   against the admin list like any other (not allowed: refused, nothing changed). Allowed, the
   account's address becomes the new one (`emailVerified` stays true), `auth_google_address_renamed`
   is logged with the old and new domains only. Firebase treats an email change as a major account
   change and revokes the account's tokens, this sign-in's and every other device's session, so a
   refreshed token can't come back through the door. The door answers 409 `address_updated`
   instead: the browser signs out of Firebase and says the Google address changed, and the
   admin's next Google sign-in carries the new address and gets in as usual. If another account
   already has the new address, it is refused and logged as `auth_google_rename_conflict`; any
   other failure to update the account is logged as `auth_google_rename_failed`, and failing to
   record the id as `auth_google_id_record_failed` (the sign-in still goes ahead).
3. **Prove the mailbox in the same tab.** A password account is confirmed only by typing the emailed
   6 digit code into a browser signed in to that account. The check route then sets `emailVerified`
   and the custom claim `email_code` (the marker).
4. **Distrust a first sign-in we can't explain.** On an account's first visit (no `tenant_id` claim
   yet) it passes only if it is untouched (`tokensValidAfterTime` absent or within 1 second of
   `creationTime`: no reset, password change or takeover since it was made) and either has the
   marker, or Google created it in this same sign-in (`creationTime` within 3 seconds of the
   token's `auth_time`). Both windows are tight on purpose: Firebase writes these times to the
   second, and someone can register an address again the moment the door removes a squat, so the
   owner's retry must not count as having created that new squat. The token's sign-in method must
   also still be linked to the account. Anything else is deleted, logged as `auth_account_removed`
   with the address's domain only, and answered 409 `sign_in_again`, but only when the address
   could get in: an address on no list is refused as before, kept, and not counted as a removal. Deleted, not cleaned: a code a squatter saved
   for the account (to change its email, say) still works after a clean-up and stops only once the
   account is deleted. Deleting is safe because the account holds nothing of ours yet. A trojan on
   an established account is refused and kept, logged as `auth_sign_in_refused`. When it has the
   shape of a rename (rule 2) but no Google id is remembered for the account, the reason is
   `provider_email_changed`; a remembered id that doesn't match is a `trojan`. First sign-ins are
   unchanged: a trojan there is removed, renamed or not. The judgement is one pure function,
   `judgeSignIn` in `src/lib/auth/trust.ts`, with a table test.
5. **Passwords stay with Identity Platform.** Sign-up, sign-in, reset and change password go from
   the browser to Identity Platform. Our server never receives, logs or stores a password.

The owner's decisions, D1 to D7, all as recommended:
- **D1: a code, not a link.** With a link, the mailbox owner can click Confirm on an account a
  stranger created and set the password for, which here would hand the stranger an address on the
  admin list. A code typed into the tab that holds the password closes that, keeps people in one
  tab, and needs no action page of ours. Codes are 6 digits, stored hashed, work for 10 minutes and
  5 tries, one live code per account, limited per visitor, account and address, and sent only to
  addresses that may get in (the answer is the same either way). Each address also has a hard cap
  kept in the database: 6 sends an hour, and 15 wrong codes a day, after which its codes lock
  (POST answers 429 `code_locked`, PUT answers 400 `code_locked`, and `auth_code_locked` is logged
  once, with the domain only).
  **The link, only once the code is locked.** The code screen then offers "Email me a link
  instead" (`POST /api/auth/email-code` with `via: "link"`). The link holds 32 random bytes, so it
  can't be guessed and needs no cap on wrong tries; it goes through the same gate and limits as a
  code and counts toward the address's 6 sends an hour, but the lock doesn't stop it. It is built
  only from `EMAIL_LINK_ORIGIN`, else `NEXT_PUBLIC_PLATFORM_ORIGIN` (the rule unsubscribe and
  invite links follow), never a request header (neither set: 503 `link_unavailable`), with the token in the fragment (`/login/confirm#t=...`), which browsers
  never send to a server. It is stored hashed with the account's uid and address in
  `email_confirm_links`, so it works only in a browser signed in to that account (the page asks
  for the email and password first); that keeps D1's point, since a stranger's account can't be
  confirmed by the mailbox owner clicking. It works once, for 30 minutes, one live link per
  account. `PUT` with `link` confirms the account exactly as a right code does; anything else is
  400 `link_invalid`.
- **D2: Firebase sends the reset email.** No reset route, template, rate limit or timing pad of
  ours. Its link lands on `/auth/reset`, which finishes the reset in the browser. Safe because a
  reset revokes the account's tokens, so rule 4 removes an account reset before its first sign-in.
- **D3: the domain list stays Google only.** `ADMIN_ALLOWED_DOMAINS` matches Google sign-ins only;
  a password account needs its exact address on `ADMIN_ALLOWED_EMAILS`. A password sign-in allowed
  only through the domain list gets 403 `google_only` (`isAllowedAdmin` in
  `src/lib/auth/allowlist.ts` takes the sign-in method).
- **D4: passwords of at least 12 characters,** set in Identity Platform's password policy and
  checked in the form first.
- **D5: unconfirmed password accounts go after 7 days,** in the existing scheduled work
  (`src/lib/auth/cleanup.ts`). They can never sign in and hold nothing of ours. Until
  `PASSWORD_CLEANUP_DELETE_ENABLED` is on it only logs what it would delete.
- **D6: the self-serve switch ships inert.** `SELF_SERVE_SIGNUP_ENABLED` does nothing until
  self-serve brand creation exists (`isSelfServeSignupOpen` in `src/lib/auth/flags.ts` is false
  whatever the switch says). The door's self-serve seam refuses, so turning the switch on early
  can't drop anyone into an existing brand.
- **D7: email enumeration protection on, one account per email, and reCAPTCHA bot protection in
  audit mode at go-live,** moved to enforce after a week of its numbers.

Also in this change:
- **Three alerts,** made by the self-host `addon:password` step from the app's logs and emailed to
  one recipient: many password sign-ups, accounts removed at sign-in, and sign-in codes locked
  (`auth_code_locked`, any in an hour).
- **Sign out everywhere,** `DELETE /api/auth/session?scope=everywhere`: same origin, needs a valid
  session, revokes every refresh token the account holds (so every session cookie made before it
  fails `verifySessionCookie` with the revocation check), then clears this browser's cookies. Not
  behind the switch. This also covers ADR-0003's open item: a revoke now exists to call.
- **The door verifies tokens with the revocation check** and reads the account as Auth holds it
  now, so a reset or a sign out everywhere takes effect at the door at once.
- **The local run has no bypass.** The emulator-only skip of the Google check is gone; the seeded
  demo admin is verified, has its claims, and links password and Google for its own address, so
  `npm run local` and the smoke test pass the same checks as a deployment.

What it replaces in ADR-0003: the "Google Sign-In ... Google-only, no email/password in the UI"
line, the provider check `isVerifiedGoogleIdentity` (now `judgeSignIn`) with its emulator bypass,
and the reminder to keep Email/Password sign-in disabled on the production Identity Platform
project. A deployment turns the provider on when it turns `PASSWORD_SIGNIN_ENABLED` on, and not
before. The rest of ADR-0003 stands: the claims bootstrap, the session cookie, and a tenant context
taken only from verified claims.

Accepted risks:
- A squat made within a second or so of the owner's very first Google sign-in can pass rule 4,
  when Google's takeover of the account falls inside the windows. A test on a real project
  confirms Firebase writes these times as rule 4 expects.
- Creating an account with an address that already has one says so, even with enumeration
  protection on (Identity Platform documents this). reCAPTCHA and a sign-up volume alert watch it.
- Someone refused at the door and added to a list later signs in twice: the account from their
  first try is removed as unexplained, and the next sign-in starts afresh.
- A Google account on a mailbox Google doesn't run, where a password account for the address
  already exists, is told to use the password: Google treats only its own mail as proof of an
  address.
- Someone holding an account for an address can use up its 6 sends an hour, codes and links
  alike. The answer stays the same, and the limit resets within the hour. Locking the address's
  codes no longer shuts out the owner: the link still works, and the alert says it happened.
- An admin whose Google address was renamed before their Google id was remembered is still
  refused, logged as `auth_sign_in_refused` with reason `provider_email_changed`, until someone
  fixes the account by hand.
- Moving a renamed Google admin to the new address revokes every sign-in the account holds, as
  any email change does in Firebase: they are signed out on every device, and the first Google
  sign-in after the rename ends at a message that the address changed; the next one gets in.
- The reset link's code appears in request logs, because Firebase puts it in the query string. The
  page scrubs it from the address bar at once, and the code works once and expires.

Rejected: an auth service or Cloud Functions (a sign-up trigger, a nightly reaper), since the app
already has one door; confirming by link alone (D1); our own reset email (D2); password sign-in for whole
domains (D3).

Not built: adding a password from Settings to a Google only account (Forgot password does it),
changing your email, two-factor, passkeys, single sign-on, languages other than English.

---

## ADR-0013 · Search Console queries are Google's aggregates, so they may enter brand search (decision 37) (2026-11-23)

Context: Connectors 2 group 3 (ADR-0012) puts each Search Console connection's top searches into
brand search, so the team and Vizzy can find what people search for beside what the brand wrote.
Brand search keeps people's own words out (sign up answers, AI conversations, social comments,
person plans, notes that may name a customer) until the data processing agreement covers a new
store of personal data (`src/lib/search/types.ts`, `src/lib/search/feeders.ts`). Search queries are
words people typed, so the build plan asked whether they count.

Decided (build plan decision 37, the owner's, before wave 3): **no, they are Google's aggregates.**
- A Search Console row is a count over everyone who searched those words in a day: clicks,
  impressions, click rate and position for the site, never who searched, when or from where.
- Google keeps very rare queries out of the query rows, to protect the privacy of the people who
  searched them, and counts them only in the totals (anonymized queries,
  https://developers.google.com/search/blog/2022/10/performance-data-deep-dive). What reaches YouGrow
  is only words many people searched.
- So they are not one person's own words, may enter brand search before the DPA line, and are not
  personal data in the ontology registry (`metric_snapshot` stays `personal: "none"`).

What follows (group 3, behind `CONNECTORS_SEARCH_TEXT_ENABLED`, which needs collected numbers,
`SEARCH_INDEX_ENABLED` and the brand's `brand_search` access):
- **One `research` source per Search Console connection,** ref `gsc:<connectionId>`, titled
  "Google searches: <site>". Its parts are the top 200 searches by clicks, then impressions, over the
  28 days to the last collected day (the rolled `topic` doc), each with its clicks, impressions and
  position. Never a page: page and query together is Search Console's most expensive load, and a
  search alone says what people want. No new search kind, so Vizzy's tool and its list of kinds
  don't change.
- **Refreshed weekly.** The version is the ISO week of the last collected day, so daily numbers don't
  re-embed 200 parts every day. Listed once 28 days are collected (or all the site has), so the first
  week isn't a partial window. Its link opens the Connected view with that connection selected.
- **Who finds them follows each viewer's access,** as the connection's grants say
  (`src/lib/connectors/grants.ts`). `searchBrand` takes an optional viewer: a person (`role`, `uid`)
  or Vizzy reading for one (`forRole`). With no viewer every `gsc:` hit is dropped, so a caller that
  doesn't say who is looking (Next up, the autopilot, the context pack, which are stored or shared
  with the whole team) never shows them. A hit stays only while its connection is connected and
  `can(viewer, "read_live", grants)` holds; with the switch off, none shows.
- **Erase reaches the index whatever any switch says.** `removeFromIndex` takes `{ force: true }`,
  which skips `SEARCH_INDEX_ENABLED` but still goes through `searchStoreFor`, the brand's own path.
  Disconnect, Change property and the purge remove the source with it; a failed removal leaves the
  erase pending for the lane, and a copy without the search databases has nothing to remove.
- **Switch off:** the feeder stops listing `gsc:` sources and the next sweep removes them (research
  is read in full). With indexing off too, the purge removes them.

Rejected: a new search kind (Vizzy's kinds list and a redeploy for no gain); each search with its
page (the costly query, and the page adds little to finding the words); and leaving the searches
out until the DPA (they hold no one's own words).

---

## ADR-0012 · Collected numbers: where they live, how long, and what they feed (Connectors 2) (2026-11-23)

Context: wave 3's Connectors 2 (build plan decisions 25, 35, 36 and 37; piece 2 of the Connectors
plan v5) turns the live reads Connectors 1 built into numbers YouGrow keeps. Every connected Search
Console site, Google Analytics 4 property and Cloudflare zone is collected once a day into metric
snapshots in the brand's region, kept 90 days, and erased by Disconnect. Vizzy gets a number tool,
Search Console searches go into brand search, and the numbers suggest articles. It ships as one pull
request, `feat/connectors-collect`, in four commit groups: 1 collect, keep and erase; 2 numbers for
Vizzy; 3 searches in brand search; 4 signals. This record covers all four; each group's own notes
follow as it lands.

### Decided before the plan (binding)

- **Decision 35: collected numbers live in regional Firestore with a time to live, not BigQuery.**
  Kept 90 days, about 500 rows per grouping per day. Older figures come from a live read.
  Disconnect deletes at once, the emulators and self-hosted copies need no BigQuery add-on, and
  BigQuery can't delete rows still in its streaming buffer. The build plan's gate "BigQuery tables
  for connectors 2" goes.
- **Decision 36: Connectors 2 has its own switches,** not `BRAND_SIGNALS_ENABLED` and
  `SIGNALS_DATAFORSEO_ENABLED`, which are on in prod: reusing them would turn collecting on at the
  promotion. `CONNECTOR_SIGNALS_ENABLED` needs only collect, so a copy without DataForSEO still gets
  Search Console signals.
- **Decision 37: Search Console queries are Google's aggregates,** counts over everyone who searched,
  not one person's own words, so they may enter brand search before the data processing agreement
  line. Its own entry is ADR-0013.
- **Decision 25: values are cleared when a suggestion closes.** Admins approve for now (decision 28).
  `agent_actions` has no time to live (decision 22) and clears values only on `acted` or `declined`,
  so every way a suggestion closes ends in one of those.

### Where the numbers live (group 1)

- **`metric_snapshots`, regional, through `forTenant`.** One doc per connection, generation, stream,
  grouping and day: `${connectionId}_${gen}_${stream}_${by}_${day}`, with `by` one of `day`, `page`,
  `topic` and `landing`. Rolled docs, `_r28` and `_r90`, are rewritten once a day from the day docs,
  so no hot path adds up 90 day docs on a server already near its memory limit; Search Console also
  gets planning docs (`_question_r28`, and `_subject_r28` from group 4) with a ready line per brand
  map question. Every read is by id; erase reads by equality on `connectionId`. No composite index.
- **A doc holds** the provider's own day and time zone (Search Console: Pacific time; GA4: the
  property's zone; Cloudflare: UTC), whether the day is final, `totals` by meaning key (day docs
  only: a range's totals come from day totals, never from adding page rows), and at most 500 `rows`
  `{ key, host?, m }` ranked by the main measure, with `rowsSeen`, `rowsDropped`, `more` and a `floor`
  (the last kept row's numbers) when rows were cut. A row missing from a cut day is "at most the
  floor", never a zero. A key longer than 500 characters is dropped and counted, and a doc that would
  pass 900 KB loses rows from the bottom.
- **The provider's day stays the provider's.** A daily total can't be moved into another zone, so
  "day, in the brand's time zone" (plan v5, section 6) doesn't hold, and every doc stores its zone.
- **Counts of people don't add up across days.** GA4 active users and Cloudflare unique visitors are
  left empty in every multi day total and row, with a note to read live.
- **GA4 sessions are added up across days, with a note.** Google estimates sessions (HLL++) and a
  session past midnight counts on both days, so the sum of daily sessions can run slightly above
  GA4's own figure for the range. Asking GA4 for each range's own total would take a report per
  window per day; instead every multi day sessions figure says it adds each day's, and that GA4's
  own report for the same days can be slightly lower. Pages losing clicks compare two such sums, so
  the comparison holds.
- **The generation.** `collect.gen` is part of every snapshot id and goes on every row with the
  account (site, property or zone). Change property bumps it, so an old site's numbers can never
  share an id with the new site's, even if an erase fails or races a run.
- **Kept 90 days.** `ttlAt`, a Date, is the day plus the stream's `keepDays` (90, a number in the
  manifest's new `collect` block that the lane enforces) plus a 7 day margin. The keep window is
  counted back from the last collected day, which trails today by the provider's lag (Search
  Console about 3 Pacific days), so a time to live of only the day plus 90 would let Firestore
  delete the window's oldest days while they are still in it; the margin, longer than any lag,
  keeps the time to live a backstop. Firestore deletes expired docs "typically within 24 hours" and
  shows them until then, so writing day D also deletes D minus 90 by id, and readers read by day.
  Explicit reads never reach before the oldest day whose doc can still be there, and a rolled
  period that is missing days says how many, so its sums are never silently short.
- **Index changes: three field exemptions, no composite.** `metric_snapshots.rows`, an array of up
  to 500 maps, and the two `ttlAt` fields (`metric_snapshots`, `data_signals`), as Google advises for
  large unqueried fields and for TTL fields. The `ttlAt` entries leave out `ttl`, so an index deploy
  only touches their index settings. firebase-tools offers to delete every field override missing
  from `firestore.indexes.json`, and that delete clears its time to live; every TTL here comes from
  `infra/lifecycle/setup.sh ttl`, so an index deploy runs `--non-interactive` with no `--force`, then
  `setup.sh verify`. `setup.sh ttl` gains `metric_snapshots ttlAt` and `data_signals ttlAt`.

### How a day is collected (group 1)

- **Only numbers that won't change, with how final each day is.**
  - Search Console: a small query grouped by date with `dataState: "final"` over the last 10
    Pacific days (Google's own presence check) lists the days that are final; only those are
    collected, once. A missing date at or before the newest listed one had no data and gets a zero
    doc. An empty probe writes nothing and holds collection until the next day. Its rows are the
    property's daily totals, so the `day` doc needs no extra call. Then one query by page and one by
    search per new day, one day each, 1,000 rows asked, 500 kept with the floor.
  - GA4: one report per grouping per day (page, `unifiedPagePathScreen`; landing, `landingPage`),
    `limit` 500 (the rows a day keeps) ordered by the main measure, with `metricAggregations: TOTAL`
    for the day's totals, at most 5 reports per `batchRunReports` (2 days a call), and
    `returnPropertyQuota` on every call. Calls ask for compact JSON (`prettyPrint=false`): Google
    pretty prints by default, which more than doubles a batch answer and passes the manifest's
    512 KiB cap for a property with a few hundred pages a day. An answer still past the cap is asked
    again one day a call, then that day with 250 rows; still too big, the collector holds itself
    until the next day (its own hold, never the connection's health) and the cursor waits on that
    day. A report that answers with no rows and leaves out its totals stores zeros, not unknown. A
    first pass two days after the day, at 06:00 property time, is marked not final; a second pass
    on day 8 marks it final (Google: "some data can arrive late, potentially up to 7 days").
    `finalThrough` moves only over days that are all final with no gap, and days waiting for their
    second pass are read ahead of new days, so a connection back from a pause or a break finishes
    them before newer final days could move the line past them. Until an answer names the
    property's zone, the first run plans in the westernmost zone, so it never gets ahead of the
    property's own day. `(other)` rows are left out; `dataLossFromOtherRow`, sampling and
    thresholding become notes.
  - Cloudflare: zone totals only, two UTC days after the day (the Free plan's 24 hour delay). End
    user numbers as far back as the adaptive dataset reaches; the daily totals before that, clamped
    to the `httpRequests1dGroups.notOlderThan` its settings node gives, with `basis` set. A recent
    day only the daily totals list is kept from them (all traffic), never as zero end users.
- **Backfill.** The first collect fills 90 days, one slice per run, newest first: Search Console 5
  days a run after one 90 day totals call, GA4 6 days a run, Cloudflare all in one. A paused or
  broken connection resumes from its last day; out longer than 90 days, it starts again.
- **The lane.** Every 15th tick of the 2 minute lifecycle tick, at offset 7
  (`Math.floor(now / 120_000) % 15 === 7`), so it never shares a tick with the competitor scan, the
  search sweep or Found live, with its own 25 second budget inside the scheduler's 105 seconds.
  Brands take turns from a rotating offset, one `data_connections` query each, skipping suspended
  brands; one connection at a time, under a 60 second lease held through `changeDataConnection`; no
  new day starts with under 10 seconds left. Each run logs how far behind it is (the oldest
  `collect.nextAt` it saw). Its housekeeping (erase retries now; `connector_signals` expiry and the
  brand map reconcile in group 4) runs whenever `CONNECTORS_ENABLED` is on; collecting only with
  `CONNECTORS_COLLECT_ENABLED`.
- **Collecting is not reading.** The collector opens a connection's token as a system job (the share
  access mint, the sign in keeper or the vault), with no grant check: grants say who may see
  numbers, not whether the brand keeps them. Every way out checks grants.
- **No collect toggle, and the collector's holds stay out of health.** Pause already stops every
  call. Quota backoff for collection lives in `collect.holdUntil` and `collect.holdReason`, so a
  collect backoff never blocks Vizzy's live reads; `health.pausedUntil` stays for real provider
  failures under today's rules. Search Console's first `quotaExceeded` holds collection 15 minutes, a
  second the same Pacific day holds it to the next Pacific midnight; GA4 holds for an hour when its
  project tokens for the hour drop under 20% or after 2 server errors; 3 failed tries hold any
  connection to the next day. Every other outcome goes through the same `outcomePlan` a live read
  uses: a refused token marks the connection broken.
- **Rollback safety.** `collected` and `erased` activity rows stay off the record's recent list, as
  Vizzy's `read` rows do, because an older build's parse throws on an unknown kind there. The
  `collect` block is optional, and an older build's parse drops it.

### Erase (group 1)

- **Disconnect and Change property erase everything that came from the connection:** its snapshots
  now; its `data_signals` rows, its brand search source, its open suggestions (declined as `stale`,
  values cleared) and the undecided brand map questions it proposed (removed, not dismissed) as
  groups 3 and 4 add them. Decided questions stay: a person adopted them.
- **Disconnect** sets `collect.erasePending`, then erases after the disconnect is saved. **Change
  property** takes the collect lease, sets `erasePending` and bumps `gen` in one change, erases the
  old generation, clears `erasePending` and starts the new backfill. **The operator purge** first
  marks the connection disconnected with everything pending, in one change, then erases, whatever
  any switch says. Each erase is idempotent and records one `erased` activity row; the lane retries
  any connection with `erasePending` set whenever `CONNECTORS_ENABLED` is on.
- **Work in flight marks what it wrote.** A collect run that finds the connection disconnected or on
  a newer generation when it gives its lease back marks what it wrote for erasing, whoever holds the
  lease by then (Disconnect clears it; Change property takes its own). A look for suggestions, which
  holds no lease, does the same in its last change, even when it failed half way.
- **Open suggestions are found from the agent actions,** whose proposal names the connection and
  generation (at most 15 open a brand), not only from the connection's `data_signals` rows, so none
  is missed however many rows it holds. A question it proposed that someone dismissed keeps its own
  words (so the search isn't proposed again) but loses the search's words and numbers (`evidence`,
  `reason`). Plan an article keeps a link with no search words or page on the acted action (the full
  one goes only to the person who pressed it), and metric signals carry meaning keys without values:
  agent actions have no time to live.

### What people see (group 1)

- **Review, "Data sources that need you"** (kind `data_source`: `connection` is the product context
  endpoint's): a link item, admins only, for a connection that is broken, needs a property, has
  failed collecting since 3 or more days ago (`collect.failedSince`; `health.failures` counts calls,
  not days) or was paused by an admin 7 days ago. It links to the Connected view with that connection
  selected (`?c=<id>`). The Connected view uses the same 3 days: only then, or when the connection is
  broken, does it say "Stopped"; a younger failure is a note that YouGrow tries again on its own.
  Titles name the product as the screens do ("Google Analytics", "Search Console").
- **Say when access was lost.** A shared connection that had worked and whose Google address was
  removed from the property shows `share_access_lost` ("YouGrow lost access to this property on 19
  Nov. ...") instead of the first time message. Health keeps `since`, when the failures in a row
  began, for that date.
- **The Connected view** gets a Collected column and a Collected numbers block on the Manage card
  (last day, days kept, rows a day, filling progress), hidden while collect is off. The manifests'
  `where` lines lose "Nothing is stored."; each collected stream says it is kept 90 days in the
  brand's region and Disconnect deletes it, on the Listing and the help page only while collect is
  on.

### Numbers, searches and signals (groups 2 to 4)

- **Planning uses a connection only when both members and Vizzy may read it.** Next up is stored once
  per brand and read by everyone and by Vizzy; brand map proposals are seen by the whole team. None
  can follow one viewer's access, so signals, Next up lines and pack numbers come only from such
  connections, and the Connected view says which ones feed planning. No third grant. When a grant
  goes and a Search Console connection stops feeding planning, its open suggestions are declined as
  stale (values cleared), the questions it proposed that nobody decided are withdrawn, and stored
  Next up picks that weighed it are taken off, at once in Set grants and again by the lane's
  housekeeping. In a copy without `CONNECTORS_CHAT_ENABLED` no connection can be shared with Vizzy,
  so nothing is suggested: Connected says so instead of asking for a grant it can't offer, and Next
  up says nothing about Search Console.
- **Vizzy's numbers** (`get_connected_numbers`) read snapshots by id behind their own limit,
  `connectors_numbers` (burst 10, 120 an hour), with the canvas token giving the brand and role and
  the connection's Vizzy grant checked; every number carries its meaning. The server works out the
  period; Vizzy never computes dates.
- **Searches in brand search** are one `research` source per Search Console connection
  (`gsc:<connectionId>`), refreshed weekly, and a hit shows only to a viewer who may read that
  connection.
- **The decision lives on the agent action; `data_signals` only indexes it.** Plan an article moves
  the action to `acted` with its link; Dismiss to `declined` (`dismissed`), values cleared and the
  row blanked, kept 30 days so it doesn't come back. A rising search becomes a proposed brand map
  question with the map at scale (`RecordFrom` gains `search_console`; older builds read it as
  `person`), else a Review suggestion. The lane reconciles brand map proposals once a day instead of
  hooking every decision path. Strict starting thresholds, row cuts respected, at most 5 new and 15
  open per brand.
- **Open to every plan.** Collect, numbers and signals cost about 2 to 3 cents a brand a month, so
  there is no per brand check. Next up lines appear only where Next up is already allowed (Ultra).
- **`BrandSignal` stays DataForSEO only:** its queue, lease and cost fields are DataForSEO's, and
  `readySignals` feeds the Get from Google screens.
- **Out of scope:** DataForSEO as a connector (piece 5), Cloudflare AI crawlers by bot and page (a
  later card: other datasets, some paid only), and YouGrow's own form view and product event counts,
  whose registry gaps move from "(connectors 2)" to "(semantic layer)".

### Signals (group 4)

- **`data_signals` is its own store, not `brand_signals`.** `BrandSignal` stays DataForSEO's: its
  queue, lease and cost fields are DataForSEO's, and `readySignals` feeds the Get from Google
  screens. A `data_signals` row, regional and through `forTenant`, is one per connection,
  generation, rule and key under a fixed id (`dsg_` and 24 hex of a hash of the brand, connection,
  generation, rule and key, never the words), so each detection overwrites its own row. Reads are
  by id or by equality on the connection; no composite index. Its `ttlAt` is a Date 30 days after
  detection, and never before `dismissedUntil`.
- **The rules, from Search Console's final days, once a day per connection after a day lands.**
  Constants in `src/lib/connectors/signals/detect.ts`, tuned on dev:
  - rising search: at least 50 impressions in the last 14 days, on 4 days or more, and at least
    double the 14 days before (80 when it is new), with no question on the brand map with the same
    words or close to it in meaning (cosine 0.85 between the search and the questions of its nearest
    subject, in one embedding call; all its meaningful words in one question when meaning can't be
    had);
  - page losing clicks: at least 40 clicks in the 28 days before, then down 40% or more and by at
    least 20 clicks, with all 56 days collected; a page that is also a planning Google Analytics
    property's landing page adds its sessions as a second line (no Google Analytics signal of its
    own), marked as may still change while those days aren't final;
  - within reach: a decided question whose search (the planning doc's exact words) averages
    position 5 to 20 with at least 100 impressions over 28 days.
- **Cuts are not zeros.** On a day whose rows were cut, a missing search or page counts as at most
  that day's floor, and each rule takes the side that makes it fire less: a missing day counts as
  nothing in the numbers that have to be high (a rising search's last 14 days, a page's 28 days
  before) and at its floor in the ones that have to be low (the 14 days before a rising search, a
  page's last 28 days). The floor is the last kept row, ranked by clicks then impressions, and Google
  sends rows by clicks with ties in no fixed order. So a floor bounds a missing row's clicks, but a
  missing search's impressions only on a day whose floor had no clicks and whose rows Google sent in
  full; a rising search missing from any other cut day in the 14 before has an unknown earlier
  figure and never fires. A question's search that fell under a cut has an average position from
  its best days only, so it is never within reach, and its lines in Next up, the context pack and
  brand search say "at least" and leave the position out. Rolled rows keep `cutDays`, and `merged`
  (Search Console addresses of one page added together) as the most any day merged, with its note.
- **Caps and repeats.** At most 5 new suggestions a brand a day and 15 open at once, strongest
  first (how far past its threshold each is). While a suggestion is open nothing new is proposed for
  it. Plan an article and Dismiss blank the row and keep it away 30 days (`dismissedUntil`). Each
  new proposal for a row is a new round, and the round is the last part of its dedupe key
  (`data_signal.suggest|<signalId>|r<n>`, `brand_map.propose_question|<questionId>|r<n>`): no ISO
  week, no words or paths, and a closed suggestion's key is never reused. An open suggestion whose
  rule was checked again and no longer holds is declined as stale, values cleared.
- **Each suggestion is an agent action** by `connector_signals`, with no person, expiring in 30
  days, its values cleared when it closes, and its signals a `data_signal` reference plus up to 4
  metric references with meaning keys. `AGENT_TARGET_TYPES` gains `data_signal` and
  `brand_question`, each a type in the registry.
- **Where a rising search goes.** With the brand map at any size, a proposed question in the
  search's own words under its nearest decided subject (`from: "search_console"`, the connection in
  `fromConnectionId`, the search's words as its evidence and their numbers as its reason), counted by
  the brand map's Review row; people press Edit to change the words before Add. With the map's
  scale switch off, a Review suggestion. Pages losing clicks and questions within reach are always
  Review suggestions: "What your numbers suggest", admins only, with Plan an article (proposed to
  acted, its result the Create link with the question, page or search filled in) and Dismiss
  (declined as dismissed). Both forget the cached Review count.
- **The lane keeps brand map proposals in step** instead of hooking every path that decides a
  question: decided means acted, dismissed means declined (dismissed), merged away or gone means
  declined (superseded). A question still undecided when its action expires is withdrawn with
  `removeQuestion`, also when another expiry closed its action first (found by
  `fromConnectionId`). This housekeeping, and the expiry of `connector_signals` suggestions, run in
  the lane for every brand with Search Console whenever `CONNECTORS_ENABLED` is on, whatever the
  signals switch says.
- **Planning and Vizzy.** Next up gets up to two `num` chips labelled "Search Console" (the
  search with the question's words, and the searches near its subject, from the `subject_r28`
  planning doc the detector writes by mapping the top 100 searches to their nearest decided subject
  with `nearestSubjectsMany`), every number in the line so `reasonHolds` keeps the pick, each line
  naming its site when there are several, and "Not weighed" when no Search Console connection is
  shared with the team and Vizzy. The context pack gets the same lines (source "Search Console
  (collected)") and `figures` gains `searchClicks`, `searchImpressions` and `searchPosition`.
  `get_number_suggestions` lists the open suggestions read only, behind the signals switch and the
  `connectors_numbers` limit; Vizzy sends people to Review or the brand map to act.
- **The approve and dismiss routes** check the origin, the switch (404 while off), sign in and the
  admin role (`integrationsAdmin`), then the id (`^dsg_[0-9a-f]{24}$`) and a strict body; the brand
  is the session's.

### Switches

All server side, `"false"` in the "== Connectors ==" group of `apphosting.yaml`, empty in
`.env.example`, and kept off by `npm run selfhost`.

| Switch | Group | Needs | Self-host |
| --- | --- | --- | --- |
| `CONNECTORS_COLLECT_ENABLED` | 1 | `CONNECTORS_ENABLED`. Erase and housekeeping never depend on it | `KEPT_OFF`, addon null |
| (none) | 2 | `CONNECTORS_CHAT_ENABLED` and collect, else 503 | |
| `CONNECTORS_SEARCH_TEXT_ENABLED` | 3 | collect, `SEARCH_INDEX_ENABLED`, `brand_search` | `KEPT_OFF`, addon `search` |
| `CONNECTOR_SIGNALS_ENABLED` | 4 | collect, and 0e's indexes READY | `KEPT_OFF`, addon null |

`CONNECTOR_SIGNALS_ENABLED` itself needs only collect, as the plan says; its suggestions come only
from connections Vizzy may read, so without `CONNECTORS_CHAT_ENABLED` it suggests nothing and the
screens say why.

A connector manifest may never claim a platform switch: a refine refuses `CONNECTOR_SIGNALS_ENABLED`
and `CONNECTOR_GOOGLE_REVOKE_ENABLED` as a connector's `switch` or a sign in method's, and `signals`
joins the reserved connector ids.

**What each switch leaves behind when turned off:**

| Off | Stops | Stays until |
| --- | --- | --- |
| `CONNECTORS_COLLECT_ENABLED` | collecting, the Review row, the Connected column, the numbers route | snapshots expire within 90 days, or Disconnect or the purge removes them |
| `CONNECTORS_SEARCH_TEXT_ENABLED` | new `gsc:` sources | the next sweep removes them, or the purge if indexing is off |
| `CONNECTOR_SIGNALS_ENABLED` | detection, Review suggestions, chips, pack lines, the suggestions route | open suggestions expire within 30 days (the lane still expires them); undecided proposals are withdrawn at expiry |
| `CONNECTORS_ENABLED` | everything | erase still runs from the purge, whatever any switch says |

**Reverting the whole pull request takes one step first.** The build before it can't read an agent
action about a `data_signal` or a `brand_question`, and its expiry stops at the first such action
still open (`TenantValidationError`), which would block the brand's other expiries, person
suggestions included. So before the revert, close every open suggestion from collected numbers:
`npx tsx scripts/connectors-collect.ts --close-suggestions` (dry run), then with `--apply`, for every
brand (no `--tenant`). Each is declined with its values cleared and its proposed question withdrawn;
closed actions are never read by the older build's expiry or Review. Then snapshots and signals
leave through their time to live, and the sweep removes `gsc:` sources once the feeder stops listing
them. A brand that wants its data gone at once runs the purge before the revert. From this pull
request on, the expiry logs and skips a row it can't read instead of stopping, so a later rollback
can't block it this way.

### Owner gates

The TTL policies (`setup.sh ttl`, then `setup.sh verify`) before collect or signals go on in an
environment; the index deploy with no `--force`; 0e's indexes READY before `CONNECTOR_SIGNALS_ENABLED`;
a published consent screen before the dev soak (Testing mode sign ins end after 7 days; share access
is unaffected); the three switches added as `"false"` to a deployment's own file before its sync;
and a Vizzy redeploy after groups 2 and 4.

---

## ADR-0011 · Connected data: the connector core and Cloudflare (Connectors 1) (2026-11-21)

Context: wave 2's Connectors 1 (build plan decisions 13, 32 and 33; the Connectors plan v5, whose
nine decisions were all accepted) builds a shared connector core and the first three connectors:
Cloudflare with an API token, then Google Search Console and Google Analytics 4. It ships as one
pull request in three commit groups. This record covers group 1, the core and Cloudflare; groups 2
(sign in with Google, Search Console) and 3 (share access, GA4, Vizzy) have their own sections below. The
Browse, Listing and Connected screens wait for the owner's OK on their mockups. No dependency, index,
rules or infra project change. Switches, all `"false"` in a new "== Connectors ==" group in
`apphosting.yaml`, empty in `.env.example` and kept off by `npm run selfhost`: `CONNECTORS_ENABLED`,
`NEXT_PUBLIC_CONNECTORS_ENABLED` and `CONNECTOR_CLOUDFLARE_ENABLED`.

Decisions:

- **Names.** A connection's record is `data_connections` (ids `dcn_`), its activity
  `data_connection_activity` (ids `dca_`), and people read "Connected data". "Connection" already
  means a connected product (`product_connections`, `pcn_`) and a Review kind.
- **A manifest is pure data** (`src/lib/connectors/manifest.ts`): connect methods, fields, api
  hosts and limits, one verify request, shares, produces, uses and hooks. Code a connector needs is
  named by a hook id (`cloudflare.zoneProbe`) and lives in `src/lib/connectors/handlers`, so the
  same file could come from a contributor or a vendor later. A test proves every manifest survives
  a JSON round trip. The ids `browse`, `callback`, `connections` and `connected` are reserved
  because routes and pages sit beside `[connectorId]`. Every permission or scope a sign-in asks for
  needs a shares line that names it, and shares must say what is never read or written.
- **The registry** (`src/lib/connectors/registry.ts`) offers a connector only while its own switch
  is on (each needs `CONNECTORS_ENABLED`), refuses a sign-in method not built yet (token_fields now,
  oauth_pkce with group 2, share_access with group 3) and any stream marked personal until the data
  processing agreement covers it. Update, 15 Dec 2026: the deployment switch
  `CONNECTOR_PERSONAL_DATA_ENABLED` replaced that refusal. While it is off, only a connector's
  personal streams and their shares line are held back; a copy turns it on once its privacy notice
  and data processing terms name the data.
- **Switch off and rollback.** With `CONNECTORS_ENABLED` off every connector route answers 404
  before it reads the session, nothing calls a provider, and sealed tokens stay sealed, working
  again when the switch is turned back on. Rolling back means turning the switch off; removing the
  data means `scripts/connectors-purge.ts` (dry run first, then `--apply --by <label>`), which works
  whatever the switches say.
- **The vault** (decision 32, `src/lib/connectors/vault.ts`). Its own root key,
  `CONNECTORS_VAULT_KEY` (core secret `connectors-vault-key`), AES-256-GCM through `secretBox`, with
  AAD `tenant:connection:slot` so a blob opens nowhere else. `secretBox` gains `keyId(label)`: the
  first 8 bytes, in hex, of an HMAC of the root. Each blob stores `encKeyId`, because `keyId`
  already means a ygk_ connection key id. Saving with no root is refused.
  - Rotation: set the old root as `CONNECTORS_VAULT_KEY_PREVIOUS` and a new current root, roll out,
    run `scripts/reseal-connector-secrets.ts` as a dry run, then with `--apply`, then the dry run
    again. Remove the previous root only when it counts 0 off the current key, or every token still
    on it is lost. API tokens never refresh, so "reseal on the next refresh" would never reach them.
  - The reseal works per connection in a transaction, opens and compares each new blob before it
    replaces the old one, reports a blob that won't open and never replaces it, and runs on the
    emulators with `--local` as the organisation scripts do.
- **Tokens live per connection in the brand's regional database.** Social and git tokens stay on
  the control plane brand record without AAD, so two patterns sit side by side until Connectors 5
  moves them.
- **One writer, one transaction.** `src/lib/tenant/dataConnections.ts` writes a connection and the
  activity row of each change together. Activity rows carry `ttlAt` as a Date, 90 days on, deleted
  by the TTL that `infra/lifecycle/setup.sh ttl` turns on. The record keeps the last 20 changes for
  the Connected view, so the activity log is written and never queried. `forTenant` gives the records
  read only and the activity a count. Every query is by id or equality with no sort (a shape test
  holds it), so no composite index is needed.
- **Safe fetch** (`src/lib/connectors/safeFetch.ts`), the one outbound call for connector APIs:
  the exact host must be declared in the manifest, over https on 443, before any request; a paused
  connection is refused; rate limits per connection and per brand for the connector
  (`isRateLimited`); `security/ssrf.ts` `safeFetch` with `maxRedirects: 0` and `allowedPorts: [443]`.
  That helper copies the same init, Authorization included, into every redirect hop, so with 0 any
  3xx ends the call after one request, and a 3xx that comes back anyway is refused: a token is never
  sent to a second address. Its own timeout; the body read up to the manifest's cap, 512 KB at most
  (`readBytesUpTo`, which tells an empty body from one cut short); logs name the host and the code,
  never the path, query, body or token.
- **Health.** ok, check, broken and paused. A refused token, an account the token can't read or a
  token that won't open sets broken. A provider's rate limit pauses calls for its Retry-After (1 to
  60 minutes, 15 when it gives none) and five failures in a row pause them for an hour. Because
  `isRateLimited` fails open, that pause on the record is the hard stop. Each code has plain words
  (`src/lib/connectors/messages.ts`); a provider's own words are never stored.
- **Grants** (`src/lib/connectors/grants.ts`, tested cell by cell):

  | Who | Sees name and health | Sees details | Reads live | Manages |
  | --- | --- | --- | --- | --- |
  | Admin | yes | yes | yes | yes |
  | Member | yes | no | with `{to: "members", can: "read"}` | no |
  | Vizzy | with `{to: "agent:vizzy", can: "read"}` | no | with its grant, and the members grant when reading for a member | never |

  Only admins change grants, and a new connection starts with none. "Manage" is the admin role, not
  a grant. The admin who connected (`ownerUid`) gets nothing extra, and the connection stays when
  they leave. Grants don't fit the settings log's fixed subjects and archive only model, so they live
  on the record and each change goes into the activity log; piece O part 2 can move them.
- **Routes** under `/api/admin/connectors` check the switch, then go through `integrationsAdmin`
  (origin check, sign-in, role). Only the list, one connection and its live read let a member in;
  the grants table decides the rest. `src/lib/connectors/routesGate.test.ts` fails when a route
  skips the switch or the gate. Connect runs the manifest's verify request before anything is
  saved, and one account is connected once per brand.
- **Cloudflare.** The token is checked with a GraphQL zone query, not `user/tokens/verify`, which
  may refuse account tokens and doesn't prove the token reads this zone. GraphQL answers HTTP 200 on
  errors, so the `errors` array is read first. Requests and page views come from
  `httpRequests1dGroups`; visits only from `httpRequestsAdaptiveGroups` (`sum.visits`, sampled,
  about 31 days on every plan), so when only that part fails the totals come back with a note. The
  token needs Zone Analytics Read, and Zone Read to list the zones it can see (see Cloudflare's
  Listing under Screens). It is also asked for Account Analytics Read (see Screens). A pre-filled
  link fills in all three (keys `analytics`, `zone` and `account_analytics`).
  Disconnect deletes the stored token; Cloudflare can't cancel it for us, so the answer says to
  delete it there.
- **Live reads** are bounded: at most 93 days and 100 rows, a fixed list of dimensions per stream,
  page paths without query strings, and every number with its meaning. A number with no meaning is
  dropped.
- **Meaning keys are namespaced** (`cfRequests`, `cfPageViews`, `cfVisits`), because plain
  impressions and clicks already mean social post numbers.
- **The ontology.** `data_connection` (personal: the team's; a secret, never exported or searched)
  is built. As finally built (with groups 2 and 3) it has three stores, `data_connections`,
  `data_connection_activity` and `data_connection_states`, and claims all 11 meanings (cf, search
  and ga4) through Vizzy's number tool, `read_connected_live`; group 1 first claimed the cf
  meanings through `readLive`. `connector_manifest` stays planned: manifests live in code, with no
  store.
- **Not metered** (owner, 21 Nov): every plan can connect. A plan hook comes later if a connector
  gets costly.
- **Self-hosted copies.** `connectors-vault-key` is a core secret. The `backend` step now reads each
  core secret's IAM policy and gives the backend access to any added since it last ran, which before
  failed the next rollout with `Error resolving secret version`. `docs/self-host.md` has Connected
  data and the upgrade note: existing copies run `--apply core`, then `setup.sh ttl` once.

### Group 2: Sign in with Google and Search Console

Switches, `"false"` in the Connectors group, empty in `.env.example` and kept off by
`npm run selfhost`: `CONNECTOR_SEARCH_CONSOLE_ENABLED` (needs `CONNECTORS_ENABLED` and a Google
client) and `CONNECTOR_GOOGLE_REVOKE_ENABLED`. Settings, by name only in the public repo:
`CONNECTOR_GOOGLE_CLIENT_ID`, `CONNECTORS_OAUTH_ORIGIN` and the secret `CONNECTOR_GOOGLE_CLIENT_SECRET`.
The screens (Listing, Connected, the site picker) wait for the mockups; everything they call is
built. Grounded in Google's "Using OAuth 2.0 for Web Server Applications" and the Search Console
API reference, read through the Developer Knowledge MCP.

- **The client lives in an identities project of its own**, never the app project, so the app's own
  admin sign in (Firebase Auth) is never put through Google's app verification or limited to test
  users. While that project's consent screen is in testing, Google ends each sign in after 7 days,
  so dev connections need reconnecting weekly until it is published. `webmasters.readonly` is non
  sensitive (checked in the console on 21 Nov), so Search Console's Sign in can go on in prod after
  Google's brand check alone.
- **The flow:** authorization code with `access_type=offline` and `prompt=consent` (a refresh token
  on every sign in), one scope per connection, no `include_granted_scopes`, PKCE S256 (documented by
  Google for installed apps; the dev check confirms the web client accepts it, and the bindings
  below hold without it).
- **Four bindings, all checked before a code is swapped:** a state signed with the vault's own state
  key (`connector-state-v1`) naming brand, connector, admin and a nonce, 10 minutes; this attempt's
  httpOnly cookie, its name from the nonce so two tabs never clash, holding the nonce and the PKCE
  verifier, SameSite=Lax (Strict would drop it on Google's redirect back) and path scoped to
  `/api/admin/connectors/callback`; a single use record in the new regional
  `data_connection_states` (id the nonce's SHA-256, `usedAt` set in a transaction, then deleted,
  `ttlAt` a Date for the TTL that `setup.sh ttl` turns on); and PKCE. The X and LinkedIn flows never
  consume their state; this one does. Another brand's state, another admin's, another browser's
  cookie, an expired or replayed state are each refused and tested.
- **Routes.** `POST /api/admin/connectors/[connectorId]/start` is a same-origin admin request
  (`integrationsAdmin`) answering Google's address and setting the cookie. `GET
  /api/admin/connectors/callback` has no origin check because Google's redirect is cross-site; it
  uses `integrationsHopAdmin` (admins only), and sends people back by path only, never built from the
  request's host, to the connector's Listing page with `status` and `reason`, with no code or token.
  `CONNECTORS_OAUTH_ORIGIN` pins the redirect address; a production server without it refuses to
  start (fail closed), and a local run uses the request's origin.
- **After the swap** the granted scope must be exactly the one asked for (one missing or one extra
  is refused), a refresh token must have come, and the connector's verify request must pass, before
  anything is saved. Every refusal has plain words (`SIGNIN_REASONS`).
- **A site is picked after signing in.** A sign in reaches every site the Google account sees, so a
  new connection is saved with no account and reads nothing until an admin picks one from
  `sites.list` (unverified sites left out, at most 200), through `GET` and `PUT
  .../connections/[id]/accounts`. The pick is checked against what the sign in sees then, refused
  when another of the brand's connections reads that site, and recorded as `account_picked`.
  Signing in again for a connection (`start` with its id) keeps its site, grants and history.
- **The token keeper** (`src/lib/connectors/tokenKeeper.ts`), modelled on GitLab's refresh: refresh
  5 minutes early, only under a 30 second lease on the record (as `claimSignal`); compare-and-set on
  the sealed access token; keep the refresh token when Google sends none; on `invalid_grant`, read
  the record again inside the write and mark it broken (`signin_refused`) only if nobody saved a new
  token meanwhile; a 5xx, 429, timeout or network error is soft and the current token is used while
  it works; `invalid_client` is this copy's setup and marks nothing.
- **Disconnect deletes the tokens; revoking at Google sits behind
  `CONNECTOR_GOOGLE_REVOKE_ENABLED`, off** (owner, decision 2): Google's revoke ends every grant that
  Google account gave the app, so it can cut off another brand, the problem ADR-0006 found with X.
  The purge revokes behind the same switch. The help words say how to remove access in a Google
  account.
- **Search Console.** Hosts `searchconsole.googleapis.com` and `oauth2.googleapis.com` only. Google's
  reference writes the paths under `www.googleapis.com/webmasters/v3`; the same paths answer on the
  API's own host, which the dev check confirms. Live reads: `searchAnalytics.query`, web results,
  finalized data, by date, page or query, at most 93 days and 100 rows; pages cut to their paths and
  rows for one path added together. Lag 3 days, Pacific time dates. Meanings `searchClicks`,
  `searchImpressions`, `searchCtr` and `searchPosition`, claimed by `data_connection`. Google's error
  reasons tell this copy's setup (API not on), a quota and a site the account can't read apart.
- **Help.** Generated words now cover signing in: which account, the unverified warning, the 7 day
  testing limit, Google's limit of 100 sign ins per Google account for one app (the 101st quietly
  ends the oldest), reconnecting, removing access, and every reason a sign in didn't finish.
- **No index change**: states and connections are read by id or equality (shape tests). Self-hosted
  copies follow "Connect Google data on your own copy" in `docs/self-host.md`; there is no selfhost
  step for the identities project yet.

### Group 3: Share access, Google Analytics 4 and Vizzy

Switches, `"false"` in the Connectors group, empty in `.env.example` and kept off by
`npm run selfhost`: `CONNECTOR_GA4_ENABLED` (needs `CONNECTORS_ENABLED`, and the identities project
or GA4's Sign in), `CONNECTOR_GA4_SIGNIN_ENABLED` (GA4 by Sign in, with the Google client) and
`CONNECTORS_CHAT_ENABLED` (needs `CONNECTORS_ENABLED`; addon `vizzy`). One
new setting, by name only in the public repo: `CONNECTORS_IDENTITIES_PROJECT`. No new collection,
index, rules or dependency. The screens (Share access steps on the Listing, Check access, the
property picker) wait for the mockups; every route they call is built. Grounded in Google's IAM docs
(projects.serviceAccounts create, delete and list; iamcredentials generateAccessToken; the IAM roles
reference; service account quotas) and the Analytics Admin and Data API references, read through the
Developer Knowledge MCP.

- **One Google address per connection** (`src/lib/connectors/shareAccess.ts`). Share access makes a
  service account for that one connection in the identities project, so removing one brand's access
  never touches another's, and Disconnect can delete it outright. Its account id is `ygc-` and 20
  random characters (Google's rule: 6 to 30 characters, `[a-z]([-a-z0-9]*[a-z0-9])`); it never holds
  the brand, because the admin pastes the address into their property. The description names the
  connection, a one way brand tag and a one way copy tag (SHA-256 prefixes of the tenant id and of
  `GOOGLE_CLOUD_PROJECT`), so the operator purge can find a brand's leftovers and never takes
  another copy's addresses for them when two copies share an identities project; an address with no
  copy tag is never deleted as a leftover. Only the identities project's operators can read it.
  Each copy should still have an identities project of its own, because the quota is per project.
- **Least privilege.** The app's runtime account holds three roles on the identities project only:
  Create Service Accounts (`iam.serviceAccounts.create`, `get`, `list`), Delete Service Accounts and
  a custom role with only `iam.serviceAccounts.getAccessToken`; not Service Account Admin or Token
  Creator. The addresses get no roles of their own. Calls are the app's own, with its token from
  `google-auth-library`, through `security/ssrf.ts` safeFetch to `iam.googleapis.com` and
  `iamcredentials.googleapis.com` only, with no redirects, on 443, a timeout and a capped body.
- **Tokens last 300 seconds and are never stored.** `generateAccessToken` with the connector's one
  read scope and `lifetime: "300s"`, on `projects/-/serviceAccounts/{email}` (the wildcard Google
  requires), kept in the server's memory until a minute before they run out and forgotten on
  disconnect. A shared connection keeps no sealed secret; its record holds the address
  (`serviceAccount {email, uniqueId, createdAt, deletedAt}`).
- **Check access retries.** IAM reads are eventually consistent and Google says a new account can
  take 60 seconds or more to work, so minting a token for an account younger than 10 minutes retries
  after 1, 2 and 4 seconds, then answers `share_pending` ("Google is still setting up this
  connection's address"), which leaves health alone. `POST .../connections/[id]/access` lists what
  the address sees for the picker and checks the picked one, recorded as `access_checked`. Nothing
  visible is `share_not_visible` ("We can't see your property yet"), which marks it broken.
- **Starting share access** is `POST /api/admin/connectors/[connectorId]/share`, admins only. A brand
  with a shared connection still waiting for its property gets that one back, and making addresses
  is limited per brand (3 a minute, 10 an hour), so the project's quota isn't spent by double
  clicks. That limit lets a request through when its store fails, so a brand also holds at most 5
  addresses per connector (`SHARE_ADDRESS_CAP`: connected ones, plus disconnected ones a failed
  delete left at Google), counted by equality queries; past it, `share_limit` says to disconnect one
  or sign in with Google. One brand can't fill the project every brand shares. A shared connection's failures read in its own words: a refused token or property is
  `share_not_visible`, an API or permission missing in the identities project `share_unconfigured`.
- **Quota plan and fallback.** A project holds a limited number of service accounts (100 by
  default; deleted ones don't count). The owner asks Google for more on the identities project. A
  full project answers `share_quota`, which says so plainly and offers Sign in with Google.
- **Self-hosted copies.** Without `CONNECTORS_IDENTITIES_PROJECT` the share access method is not
  offered (the registry's readiness check), which is how a copy without one behaves; Sign in with
  Google still works. `docs/self-host.md` says how to set one up. A selfhost add-on is a follow up.
- **Disconnect deletes the address** at Google after the disconnect is saved, by its unique id, so a
  later account with the same name is never touched; already gone counts as done. A failed delete is
  recorded as `cleanup_failed` and the address stays on the record. The address's entry in the
  property's users stays until the admin removes it; the help says it does no harm.
- **The purge reconciles.** `scripts/connectors-purge.ts` deletes each purged connection's address,
  lists YouGrow's addresses in the identities project and deletes the brand's that no live
  connection owns (a crash between making an address and saving its connection, or a failed
  delete). `--addresses` does only that, plus disconnected connections' leftover addresses, and
  leaves every record and its history alone; `--local` never reaches a real identities project.
- **Search Console by share access**: the admin adds the address as a Restricted user. Google
  documents service accounts as Search Console users only for the Indexing API; the dev check proves
  it reads search analytics before prod turns it on.
- **Google Analytics 4** (`google-analytics`, `analytics.readonly`, which Google classes as
  sensitive: Sign in waits for Google's sensitive scope review, share access as a Viewer doesn't).
  The Google client that Search Console's Sign in uses would otherwise bring GA4's Sign in with it
  as soon as GA4 goes on for share access, through an unverified app (Google's warning, the 100 user
  cap, and a risk to the client every Search Console sign in shares). So the manifest's `oauth_pkce`
  names a switch of its own, `CONNECTOR_GA4_SIGNIN_ENABLED`, off, which the registry's readiness
  check and the start and callback routes read; the registry refuses a method switch nothing reads.
  The picker is the Admin API's `accountSummaries.list` (3 pages of 200 at most). Live reads are the
  Data API's `runReport` by `date` or `pagePath` (the path without its query string), at most 93
  days and 100 rows, with `returnPropertyQuota`; metrics are matched by Google's header names;
  `(other)` and `(not set)` rows are left out; thresholding, sampling, a property low on tokens and
  days not yet final each become a note. Lag 2 days, in the property's time zone. Meanings
  `ga4Sessions`, `ga4ActiveUsers`, `ga4Views` and `ga4KeyEvents`, claimed by `data_connection`.
- **Vizzy reads, never manages.** `GET /api/agent/connectors` and `POST /api/agent/connectors/live`
  go through `src/lib/connectors/agentGate.ts`, a copy of `resultsAgentGate`: the switch (503 when
  off), the signed canvas token (the brand comes only from it) and 10 a minute, 60 an hour per brand,
  because each read spends the provider's quota. Vizzy reads for the token's person: anything but
  admin reads as a member, so a connection needs `{to: "agent:vizzy", can: "read"}` (403
  `no_agent_grant` without it) and, for a member, the members grant (403 `no_read_grant`). The list
  shows only granted connections and says only that others aren't shared. A read is the people's
  bounded read; every number comes with its meaning and nothing else in an answer is a number. Each
  read is logged as `read` by `agent:vizzy`, kept off the record's recent list
  (`ActivityWrite.recent: false`) so Vizzy never pushes an admin's changes off the Connected view.
- **Vizzy's tools** `list_connections` and `read_connected_live`: a pure client and a thin ADK
  wrapper, the brand only from the session token, input checked before any call, and a system
  instruction to read numbers by their meaning and lag, say plainly when it has no access and that an
  admin can allow it, and never claim a change. Tools change only with a Vizzy redeploy (ask first);
  the ontology names `read_connected_live` as `data_connection`'s number tool.
- **Help.** Generated words cover share access (what is kept, Check access, why it may be hidden,
  what Disconnect leaves, the Workspace sharing message), Google Analytics and letting Vizzy read,
  and the troubleshooting quotes.

### Screens

Built from the approved Design canvas (Browse, the Search Console and Cloudflare Listings, the
picker and Connected), in the app's own Tailwind. Every screen calls the routes above, and
Cloudflare's Listing adds one, the token check below.
Hidden while `NEXT_PUBLIC_CONNECTORS_ENABLED` is off; a connector's card and Listing only while its
own switch is on and a way to connect is ready (the list route already decides that).

- **The Settings tab is Connections again** (owner, 21 Nov), not Integrations: the tab list, the
  breadcrumbs, places, the help pages and the post messages that point there. The rename isn't
  switched, because every message names the tab. Inside it, with the switch on, a layout adds the
  sub-tabs **Accounts** (the GitHub, GitLab, LinkedIn and X panel, unchanged, on the base route every
  callback returns to), **Browse** and **Connected**. `connected` joins the reserved ids. Email
  sending stays under Sending.
- **Tiles show two letters, as the approved screens** (owner, 22 Nov): SC, GA and CF. A manifest
  may give its own (`initials`, two capitals or digits), which a one word name such as Cloudflare
  needs; without it the screens take its words' first letters, leaving out a version number and
  Google in a longer name, and a one word name gives its first two letters.
- **One server read per request** (`src/lib/connectors/screens.ts`, through `listForActor`, so a
  member gets name and health only) feeds the layout's Connected count and the page; changes go
  through the routes and the page refreshes.
- **The Listing** follows the manifest's order: Sign in with Google first, then share access (Make
  the address, Copy, the manifest's steps and role, Check access), or the token fields. Sign in comes
  back to the Listing; a new one goes on to the picker. A token can't be replaced in place (connect
  refuses an account already connected), so Reconnect on a turned down token disconnects it, connects
  the new one and copies its grants.
- **Cloudflare's Listing is token first, as its approved mockup** (owner, 22 Nov; the first build
  typed the Zone ID beside the token). The admin pastes the token and presses Check:
  `POST /api/admin/connectors/[connectorId]/check` (admins only, behind the switch and gate connect
  uses, the vault checked, rate limited per brand) runs the manifest's `accounts` hook,
  `cloudflare.zones` (`GET /client/v4/zones`, which needs Zone Read, at most 4 pages of 50), with the
  token for that one call. Nothing is saved, sealed or logged beyond safe fetch's host and code, and
  the token is never sent back. The admin picks a zone from the list, and Connect checks the token
  against it with the zone probe before saving, as before. A token Cloudflare refuses outright
  (401, or codes 1000, 6003 and 6111) is turned down; one that may not list zones (403, or none
  listed) falls back to a typed Zone ID with a short note, and so does a zone past the 200 listed. A
  token method picks from a list when its manifest gives `pick` (the list's label and that note),
  which needs `hooks.accounts`. Each way to a typed Zone ID has its own words (owner, 22 Nov): the
  manifest's note when the token can't list zones, and "Cloudflare listed more than fit here, so type
  the Zone ID of the one you want" after Type the Zone ID; the field's own hint says only where to
  find it, and the help page says it is typed only when Check doesn't list your zone.
- **Account Analytics Read is asked for too** (owner, 22 Nov, as the approved Listing), beside Zone
  Read and Zone Analytics Read, so later features that read account analytics don't need every
  admin to make a new token. Nothing reads with it today. The manifest rule still holds: its shares
  line says it is asked for now and that nothing is read with it, the steps say the same, and the
  link fills it in with Cloudflare's template key `account_analytics` (from Cloudflare's token
  template docs). The steps also say to include only the site's account under Account Resources.
- **The picker** lists what the sign in or address sees and marks, never blocks, one whose website
  isn't the brand's root domain; with no root domain, or a property whose name doesn't say its
  website, nothing is marked. Cancel on a new connection disconnects it.
- **Connected** shows who connected each connection as You or Someone else, because the record holds
  only a user id and there is no name lookup per brand yet, and a sign in as "Signed in with Google",
  because the Google account's email isn't kept.
- **The help page** `/help/connected-data` (`onlyWhen: "connectors"`) renders the generated words.
  The How to drawer renders it in the browser, so the words now read a pure catalog
  (`src/lib/connectors/catalog.ts`) and `lag.ts`, and a test walks their imports; the Vizzy section
  shows only with `CONNECTORS_CHAT_ENABLED`, passed to the drawer like the other server switches.

### Follow-ups: reads match the provider's own report (2026-11-23)

The owner's dev check found Vizzy's Search Console impressions for "the last 28 days" off the Pages
report, for the home page and for one other page. A read-only review traced
it to the days read and to merging page rows, and found the same kind of gap in GA4 and Cloudflare.
No new switch: these ride the connector switches.

- **The server picks the days, not Vizzy.** A live read asks for a `period` (`yesterday`,
  `last_7_days`, `last_28_days`, `last_90_days`) or explicit `from` and `to`, never both. Each hook
  resolves a period the way its provider's report does, in the provider's time zone
  (`src/lib/connectors/period.ts`; a stream's `timeZone` in its manifest where it is fixed, and
  "today" from `Intl.DateTimeFormat` in that zone). Explicit days are capped at the provider's last
  complete day with a dated note. Every answer returns `period {from, to, timeZone, finalThrough,
  words}`, `totals` where the provider gives them, `more` when rows were left out, each note once,
  and the connector's id and name for a source line. The stream's lag stays in `list_connections`
  and on the screens, no longer repeated in each answer. A read by day keeps the latest days when it
  cuts. An optional `page` filter (one path) works where a stream lists it (`liveFilters`): GA4
  matches it exactly, and Search Console on every host of the site, keeping each host a row of its
  own.
  Vizzy's read row in the activity log keeps the stream, grouping, days read, limit, period and
  whether a page filter was used, never a number or the page.
- **Search Console.** A probe grouped by date over the last 10 days with `dataState: "all"` reads
  `metadata.first_incomplete_date` (either spelling); the day before it is the last complete Pacific
  day (the newest day listed without it, yesterday with nothing listed). Google documents that date
  as the first day still being collected, not as the report's boundary, so the dev check compares
  the days read with the report's Dates tab. Reads use `dataState: "all"` ending on that day, as the
  report does, and `rowLimit` 1,000 before page rows for the same host and path are added together;
  different hosts stay apart (`host` beside `page`, which stays the path and the join key), and a
  merged row says how many addresses it adds up (`merged`, a meaning of its own that no manifest
  lists). A read for one page asks for `page` beside its grouping, so a read by day or search for
  `/` gives a row per host too, never www and the bare host added together. The report's headline
  totals (clicks, impressions, click rate, position for the site) come from the same query with no
  dimensions, except for one page (its rows are by host) and settled reads; if that query fails,
  the rows stand with a note. Google finishes a day 2 to 3 days later and the read doesn't ask
  which, so the note on those days says they "may not be final yet". `settledOnly` reads final
  numbers only, for Connectors 2.
- **GA4.** A period goes to Google as its relative dates (`28daysAgo` to `yesterday`), which Google
  resolves in the property's time zone; the answer's `metadata.timeZone` names it. Explicit days whose
  last one isn't over there are read again ending yesterday. `metricAggregations: TOTAL` and
  `rowCount` give the totals (users counted once) and a "lists N, shows the top M" note. Pages group
  by `unifiedPagePathScreen` with views, active users and key events (Pages and screens), web paths
  only: an app's screen class (`MainActivity`) isn't a page, so it is left out with a note. A new
  `landing` grouping by `landingPage` with sessions sends no filter, as the Landing page report's
  table doesn't (only its chart leaves out `(not set)`), so its totals and `rowCount` are the
  report's; the `(not set)` row is left out of the rows instead. It joins on page
  (`LIVE_BY_JOINS`). Days ask for every day with `keepEmptyRows`, and a read by day for one page
  asks for that page's views, active users and key events, never sessions, which by page match no
  report (one page's sessions come from `landing`).
- **Cloudflare.** Requests, page views (successful HTML responses) and visits come from end users
  (`requestSource: "eyeball"` on `httpRequestsAdaptiveGroups`), as the dashboard's Traffic tab shows,
  for the days the zone's settings node (`notOlderThan`, `maxDuration`) allows, with Cloudflare's
  documented floor (31 days kept, 30 a request) when the settings can't be read. Older days come
  from `httpRequests1dGroups`, which count all traffic, with a note naming them. Unique visitors
  (`uniq.uniques`, what the Free plan's dashboard shows) come from the daily totals. Totals for the
  period come from the same datasets with no dimensions, as the dashboard's: unique visitors always
  (daily visitors can't be added up), and end user requests, page views and visits when every day
  read is within their reach. Days are UTC, ending yesterday, and a read that reaches yesterday
  notes the Free plan's 24 hour delay, so `finalThrough` stops the day before. The page
  view filter (`edgeResponseContentTypeName: "html"`, status 200 to 299) and the settings field
  names come from Cloudflare's docs and public queries; the dev check compares a read with the
  Traffic tab set to UTC.

### Follow-ups: Vizzy's connected answers (2026-11-23)

The same dev check showed Vizzy's table as raw pipes on one line, and an answer padded with the
dates it asked for, the freshness fact twice and a line of filler.

- **Tables in the chat.** `MarkdownMessage` reads pipe tables with the blog's own reader, moved to
  `src/lib/content/markdownTable.ts` so the two can't disagree. No new dependency (react-markdown
  and remark-gfm stay out). Unswitched, like the earlier canonical fix: it fixes every chat.
- **Answers in a few lines.** `read_connected_live` takes a `period` and an optional `page`, with
  dates only for days the person named. The connected-data rule says the order: the answer in one or
  two sentences, the period as `period.words` gives it, then a short list or a small table only when
  3 or more rows are compared on 2 or more numbers, a note once, `totals` for totals, and never
  zeros for rows left out when `more` is true. The general format line says the same for numbers.
- **A source line.** The chat reads the connector id from a successful `read_connected_live`
  result on the stream and shows that connector's mark and name, linked to its dashboard (a
  manifest's new optional `home`). Google Analytics shows its linked wide logo, as its branding
  policy asks of a commercial app that shows its data. Names, marks and links come from the
  manifests, never from the stream, and Vizzy's payloads still carry no icon data.

### Follow-ups: connector marks (2026-11-23)

- **Official marks now (owner, 22 Nov),** knowing Google's and Cloudflare's published rules ask for
  permission first. The files, owners, sources and hashes are in `public/marks/NOTICE.md`, and
  `LICENSING.md` keeps them out of YouGrow's licences, with the site's other brand marks.
- **The Cloudflare cloud is a crop, for the owner to clear.** The press kit's `Logos.zip` holds only
  the full logo with the word Cloudflare, no cloud on its own. The icon is that logo cut to its
  cloud with its colours unchanged, and Cloudflare's trademark guidelines say not to modify its
  marks. The crop goes to Cloudflare with the permission request; until then, deleting the
  manifest's `icon` shows CF.
- **The Google Analytics logo links into Google Analytics** (`analytics.google.com`), which its
  branding policy allows, so every source line under a Vizzy answer leads to where the numbers can
  be checked.

---

## ADR-0010 · People (piece B) (2026-11-21)

Context: piece B of the CRM and tiers plan turns Audience into People and adds what a CRM
needs on top of the person record: fields, filters, adding someone by hand, a timeline and
Vizzy's suggestions. It also starts the settings log (piece O part 1) and stops catalog
history being pruned. It ships as one pull request in eleven commit groups, all covered here.
The only Firestore changes are the two composite indexes and the four field exemptions below;
`src/lib/settings/indexes.test.ts` checks every composite query the piece makes has its index,
and the field exemptions. No dependency, rules or infra change. Seven switches, all `"false"` in
`apphosting.yaml` and empty in `.env.example`: `NEXT_PUBLIC_NAV_PEOPLE_ENABLED`,
`AUDIENCE_FIELDS_ENABLED`, `AUDIENCE_FIELD_FILTERS_ENABLED`, `AUDIENCE_ADD_PERSON_ENABLED`,
`AUDIENCE_TIMELINE_ENABLED`, `AUDIENCE_VIZZY_FIELDS_ENABLED` and
`AUDIENCE_VIZZY_ADD_PERSON_ENABLED`, with the settings log, catalog history and the rules that
keep people added by hand needing none. Help: your-audience (with Data model, filters, Add
someone by hand, the timeline and Vizzy and their fields), people, review-and-approvals,
plan-and-usage and connect-your-product.

Owner decisions (build plan decisions 27 to 31, and the answers of 2026-11-20):

- **People in the words people read (group 1, decision 27).** `NEXT_PUBLIC_NAV_PEOPLE_ENABLED`
  (BUILD and RUNTIME, `"false"`) renames Audience to People in the sidebar, ⌘K, the header
  crumbs (also the page label Vizzy is told), page titles, the How to button and help. The
  nav key `audience`, the `/admin/crm` route, the `/api/admin/audience` paths,
  `src/lib/audience`, the contacts collection and the `/help/your-audience` slug keep their
  names, as `programmeWord()` did for programmes.
  - It needs nav phase 3 and the one People list. The list is a server switch, so
    `isPeopleNameEnabled()` is worked out in the admin layout and passed down as a `people`
    prop to the sidebar, ⌘K, the header and `ShellProvider`. People never sits over the
    old Signups and Product users tabs.
  - Help bodies take an optional `people` prop. The `/help` routes, Markdown copies and
    llms-full.txt work it out on the server; the How to drawer renders in the browser,
    where server switches read off, so it passes the shell's answer.
  - Vizzy's Python can't read the switch, so its prompts and relayed messages use words that
    fit both names ("from your list of people"). Any redeploy is safe.
- **The settings log (group 2, decisions 30 and the answer on who changed it).**
  - One version per change in the brand's regional `settings_versions`, with no
    organisation id: piece O reads an organisation's history through its brands.
  - `commitSettingsChange` (`src/lib/tenant/settingsLog.ts`) is the only writer. The setting
    and its version are written in one regional transaction. The setting keeps its `rev`
    and versions have fixed ids (`ss_<hash of brand and subject>_r<rev>`), so a write reads
    two documents by id and needs no index, and a retry never writes a second version. A
    stale rev returns `settings_changed`. Versions are created, never updated or deleted:
    `forTenant` gives them read only.
  - Who saved a version is piece 0's event actor, ids only. Names are looked up when shown
    (`teamMemberNames`, `src/lib/team/names.ts`), and anyone no longer on the team shows as
    "Former team member".
  - Items are archived, never removed: every save goes through `assertNoRemoval`, and a
    type change makes a new item and archives the old one with `replacedBy`. A restore is a
    new version on top.
  - The People and Company field lists (subjects `fields:person` and `fields:company`) live
    in the regional `record_field_lists`, one document per brand and subject. The registry
    lists that store under `settings_version` until the fields are built (group 4), which
    gives it to `custom_field`. The version shape keeps a draft state for piece O; only live
    versions are written.
- **Catalog history kept whole (group 2, decision 30).** No more pruning: every version is
  kept. A new version stores the saver's user id, never their address. The list reads by
  (tenantId, connectionId, rev DESC) with a cursor, and falls back to the old query while
  that index builds. `scripts/scrub-catalog-savers.ts` replaces the addresses already
  stored with user ids, or null (dry run, then `--apply`). Until it runs, an old address
  shows as it is. The version is still written just after the save, best effort, as
  before.
- **Indexes (asks approved with the plan).** `settings_versions (tenantId, subject, rev
  DESC)` and `catalog_revisions (tenantId, connectionId, rev DESC)`.
  `src/lib/settings/indexes.test.ts` checks each new query shape has its index.
  - Field exemptions (approved 2026-11-21): `settings_versions.snapshot` and
    `settings_versions.items` (`indexes: []`), in the shape of piece 0's `ontology_events` and
    `agent_actions` exemptions. Versions are read only by id or by subject and rev, and each
    holds a whole setting, so indexing every option label in it would only cost writes.
- **People added by hand are kept (group 3).** A contact may carry `addedBy` (a team
  member's user id or an agent action's id, when, and from the form, ⌘K or Vizzy) and
  `consent.marketing_email` (state, how, note, who recorded it, when). The kinds are
  `member` and `agent`, matching piece 0's event actors.
  - Being added by hand is a source of its own, keyed on `addedBy`, with no switch:
    turning New person off never lets a sync delete or hide anyone. `summarize` takes it as
    an input: the person is live, tagged `all` and `added:hand`, and active from when they
    were added, and their reach is yes only with marketing email granted, an email address
    (someone added with only a phone can't be emailed) and no brand-wide opt-out. `added:hand` stays internal: the People list has no pill for it (owner, 20 Nov).
  - Every path keeps them: `syncPerson` and the fast path read it from the record inside
    the transaction; the delete branch and the product-only rename skip them; their status
    stays active when a sign-up goes; a later sign-up never replaces a typed name.
  - Tags other writers own (the field writer's `field:` tags and `added:hand`) are carried
    over by every sync and compared with the rest, so a sync never wipes them and never
    writes when only they differ. Field tags are carried only while the person is in Everyone
    (`all`): someone whose last launch goes keeps their values but loses the tags, so a field
    filter is always part of Everyone, and the sync that brings them back rebuilds the tags
    from their values (`repairFieldTags`). The field writer makes none for someone out of
    Everyone.
  - A record holding the team's field values is never deleted by a sync. One that only came
    from products stays, out of Everyone, when its last product user goes another way (the
    product is revoked, the user moves to a new address, or a `pu:` person joins an address),
    as a sign-up contact whose launches went does. Only a product user's erase removes it
    with its values (`erase: true` on `personAfterProductErase` and on the dry run that
    decides whether to erase the history), and that erase also reaches the people the user
    left behind on a move (`forgetLeftBehindPeople`: their `pu:` person, and earlier
    addresses from `person_moves`).
  - **Values follow the person (approved 2026-11-21).** On a product user's address change or
    a `pu:` record merging into an address, the `person_repoint` job first moves the values off
    each record their pending moves left behind (out of Everyone) onto the person they are now,
    through the one field writer (`moveRecordFieldValues`, one transaction): a value goes where
    the new record has none for that field (its own values win; one it already holds just leaves
    the old record), with `record.field_changed` on the new record (source "sync", by the system)
    and one clearing it on the old, both records' field tags in step, archived fields included.
    A value that would push the new record past its budget stays behind, logged as a code with a
    count. Event keys carry both records, the field and the moment, and a moved value is no longer
    there to move, so a retried job writes nothing twice. A record left empty is synced again, so
    one nothing else keeps goes as it would have without values, and its history follows in the
    walk; one still holding a value stays, and the product user's erase still reaches it. A record
    still in Everyone (a sign-up, another product user, added by hand) is still someone in People
    and keeps its values. A sync a product write couldn't make is made by the job first (a record
    left behind still in Everyone while it owes one, `needsSync`, or a new record not there yet),
    then the move is tried once more. Values that still didn't move (a failed transaction, or that
    sync failing again) keep their record's history with them, and the job answers "again" with
    its moves still pending, from the history stores, counting runs on the job (`valueTries`); at
    `MAX_VALUE_TRIES` (5) it settles the moves and logs `move_field_values_left_behind` with a
    count, and the values stay as with a value that won't fit. The timeline shows each value that came with them ("Came with them from
    their earlier record") and not its clearing. No switch of its own: values exist only once
    fields were on, and the job runs only with `ONTOLOGY_PERSON_IDS_ENABLED`.

- **Fields: data and the one writer (group 4, decisions 28 and 30, answer 2).**
  `AUDIENCE_FIELDS_ENABLED` (RUNTIME, `"false"`) is read in `src/lib/audience/peopleFlags.ts`
  with the one People list and, by decision 25, `ONTOLOGY_PERSON_IDS_ENABLED`, so every value
  change is filed under its person. That file imports both flag files, which avoids the cycle.
  - Twelve types (`src/lib/types/recordField.ts`): text, number, currency, date, checkbox,
    select, multi select, status, email, phone, link and team member. Currency is whole minor
    units with the code on the field; a date is a calendar day with no time; a team member is a
    user id, named when shown, and "Former team member" once they leave.
  - One list per brand per object in the regional `record_field_lists`, saved only through
    `commitSettingsChange`, so every change is a settings version. Field ids are `fld_` and 12
    characters, option ids `opt_` and 8. A field is archived, never deleted, and its type is
    fixed once made: a type change makes a new field and archives the old one with `replacedBy`;
    old values stay under the archived field. Options are archived, never removed, too: a restore
    brings back the older version's options as they were and archives any added since, and the
    settings log refuses a save that drops an option, as it does a field. Caps: 100 fields in use, 300 in all, 50 options,
    and the whole list under 200 KB, which keeps it under the document limit and the settings
    snapshot whatever the counts.
  - One writer, `src/lib/tenant/recordFieldWrites.ts`: in one regional transaction it reads
    the list, the record and any agent action, checks each change against the list as read
    there, and writes the dotted `fields.<id>` patch, a person's `field:` tags, one
    `record.field_changed` per changed value (companies too, with no person) and the action's
    decision. It takes an optional `agentAction`, so Vizzy's confirm (group 10) needs no
    rewrite. The record is budgeted at 900 KB. A source scan keeps every other writer off
    `fields`, and `syncPerson` never touches it. An option archived since may stay in a value
    while the record holds it (and an undo may put it back), so the value can still be edited;
    a newly chosen option must be live. The editor shows such an option as no longer in use.
  - Admins change lists and values; members read. Routes sit behind `fieldsAdmin`, in
    `oneViewAdmin`'s order. A stale rev answers 409 `fields_changed`, a broken cap 400
    `field_list_full`.
  - Export and erase whatever the switch says: the whole person export lists values with labels
    and the archived mark; values go with the contact and the company, and their events with the
    history. Company values stay when one of several people there is erased, a gap the registry
    names; a person's export leaves out their company's values.
  - Index ask (approved): `contacts.fields` and `companies.fields` exempt from automatic
    indexing, as `contacts.products` already is.
- **Fields on screen, with the voice chat (group 5, answers 3, 10 and 11).**
  - Fields are managed in Settings › Data model (`/admin/account/data-model`). Its tab is a
    server switch, worked out in the account layout and passed to `AccountTabs`; How to opens
    `/help/your-audience#fields`, and the How to drawer gets `fields` from the shell, as it gets
    `people`. Restoring an older list waits for piece O's settings history screen; the route is
    there.
  - Fields panels on a person's page and on the company panel: admins edit values in place,
    members read, archived fields are hidden.
  - Fields from elsewhere are worked out when shown and never stored
    (`src/lib/audience/readOnlyFields.ts`): sign-up answers from each of the person's sign-ups,
    labelled with their launch, read only because questions are keyed by their text, which
    admins can edit; each product's stage, traits and facts; company enrichment.
  - The voice chat on a sign-up page: B shows a read-only Voice chat field with its summary,
    labelled as sent by the person's browser and unchecked. What was said stays out of
    `loadWholePerson` and is served only by `GET .../everyone/[personId]/conversation`, behind
    `voiceChatAdmin`: admins only, as export is, and only while the Fields panel or the timeline,
    which link to it, is on. Analysing it (a server summary, suggested values,
    themes, brand search) is the later "Voice chat insights" card, after the DPA.
- **Filters (group 6, answer 4).** `AUDIENCE_FIELD_FILTERS_ENABLED` (RUNTIME, `"false"`, needs
  fields) gives the People list a menu for each select, multi select, status and checkbox field,
  and "Everyone in this group" on a person's page (`?group=<connectionId>:<entity id>`). Field
  pills and the group filter share the switch.
  - Each value is a `memberOf` tag the field writer keeps in step: `field:<fieldId>:<optionId>`
    for a select or status and for each option of a multi select, `field:<fieldId>:yes` for a
    ticked checkbox, at most 50 a person. `isFilterTag` accepts them and `group:` tags, whose
    entity ids may hold `.` and `:`. They use the existing (tenantId, memberOf, sortKey) and
    (tenantId, reach, memberOf, sortKey) indexes: one filter at a time, as before. No new index.
  - Counts: the filters route lists the fields without counts and counts one field's options
    with `?field=` when its menu opens, so a page load never runs a count per option.
  - Archived fields and options keep their tags with their values; their pills are hidden, and a
    restore brings them back with nothing to run. No "Added by hand" pill: `added:hand` stays
    internal (owner, 20 Nov). Companies have no filters in B.
  - The tags are written whatever the filters switch says (they are derived and harmless), for
    people in Everyone, and the sync's keep-field-tags rule has no switch. `scripts/backfill-field-tags.ts` rebuilds them
    from stored values (dry run, then `--apply`), for values written without them.

- **New person (group 7, decisions 28 and 29, answers 6 and 8).** `AUDIENCE_ADD_PERSON_ENABLED`
  (RUNTIME, `"false"`) needs the one People list and the person ids (decision 25). Admins add
  someone by hand from a New person button on People, the empty list, and Create in ⌘K (the
  layout passes `canAddPerson`, which opens `/admin/crm?new=person`). Members can't.
  - **Keyed like a sign-up:** the normalised address, or the phone trimmed and nothing more,
    so a later sign-up with the same address or phone joins them. Someone can be added with
    only a phone; the form notes that a later sign-up with an email becomes a separate person.
    Normalising phones is its own decision. A key already held opens that person (200
    `existing`) and writes nothing.
  - **One transaction:** `addPerson` (`src/lib/audience/addPerson.ts`) creates the contact, its
    `record.created` event and, when they agreed, its `consent.recorded` event through
    `writeRecordWithEvents`. The record is group 3's hand-added summary (tagged `all` and
    `added:hand`, live, active from now), with the address's opt-outs read first,
    `needsSync: false`, no launches, `addedBy` (member, user id, when, form or palette) and the
    company a work address matches. It is never enriched (enrichment needs a confirmed
    sign-up) and never on a launch's Signups tab. Field values are checked against the list
    first and set through the one writer once the person exists.
  - **Ways to agree:** Told me in person, Signed a form, Replied by email, and Other, which
    needs a note (`in_person`, `signed_form`, `email_reply`, `other`). Kept on the record as
    `consent.marketing_email` (granted, how, note, who by user id, when) and as a
    `consent.recorded` event, which is the proof. Reach is yes only with it and no brand-wide
    opt-out. `PATCH .../everyone/[personId]/consent` records it later for someone added by hand
    only; anyone else answers 409 `consent_elsewhere`, because their consent comes from their
    launch or product (piece F decides the rest).
  - **Can email** on someone added by hand means the team recorded that they agreed. No send
    path reads them yet: journeys and broadcasts reach people added by hand with lists (piece
    E). The form, the list ("Yes, recorded", "Not yet") and the person's page say so.
  - **Withdrawing is in B (approved 2026-11-21); piece F still owns consent for every
    channel.** `POST .../everyone/[personId]/consent/withdraw` (`{ note? }`, admins only, behind
    `AUDIENCE_ADD_PERSON_ENABLED` with the person ids, in New person's gate order) withdraws what
    the team recorded for someone added by hand: in one `writeRecordWithEvents` transaction the
    entry becomes withdrawn (`how` "withdrawn", who by user id, when, the note) with a
    `consent.recorded` event of state "withdrawn", and reach is worked out again through
    summarize's hand-added input, so what the team recorded no longer counts towards can email
    (a launch or product of theirs still can) and every later sync keeps it. Withdrawn already writes nothing; nothing recorded answers 409 `nothing_to_withdraw`,
    anyone not added by hand 409 `consent_elsewhere`, another brand's person 404. Recording
    agreement again is the same PATCH as the first time. The person page's Consent card has
    **Withdraw** for admins (members see the state), the list says "Withdrawn", the timeline
    shows it, and export and erase cover the entry and its event (the person's export and erase
    reach `contacts.consent` and every consent.recorded row; the registry's `consent_record` said
    planned until ADR-0043 built it with those paths). Consent from a launch or a
    product is untouched: that stays piece F's, and for someone who also joined a launch or uses
    a product the confirm says that agreement still stands (`withdrawElsewhere`).
  - **The plan's people:** the form reads piece A's `checkAllowance` and says when under 1% of
    the limit is left or it is passed. It never blocks (gates guide, never lock).
  - Rate limited per admin; export and erase cover `addedBy`, the consent and both events
    whatever the switch says, with no code change.

- **Timeline (group 8, answer 5).** `AUDIENCE_TIMELINE_ENABLED` (RUNTIME, `"false"`) needs the
  one People list and the person ids. It gates the recording as well as the screen: nothing is
  written while it is off, and history starts the day it goes on, with no backfill.
  - **Moves are recorded inside `syncPerson` and `syncProductLink`,** after their commit, so every
    caller is covered (the write hooks, the sweep's owed syncs and daily check, the previous-key
    sync, the owed fallbacks). `src/lib/audience/personMoves.ts` turns a sync's tag changes into
    moves with an explicit list: `launch:<id>` (`sys.launch.<id>`), `product:<id>`
    (`sys.product.<id>`), `stage:<id>:<stage>` (`sys.stage.<id>`; a swap in one product is one
    move, from one stage to the other) and `quiet:<id>` (`sys.quiet.<id>`). Ignored: `all`,
    `launch:any`, `product:any`, `via:*`, `group:*`, `field:*` (the field writer records those),
    `added:hand`, `launches:many` and unknown prefixes.
  - Each move is a `record.field_changed` made by the system at the sync's `changedAt`, keyed
    `move|<personId>|<changedAt>|<tag>`, written in one `appendEvents` batch per sync: a retry
    writes nothing twice. A product's moves carry its product user, so erasing or moving that
    product user takes them along. Best effort: a lost move leaves a gap, never a wrong value.
  - **Never recorded** on a dry run, for a person who was deleted, on the erase path
    (`personAfterProductErase` passes `moves: "skip"`, so no row is written after the history
    it would belong to was erased), or by `scripts/backfill-person-links.ts`, which passes
    `moves: "skip"` so a rebuild never floods timelines.
  - **The read** (`src/lib/audience/personTimelineView.ts`, `GET .../everyone/[personId]/timeline`,
    members can read) pages piece 0's `listPersonEvents` (index `(tenantId, personId, at DESC)`,
    piece 0's) and merges in their sign-ups, launch emails and voice chats between this page's
    oldest event and the last page's, under its own opaque cursor. Each product's own story stays
    on its part of the page, so `personTimeline` is not repeated. A launch joined shows once, as
    the sign-up; a first stage comes with starting to use the product.
  - Export and erase cover the moves whatever the switch says, with no code change: piece 0's
    history erase and export find them by person and by product user. No new index.

- **`productUserId` where `personId` meant a product user (group 9, decision 13 of piece 0).**
  `personPlans.ts` (its parameters and the plan's id), `exportPerson` and the admin folder
  `api/admin/audience/people/[personId]` (now `[productUserId]`; the URLs are unchanged) say
  `productUserId`. The person page route keeps its name, because it serves both kinds of id.
  - **Both names work for a while,** so either side can deploy first: the `person_plan` canvas
    scope takes `productUserId` or `personId` (given both, they must match), and the brief names
    its product user as `productUserId` and as `personId`. Vizzy's tools take
    `product_user_id`; its client reads `productUserId` or `personId` and sends both in the
    plan's scope. Once Vizzy has been redeployed everywhere, a later change drops `personId`
    from the scope and the brief.
  - **Deviation:** the agent route `api/agent/lifecycle/people/[personId]` keeps its segment
    name. Like the person page, it takes a whole person's `ct_` id as well as a product user's,
    so `productUserId` would be wrong for half its callers; the rename reaches what it returns.
  - The chat's `personId` state key stays: it names the person in view, of either kind.

- **Vizzy reads fields and suggests edits (group 10, decisions 31 and answer 7).**
  `AUDIENCE_VIZZY_FIELDS_ENABLED` (RUNTIME, `"false"`) needs fields and not the lifecycle person
  brief. Off in production until the DPA line, like every B Vizzy part.
  - **Who's open:** `isPersonInContextEnabled()` (the brief, or this switch) decides whether the
    shell's chat names the person in view, and the chat route checks it again, so the id never
    leaves the app otherwise. "Whenever fields are on" is read as this switch: telling Vizzy who
    is open while it can read nothing about them would only send an id. The Ask Vizzy panel offers
    the situation's starters with the brief, and starters about fields without it.
  - **What Vizzy reads:** `GET /api/agent/audience/fields` and
    `GET /api/agent/audience/people/[personId]/fields` (signed canvas token, rate limited, 503
    `unavailable` while off) serve only select, multi select, status, checkbox, number, currency
    and date fields in use, never text, email, phone, link or team member ones, scrubbed of the
    person's name and address (`identityScrubber`), with the fields that already have a suggestion
    waiting. They read the contact directly, so they work for people who only joined a launch or
    were added by hand. Google's Agent Sandbox stays an option for analysis that needs more.
  - **Suggestions:** the `person_fields` canvas kind saves an agent action
    (`person_fields.suggest`, agent `vizzy`) through `proposeAgentAction`: admins only (a token
    without a role fails closed), rate limited, checked against the live list. The proposal holds
    the suggested values under `fields` and a reason of at most 280 characters, scrubbed; the
    basis holds the values it changes from. The dedupe key is the person and a hash of the change
    and its basis: the same suggestion again answers with the one waiting, and a decided one is
    never raised again from the same values. A newer suggestion for a field declines the waiting
    one as `superseded`. Each waits 30 days, then the tick declines it as expired (group 11).
  - **Confirm, dismiss, undo:** `.../everyone/[personId]/proposals` (members read, admins decide,
    behind `vizzyFieldsAdmin`). Confirm goes through group 4's writer with source `agent` and the
    action's move to acted (agent.approved then agent.acted) in one transaction, with
    `expect: basis`: the writer refuses with `stale` unless each field still holds what the
    suggestion was made from, and the route then declines it as stale with a plain message. Undo
    writes `undo.before` back with source `undo`, `expect: result`, and agent.undone; a field
    changed since refuses with `edited_since`. Undo is offered for 7 days. The writer's new
    `expect` map is the only change to it.
  - **Review:** a new kind, `person_suggestion` ("Suggestions about people"), listed from
    `listOpenAgentActions` (piece 0's index on action, state and createdAt). Titles name only the
    brand's own field labels, never the person, their address or a value. The person's page reads
    their actions by equality only.
  - **Vizzy:** Lifecycle Ops gains `people_fields_list`, `person_fields_read` and
    `person_fields_propose`, with rules on what it sees, when to suggest, that a person confirms,
    that it never records consent, and that fields work when the brief is unavailable. The root
    agent's block for the person in view says one person's page and sends their fields there too.
    The tools exist once Vizzy is redeployed; until then and while off, the routes answer
    unavailable.
  - Export and erase cover suggestions whatever the switch says, with no code change: piece 0's
    history export and erase find agent actions by person.
  - **Text fields Vizzy may read (owner's choice, 2026-11-21).** On dev the owner asked Vizzy for
    a Job Title text field and it couldn't see it. A per-field opt-in: an admin ticks "Vizzy can
    read this field" (`vizzyReads`, only on a People text field, off by default) in Data model, and
    Vizzy reads and suggests it like the seven types, always confirmed by a person.
    `vizzyReadsField` (`src/lib/types/recordField.ts`) is the one rule for the reads, suggestions
    and New person drafts. A text value is scrubbed of the person's name and address as stored and
    in words, and cut to 500 characters; Vizzy's text over 500 characters, or holding `[name]`,
    `[email]` or `[id]`, is refused, so a scrubbed value never goes back over the real one. A
    value Vizzy read cut can be cleared, never written over. A proposal over the agent action
    limits answers `too_large`. A restore or Bring back can untick it, never tick it. Once it is
    unticked, confirming sets a waiting text suggestion aside (checked inside the write's own
    transaction), and a New person draft no longer fills the field in.
    Email, phone, link (web addresses often name someone and the scrubber doesn't know them) and
    team member fields stay hidden whatever is set. `AUDIENCE_VIZZY_TEXT_FIELDS_ENABLED` (RUNTIME,
    `"false"`, needs Vizzy's fields) is a kill switch for free text alone: off, the tick can't be
    changed, the checkbox and "Vizzy reads" column are hidden and every text field stays hidden.
    Off in production with the other Vizzy switches until the DPA line. Vizzy needs a redeploy for
    its new words.

- **Vizzy fills in the New person form (group 11, decisions 29 and 31, answer 9).**
  `AUDIENCE_VIZZY_ADD_PERSON_ENABLED` (RUNTIME, `"false"`) needs New person, not Vizzy's fields.
  Off in production until the DPA line.
  - **The draft:** the `new_person` canvas kind saves an agent action (`new_person.draft`) with
    `personId = personIdOf(key)`, the key worked out exactly as New person does (the normalised
    address, else the trimmed phone), so erasing that person finds it. Admins only, rate limited.
    The proposal holds the typed name, address or phone and field values; `clearDetailsOnClose`
    clears them with any decision, and it expires after 7 days. Each request has its own dedupe
    key (a random part), so a dismissed draft never blocks asking again; the same details again
    answer with the draft waiting, and new details for the same person replace it (declined as
    superseded, details cleared). Someone already in People gets no draft, only a link to their
    page.
  - **Never consent:** the request has no place for it and one that tries is refused
    (`consent_not_allowed`); the form starts at Not yet and the admin says how they agreed.
  - **Field values** only of fields Vizzy may read (the seven types, or text fields Vizzy may
    read: see Text fields Vizzy may read), named by label or id, options by label or id; anything
    else comes back to Vizzy as a warning for the admin to type. Names and addresses typed into
    chat pass through Vizzy to fill the form, as they already did whenever someone typed them.
  - **Confirming runs group 7's create:** the card and Review link to `/admin/crm?draft=<id>`,
    the id only. The form loads the draft from the admin-only drafts route and posts to the New
    person route with `draftId` and `via: "vizzy"` (refused without a draft id); after the create,
    or for an address already held, the route moves the draft to acted with only
    `{ personId }` in its result and the details cleared. Two steps, not one transaction: if the
    close were lost, the details still go at expiry. Dismiss declines it and clears the details.
    A draft whose typed address was changed in the form keeps its first person id, with no
    details left in it.
  - **Expiry runs whenever person links are on**, not behind a Vizzy switch: after the people
    sweep, the lifecycle tick calls `expireDueAgentActions`, which declines every action past its
    expiry a page at a time within the run's deadline. That clears a draft's details and sets
    aside field suggestions after their 30 days. A Firestore TTL policy would do it without code
    but needs a gcloud change, so the tick does it.
  - **Vizzy:** the root agent gains `new_person_propose` (adding someone isn't about the person in
    view). Its rules: nobody is added until an admin confirms, it never records consent, never
    asks for details the operator didn't offer, and what it sent is kept 7 days at most.
  - **Review** lists open drafts under Suggestions about people, titled without anything about the
    person. The timeline of someone added from a draft says Vizzy filled in New person for them.

Rollback: turning `NEXT_PUBLIC_NAV_PEOPLE_ENABLED` off (a rebuild) changes only words. The
settings log has no switch and nothing calls it until the fields. Never revert group 3 once
anyone has been added by hand: without the `addedBy` rule the next sync would delete them. Once
field values exist, turn `AUDIENCE_FIELDS_ENABLED` off rather than reverting: the values stay on
the records, and export and erase still cover them. Turning the filters off hides the pills; the
tags stay. If the field writer were reverted, rerun the backfill once it is back. Turning
`AUDIENCE_ADD_PERSON_ENABLED` off hides the form and its routes; everyone added stays. Turning
the timeline off stops recording and hides it; the rows stay and are exported and erased.
Reverting group 9 is safe only while Vizzy still sends `personId` too; after a Vizzy that sends
only `productUserId`, keep the app's scope taking both. Turning `AUDIENCE_VIZZY_FIELDS_ENABLED`
off stops Vizzy being told who is open (unless the brief is on), makes its field routes answer
unavailable and hides suggestions; open ones stay, expire on the tick, and are exported and
erased. Turning `AUDIENCE_VIZZY_ADD_PERSON_ENABLED` off stops new drafts and hides their links; open
drafts still expire on the tick with their details cleared, and erase still finds them. Keep the
tick's expiry once any draft exists. Turning `AUDIENCE_VIZZY_TEXT_FIELDS_ENABLED` off hides every
text field from Vizzy at once; the ticks stay on the fields, Data model can't change them while
it is off, and they count again once it is on.

---

## ADR-0009 · Organisations and plans (2026-11-20)

Context: piece A of the CRM and tiers plan puts an organisation above brands and gives it
a plan, so the hosted service can offer Free, Pro, Ultra and Enterprise later. Nothing
charges anyone yet: billing is piece H. Everything sits behind `PLANS_ENABLED` (server)
and `NEXT_PUBLIC_PLANS_ENABLED` (build time), both `"false"` in `apphosting.yaml`. Off,
every result is exactly as before, which is the self-hosted open core. There is no new
dependency, no Firestore index or rules change, and no Vizzy change.

Owner decisions (2026-11-20, decisions 17 to 21 of the build plan):

- **The organisation record.** `organisations/{orgId}` in the control database
  ((default)), beside `tenants`. It holds a name, the plan id, `planSince`, `brandIds`,
  `ownerIds`, `createdBy` and times, and never any end user's data. The id is
  `org_<first tenantId>`, or `org_<tenantId>_<6 characters>` when a brand split back out
  finds that id taken.
  - **Two-way links.** The organisation lists its brands (`brandIds`) and each brand
    points back (`tenants.organisationId`), so either side can be read alone and
    `--check` can compare them.
  - **The plan copy.** Each brand keeps a read-only copy of the plan, `tenants.orgPlan`.
    About 20 callers of `tenantMayUse` and `monthlyLimit` are synchronous, in crons and
    admin APIs, and already hold the brand record. A join on read in
    `src/lib/tenant/registry.ts` was rejected, because it would add a read to every
    `getTenantById`, including the admin layout's.
  - **One writer.** Only `src/lib/tenant/organisations.ts` writes the three, together, in
    the organisation's transaction. `updateTenantConfig` strips `organisationId` and
    `orgPlan` from any patch. A missing, damaged or unknown copy reads as no plan, which is
    open, never locked. `scripts/backfill-organisations.ts --check` reports drift.
  - **Limits.** A plan change rewrites every brand's copy in one transaction, so `brandIds`
    is capped at 400 (under Firestore's 500 writes a transaction). `ownerIds` is capped at
    20.
- **The catalog.** Five plans in code, `src/lib/plans/catalog.ts`: Self-hosted, Free,
  Pro, Ultra and Enterprise. An organisation record only names one. It is pure and client
  safe.
  - Its source is the tiers table in the CRM and tiers plan, version 15, signed off as
    decision 17. AI credits a month are 50 per organisation on Free, 250 per user on Pro
    and 1,200 per user on Ultra. Allowances are stored so that "per user" can be said
    (`perUser`), and the limit is the number times the organisation's users.
  - Each plan has its features, its allowances (null is no limit) and optional per brand
    monthly caps for the limited features. No plan sets a cap today. Enterprise lists the
    eight Enterprise ids from `src/lib/enterprise/features.ts` (ADR-0007), with limits and
    price by agreement; a brand's own cap carries the agreed number.
  - 2026-11-20, owner: the article autopilot is on Ultra only, not Pro. It drafts the top
    of the Next up list, so it can't run without Next up, and Pro has no Next up. Giving
    Pro Next up would cost margin, and 4 drafts at 45 credits each plus the lookups would
    use most of Pro's 250 AI credits a month. Pro has Vizzy in Edit mode and brand search,
    with no monthly caps. `FEATURE_NEEDS` in `brandAccess.ts` still records the need,
    because a brand's own grant can give the autopilot without Next up: Plan and usage then
    shows "Needs Next up", and the dry runs list it as lost or gained with Next up, never
    as a cap change. A catalog test keeps every plan with the autopilot on Next up too.
  - No price appears on a public page: the help page reads each plan's summary, which
    names none.
- **Resolution order (decision 18).** For a metered feature, `mayUseWith` in
  `src/lib/plans/brandAccess.ts` decides:
  1. `GRANTED_ONLY_FEATURES` still holds a feature back from every plan, unless the brand
     has its own grant.
  2. A brand's own grant adds a feature its plan lacks.
  3. With `PLANS_ENABLED`, the brand's plan copy decides.
  4. Otherwise the brand may use it. No plan, or an unknown plan, is open.

  Monthly caps resolve brand, then plan, then this copy's `FEATURE_MONTHLY_LIMITS`, then
  the default (`src/lib/plans/limits.ts`). The signatures of `brandCanUse`,
  `tenantMayUse`, `monthlyLimit` and `monthlyLimitOf` did not change, and no feature code
  changed. With plans on, `brandCanUse` reads the brand once per call for a feature not in
  every plan, and never for one in `INCLUDED_IN_EVERY_PLAN`.
- **New brands (decision 19).** Every brand made in the app starts an organisation of its
  own, on the plan `PLANS_NEW_ORGANISATION_PLAN` names (a setting, not a switch), with its
  creator as owner. Unset or unknown means Self-hosted, so a copy that turns plans on stays
  open. The route never reads or joins the brand the caller is in, and checks no allowance
  at creation. The reason: the bootstrap claims make every allowlisted user an admin of
  the same home brand (`src/lib/auth/session.ts`), so "the brand you are in" says nothing
  about which organisation a new brand belongs to. Brands are combined or split only with
  `scripts/move-brand.ts`. An in-app join waits for H or M, as an explicit choice offered
  to the target organisation's owners. (Changed by ADR-0015: the narrow in-app join, Bring in
  and Move out, behind `ORGANISATION_JOIN_ENABLED`, with a real `tenant_users` admin row.) The demo seed and the self-host `workspace` step
  give their brand a Self-hosted organisation; in the self-host step a failure is a
  warning naming the repair, not a failed step.
- **The backfill (decision 20).** `scripts/backfill-organisations.ts` gives every brand
  with no organisation one of its own. Existing brands go on Ultra with caps unset, so the
  dry run must show nothing narrower and nothing wider. `--replan <plan> [--from-plan
  <plan>]` fixes a backfill that used the wrong plan.
- **Dry runs both ways.** All three scripts (`backfill-organisations`, `set-plan`,
  `move-brand`) are dry runs until `--apply --by <label>`. Their preview
  (`src/lib/plans/preview.ts`) lists, per brand, the features lost with the data each
  hides, the features gained, and the caps lowered or raised. Applying a change that
  narrows access needs `--allow-narrower`; one that raises a cap or adds a feature, so
  spend can rise, needs `--allow-wider`. They print the project and the settings they read
  from the operator's shell, so the deployment's own `GRANTED_ONLY_FEATURES` and
  `FEATURE_MONTHLY_LIMITS` must be exported first.
- **Gates guide and never lock, with one exception until H or M.** The owner ruled that
  gates guide and never lock. In A a plan exclusion reuses today's denials: the feature's
  screens show their not-included message, its scheduled work stops, and the data it saved
  is kept but out of view (Brand › Competitors shows none, for one). Nothing is deleted.
  This is accepted only because narrowing happens solely through operator scripts, after a
  dry run that lists the hidden data and needs `--allow-narrower`. Before H ships in-app
  downgrades, or M ships in-app plan or role changes, whichever comes first, excluded data
  must become readable again and the not-included notices must link to Plan and usage.
  That is feature code, so A changes neither.
- **Who sees organisation figures (decision 21).** Settings › Plan and usage (the path
  stays `/admin/account/billing`) shows the plan, what it includes and this brand's
  figures to anyone in the brand. The organisation's other brands, their data regions and
  the totals show only to people in the organisation's `ownerIds`, read live from the
  organisation record on every view, or to anyone when the organisation holds only this
  brand. The session's role claim decides nothing about organisations. Another brand is
  read through a system context built from its registry record, counts only, and nothing
  is copied into the control database. With only the UI switch on, the page says plans are
  off, never "coming soon".
- **ADR-0003 P2.** Confirmed by the owner for A: Plan and usage is read only and re-reads
  `ownerIds` live on every view, which meets P2's "re-read live claims" condition, so a
  stale 5-day session cannot widen what A shows. P2 stays open, and a precondition, for any
  in-app plan or role change in H or M: `revokeRefreshTokens` on downgrade, or live claims
  for privileged actions.
- **Allowances.** Counted and shown in A: brands, users, people and live launches. Emails
  and AI credits show "Not counted yet" with the allowance, until their meters exist.
  - Enforced in A: only the brands allowance, inside `move-brand`'s transaction. Users
    waits for M, people for B and J, and live ideas for D. `checkAllowance` and
    `mayAddUser` in `src/lib/plans/usage.ts` are ready for them.
  - Suspended brands count, marked Suspended.
  - Users are counted from `tenant_users` only, once across the organisation's brands.
    Operators who reach the bootstrap brand by claim alone have no row, so they are not
    counted until M.
  - Live ideas show as Live launches until D renames Launches.
- **Enterprise features.** A licence and a plan answer different questions. The licence
  (ADR-0007, piece P) is per deployment and is never stored on the organisation. The plan
  decides between organisations on a copy with plans on, where only Enterprise includes
  the Enterprise ids. With plans off, as on a self-hosted copy, the licence alone decides.
  ADR-0007 expected A to add the plan side as its own function. No Enterprise feature
  exists yet, so A leaves that helper to the first one (piece M), together with one open
  question: the Self-hosted plan lists no Enterprise feature, so a self-hosted copy that
  turns plans on and holds a licence would be refused by its plan unless that changes.
- **Personal data.** `ownerIds`, `createdBy` and the `actor` on `organisation_changes`
  hold Firebase UIDs: pseudonymous staff data, the same kind of value
  `tenant_users.userId`, `tenants.ownerId` and `domain_grants.actorUid` already hold. The
  control plane still holds no end-user personal data (ADR-0002). They are kept for the
  life of the organisation. On a staff erase request, the owner removes the uid with
  `set-plan --remove-owner` and rewrites its `actor` values to `"erased"` by hand, as for
  `domain_grants` today, until piece O brings an erase path. Script actors are operator
  labels from `--by` (`script:<label>`, `backfill:<label>`), which refuse `@` and dots, so
  no email address or domain is stored.
- **The change log.** `organisation_changes` is append only, written in the same
  transaction as each change: `organisation.created`, `plan.changed`, `brand.joined`,
  `brand.left`, `organisation.renamed` and `owners.changed`. Row ids carry a random part,
  so two brands joining in the same millisecond never collide. Piece O may fold it into
  the settings history, or piece 0's event envelope may carry it later.
- **The ontology registry.** A merged first, so piece 0 added the `organisations` and
  `organisation_changes` entries: search kind none (control plane records, no brand content
  or people) and no number path.
- **`billingTier` is deprecated.** It was never read, and it is optional in `TenantSchema`.
  New brands still get `"mvp_free"` (the app, the seed and self-host's `create-workspace`),
  because builds from before plans require it: after a rollback to one, a brand without it
  would make `listAllTenants` throw and every job that loops over brands would fail. The
  writes and the field go together in a later cleanup once prod has run on plans.

Rollback:
1. In the deployment's private settings file, set both switches to `"false"` together and
   roll out one new build (`NEXT_PUBLIC_PLANS_ENABLED` is fixed at build time).
2. Leave `organisations`, `organisation_changes` and the brand fields in place. Off ignores
   them, and nothing is deleted.
3. To turn plans on again, set both switches on, roll out, run
   `backfill-organisations` to catch brands made while off, then `--check`.
4. A backfill on the wrong plan: `backfill-organisations --replan <plan> [--from-plan
   <plan>]` as a dry run, then with `--apply --by <label>`.
5. Rolling the build back to one from before plans also works: its `TenantSchema` ignores
   the new brand fields, and every brand made since still has the `billingTier` it requires.

Room left for later pieces, none of it written yet: settings history on the organisation
(piece O, a `settingsVersion` and versions beside it); legal entities and founder profiles
as children of the organisation (Phase 2, only after a residency decision, since (default)
is the US database); connections owned by an organisation (connectors piece 3, an
`organisationId` on each connection rather than a list here); and the licence (piece P),
which stays with the deployment.

Consequences: with plans on, Plan and usage in organisation view costs, per brand, one
registry read, one people count, one read per live launch (up to 5000) and its
`tenant_users` rows; a cache waits until costs show it is needed. Scripts that call
`tenantMayUse`, such as `scripts/search-backfill.ts`, read the plans switch and settings
from the operator's shell, not the deployment. A crash between making a brand and linking
its organisation leaves an open brand, which the backfill catches.

Where: `src/lib/types/organisation.ts`; `src/lib/plans/` (`flags.ts`, `catalog.ts`,
`brandAccess.ts`, `limits.ts`, `preview.ts`, `usage.ts`); `src/lib/tenant/`
(`organisations.ts`, `liveLaunches.ts`, `control.ts`); `src/app/api/admin/tenants/route.ts`;
`scripts/backfill-organisations.ts`, `scripts/set-plan.ts`, `scripts/move-brand.ts`,
`scripts/lib/operatorCli.ts`; `src/app/admin/account/billing/page.tsx`,
`src/components/admin/plans/PlanAndUsage.tsx`; help `/help/plan-and-usage`;
`docs/self-host.md`; `scripts/selfhost/spec.mjs` (`KEPT_OFF`).

---

## ADR-0008 · The core ontology in code: registry, person ids and the event store (2026-11-20)

Context: piece 0 of the build plan makes the core ontology real in code, so the CRM,
connectors and later pieces build on one model. It ships as one pull request in four parts:
the registry (0a), the search kind rename (0b), person ids at write time (0c), and the event
store with agent actions (0e). The owner answered the open questions in the build plan's
decisions 11 to 26 and approved the plan for piece 0, which this record follows where it
differs from the specs. With every switch off, the only change people see is in search, as
decision 11 approved: the result badge reads "Clipping", the filter group "Scrapbook and
images", and the Search help page lists "Scrapbook clippings and templates", ahead of piece D
renaming the Idea Board screen itself. Otherwise two new server switches ship `"false"`,
nothing calls the event store's writers yet, and Vizzy keeps sending the old search kind name.
No dependency, `firestore.rules`, infra or deploy change.

Owner decisions (2026-11-19 and 2026-11-20):

- **The registry is the source of truth for types and stores.** `src/lib/ontology/registry.ts`
  (not the tenant lookup in `src/lib/tenant/registry.ts`) lists every core type, built and
  planned, by place: the five spine steps (idea, signals, product, customers, support) and the
  rails content, company, partner_agent and platform. Each entry gives its stores, its home
  (control or brand), whether it holds people, its erase and export paths with what triggers
  each, and its search and number decisions.
  - Stores beyond Firestore are listed too: Cloud Storage (six writers, all on the one
    `EMAIL_ASSET_BUCKET`, so each records a residency gap), the write-once audit sink, BigQuery
    (`widget_views`, and the `email_events` and `signups` mirrors), Memory Bank, Agent Engine
    sessions, Mailchimp and Mandrill.
  - Planned types carry the piece that builds them. The founder profile lives on the
    organisation (control plane, personal team), with its residency note (decision 16). Gate,
    data share, partner and provision stay "undecided", which only a planned type may be.
    Piece A merged first, so piece 0 added its `organisations` and `organisation_changes`
    stores, as the built organisation and organisation change types.
  - Gaps are written down, not fixed: social engagement outside a person's erase and export,
    email jobs left by a contact erase, launch deletion leaving email rows and knowledge, counts
    without meanings, catalog history kept to 20, the one asset bucket for every region, the
    BigQuery changelog keeping values after erasure (closed by ADR-0036's sweep), and
    Vizzy's chats.
  - `registry.test.ts` enforces the rules: every erase and export path names a file that
    exports it, every search kind, alias and meaning is claimed by a type, each spine step has a
    type, and all text follows the house style.
  - `docs/ONTOLOGY.md` is generated from it by `npm run ontology:doc`. `doc.test.ts` fails while
    the file is out of date, and `agents:check` reads it as a guide.
- **The coverage test.** `src/lib/ontology/coverage.test.ts`, with `storeScan.ts`, reads the
  source of `src/lib/tenant/**` and `workers/*/src/**` (comments stripped, strings kept). It
  fails when a Firestore collection, or a file that writes to Cloud Storage, BigQuery or Memory
  Bank, has no registry entry, or sits in another database than its entry says. The two calls
  whose collection is chosen at run time are allowlisted with reasons; a new one fails the test.
  The control plane set comes from the registry, so piece A only adds registry entries and
  never edits the test. `AGENTS.md` and the build-a-feature skill say a new collection or file
  store needs an entry, then `npm run ontology:doc`.
- **One event envelope.** `src/lib/ontology/events.ts` holds `EVENT_KINDS`, each `family.what`:
  - email, product, journey and signup kinds, `person_plan.*` (never `plan.*`, which the
    organisation's plan keeps), `social.engaged`;
  - `record.created`, `record.field_changed`, `record.merged`, `record.repointed` and
    `consent.recorded`;
  - the agent trail: `agent.proposed`, `agent.approved`, `agent.acted`, `agent.undone` and
    `agent.declined`. Expiry, staleness and being superseded are declines with a reason, not
    kinds of their own.

  `OntologyEvent` carries the person (the `ct_` id, or null), identity as ids only and never an
  address, the idea credited, the source, the actor (`actorOf` maps every
  `TenantContext.source`), refs and properties. Pure mappers read today's email, product and
  person move rows into it; a click keeps its link's origin and path only. The file needs no
  Node, so client code can import it.
- **`personId` on rows means the `ct_` contact id** (decision 13): `ContactPersonId`, checked
  by `ContactPersonIdSchema`, so a product user's `pu_` id fails typecheck and parse. The older
  product user meaning of the name (the `personPlans.ts` parameters, `exportPerson`, the canvas
  `person_plan` scope, `/api/agent/lifecycle/people/[personId]` and
  `/api/admin/audience/people/[personId]/*`) becomes `productUserId` in piece B.
- **The search kind rename (0b).** The content kind `idea` becomes `idea_board`, which frees
  "idea" for piece D's business ideas.
  - 0a taught the store to read the new name first (`SEARCH_KIND_ALIASES` was
    `{idea_board: "idea"}`). 0b flips `SEARCH_KINDS` and the alias to `{idea: "idea_board"}`,
    so every version from 0a on reads both names. Both search routes accept both and pass each
    kind once, and a delete removes a record under both names.
  - `SEARCH_KIND_IDEA_BOARD_ENABLED` (server, `"false"`) picks the name the indexer writes
    (`storedKindOf` in `src/lib/search/indexer.ts`). Off: Idea Board items are still written as
    `idea`, so nothing moves at deploy. The scheduled search check, about every 10 minutes,
    moves stored items to the name in use, either way. It shares its time between brands and can
    stop part way, so a move can take several checks; `scripts/search-backfill.ts --settings
    <apphosting.<env>.yaml> --apply` moves every brand in one run.
  - Labels follow decision 11: the result badge reads "Clipping", the filter group "Scrapbook
    and images" (its key unchanged), and the Search help page and Vizzy's `search_brand`
    docstring say "Scrapbook clippings and templates". The brand context pack and Next up keep
    "saved idea" until piece D moves the item words to clipping.
  - Vizzy's `search_client.py` knows `idea_board` and `learned` but keeps sending `idea`, which
    every app version takes, so its redeploy rides with piece B in any order.
    `src/lib/search/vizzyKinds.test.ts` keeps its list in step with the app's.
- **Person ids at write time (0c).** While `ONTOLOGY_PERSON_IDS_ENABLED` is on, the `ct_`
  person is written on each new row of `email_sends`, `email_events`, `product_events`,
  `lifecycle_enrolments`, `waitlist_enrolments` and `person_plans`, as it is written.
  - The switch is tied in code to `AUDIENCE_PERSON_LINKS_ENABLED`
    (`isOntologyPersonIdsEnabled` in `src/lib/ontology/flags.ts`), as the one view is, so a row
    never points at a person record that isn't kept. Person links have been on in prod since
    29 Oct (decision 15).
  - Only people connections get a person. Sandbox and revoked connections, rehearsal waitlist
    enrolments, shadow sends and erase rows get none. Every caller hands over the connection it
    already holds, so no write pays an extra read.
  - The person is worked out on the server and never put in Mandrill metadata, which keeps its
    short form well under Mandrill's 250 byte limit. The webhook takes the person from the send
    record or the enrolment, else a sign-up's from the address the email went to, never a
    product user's.
  - `TenantCollection.updateWhere` is a paged, tenant scoped update by query, following
    `deleteWhere`: the tenant predicate is always applied, rows are written by id with no second
    read, and a row deleted between the read and the write counts as gone and is never created
    again. It has its own isolation tests.
  - `scripts/backfill-person-ids.ts` stamps older rows: a dry run by default (`--apply`,
    `--tenant`, `--store`), counts only, never against the emulator. A row is written only when
    its person is missing or different; one that resolves to nobody now keeps its value.
- **A product user's rows follow their current person** (decision 14). When a product write
  leaves a product user with another person, the move is kept in the new regional store
  `person_moves`: `record.merged` when a `pu:` person gains an address, `record.repointed` when
  an address changes or is removed. One move per write (`mv_` from the write's message id), ids
  only, and only its `repoint` marker changes, from pending to done, or to dropped when the
  product user can no longer be a person (erased, or their product revoked).
  - A `person_repoint` job on the email queue (`pr_` per product user and target person) moves
    the rows. It works out the person when it runs, so the newest one wins whatever order jobs
    run in, and checks again before each page and at the end. It works in 20 second slices with
    a saved cursor (the queue's new `again` outcome), then marks the moves done and deletes
    itself. It walks the five stamped stores by product user or sign-up, then the event history
    and agent actions: by the product user, and by the person rows were filed under for a merge
    or a from-person whose record is gone.
  - The lifecycle tick queues again any move pending for over 15 minutes, paging through the
    brand's pending moves by document id. A job that fails three times is deleted rather than
    parked as failed, so its key never blocks that. Switch off: the job drops without writing,
    and no move or job is made. `person_moves` is erased and exported with the product user and
    with either person.
- **The event store and agent actions (0e).** Two new collections in the brand's regional
  database, through `forTenant`: `ontology_events` (append only) and `agent_actions` (one
  record per agent suggestion), as decisions 12 and 22 chose. Regional because the rows are
  personal, and because a record's change must commit with its events, which a Firestore
  transaction can only do inside one database.
  - **The subject model.** Each row is about a subject `{type, id}`: a person, company, idea or
    agent action, keyed `type:id` and mapped to its registry type, plus a separate `personId`
    routing key. A person's timeline is every row carrying their `personId`, which also covers
    an agent action about them. Person only was turned down: company field history, idea status
    history and agent actions with no person would have had nowhere to go.
  - **What is stored, and the timeline merged when read** (decision 24). The store keeps only
    what has no other home: `record.created`, `record.field_changed` (person, company and idea
    fields, with stage, tag and idea status moves under `sys.` field ids), `consent.recorded` and
    the `agent.*` trail. `STORED_EVENT_KINDS` holds that list and the writers refuse any other
    kind. Email, product, journey and sign-up moments stay in their own stores and B5 merges
    them when it reads. The cost: raw product track events drop out after the 90 day time to
    live on `product_events`, while steps, milestones and activation stay on the product user.
    Pointer rows that outlive their source would be a later card. Merges and repoints stay in
    `person_moves`.
  - **The writers.** Only `src/lib/tenant/ontologyEvents.ts` and `src/lib/tenant/agentActions.ts`
    write the two stores. Every write runs in a transaction on `regionalStoreFor`, reads first.
    `@/lib/tenant` exports context level functions only: `appendEvents` (up to 200 rows),
    `writeRecordWithEvents` (a contact create, or a contact, company or campaign patch, with its
    events and optionally an agent action's decision in one commit), the blanking, count, erase
    and repoint helpers, and the agent action functions. The raw transaction helpers stay inside
    `src/lib/tenant`, for B2a's field writes.
  - **Ids and keys.** An event's id is `ev_` and 40 hex of a hash of the brand and its key; an
    action's is `aa_` and a hash of the brand and its dedupe key. Keys hold ids and codes only,
    never an address or a spaced name. A key already stored in the brand is skipped as a
    duplicate, another brand's row throws, and a write tries once more when its create meets a
    row that already exists. A field change's key carries a nonce, so it never dedupes: the
    transaction makes it exactly once. Times are canonical (`toISOString`), so string order is
    time order.
  - **Append only.** A stored event changes in three ways and no other: its `personId` (and a
    person subject) is repointed; an erased field's values before and after are blanked in place,
    with `blankedAt` and `blankedReason`; or it is deleted by an erase. The admin SDK ignores
    Firestore rules, so the repository's type, `src/lib/ontology/appendOnly.test.ts` and review
    hold it. `forTenant` gives both stores as a `HistoryCollection`, reads and the erase's
    `deleteWhere` only, so any other write through it fails typecheck. The test scans the source
    and fails on a mutating call on either store outside the two writers (by property, by a
    destructured name or across lines), a store reached by a string key or destructured from
    `forTenant`, either collection named outside the writers, the repository and the registry,
    the writers' collection constants or `eventRef` used elsewhere, a set, update or delete in
    either writer outside the functions allowed to change a row, agent rows staged outside the
    agent action writer, or a direct import of either writer from outside `src/lib/tenant`.
  - **Agent actions.** States are proposed, approved, acted, undone and declined. Proposed goes to
    approved, acted or declined; approved to acted or declined; acted to undone. Every change
    appends exactly one `agent.*` row in the same transaction (proposed straight to acted writes
    approved, then acted 1 ms later, so newest first reads right). Mode is suggest only; acting
    within limits is a later piece with its own switch (decision 42).
    - Every action needs `expiresAt`, at most 90 days on, and `expireAgentActions` declines past
      ones with the reason expired.
    - Proposing a dedupe key again writes nothing and answers `open` or `decided`. Raising
      something again after a decision takes a new key (`agentDedupeKey` lists the patterns).
    - Signals are references with meaning keys, never free text. Targets are a person, company
      or idea, each a registry type. `requestedBy`, `decidedBy`, `actedBy` and `undoneBy` hold
      ids only.
    - `clearDetailsOnClose` on the record, or `clearDetails` on the decision, clears proposal
      and basis in the commit that acts or declines.
  - **Reads.** `src/lib/ontology/timeline.ts` reads one person's or one subject's rows newest
    first, a page at a time, with an opaque cursor. `src/lib/ontology/agentActions.ts` lists open
    actions per action, so one consumer's backlog never pushes another's out of Review.
- **Erase and export reach both stores whatever any switch says.**
  - A contact's erase removes rows by their person id (before its early return, and again after
    the contact goes), by the `pu:` person id of each product user they link, and a company's
    rows when the company is dropped.
  - A product user's erase removes rows by the product user and by their `pu:` person id
    (`productUserPersonId`, the same hash whether or not that record still exists, so it never
    depends on 0c's switch). It also forgets the history of a person who goes with their last
    product user, decided from the person's sources as the person sync decides, so it holds when
    the record only goes at a later sweep (a sync that failed, or person links off).
  - Deleting a launch removes the idea's rows and the actions about it. An archived field's
    values are blanked in place, never deleted.
  - `exportPerson` gains events and agent actions by the product user, their `pu:` person and a
    removed product-only person. `exportWholePerson` (the People view's export) gains both by
    person id, each row once, at most 5,000 events and 500 actions, with a truncated flag.
  - When a sync removes a product-only person, their history stays, reachable through the
    product user's erase and export (decision 26).
  - Team member ids stay as ids in actor and decision fields and show as "Former team member"
    once the member leaves, as O1 decided for settings history. There is no erase or export by
    member.
  - These reads and deletes are equality only, so they work before the indexes are deployed.
- **Retention.** Both stores are kept until erased, with no time to live and no change to
  `infra/lifecycle/setup.sh` (decision 22). Personal values leave through erase, blanking and
  clearing details; open suggestions close by expiry within 90 days once a consumer runs the
  sweep.
- **The indexes and field exemptions, as approved** (decision 23). `firestore.indexes.json`
  gains exactly these and nothing else:
  - `ontology_events` (tenantId ASC, personId ASC, at DESC): one person's timeline;
  - `ontology_events` (tenantId ASC, subjectKey ASC, at DESC): one company's or idea's history;
  - `agent_actions` (tenantId ASC, action ASC, state ASC, createdAt DESC): open suggestions per
    action in Review;
  - `agent_actions` (tenantId ASC, fieldIds CONTAINS): blanking an erased field in suggestions,
    and its count;
  - `agent_actions` (tenantId ASC, state ASC, expiresAt ASC): the expiry sweep;
  - field exemptions (`indexes: []`) for `ontology_events.properties`, `.refs` and `.identity`,
    and for `agent_actions.proposal`, `.basis`, `.result`, `.undo` and `.signals`.

  Every other query on the two stores is equality only, ordered by document id or not at all.
  The emulator ignores composite indexes, so the five must be READY in each environment before
  the first consumer switch there. Deploying them is the owner's step
  (`firebase deploy --only firestore:indexes --project <your-project>`, which applies the file to
  all three databases).
- **Google's pattern**
  (https://firebase.google.com/docs/firestore/query-data/index-overview, "Indexing best
  practices", read through Google's Developer Knowledge on 2026-11-20):
  - Exempt large map and array fields that are never queried, since they can approach the limit
    of 40,000 index entries per document. Those are the eight exemptions above: values nobody
    queries, some of them personal. `fieldIds` stays indexed because the fourth index needs it,
    and it holds at most 100 ids.
  - An indexed field whose values rise in order between documents, like a timestamp, caps a
    collection at 500 writes a second. `ontology_events` indexes `at` for the timeline, so it
    sits under that cap. That is far above the rate we expect: its rows come from edits, consent
    records and agent suggestions, while email and product traffic stays in its own stores.
- **Switches.**
  - `ONTOLOGY_PERSON_IDS_ENABLED` and `SEARCH_KIND_IDEA_BOARD_ENABLED`: server only, `"false"` in
    `apphosting.yaml`, empty in `.env.example`.
  - 0e has no switch. Nothing calls its writers yet, and a library nobody calls ships without one,
    as O1 does. There is no master kill switch for event writes either: values would then change
    with no event. Each consumer card gates its own writes, and its own call of
    `expireAgentActions`, with its own switch.
  - Every consumer switch that writes person rows (B2a, B4, B5, B6a, B6b) is tied in code to
    `isOntologyPersonIdsEnabled()`, as `isOneViewEnabled` is tied to person links, so merged and
    repointed history follows the person on the timeline (decision 25). Erase and export don't
    need it.
  - Decision 25 also clears the proposed values of any suggestion that is declined or expires.
    The store does that through `clearDetailsOnClose`, which defaults to false, so each proposing
    consumer sets it. Who may approve, decline or undo is each consumer's gate: admins for now
    (decision 28).
- **Rollback, in this order:**
  1. Turn `SEARCH_KIND_IDEA_BOARD_ENABLED` off, then move every brand's items back under
     `idea` before going on: anything left under `idea_board` would never be read or removed by
     the reverted code. Don't count on one search check, which shares 30 seconds a tick between
     brands and can stop part way. Once the switch is off in the deployment's settings and that
     is rolled out, run `npx tsx scripts/search-backfill.ts --settings <apphosting.<env>.yaml>
     --apply` once (it follows that file's `SEARCH_KIND_IDEA_BOARD_ENABLED` and
     `SEARCH_FAMILY_INDEX_ENABLED`, whatever the shell says, ADR-0025), and go on only when it
     ends with no failures.
  2. Turn `ONTOLOGY_PERSON_IDS_ENABLED` off, then wait one delivery drain, so queued
     `person_repoint` jobs drop themselves. A revert with jobs still queued makes the job switch
     in `src/lib/email/delivery.ts` throw for them until they park as failed after three
     attempts.
  3. Only then revert. Once consumers of the event store exist, their switches go off before
     this step too.
  4. Once rows exist, any revert keeps the `person_moves` erase and export lines and 0e's erase
     and export commit, with the repository entries and writers they use, or erase and export
     stop reaching personal data. A full revert of 0e after rows exist needs a one-off purge
     first: written then, asked first, dry run first and run by the owner per environment. The
     indexes can stay, since empty indexes cost nothing.

Known gaps (also in the registry):
- Today's agent paths write drafts with no agent action record: canvas drafts for nine kinds,
  brand notes, learning from a repo, autopilot runs, brand map research and lifecycle AI lines.
  The Agent record piece (decision 42, wave 3) records them behind its own switch. Until then
  "every agent action is recorded" does not hold for them. Since ADR-0026 they are recorded while
  `AGENT_RECORD_ENABLED` is on, from then on, except lifecycle AI lines and person plans
  (decision 2) and the other paths listed under its Not decided here.
- An open new person suggestion for someone not yet in People has no export path. Its details
  clear within 7 days, and erase finds it by person id once they are added.
- Rows about a product-only person whose address changed while `ONTOLOGY_PERSON_IDS_ENABLED` was
  off stay under the old person. The switch tie above stops consumers writing such rows.
- A product user's rows keep their `personId` after a contact erase while
  `AUDIENCE_ONE_VIEW_ENABLED` is off, because the product user is kept then.
- `email_events` is mirrored to BigQuery per region, so `personId` appears there, and the
  changelog keeps it after erasure, as it does for every mirrored field, until ADR-0036's sweep
  replaces it with a random token.
- Erasing a product user also erases rows under their `pu:` person from before a merge the
  repoint job hasn't moved yet. That errs toward deletion, the safe direction.

Owner steps:
- After merge, on dev: sync the settings, deploy the indexes and wait for READY in all three
  databases, then run the backfill: dry run, apply, dry run (stamped 0 and corrected 0).
- Prod: promote with both switches off, deploy the indexes, then a private settings change
  turns on `ONTOLOGY_PERSON_IDS_ENABLED` and after it `SEARCH_KIND_IDEA_BOARD_ENABLED`. Run the
  prod backfill the same way. Once the search switch is on, `scripts/search-backfill.ts --settings
  <apphosting.prod.yaml> --apply` (the file turns `SEARCH_KIND_IDEA_BOARD_ENABLED` on; ADR-0025)
  moves every brand's clippings in one run, instead of some dropping out of search for a check
  or two. Vizzy's search change rides
  the redeploy after piece B.

Deferred:
- Renaming the older product user meaning of `personId` (piece B).
- Every consumer of the event store (B2a, B4, B5, B6a, B6b, 2d, D1, O2b), the timeline view and
  its merge (B5), and wiring `expireAgentActions` into a tick.
- Pointer rows for email and product moments, if the owner wants them later.
- Vizzy sending `idea_board` itself, once every environment runs 0a or later.
- Acting within limits (wave 4).

Consequences: two more regional stores hold personal data, so any new path that removes a
person, company or idea calls `eraseHistory`. Every new collection or file store needs a
registry entry and a regenerated `docs/ONTOLOGY.md`, so piece A and piece 0 rebase on each
other's registry. `person_repoint` jobs share the email queue and run between sends, in the
scheduled drain only: an inline drain inside a request leaves them queued. The fake
Firestore applies transaction writes in order and doesn't enforce reads before writes, so the
writers' tests run through `src/lib/tenant/testing/readsFirst.ts`.

Where: `src/lib/ontology/` (`person.ts`, `types.ts`, `registry.ts`, `storeScan.ts`,
`coverage.test.ts`, `events.ts`, `doc.ts`, `flags.ts`, `personRef.ts`, `moves.ts`,
`repoint.ts`, `backfillPersonIds.ts`, `consent.ts`, `eventBuilders.ts`, `timeline.ts`,
`agentActions.ts`, `erase.ts`, `appendOnly.test.ts`), `scripts/ontology-doc.ts`,
`scripts/backfill-person-ids.ts`, `docs/ONTOLOGY.md`, `scripts/agents-check.mjs`;
`src/lib/tenant/` (`repository.ts`, `ontologyEvents.ts`, `agentActions.ts`, `index.ts`,
`launchDeletion.ts`, `testing/readsFirst.ts`), `src/lib/types/` (`ontologyEvent.ts`,
`agentAction.ts`, `personMove.ts`); `src/lib/search/` (`types.ts`, `indexer.ts`, `sweep.ts`,
`flags.ts`, `labels.ts`), `src/lib/tenant/searchIndex.ts`, both search routes,
`src/components/help/pages/search.tsx`, `agents/root_agent/tools/search_client.py` and
`search.py`; the email, lifecycle and connect writers, `src/lib/crm/eraseWorker.ts`,
`src/lib/connect/erase.ts`, `src/lib/audience/personExport.ts`; `firestore.indexes.json`,
`apphosting.yaml`, `.env.example`, `AGENTS.md`.

---

## ADR-0007 · Open core: the Enterprise boundary, licence keys, licences and the CLA (2026-11-19)

Context: on 2026-11-19 the owner chose open core. The app stays AGPL-3.0, Enterprise
features live in `src/ee` under a commercial licence, and the Node SDK stays MIT. Some
features (single sign-on, user provisioning, field and record level access, audit log
export and retention, retention rules, legal hold) will need a licence key on a
self-hosted copy. This record lays the code boundary and the draft licences before any
Enterprise feature exists, so the lawyer review never holds up the code. Nothing changes
for users: no switch, no Firestore data or index, no new dependency and no Vizzy change.
No Enterprise feature is built yet, so every one of them answers "off".

Owner decisions (2026-11-19):

- **The boundary.** Only `src/lib/enterprise/registry.ts` imports from `src/ee`. Everything
  else asks the registry whether a feature is licensed, so the app builds and runs without
  the folder. Three guards hold it:
  - ESLint: an `import/no-restricted-paths` block over every code file in the repo
    (`ENTERPRISE_MESSAGE` in `eslint.config.mjs`), off only in `src/ee` and the registry.
    It sees import, export from, `import()` and `require()`. It is not part of
    `no-restricted-imports`, which the tenant layer turns off and which misses `import()`
    and `require()`. eslint-config-next already registers the import plugin and its
    resolvers, so there is no new dependency.
  - The source scan, `src/lib/enterprise/boundary.test.ts`. The rule skips a specifier it
    can't resolve, and ESLint ignores `infra`, `agents` and `workers`. So the scan reads
    every code file in the repo with the TypeScript parser (comments never count) and fails
    on any import, require, re-export, import type or `vi.mock` that reaches `src/ee`.
    `eslintBoundary.test.ts` shows the rule at error for files in `src`, `scripts`, `sdk`
    and the root, and absent for the registry and `src/ee` itself.
  - The CI job "Builds without Enterprise code" in `.github/workflows/ci.yml`. It deletes
    `src/ee`, then runs typecheck, lint, the unit tests and the build, beside the verify
    job so a result takes no longer. `agents:check` and the `check:*` steps stay in verify,
    since the guides name files in `src/ee` on purpose. Until Enterprise code lands it
    proves the steps; from then on it is the guard. No test outside `src/ee` reads or
    imports anything in it.
- **The licence key format.** `ygel_<header>.<claims>.<signature>`, each part base64url
  without padding (`src/lib/enterprise/licence.ts`).
  - The header is `{ alg: "EdDSA", typ: "ygel1", kid }`. The kid is the RFC 7638
    thumbprint of the Ed25519 public key, so a key's id comes from the key itself.
  - The claims are `{ v: 1, lid, licensee, seats, features, iat, nbf?, exp }`, times in
    seconds. The signature covers the ASCII text `ygel_<header>.<claims>`.
  - Parsing is strict: 4096 characters at most, the base64url alphabet only, and every part
    must encode back to exactly itself, because Buffer's decoder skips characters it doesn't
    know (the parser in `src/lib/connect/outboundToken.ts` allows that). The signature is
    checked before any claim is read, then the version, the claims' shape, the start time
    (300 seconds of leeway) and the end.
  - Every failure has a reason: `no_key`, `malformed`, `unsupported_alg`, `unknown_key`,
    `bad_signature`, `wrong_version`, `bad_claims`, `not_yet_valid` or `expired`. An expired
    key keeps its claims, so a later screen can say when it ended. Unknown feature ids are
    kept but never match, so a newer key still works on an older copy. The key is never
    logged.
  - The eight feature ids are `sso`, `scim`, `field_access`, `record_access`,
    `audit_export`, `audit_retention`, `retention_rules` and `legal_hold`
    (`src/lib/enterprise/features.ts`). They are written into keys, so renaming one means
    reissuing every key that lists it.
- **The verifier sits in core, not in `src/ee`.** Core must be able to answer "off" with no
  `src/ee`, and the verifier is pure, offline and tested with a fresh key pair on every run,
  so no private key is ever committed. Being AGPL code doesn't change the Enterprise
  Licence: production use of `src/ee` needs a subscription and a key, whatever the verifier
  says. Whether the licence's clause against working around the key check adds anything when
  the verifier itself is AGPL is a question for the lawyer, not a settled fact.
- **Signing keys follow Google's pattern** for asymmetric signing keys
  (https://docs.cloud.google.com/kms/docs/key-rotation): they rotate by hand. Publish the
  new public key first, then sign with the new version, and keep old versions until nothing
  uses them. So `LICENCE_PUBLIC_KEYS` (`src/lib/enterprise/publicKeys.ts`) takes a new key
  beside the old one, and the old one stays until every licence key signed with it has
  expired. The private key lives offline, or in Cloud KMS as an Ed25519 key, and never in a
  repository. The list ships empty, so no key verifies yet; the owner adds the production
  public key in a later commit.
- **`ENTERPRISE_LICENCE_KEY` is a setting, not a switch.** It is never compared with
  `"true"`. It is listed in `.env.example` only, never in `apphosting.yaml`, which holds
  switches. A self-hosted copy keeps it in Secret Manager and names it in its own settings
  file (`docs/self-host.md`, "Enterprise features": create the secret, give the backend
  access, and only then add the line). Empty: every Enterprise feature stays off and
  everything else works. `currentLicence` keeps the signature result for one key string and
  checks the times on every call.
- **Composition.** The registry answers one question: may this deployment run feature X?
  Yes when this build has the code for X and the deployment's key is valid and lists X.
  - It is deployment level and takes no brand or organisation, and its signature will not
    change. It answers in the order `code_absent`, the key's failure, `not_in_licence`,
    `licensed`, and never throws on a bad setting. `EE_CODE` is empty, so today every
    feature answers `code_absent`.
  - Hosted copies carry their own key: hosted dev and prod each get an owner-issued key,
    kept with that deployment's private settings, from piece M (the first Enterprise code)
    on. One code path runs everywhere, with no hosted bypass.
  - Piece A adds the organisation plan check ("may this organisation use X") as a separate
    function in `src/lib/plans`. Callers ask both.
  - `src/lib/plans/brandAccess.ts` stays the per-brand gate for metered features. Piece A
    updates its "the one place a plan or tier check belongs" comment.
  - `registry.ts` and `licence.ts` use `node:crypto`, so they run on the Node runtime only,
    never from middleware or a client component. `features.ts` has no imports, so pages can
    use it. Import the registry as `@/lib/enterprise/registry`; other folders have their
    own `registry.ts`.
- **Seats.** Piece A counts an organisation's users. Piece M enforces a key's seats, and
  adds the grace period after a key expires and the licence status screen.
- **Licences.** `LICENSE` is untouched, so GitHub still detects AGPL-3.0. `LICENSING.md` at
  the root is the map:
  - a copyright and licensor line, YouGrow.AI Limited, as in `sdk/node/LICENSE`;
  - AGPL-3.0-only for everything not listed, the YouGrow Enterprise Licence for
    `src/ee/**`, MIT for `sdk/node/**`, the SIL Open Font Licence 1.1 for each font file
    (with its notice beside it), and ISC for `src/lib/brandMap/packSiblings.ts`;
  - `package.json`'s `license` field is `SEE LICENSE IN LICENSING.md`. The lockfile's root
    entry was edited by hand to match, with no dependency change. If GitHub ever shows
    something other than AGPL-3.0 because of the root file, the map moves to
    `docs/licences.md`.
- **The section 7 permission**, in `LICENSING.md`, is a draft for the lawyer. Anyone who
  combines the app with the code in `src/ee` may convey the result, and make it available
  to users over a network. `src/ee` keeps its own licence, and the Corresponding Source of
  the AGPL parts must still be provided.
- **The YouGrow Enterprise Licence**, version 1 (`src/ee/LICENSE`), is a draft written
  fresh. Read, copy, change, share and test the code freely. Production use needs an active
  subscription and a key that covers at least the number of users. Nobody may remove,
  disable or work around the key check or its limits. Changes stay under it, and code
  outside `src/ee` is not covered. No warranty, and it ends on breach. The governing law and
  the contact are placeholders. New files in `src/ee` start with
  `SPDX-License-Identifier: LicenseRef-YouGrow-Enterprise`.
- **The CLAs.** `docs/cla/individual.md` follows the shape of the Apache ICLA, plus an
  outbound clause: you keep your copyright and grant YouGrow.AI Limited a perpetual,
  worldwide, royalty-free, irrevocable licence to use and sublicense your contributions
  under any licence terms, open source or proprietary. It adds a patent licence that ends
  for anyone who sues over the contribution; you confirm the work is yours to give, you
  answer for work made with AI tools, and it comes as is. `docs/cla/entity.md` has the same
  terms for an organisation and its named GitHub logins, signed by email. A maintainer
  records only an id, the date and the logins in `docs/cla/policy.json`; the signed copy
  stays outside the repository. Every legal text here says "Draft under legal review, not
  yet in force". The AGPL, MIT, OFL and ISC licences already apply.
  - An employer with rights in a person's work signs the entity agreement; the individual
    agreement says so in its opening and in section 5.
  - If a draft's text changes before it is final, it gets a new id (such as
    `individual-v2`) and the policy accepts only that one, so anyone who signed the draft
    signs again. A signature never stands for terms the signer didn't see.
- **The legal chain.** All of today's code was written from the maintainer's own accounts.
  The licensor line, the Enterprise Licence on `src/ee`, the section 7 permission and the
  CLAs' outbound grant all rest on a founder IP assignment of that work to the legal
  entity, YouGrow.AI Limited. It must be signed and confirmed before the first Enterprise
  sale, before any outside contribution is merged, and before the CLA check is made
  required. That is why the maintainer's account is exempt from the CLA, and why
  `CONTRIBUTING.md` says outside pull requests can't be merged until the agreements are
  final and the assignment is signed.
- **The CLA check** (`.github/workflows/cla.yml`, `scripts/check-cla.mjs`,
  `scripts/lib/cla.mjs`):
  - It runs on `pull_request_target` for pull requests to dev and main, and by hand with a
    pull request number. Only the base repository's code runs: the workflow never checks
    out the pull request, so a pull request can't change the checker that judges it. Plain
    `pull_request` was turned down for that reason. The pull request's commits and files
    are read as data through the API, with GET calls only.
  - The token can read contents and pull requests, nothing else. Checkout takes no ref and
    keeps no credentials. There is no `npm ci`, since the checker uses Node built-ins only,
    and no GitHub expression in a run line. It runs on our public repository only.
    `scripts/lib/claWorkflow.test.ts` fails if any of that changes. If code scanning flags
    the trigger, this record is why it is expected.
  - One file per signer, `docs/cla/signatures/<login>.json`, added in the signer's own pull
    request. It holds only the GitHub login, the agreement and the date, and the check
    refuses any other key, so no names or emails creep in. Two people signing at once never
    conflict, and a branch cut before someone else signed never looks like a removal.
  - `docs/cla/policy.json` is maintainer only: the accepted agreements, the exempt logins
    with why (`ygai-jezl`, `dependabot[bot]`, `github-actions[bot]`), the AI coding tools,
    and the organisations. An outside pull request may change nothing in `docs/cla` except
    adding its author's own signature.
  - Trusted reads: the policy and the signatures come from the tip of the base branch (dev
    or main), never from the pull request, so a re-run sees signatures merged since (the
    base commit GitHub records can lag). A dev to main promotion within the repository reads
    at dev's head commit, since everything on dev came through a checked pull request or the
    maintainer. A fork's branch named dev is not a promotion. The only file read from the
    pull request is its author's own new signature.
  - Who is checked: the author, each commit's author and each human co-author. The AI
    addresses and logins come from the policy (`noreply@anthropic.com` and `claude` to
    start; another tool's address is added once a real commit shows it). A commit by one of
    them counts as the pull request author's, and an AI Co-authored-by line is ignored. A
    human co-author is covered through their GitHub noreply address, or through an address
    a covered commit author in the same pull request uses. Otherwise the check fails,
    naming only the short sha, never a name or email. A commit with no linked GitHub
    account fails the same way.
  - It fails closed: a base other than dev or main, a missing or invalid policy, a file it
    can't read, or fewer commits or files than the pull request has (GitHub lists 250
    commits and 3000 files at most). The job summary says in plain words who is missing and
    how to sign.
  - The maintainer override is the ruleset bypass, not code. The check runs once the
    workflow is on main, and stays advisory until a ruleset makes it required.
- **The public list.** `/developers/open-source` gains "What is open and what is
  Enterprise": each part and its licence, the Enterprise features from
  `ENTERPRISE_FEATURES` ("None is released yet"), what only the hosted service offers
  (`HOSTED_ONLY`), and that the app builds without `src/ee`. It sits behind
  `DEVELOPERS_DOCS_ENABLED` like the rest of the page.

Open questions for the lawyer:
- Section 13: is the network wording in the section 7 permission needed, and is it enough?
- Does the Enterprise Licence's clause against working around the key check add anything
  when the verifier itself is AGPL?
- Does Enterprise code that sits unused in a self-hoster's production build count as
  production use?
- Work made with AI tools: is the CLA's clause on it enough, and what does the outbound
  grant cover there?
- Is adding a signature file in one's own pull request a valid way to sign?
- Is a signature made against the draft valid once the text is final, if the text didn't
  change, or should everyone sign again?
- Should an employer's written permission be enough, as in the Apache ICLA, or must an
  employer with rights always sign the entity agreement, as the draft says today?
- The entity agreement's Schedule A and signing block: are they enough, or does it need
  its own execution page?
- How long should signed entity CLAs be kept?
- The governing law and the contact, both placeholders today.

Deferred:
- The fallback alias, with the first Enterprise code (piece M). Once the registry imports
  from `src/ee`, a build without the folder needs an alias for those imports: tsconfig
  `paths`, a vitest alias chosen with `existsSync`, and Turbopack's `resolveAlias` if it is
  adopted.
- Hosted keys, the seat count, the grace period and the status screen (piece M).
- The production public key (the owner), and the tool that issues keys, which lives in the
  private operations repository.
- Making the CLA check required, after the lawyer and the founder IP assignment. At the
  same time, set fork pull request workflows to need approval for all outside
  contributors. A required check matches on its name and on the GitHub Actions app, which
  every workflow shares, so a pull request that adds its own job named CLA could otherwise
  stand in for the real one. The `cla.yml` header says the same.
- Trademark.

Consequences: the CI job without `src/ee` uses runner minutes on every pull request.
Signature files are keyed by lowercase login, so someone who renames their GitHub account
signs again. A pull request over GitHub's listing limits fails the CLA check, so it is split
or merged with the bypass.

Where: `src/lib/enterprise/` (`features.ts`, `publicKeys.ts`, `licence.ts`, `registry.ts`,
`boundary.test.ts`, `eslintBoundary.test.ts`), `eslint.config.mjs`,
`.github/workflows/ci.yml`, `.env.example`; `src/ee/` (`LICENSE`, `README.md`,
`AGENTS.md`), `LICENSING.md`, `package.json`; `docs/cla/` (`individual.md`, `entity.md`,
`policy.json`, `signatures/README.md`), `scripts/lib/cla.mjs`, `scripts/check-cla.mjs`,
`.github/workflows/cla.yml`, `scripts/lib/claWorkflow.test.ts`;
`src/app/developers/open-source/page.tsx`, `CONTRIBUTING.md`, `docs/self-host.md`.

---

## ADR-0006 · Connector security fixes (2026-11-20)

Context: a security review on 17 Nov found these still true for connected accounts
(GitHub, GitLab, X, LinkedIn, LinkedIn Pages) and Mailchimp settings:
- any member of a brand could connect, disconnect or pick repos, and change the brand's
  Mailchimp settings;
- GitLab connections died 2 hours after connecting, because GitLab's refresh token was
  never stored;
- GitHub and GitLab sign-in were not bound to the browser that started them (X and
  LinkedIn already were);
- Disconnect never cancelled anything at the provider.

Reviewing the fixes found four more:
- a brand could claim the shared Mailchimp audience, or another brand's, and so receive
  their unsubscribes, bounces and spam reports;
- disconnecting an X account deleted its `social_subscriptions` row even when another
  brand held it, which wiped that brand's X attribution;
- a token refresh during a publish run wrote the whole connection back, so it could
  bring back an account someone had just disconnected;
- `setTenantGitRepos` wrote onto a connection that a racing Disconnect had removed,
  leaving a partial map the tenant schema rejects, which locked everyone out of the brand.

Decision (one PR, three groups of commits):
- **Admins only.** Connecting, disconnecting, picking repos and changing Mailchimp
  settings need the admin role. Every route under `/api/admin/integrations` goes through
  `src/lib/integrations/admin.ts`: `integrationsAdmin` (origin check, sign-in, then the
  role for anything that changes state) and `integrationsHopAdmin` for the OAuth start
  and callback hops. `src/lib/integrations/routesGate.test.ts` fails when a route skips
  it. The Mailchimp settings `PUT` checks the role in its own route. Members still see
  what is connected, read only, and are told to ask an admin.
- **Sign-in bound to the browser.** Every OAuth hop carries a nonce in its signed state
  that must match a cookie the start set. GitHub (App install and classic OAuth) and
  GitLab now use `git_oauth_state`: httpOnly, SameSite lax, Secure on https, 10 minutes,
  scoped to that provider's callback path. A missing or different cookie goes back with
  `bad_state` before any code exchange. X and LinkedIn already worked this way.
- **Mailchimp only tightens.** A brand can turn `requiresOwnApiKey` on, never off. A new
  audience id is refused when it is the shared audience, another brand holds it (the
  answer never names that brand), the brand has no key of its own, or that key can't
  read the list. Nothing is saved on a refusal, and an unchanged id is not checked again.
- **X attribution.** `deleteTenantSocialConnection` is one transaction that deletes
  `social_subscriptions/{platform}:{userId}` only when this brand is its holder.
- **GitLab stays connected.** The GitLab callback stores the refresh token, sealed with
  AAD `<tenantId>:gitlab:refresh` (`gitRefreshAad`, the pattern of the Mailchimp key
  box), and its expiry. The access token keeps no AAD because the knowledge worker opens
  it. Only the app refreshes, before every use (`src/lib/integrations/tokenRefresh.ts`);
  the worker is unchanged. Before a worker trigger (knowledge ingest, Learn from repo)
  the token must have 90 minutes left: the Job has a 60 minute task timeout and one
  retry, so a retry clones at most about 60 minutes after the trigger and still has 30
  minutes in hand. Every write is compare-and-set on the access token it replaces
  (`swapTenantGitToken`, `markTenantGitReconnect`, `clearTenantGitReconnect`), so
  overlapping refreshes settle on one token and a slower request never marks a
  connection another request has just refreshed. `setTenantGitRepos` is a transaction
  that writes nothing when the connection is gone.
- **The reconnect line.** "This connection needs reconnecting." shows when a refresh was
  refused, the provider rejected the token, an older GitLab connection with no refresh
  token is over 2 hours old, or a social token has expired with no refresh token. Admins
  get Reconnect, which keeps the chosen repos; members get "Ask an admin to reconnect
  it." It is worked out when read (`src/lib/integrations/reconnect.ts`), so older
  connections need no backfill. An uninstalled GitHub App shows in Learn from repo, not
  on this line.
- **Disconnect sticks.** Social token refresh writes are compare-and-set too
  (`swapTenantSocialToken`): a refresh that finds the connection gone stores nothing,
  and the post parks as not connected.

Switches:
- **No switch for these fixes.** AGENTS.md and CONTRIBUTING.md put switches on new
  features, and these repair existing behaviour. The precedent is a2b48e0 (28 Oct, the
  GDPR erase fix), which shipped without a switch after that rule came in on 19 Oct.
  1a8c08f (5 Jul) is history only, because it came before the rule.
- **Revoke on Disconnect is new behaviour**, so it sits behind `CONNECTOR_REVOKE_ENABLED`,
  and X also behind `CONNECTOR_REVOKE_X_ENABLED`, which acts only with the first one on.
  Both are "false" in `apphosting.yaml`, and turning one off again is a config change.
  Revoke runs after the local delete, best effort, with an 8 second timeout, so a failed
  or slow provider still disconnects.
- **A new self-hosted copy.** `npm run selfhost` turns on every switch except its
  `KEPT_OFF` list (`scripts/selfhost/spec.mjs`), and that list holds
  `CONNECTOR_REVOKE_X_ENABLED` with no add-on that turns it on. So a new copy revokes at
  GitLab and on classic GitHub, which end only that brand's token, but not at X until
  its owner runs the two-brand check (`docs/self-host.md`).
- **Revoke policy** (`src/lib/integrations/revoke.ts`, `src/lib/social/revoke.ts`):
  - GitLab: yes, with the refresh token when there is one.
  - The single classic GitHub token: yes, through the one token endpoint, never
    `/grant`, which would end every brand's token for that GitHub user.
  - X: only after the two-brand check passes, because an X account connected to two
    brands may share one grant. That is why X has its own switch. X tokens minted by a
    refresh that finds the connection gone are revoked as well.
  - A GitHub App: never uninstalled, because other brands may use the installation.
  - LinkedIn and LinkedIn Pages: skipped.
  - A token replaced by a reconnect, or a classic GitHub token replaced by the GitHub
    App, is revoked only when it differs from the new one.
- **Classic GitHub revoke is a deliberate exception** to the rule that GitHub access
  goes through the read-only GitHub App. It is allowed because it only removes access.
  The classic OAuth path is to be retired later.

Google's pattern, followed:
- [developers.google.com/identity/protocols/oauth2/web-server](https://developers.google.com/identity/protocols/oauth2/web-server):
  bind `state` to a cookie so the response comes from the same browser. That is the
  nonce cookie.
- [developers.google.com/identity/protocols/oauth2/resources/best-practices](https://developers.google.com/identity/protocols/oauth2/resources/best-practices):
  encrypt stored tokens at rest, revoke tokens that are no longer needed, and keep client
  secrets in Secret Manager. Those are the sealed refresh token, revoke on Disconnect,
  and the existing secrets.
- [developers.google.com/google-ads/api/docs/oauth/credential-management](https://developers.google.com/google-ads/api/docs/oauth/credential-management):
  refresh tokens can be invalidated at any time, so plan for it. That is the reconnect
  line.

Consequences:
- No app path creates a member today: the only `addTenantMember` call adds an admin, and
  home brand claims are always minted as admin in `src/lib/auth/session.ts`. So nobody
  loses access now. Members invited later will ask an admin.
- ADR-0003 P2: its precondition ("before shipping admin-only surfaces") was crossed long
  ago, with dozens of role checks across routes and gates. There is no way to lower a
  role today, so nothing is exposed yet, but a session cookie keeps its role for up to
  5 days after one is lowered. Pieces A and M must revoke refresh tokens or read live
  claims before roles can be lowered.
- These secrets still lack AAD on the global tenant document (every access token, and
  the social refresh tokens), and are not kept in the brand's region. That is
  connectors piece 5.
- PR #46 (connect an already installed GitHub App, finish installs made on GitHub) is to
  be closed and redone on this gate and nonce, behind `GITHUB_APP_LINK_ENABLED` set to
  "false".

Where: `src/lib/integrations/` (`admin.ts`, `providers.ts`, `crypto.ts`,
`tokenRefresh.ts`, `reconnect.ts`, `revoke.ts`, `flags.ts`), `src/lib/social/revoke.ts`
and `tokenRefresh.ts`, the compare-and-set writes in `src/lib/tenant/control.ts`; help
`/help/connected-accounts` and `/developers/connect-your-code`.

---

## ADR-0005 · Sign-ups from a brand's own site go to a launch, with a site key (2026-10-25)

Context: a brand wanted its own "Get the weekly newsletter" box (not our embed) to feed
a newsletter in YouGrow. Three facts shaped the answer. API v2 users (connected-product
users) never get broadcasts or the weekly newsletter: those only go to a launch's
sign-ups, through Mailchimp tags (`waitlist-{id}`, `weekly-{id}`). The public waitlist
sign-up route only takes YouGrow's own form (no CORS; reCAPTCHA when it's on). And each
launch has exactly one journey on both engines (`journey_{id}`, `lcjw_{sha}`), which
takes everyone on the launch when it's turned on.

Owner decisions (2026-10-25), behind `LAUNCH_SITE_SIGNUPS_ENABLED`, off in production:
- **D1**: a newsletter is a launch of its own. Its one journey is the newsletter journey
  (a welcome, then the weekly step). No journey code changes, and the brand's waitlist
  launch is never touched. Rejected: a second journey per launch (both engines, and the
  sweeps that enrol everyone) and skipping journeys (a new "no journey" mark both engines
  must respect, and no welcome email).
- **Site keys**: one per launch, `ygl_…` / `ygls_…`, sealed under `CONNECT_SECRET_ENC_KEY`
  with their own purpose labels (no new secret for self-hosters), routed by the
  control-plane `launch_keys/{keyId}`, separate from `connection_keys` so a site key
  never works as a product key or the reverse. `POST /api/v2/signups`, server to server.
- **YouGrow always confirms**: a site sign-up is unconfirmed whatever the launch's double
  opt-in setting; at most one confirmation per address per launch a day.
- **D2**: the confirmation link opens a page with a Confirm subscription button (POST),
  so mail scanners that open links can't confirm for someone. Existing launches keep
  confirming on the click.
- **D3**: someone who unsubscribed can sign up again; confirming lifts their
  unsubscribe (brand-wide, and the page says so). Spam reports and hard bounces are never
  lifted. Mailchimp won't resubscribe a member it holds as unsubscribed, so they're set to
  pending and Mailchimp asks them once more.
- Unsubscribes stay in YouGrow; nothing is sent to the brand's server for these people.

Where: `src/lib/waitlist/siteKeys.ts`, `siteKeyAuth.ts`, `siteSignup.ts`,
`siteSignupHttp.ts`, `siteConfirmHttp.ts`; help `/help/newsletter-from-your-site`;
developer docs `/developers/site-signups`.

---

## ADR-0004 — Waitlist journeys move to the lifecycle engine (2026-09-24)

Context: a launch's welcome & nurture journey ran on the original waitlist
engine (a job per step in `email_jobs`), while connected products' journeys ran
on the lifecycle engine (versions, test/shadow/live, a lease per person). Two
engines meant two editors, and the original one stranded people when a journey
was paused. Owner decisions (2026-09-24): move fully, staged, one launch at a
time; people part-way through finish on the original engine; nobody ever gets
both engines' emails; new signups during a pause join and wait; people held
over 90 days leave; stranded people are recovered after a dry run; waitlist
sends are capped at 10,000 a day at any time of day and never dropped over a
cap; the owner's launches go first.

Decision (engine move D1–D6, one PR, every part behind a flag off in prod):
- **D1** — the original engine HOLDS a paused or archived journey's steps
  instead of ending them (`WAITLIST_JOURNEY_HOLD_ON_PAUSE`), and stamps each
  person's engine (`signup.journeyEngine`).
- **D2** — a lifecycle journey's audience can be a launch's waitlist (`lcjw_`
  per launch). Waitlist enrolments live in their own collection and due queue
  (`waitlist_enrolments`, two composite indexes) so product journeys are never
  slowed down. The lease/claim/commit/walk loop is shared (`enrolmentRun.ts`).
  Kill switch `WAITLIST_ENGINE_ENABLED` holds, never drops. `LIFECYCLE_MODE_CEILING`
  doesn't apply to waitlist journeys.
- **D3** — parity with the original engine: its renderer, sender, v1
  unsubscribe links, tracking, `signup.*` conditions (its own two-state
  evaluator) and A/B allocation; any-time sending; waits counted from the
  previous step; no hard stop. A converter keeps node, branch and variant ids,
  so each email's history continues. A golden parity suite runs both engines on
  a simulated clock.
- **D4** — the lifecycle editor's welcome-journey mode, one launch → journey
  mapping for every screen, and Vizzy's drafts saved as lifecycle drafts for
  moved launches (`NEXT_PUBLIC_WAITLIST_ENGINE_UI_ENABLED`).
- **D5** — per-launch switching (`campaign.waitlistEngine`: legacy, rehearsal,
  lifecycle) with rehearsal in shadow, a switch with no backfill, a drain that
  retires the original journey, and rollback; a pilot list
  (`WAITLIST_ENGINE_PILOT_TENANTS`, `*` = everyone); the zero-double-send check.
  Amended 30 Dec 2026: rollback turns nothing on. A retired original comes back
  as the launch's emails are on the lifecycle engine, so on only where those
  reach real people, and one nobody ever published stays a draft (drafts no
  longer retire). Whoever is still part way on the lifecycle engine is paused
  and let go from that journey's own page, which the launch links to, and a
  rehearsal waits until nobody is.
- **D6** — retirement as a switch, not a deletion: `WAITLIST_LEGACY_EDITOR`
  (`read_only`, then `retired`) once every launch has moved and drained and 30
  days have passed. The original engine keeps sending whatever is queued, and
  v1 unsubscribe links keep working, permanently. Deleting the dead code can
  wait for a later tidy-up.

Consequences: two enrolment collections to maintain; `journey_step` processing
stays until no jobs remain; readers must go through the launch → journey
mapping (`src/lib/journey/launchJourney.ts`) rather than `journey_{campaignId}`.

---

## ADR-0003 — Admin portal authentication (2026-06-15)

Context: building the admin portal (All Signups dashboard). Founder decisions:

- **Google Sign-In, restricted to the `@yougrow.ai` Workspace** (Google-only — no
  email/password in the UI). Verified via the Google `hd` hosted-domain claim,
  with an optional explicit `ADMIN_ALLOWED_EMAILS` allowlist for external accounts.
- **Claims bootstrap:** access is gated by `tenant_id`/`region`/`role` custom
  claims (a user cannot self-assign them). On first sign-in, an allowed account
  is granted admin on the bootstrap tenant (`ten_vzb`/`us`) via a two-step
  ID-token refresh (mint claims → refresh → session cookie). Per-tenant invites
  that assign claims explicitly are a later (org/RBAC) slice.
- **Session:** HttpOnly `__session` cookie (firebase-admin `createSessionCookie`),
  `verifySessionCookie(checkRevoked=true)`; tenant context derived ONLY from the
  verified claims, never from request input. The session/isolation layer is
  identical regardless of sign-in method. (In production the cookie is `__Host-session` since
  ADR-0052.)

Update (2026-07-05, OWASP audit A07 fix): "Google-only" is now ENFORCED in server
code, not just the login UI + console. `ensureAdminAccess` (src/lib/auth/session.ts)
requires a verified Google identity (`isVerifiedGoogleIdentity`: `email_verified ===
true` AND `firebase.sign_in_provider === "google.com"`) before the allowlist/bootstrap
run — closing a bypass where, if a non-Google provider were ever enabled on the
Identity Platform project, a self-asserted `anyone@yougrow.ai` token could pass the
domain allowlist. The check is bypassed only against the local Auth emulator (the
email/password smoke test). This also separates AUTHENTICATION (verified Google —
universal) from AUTHORIZATION (which tenant/role — the `isAllowedAdmin` allowlist +
claims bootstrap), so a **future self-service model** where verified non-`@yougrow.ai`
Google users create their OWN tenants slots in at the labelled seam in
`ensureAdminAccess` without weakening the auth gate. Reminder: keep Email/Password (and
anonymous) sign-in DISABLED on the prod Identity Platform project as defense-in-depth.

Adversarial review (post-build) findings, all addressed:
- **P0 fixed:** the public web config (`NEXT_PUBLIC_FIREBASE_API_KEY` /
  `_AUTH_DOMAIN`) was never wired into App Hosting, so the deployed client shipped
  `apiKey:"emulator"` and every login failed. Now set in `apphosting.yaml` /
  `apphosting.prod.yaml` (public values, not secrets); the client fail-loud if the
  key is missing outside the emulator.
- **P2 fixed:** added a same-origin (Sec-Fetch-Site + Origin/host) guard on the
  admin mutation route (CSRF defense-in-depth on top of SameSite=Lax).
- **P2 (bounded, tracked):** the 5-day session cookie carries claims that
  `setCustomUserClaims` alone doesn't revoke. No impact today (both roles may
  manage signups; only NEW grants happen). Before shipping admin-only surfaces
  (org/billing), call `revokeRefreshTokens(uid)` on downgrade or re-read live
  claims for privileged actions.

Superseded in part by ADR-0014 (email and password sign-in behind one door).

---

## ADR-0002 — Regional data residency (2026-06-15)

Context: founder wants regional data residency (US / EU / Asia). Validated against
current Google docs — see [REGIONAL-DATA-RESIDENCY.md](./REGIONAL-DATA-RESIDENCY.md).
An earlier sibling app already ran this named-database pattern in production.

| # | Decision | Choice |
|---|----------|--------|
| 1 | **Residency scope** | **Per tenant/brand** — each brand pinned to one region; all its campaigns + signups co-located. Keeps leaderboard/referrals/analytics single-database (the only cheap, atomic shape given no cross-database queries). |
| 2 | **What stays in-region** | **Data at rest only** — Firestore + BigQuery region-pinned; compute stays central (one US App Hosting backend reads all regional DBs) for the MVP. Full regional compute cells deferred until a latency SLA or in-transit/sovereignty requirement. |
| 3 | **Backend structure** | **Named Firestore databases in one project per env** — `(default)`=US (`nam5`), `signups-eu`=EU (`eur3`), `signups-asia`=Asia (`asia-southeast1`), one service account reaching all via `getFirestore(app, databaseId)`. Per-region BigQuery datasets. Not project-per-region. |

**Hard Google constraints baked into the design:**
- A Firestore database's **location is immutable** → `region` is set at tenant creation and never changes (enforced at the tenant write path in Phase 1). This is why `region` is front-loaded into Phase 0.
- **No Asia multi-region** — only US (`nam5`/`nam7`) and EU (`eur3`). Asia is single-region (`asia-southeast1`, ≥99.99% SLA vs ≥99.999% for US/EU).
- **No cross-database / cross-location queries.** Per-tenant residency keeps each campaign in one DB so this never bites the leaderboard.
- **Only one free database per project**; EU/Asia DBs bill from op #1 (Blaze required).
- `getFirestore(app, databaseId)` carries a stale "preview" banner but is GA and proven in the sibling prod app; `db.settings({ databaseId })` does NOT work.

**Control-plane / data-plane split:**
- Control plane = `(default)` DB: `tenants` + `tenant_users` registry (routing/membership metadata, no end-user PII). Read first to resolve `host → tenant → region`.
- Data plane = regional DBs: `campaigns` + `signups` (the PII), in the tenant's region.

**Implemented in Phase 0 (region-ready, all three databases provisioned in dev):** `Region` enum + immutable `region` on the tenant schema; `src/lib/tenant/region.ts` (`REGION_CONFIGS` + non-defaulting `databaseIdForRegion`); parameterized `getDb(databaseId)` with per-id cache; `region` on `TenantContext`/claims; `forTenant(ctx)` routes campaigns/signups to the regional DB and `tenant_users` to the control plane, and **throws if `region` is absent**.

**Founder decisions — RESOLVED (2026-06-15):**
- **Asia region = `asia-southeast1` (Singapore)** (immutable; matches the sibling app and the `gcp.resourceLocations` allow-list).
- **EU = `eur3`** multi-region (5-nines, in-EU).
- **Sovereignty = no** — residency only. Data-at-rest in-region + the `gcp.resourceLocations` org policy is sufficient. Assured Workloads / CMEK deferred unless a contract demands it.
- **Provisioning:** all three regional databases now exist in **dev** (verified): `(default)`@`nam5` (US), `signups-eu`@`eur3` (EU), `signups-asia`@`asia-southeast1` (Asia). `region.ts` has all three `provisioned: true`; `firebase.json` lists all three so `firebase deploy --only firestore` pushes the deny-all rules + composite indexes to each. (Prod: provision the EU/Asia databases there before routing an EU/Asia tenant.)

---

## ADR-0001 — MVP runtime, security posture, tenancy & scoring (2026-06-15)

Context: kickoff. The original product requirements were validated against current Google
Cloud docs (see [ARCHITECTURE-AND-DELIVERY.md](./ARCHITECTURE-AND-DELIVERY.md)).
Four decisions confirmed with the founder:

| # | Decision | Choice | Rationale |
|---|----------|--------|-----------|
| 1 | **Edge security at MVP** | **Firebase App Hosting + app-layer reCAPTCHA Enterprise + App Check** (no edge Cloud Armor yet) | App Hosting already runs behind a Google-managed LB/CDN you can't attach Cloud Armor to. App-layer `createAssessment` uses the *same* reCAPTCHA risk engine. Edge WAF mainly adds pre-compute volumetric absorption + SQLi/XSS rules — low value on a Firestore (no-SQL) MVP. If a public endpoint is later attacked, peel just that route onto raw Cloud Run + Cloud Armor. |
| 2 | **VPC-SC perimeter / CMEK** | **Defer** — no compliance driver yet | Data is encrypted at rest by default. Keep the design VPC-SC-*ready* (Direct VPC egress, scoped SAs) so the upgrade is non-breaking. Revisit on first enterprise/SOC2/GDPR driver. |
| 3 | **Tenant isolation enforcement** | **Application code**, via the centralized `forTenant(ctx)` repository | Firestore Security Rules do NOT protect server-side (service-account) access. Rules are kept as a deny-all backstop. `tenantId` is always derived server-side (host→tenant map or verified `tenant_id` claim), never from a request body. |
| 4 | **Leaderboard scoring** | Per-campaign **`spotsToMoveUponReferral`** (admin-editable integer); `score = amountReferred × spotsToMoveUponReferral`; ties broken by `createdAt ASC` | Honours the founder's "spots skipped per referral" model. `score` stays a small pure integer — we deliberately do NOT fold the Unix timestamp into it (avoids the seconds-vs-ms precision bug and a magic constant). Exact position/leaderboard math is finalized in Phase 2. Time is always integer Unix **seconds**. |

### Runtime / stack
- **Next.js 15 + React 18 + TypeScript 5.6**, Tailwind, Zod, Vitest.
- Deploy on **Firebase App Hosting**; two projects, one for dev and one for prod. Prod uses `minInstances: 1`.
- Firestore accessed via `firebase-admin` (Application Default Credentials; no key files). `firestore-bigquery-export` extension on a **Blaze** project for the analytics pipeline (Phase 2) — the BigQuery *sandbox* cannot stream.

### Data model (from the original data schema)
Root-level collections, all partitioned by `tenantId`:
- `tenants` (global registry — not tenant-scoped; resolved by id / allow-listed origin)
- `tenant_users` (flat user↔tenant associations; role `admin` | `member`)
- `campaigns` (one per waitlist; holds `spotsToMoveUponReferral`, questions, styling)
- `signups` (waitlist members; identity, state flags, referral mechanics, `score`, `answers`, `metadata`)

### Deviations from the provided schema (intentional)
- **`score` semantics:** the schema's example value looked like a folded
  `referrals*K − timestamp`. We store `score = amountReferred × spotsToMoveUponReferral`
  (pure integer) and tie-break by `createdAt` via the composite index
  `(tenantId, campaignId, status, score DESC, createdAt ASC)`. See decision #4.

### Canonical leaderboard query (fixes the index design)
The public leaderboard query is **always status-filtered** to active members:
`where tenantId == X and campaignId == Y and status == 'verified_active' order by score DESC, createdAt ASC`.
This is served by the composite index
`(tenantId, campaignId, status, score DESC, createdAt ASC)` in
`firestore.indexes.json`. No status-less leaderboard index is created (offboarded
/ deleted members never appear on the public board). **Phase 1 TODO:** add a
Firestore-emulator integration test to CI — the emulator enforces composite
indexes, which the in-memory fake cannot, so missing-index regressions need the
emulator to catch.

### Post-review hardening (2026-06-15, from the adversarial isolation review)
- **P0 fixed:** `TenantCollection.create()` now uses Firestore's atomic
  `create()` (rejects if the id exists in *any* tenant) instead of `set()`,
  closing a cross-tenant overwrite/hijack via a guessed id. Regression tests added.
- **P1 fixed:** `next` pinned to `^15.5.7` (CVE-2025-55182 / App Hosting adapter
  block); ESLint isolation rule hardened against computed access,
  transaction/batch/doc/getAll, and bare client-SDK calls, and now bans
  `firebase/firestore` + `@google-cloud/firestore` imports; the test fake now
  models `ignoreUndefinedProperties` and Firestore's missing-sort-field
  exclusion. Lint runs via the ESLint CLI (not the deprecated `next lint`).

### Known limitation — self-referral (Phase 2, accept for now)
The referral engine credits one referral per signup *document*. A determined
user can still self-refer by signing up a second time with a different contact
(`a+1@x.com`, or email-vs-phone on an `EITHER` campaign) using their own link.
Truly closing this needs identity/verification — it's deferred to the **double
opt-in** slice (and reCAPTCHA, currently flagged off). The
`referrerToken === newSignupToken` guard in `creditReferral` is cheap
defense-in-depth only (the new token is always freshly generated). Tracked, not
fixed in Phase 2 slice 1. The leaderboard ranks by `amountReferred` (not the
spots-weighted score) so it stays correct even when `spotsToMoveUponReferral` is 0.

### Open items carried forward
- Confirm exact per-field PII masking spec for the public leaderboard (Phase 2).
- Confirm leaderboard freshness tolerance (enables CDN/rollup caching vs live count).
- BigQuery PII-erasure SLA (a Firestore delete does not erase the BigQuery copy). Settled by
  ADR-0036: deleted documents are anonymised there within 35 hours, or 47 with one failed window.
- **Embeddable widget — per-tenant `frame-ancestors` (deferred 2026-06-16; shipped open).** The widget (`/embed/*`, `/embed.js`) ships with `Content-Security-Policy: frame-ancestors *` and `X-Frame-Options` dropped for that route only (all other routes stay `frame-ancestors 'none'`) — so any site can embed the widget today. Acceptable for MVP: the embed exposes only what `/waitlist/<id>` already serves publicly, and the write path is guarded by reCAPTCHA + double opt-in (worst case is mild signup-form clickjacking, which double opt-in neutralizes). **To do later (gated on real third-party tenants):** restrict each tenant's widget to an approved embed allowlist. Notes for whoever picks this up: (1) this is NOT the same as `tenant.allowedOrigins` — those are the tenant's own Host-routing domains, whereas embed ancestors are the *parent sites* permitted to frame the widget; add a dedicated field (e.g. `campaign.embedAllowedAncestors` or tenant-level). (2) `next.config.ts` `headers()` is static and can't read Firestore per-request, so this needs Node-runtime middleware (firebase-admin is Node-only) or an edge-readable cache of each tenant's allowed ancestors. See `next.config.ts` (`/embed/:path*` header block) and docs/self-host.md ("Embed the waitlist on another site").
