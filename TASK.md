# Backend Developer Assignment — Your Task

> **About this project.** QuickBasket is a fictional company, and this project was written
> only for this hiring assignment. It is not DeliveryLo's code, and the scenario below is
> made up for the exercise.

## The scenario

QuickBasket is a quick-commerce app: customers order groceries and get them in minutes.
This repository is its backend API. It works: every API returns the right data, and
`npm test` passes.

But traffic is growing, and the system isn't coping. The database is overloaded at peak
hours, customers are complaining, and the finance and support teams have found problems
they can't explain.

Imagine you've just joined QuickBasket's backend team. Your job is to **find out why these
things are happening, fix them, and show that your fixes work**, without breaking the
mobile app.

Setup instructions are in `README.md`.

---

## What the team is hearing

These are the reports that have reached QuickBasket's backend team. They describe **what people
see**, not what causes it. Finding the cause is part of the work.

**From customers and the app team**
1. The home screen takes 4–5 seconds to load, and it gets much worse in the evening rush, when many people open the app at once.
2. Frequent customers say their order history is slow. The more orders someone has, the slower it gets.
3. Placing an order takes 3–4 seconds and sometimes shows an error. Some customers who saw the error tried again and were charged for **two** orders.

**From operations and the database team**
4. Database CPU is very high at peak. The database team says some queries read whole collections when they shouldn't.
5. We are selling items we don't have: some products show **negative stock**.

**From finance**
6. Some customers' wallet balances don't match their wallet transaction history. In some cases customers have more money than they should.
7. Some stores were credited more money than the order was worth. Some customers got their cashback more than once.

**From support**
8. Two different orders were found with the same order number.
9. A customer told us they could see **someone else's order** by changing the id in the URL.

**From the security team**
10. "We haven't done a proper review of this service. We suspect there's more than item 9." Anything you find here is welcome.

---

## Rules your changes must follow

- **Don't break the app.** Response shapes must stay the same, and `npm test` must still pass.
- **Keep the business rules.** For example, a store delivers to a customer only if the customer is within *that store's* `storeRadiusKm`.
- **Don't change `src/integrations/`.** Those files stand in for third-party services the app doesn't control: they are slow and sometimes fail. Change how the app's code uses them.
- **The payment gateway retries.** It sends a webhook again until it gets a 2xx response, so the same webhook can arrive more than once.
- **Freshness:**
  - when a store closes, customers must stop seeing it as open within **30 seconds**
  - price changes must show within **1 minute**
  - stock shown at checkout must always be correct
- **If you add Redis, the API must still work when Redis is down.** Slower is fine; errors are not.
- **If you add a queue, nothing may be silently lost.** A job that fails must be retried and must not do its work twice.
- You can add libraries, indexes, collections and migration scripts. If existing data needs to change, add a script for it and say how to run it.

---

## What to submit

You submit everything through the **Google Form** linked in the assignment document:
your code as a **git bundle file**, two Word documents (`.docx`) and, optionally, a video link.

> **Write both documents yourself, in your own words.** You may use AI tools while
> coding, but documents that are AI-generated will be rejected. Short, plain and
> honest is better than long and polished.

### 1. Your code, as a git bundle (`YourName.bundle`)

A git bundle is your whole repository, with every commit, in a single file.
We read your commit history, so set up git **before you change anything**:

```bash
cd quickbasket-api
git init
git config user.name "Your Name"
git config user.email "you@example.com"
git add .
git commit -m "Initial project"
```

Your first commit must be the project exactly as you received it, so we can see your changes.

Then make **small, separate commits** as you work (`git add .` and `git commit -m "..."`).
Don't squash them.

When you're done, create the bundle from the `quickbasket-api` folder:

```bash
git status                                 # should say "nothing to commit"
git bundle create YourName.bundle --all
git bundle verify YourName.bundle          # should say "is okay"
```

Upload `YourName.bundle` in the form. You can also keep your work in a private GitHub
repository if you like, but we only review the bundle you upload.
Don't commit `node_modules` or `.env` (the `.gitignore` already excludes them).

### 2. Notes document (`YourName_Notes.docx`)
For **each** problem you worked on:
- **What was causing it.** Point to the code (file and function).
- **How you found it:** `explain()`, logs, the benchmark, a script you wrote, and so on.
- **What you changed, and why this way** rather than another way you considered.
- **Before and after:** numbers from `npm run bench`, or a script that shows the bug is gone.
- **What could still go wrong** with your fix.

Then add:
- **The order you worked in**, and why.
- **What you didn't get to**, and what you would do next with more time.
- **AI tools:** which ones you used while coding, and for what. Using them won't count
  against you. Not being able to explain your own code will.

### 3. Migration document (`YourName_Migration.docx`, about 1 page)
> The payments team wants to move payments, wallet and the store ledger from MongoDB to
> PostgreSQL. Should we? What would we gain, what would it cost, and how would you
> migrate without downtime and without losing money?

There is no single right answer. We want to see how you think. Diagrams and tables are welcome.

### 4. Video (optional, YouTube unlisted, max 5 minutes)
Walk us through **one fix you're proud of**: show the problem happening, explain the
cause, show your change, and show it working. Upload it to YouTube as **Unlisted** and
paste the link in the form.

The video is optional, but it's the best way to show us that you understand your work.

---

## Time and priorities

- **Deadline:** **3 days (72 hours)** from the time we sent you the assignment.
- We expect this to take roughly **10–15 hours**. You don't have to fix everything.
- **Fewer problems fixed well beats many fixed badly.** A fix that is correct when 50
  requests arrive at the same time, with numbers that prove it, is worth more than five
  quick patches.
- Choose your order and tell us why in your notes document.

---

## What happens next

If your submission is shortlisted, we'll schedule a **30-minute call**. In it you'll:
- explain parts of your code and the decisions behind them
- make a **small change to your own code**, live
- look at a short piece of code and find what's wrong with it

If you understand the code you submitted, there's nothing extra to prepare for.

---

## What we look at

- Did you find the real causes, not just the symptoms?
- Are your fixes **correct under concurrency**, and not just fast?
- Did you **measure**, before and after?
- Is the API still working the same way for the app?
- Can you explain your trade-offs clearly, in your own words, in your documents and video?

Questions about the task: reply to the email you received this in. We'll answer within
one working day. Good luck!
