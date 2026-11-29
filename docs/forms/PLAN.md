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

## Later steps (not built yet)
2. Photo and signature fields; inventory item + quantity (used on a job, moved); a pick-a-contact field.
3. QR labels: scanning an equipment label offers the team's checkout form with the unit already picked.
4. More actions: Finance (money out, waiting for an OK over an amount), time off (shifts), move a job's stage,
   inventory request.
5. A public link for a form (customers, subs), and one builder for sign-off forms and campaign question lists.
