# Marketing section: plan (draft, 30 Dec 2026)

The owner asked for a new Marketing section in 7 parts. Part 1, the **Content Planner**, is built first. Each later part starts only after the owner has seen part 1.

## What already exists, and where it fits

| Already in Agency Care | What it does | Where it fits |
|---|---|---|
| Social Center (`/social-center`) | Facebook/Instagram posts, two approvals, templates, campaigns, repeat schedules, a publishing calendar | The planner hands finished FB/IG content to it for publishing (later) |
| Marketing Center (`/marketing/*`) | Meta ad budgets and ad drafts with two-step approval, creative library, audiences, results | Part 2 (campaign build-up and budgets) builds on it |
| `MarketingBudget` | A budget per month for Meta ad accounts or campaigns | The planner shows a budget on each item and can count it toward one of these |
| `MarketingApproval` | The approval history of budgets and drafts | Reused for the history of content approvals |
| Advertising requests | Agencies ask for ad support | Part 7 (marketing orders for agencies) |
| Marketing materials, POSM, requisitions | Material stock and requests (switched off) | Part 7 |
| Events (CEMS) | Events, guests, tickets, check-in | Part 6 (parties and events) |
| Call campaigns, Meta leads, Marketing Report | Leads and their results | Reports in parts 2 and 4 |
| Task chat (`TaskComment`), @tags, bell + phone push | Conversations with tags and alerts | Reused for the chat on each content item |
| Shared attachments | Private files with access checks | Reused for each item's photos and files |
| `MasterData` | Editable lists | Reused for the content categories |

## The 7 parts

1. **Content & design planner** (now): schedule, copy, photos, visual guidelines, Canva link, approval, reminders, repeat plans, categories, budget, each person's duties and a report per person.
2. **Campaign build-up plan**: a visual plan of a campaign's steps, with budgets per audience (social, website, others). Builds on the Marketing Center budgets.
3. **Video design**: a storyboard (scenes, shots, lines, references) on a content item of type Video.
4. **SEO blog and website planner**: blog topics, keywords and drafts, connected to the company website (needs the website's API or CMS access).
5. **Media**: bloggers, news media and influencers, with contacts, rates and what each one posted.
6. **Parties and events**: marketing work for events, linked to Events (CEMS).
7. **Marketing orders for agencies**: agencies order marketing support. Links to Advertising requests and Marketing materials.

## Part 1: the Content Planner

Marketing › **Content Planner** (`/marketing/content`). It works like Asana: a board, a calendar and a list of each person's duties.

### Views

- **Board**: columns by status. On a phone, one column at a time, chosen with chips.
- **Calendar**: a month by publish date. Each item shows its copy and design due dates.
- **My duties**: what is mine today. Copy due, design due, approvals waiting for me, posts going out today. Overdue items come first.
- **Team**: each team member's duties today, plus what they finished and what is overdue this week. This is the daily-responsibilities report.
- **Repeat plans**: weekly or monthly plans that make the next items automatically.

### One content item

- Title, category, approach (organic, paid, influencer, print/offline, event), channels, and project.
- Publish date and time, copy due date, design due date.
- Copywriter (owner), designer, approver.
- Copy text and hashtags.
- **Visual guideline**: what the graphic must show (size and format, mood, colours, must-haves, don'ts).
- **Canva link**: opens the design in Canva. It shows a preview when the design is shared as "anyone with the link can view".
- Photos and files.
- Budget (amount and note). It can count toward an Ad Budget.
- Chat with @tags (like the task chat), and a history of every change.

### Status

1. Draft
2. Copy ready
3. Design ready
4. Waiting for approval
5. Then either:
   - **Approved**, then **Published** once the post link is pasted;
   - **Changes asked**: it goes back with a note, then to Waiting for approval again.

Cancelled is possible from any step.

### Reminders

These use the bell and phone push. Each one has a switch in the Notification Center.

- Copy due: to the copywriter, the day before and on the morning of the due date.
- Design due: to the designer, the same two times.
- Sent for approval: to the approver. If it is still waiting 24 hours later, the approver hears again.
- Approved or changes asked: to the copywriter and the designer.
- Every morning at 09:00, each person hears what is overdue.
- An @tag in the chat goes to the person tagged, as on tasks today.

### Canva

The app cannot reach Canva on its own. Pasted links and previews work now. A real connection needs:

- a **Canva Connect** app, registered by the company in Canva's developer portal;
- its client id and secret, stored as Cloud Run secrets;
- each designer signing in to Canva once.

After that, the planner could show thumbnails, start designs from the brand templates, and pull the exported image into the item.

### New tables (waiting for the owner's approval)

1. `marketing_content_items`: one content piece. Its columns: title, category, approach, channels, project, status, publish time, copy due, design due, copywriter, designer, approver, copy, hashtags, visual guideline, Canva link, budget, Ad Budget link, plan link, published link, approval times and note, reminders sent, who made it and when.
2. `marketing_content_plans`: a repeat plan. Its columns: the item's fields as a template, weekly or monthly, the days, the time, how many days before publishing copy and design are due, start and end dates, on/off, and up to which day items have been made.

These are reused, with no new table:

- categories: `MasterData`;
- files: shared attachments;
- chat: `TaskComment`;
- approval history: `MarketingApproval`;
- alerts: in-app notifications.

## The GTG monthly plan (owner, 1 Jan 2027)

The GTG Online Marketing Plan 2026 is loaded into the Content Planner from **Repeat plans › Load the monthly plan**. A manager or the Marketing manager loads it. Nothing is written until Load is pressed. A plan of the same name already there is skipped, so loading twice changes nothing. The template is in `api/src/marketing-content/marketing-monthly-plan.ts`.

- **Colours:** the plan's 14 task types are categories, each with its own colour: Stories, Posts, Video, Group shares, Marketplace, Google My Business, Blog, PR / press release, Agency promotion, Price list, Construction update, Investment video, Newsletter and Ads. The 9 older categories stay, in light colours. When categories are kept in Master Data, the missing 14 are added there on Load, with the colour in `metadata.color`. The calendar, the board cards, the plans and the filters draw each item in its category's colour. A plan's day whose card is not made yet (cards are made three weeks ahead) is drawn dashed on the calendar.
- **Positions:** each plan sits under the position of its type of work, and whoever holds the position gets its cards. It moves when the person changes.
  - Marketing manager: Stories, Posts, Construction update, Agency promotion and the Price list.
  - Video Creation: Video, Investment video and the new ad videos.
  - SEO / Website / Email: Google My Business, Blogs, PR and the Newsletter.
  - Online analyst: the new photo ads and the month-end ads results.
  - Graphic Designer: the pictures for posts and ads (their design place moves with the position too).
- **Marketing's jobs only:** Group shares and Marketplace get no plan. For Agency promotion and the Price list, the plan covers Marketing's part (making it).
- **One card per task per day**, e.g. "Stories – project pages · 11". When it is done, the person pastes every link, one per line (up to 30).
- **Working day:** the plans on the first working day, and the investment video on day 25 (the plan's "last week of the month"), move a Saturday or Sunday to the next Monday. Public holidays are not known.
- **Due days:** copy 9 days before, design 7 days before, so each card goes for approval a week ahead, as the plan asks.
- No new table or column was needed.

## Press a day or a position to add work (owner, 1 Jan 2027)

The owner asked for this: "if I click in the day of the month it will open for me to add task or plan for the active plans", and the same for a position on the Team tab. The owner chose a small menu. On a phone it is a sheet from the bottom; on a larger screen it opens beside the press. The menu is `web/src/pages/marketing/AddWorkMenu.tsx`.

- **A calendar day** offers:
  - **New content on this day**: goes out that day at 10:00.
  - **New repeat plan from this day**: starts that day, every week on its weekday. Switched to every month, it uses that day of the month. This is off for a day gone by.
  - What goes out that day: the repeat plans' cards first, then their planned days whose cards are not made yet. Each opens its card or its plan.
  - On a phone the whole day is one place for a finger: its chips and "+N" open the menu too. On a larger screen a chip still opens its card.
- **A position card** opens from a press on the card, or its + button, but not from Set, history or its figures. It offers:
  - **New content for this position** and **New repeat plan for this position**. Both are filled in with its first type of work, which the form can change, and with its person as the server routes it: the holder, or the Marketing manager while it is open.
  - Its own active repeat plans: those of its types of work, and for the Graphic Designer also the posts and ads it makes the pictures of.
- A form opened filled in asks nothing on Close until something in it is changed.
- Each GTG task also has a count of pieces, the "· N" in its title (Google My Business · 13 is 13 posts). `templateOfTitle` finds the task of a plan or a card by its title, for the Reports.
