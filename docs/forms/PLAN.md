# Forms in chat: a team's own /commands

The owner (2026-11-28): "a form inside of chat that users can save under their custom /command … an asset or
inventory checkout … the form fields are custom created based on what's needed."

Decisions:
- **Owners and admins make forms.** Members use them.
- **Chat members see the answers.** A sent form is a card in the chat or stack it was sent in, seen by whoever sees
  that chat. The responses list shows only cards the reader can see.
- **Chat and stacks** (one surface since the chat + stacks merge, 27805ae).

## The rule this is built on

A form doesn't keep its own copy of another tool's state. "Check out Drill #3" from a form *is* an inventory checkout:
it runs through the same request as Inventory's own button, as the person who sent the form (`replayAs`). The
availability check, team rules that need an OK (`hold`), tool switches, member permissions, work history and the
`equipment.out` automation trigger all apply because nothing is skipped (CODING-GUIDE §1, §9).

## Step 1 (this build)

**A form** (`db.forms`, server/forms.js): a name, a command (`/inventorycheckout`: 2–30 letters and digits, not a
built-in command, one per team), an icon, who can send it (everyone or owners and admins), its fields, and what
sending it does.

**Fields** (up to 30): short text, long text, number, date, yes/no, pick one (options), teammate, job (a record the
sender can see), equipment (one unit, tracked one by one in Inventory). Each can be required and have a hint. The
first field takes the words typed after the command (`/inventorycheckout drill 3` picks the unit named like it).

**What sending does** (one of):
- **Save the answers** only.
- **Check out equipment**: needs an equipment field; a teammate field (who's taking it, else the sender), a job field
  and a note field can go with it. Runs `POST /api/inventory/units/:id/act {act:'checkout'}` as the sender.
- **Bring equipment back**: an equipment field; runs `act:'return'`.
- **Make a task**: a task's words from a pattern of the answers (`Fix {Item} at {Job}`), for a teammate field (else
  the sender), due on a date field. Runs `POST /api/tasks` as the sender (so `noteWork` and rules apply).

If the action fails ("It's already out"), nothing is posted and the sender sees why. If it waits for an OK (a team
rule), the card is posted and says it's waiting.

**The card** (item `type: 'form'` in that chat or stack, or a thread reply): the form's name and icon, each answer
with its label (labels are copied when sent, so editing the form later never changes old answers), who sent it, and
what happened ("Pressure washer 1 is out with Mo, for Deck wash"). A checked-out unit's card has **Bring it back**.
Linked answers show the name the sender picked; opening a job from the card still checks the reader can see it.

**Responses**: each form's list of sent cards the reader can see, newest first, with a CSV download.

**Flows**: a new start, "A form is sent" (filter: which form), with {form}, {who}, {text} (every answer, one a line)
and {record} when it has a job field.

**Limits**: 50 forms a team; 60 sends a minute a person; answers up to 2,000 characters (long text 5,000).

**Where it's made**: Settings → Forms (owners and admins), and `/forms` in chat opens the list. Typing `/` in chat or
a stack lists the team's forms with the built-in commands.

## Step 2 (built 2026-11-29)

**New fields:**
- **Photos** (up to 10) and a **signature** (drawn on the form).
- A **contact** (needs Contacts, as Contacts does: members only when the team gives them Contacts).
- A **stock item and how many** (anything not tracked one by one; the picker says how many are where).

A photo or a signature is an image the sender uploads first (`PUT /api/upload?form=1`), into the chat or stack the
card goes to (a thread's, for a reply). It waits (`formOf: 'pending'`), out of the feed. A form takes only the sender's
own waiting images from that same chat, each once. They're held while the action runs and wait again if it's refused.
Once sent, a photo belongs to the card (`formOf: <card id>`): it shows on the card, is seen by whoever sees that chat,
and is deleted with the card. One never sent is cleared after a day (`FORM_PENDING_MS`).

**New actions:**
- **Use stock (on a job)** needs a stock field and a place it came from, and takes a job field.
- **Move stock** needs a stock field and two place fields: from, then to.

Both are Inventory's own `POST /api/inventory/moves` as the sender, so its rules hold: it can't take more than is
there, it can't move to the same place, equipment goes one by one, and a tool switched off stays off.

**New starts:** Materials used, Restock the truck, Job photos, Customer sign-off.

**Tests:** tests/forms2.mjs (5562, CI) and tests/forms2_ui.mjs (5563/9771).

## Step 3 (built 2026-11-29)

**Scanning a QR label offers the team's forms**, with what was scanned already picked. The label can be on a unit
of equipment, an item or a place, and the sheet that opens shows each form with a field for that kind of thing.
Equipment only gets a checkout form while it's in and a return form while it's out. Forms for owners and admins show
only to them. The same row shows when the unit, item or place is opened from Inventory.

Opened outside a chat, the form asks where to post the card (#general or a chat the person is in). That choice is
fixed once a photo is added, since the photos are uploaded into that chat.

Nothing changed on the server: the send checks the picked unit as before. Test: tests/forms3_ui.mjs (5564/9772).

## Step 4 (built 2026-11-29)

Four more things sending can do. Each goes through its tool's own request, as the sender.

- **Log company money spent** (`money`; a number field, with an optional job and date, and a category set on the
  form). This is Finance's `POST /api/money` with scope business. Owner, 2026-11-29: *"Company money, needs OK"*.
  - From anyone but owners and admins it waits for an OK. That holds however they ask (server/index.js, via
    `RULES.keep`), so a crew member asking Finance itself waits too.
  - Before this, crew money marked as company money was quietly logged as their own personal money. Finance's screen
    never offered crew the choice.
  - Approving it logs it, as theirs. Automations log as before.
- **Ask for time off** (`timeoff`; a first date field, and an optional second one for the last day). This uses
  `POST /api/availability/me/off`, a new request that adds one stretch. Owner: *"Wait for an OK"*.
  - It always waits for an owner's or admin's OK, unless they approve requests themselves.
  - Setting time off on one's own availability page is unchanged.
- **Move a job to a stage** (`stage`; a job field, and the stage name set on the form). This is the board's own
  `PATCH /api/records/:id`, so a locked job stays locked. A stage the job's board doesn't have is refused.
- **Ask Inventory for stock** (`request`; each stock field becomes one line, with an optional job and date). This is
  Inventory's own request, which the office decides and hands out.

A card waiting for an OK changes by itself once it's decided: "… OK’d by Rico", "Rico said no: …", or "OK’d, but it
couldn't be done" (`rules.js decided` → `forms.js decided`). That covers step 1's holds too.

**New starts:** Fuel, Time off, Job done, Need parts. A Fuel form's receipt photo stays on the card; it isn't copied
onto the Finance entry.

**Tests:** tests/forms4.mjs (5565, CI) and tests/forms4_ui.mjs (5566/9773). tests/finance_view.mjs now expects a
member's company money to wait.

## Step 5, part 1: a public link (built 2026-11-29)

**Turning it on:** in the form's editor (Settings → Forms → Edit → Public link), owners and admins tick "Anyone with
the link can fill it in", pick the chat its answers go to (#general or one they're in), and set the thank-you line.
"Make a new link" stops the old one.

**The page** (`/f/<key>`) asks for:
- their name (needed), plus an email and a phone if they like
- the form's fields that need no account: words, numbers, dates, yes/no, pick one

Teammate, job, equipment, place, contact, stock, photo and signature fields are left off the page. A form that
*needs* one of those can't go on a link, and neither can one that does anything but keep the answers or make a task:
nothing from outside touches stock, money or jobs. This is checked when it's turned on, and again whenever the form
is edited.

**What's sent:**
- It's a card in that chat, marked as from outside (`form.from`, "🔗 From Ana Burns · … (public link)").
- It's posted as whoever turned the link on, and a task it makes is theirs.
- "A form is sent" runs in Flows, with {who} as their name.
- The link stops taking answers if its chat is deleted or its maker leaves, is paused, or can't use chat.

**Guards:**
- a hidden field and a time check
- 10 sends an hour from one address and 300 a day for a form
- a 40 KB body limit
- what they type goes in as text
- no script on the page (`default-src 'none'`), and it isn't indexed

The key is only sent to owners and admins.

**Tests:** tests/forms5.mjs (5567, CI) and tests/forms5_ui.mjs (5568/9774).

## Step 5, part 2 (not built: see below)
One builder for sign-off forms and campaign question lists. They turned out to be different things:
- **Sign-off forms** (signoff.js) are documents to sign: a title and lines with {blanks} from the record, signed into
  a PDF.
- **Campaign question lists** are campaign lists of kind "form", made from an uploaded doc.

Merging them into chat forms would mean rebuilding both, so this waits for the owner's call.
